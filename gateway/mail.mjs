import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { simpleParser } from "mailparser";
import MailComposer from "nodemailer/lib/mail-composer";

const MiB = 1024 * 1024;
const address = /^[a-z0-9._%+-]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;
const rfcId = /^<[^<>\s@]{1,240}@[^<>\s@]{1,240}>$/;
const digest = value => createHash("sha256").update(value).digest("hex");
const allowed = {
  "application/pdf": [/\.pdf$/i, "255044462d"],
  "image/png": [/\.png$/i, "89504e470d0a1a0a"],
  "image/jpeg": [/\.jpe?g$/i, "ffd8ff"],
};
class Invalid extends Error {}
function check(ok, reason = "Invalid message") {
  if (!ok) throw new Invalid(reason);
}
function singleLine(value, max) {
  return typeof value === "string" && value.length <= max && !/[\x00-\x1f\x7f]/.test(value);
}
function files(items = []) {
  check(Array.isArray(items) && items.length <= 8);
  let total = 0;
  return items.map(({ name, type, data }) => {
    check(singleLine(name, 149) && !/[/\\]/.test(name) && typeof data === "string");
    const content = Buffer.from(data, "base64");
    total += content.length;
    check(content.length > 10 && total <= 2 * MiB && content.toString("base64") === data);
    check(typeof type === "string" && Object.hasOwn(allowed, type) && allowed[type][0].test(name));
    if (type === "application/pdf") {
      check(!/\/(JavaScript|JS|Launch|EmbeddedFile|OpenAction)\b/i.test(content.toString("latin1")));
    }
    const magic = Buffer.from(allowed[type][1], "hex");
    check(content.subarray(0, magic.length).equals(magic));
    return { filename: name, contentType: type, content };
  });
}

// Trusted SES receipt metadata comes from SNS/SQS, never from MIME headers.
export async function inbound({ receipt, mail, notificationType }, { bucket, domain, read }) {
  check(notificationType === "Received" && receipt?.action?.type === "S3");
  const { bucketName, objectKey } = receipt.action;
  check(bucketName === bucket && objectKey === "raw/" + mail.messageId);
  check(receipt.recipients?.length === 1, "Ambiguous recipient");
  const to = receipt.recipients[0].toLowerCase();
  // The receipt rule can match a subset of a delivery. If the provider also
  // supplies the full envelope, its recipients must agree with that one route.
  if (mail.destination != null) {
    check(Array.isArray(mail.destination) && mail.destination.length === 1 &&
      typeof mail.destination[0] === "string" && mail.destination[0].toLowerCase() === to,
      "Conflicting envelope recipients");
  }
  check(address.test(to) && to.endsWith("@" + domain) && !to.startsWith("campaign@"));
  for (const field of ["spamVerdict", "virusVerdict", "dmarcVerdict"]) {
    check(receipt[field]?.status === "PASS", "Unverified receipt");
  }
  const raw = await read(objectKey);
  check(raw.length <= 5 * MiB);
  const m = await simpleParser(raw, { skipTextToHtml: true, skipImageLinks: true });
  // Automatic replies, reports and relayed mail are never evidence and never forwarded again.
  if (!mail.source || mail.source === "<>" || m.headers.has("x-settled-relay") ||
      m.headers.has("list") || /^(bulk|junk|list|auto_reply)$/i.test(m.headers.get("precedence")) ||
      !/^no$/i.test(String(m.headers.get("auto-submitted") ?? "no")) ||
      m.headers.get("content-type")?.value === "multipart/report") return null;
  for (const key of ["from", "to", "message-id", "in-reply-to", "subject", "references"]) {
    check(m.headerLines.filter(h => h.key === key).length <= 1);
  }
  // Reject Bcc, mixed recipients, ambiguous authors and aliases sent back to us.
  check(m.to?.value.length === 1 && m.to.value[0].address?.toLowerCase() === to);
  check(!m.cc && !m.bcc && m.from?.value.length === 1);
  const from = m.from.value[0].address?.toLowerCase();
  check(address.test(from) && !from.endsWith("@" + domain));
  check(rfcId.test(m.messageId) && (!m.inReplyTo || rfcId.test(m.inReplyTo)));
  const references = [m.references || []].flat().slice(-12);
  check(references.every(id => rfcId.test(id)));
  // Preserve supported embedded images for the reader. An agency logo in
  // a signature must not satisfy the sale's photography delivery requirement.
  const attachments = m.attachments.map((a, i) => {
    const inline = a.related || a.contentDisposition?.toLowerCase() === "inline" ||
      (a.cid && m.html && m.html.includes("cid:" + a.cid));
    const ext = a.contentType === "image/png" ? "png" : a.contentType === "image/jpeg" ? "jpg" : "";
    return {
      name: a.filename || (inline && ext ? "embedded-" + (i + 1) + "." + ext : undefined),
      type: a.contentType, data: a.content.toString("base64"),
      ...(inline ? { inline: true } : {}),
    };
  });
  files(attachments);
  const text = m.text?.trim() || (attachments.length ? "Attached files" : "");
  check(text.length && Buffer.byteLength(text) <= 65536 && singleLine(m.subject ?? "", 150));
  return {
    eventId: mail.messageId, authenticated: true, to, from, text,
    messageId: m.messageId, subject: m.subject || "Reply", originalKey: objectKey,
    inReplyTo: m.inReplyTo, references, files: attachments,
  };
}

export function signed(payload, secret, timestamp = String(Math.floor(Date.now() / 1000))) {
  const body = JSON.stringify(payload);
  return {
    method: "POST", body, redirect: "error",
    headers: {
      "content-type": "application/json",
      "x-settled-timestamp": timestamp,
      "x-settled-signature": createHmac("sha256", secret).update(timestamp + "." + body).digest("hex"),
    },
  };
}

const states = { Delivery: "delivered", Bounce: "bounced", Complaint: "complained",
  DeliveryDelay: "delayed", Reject: "failed", RenderingFailure: "failed" };
export async function notification(envelope, deps) {
  const e = JSON.parse(envelope.Message);
  if (envelope.TopicArn === deps.receipts) {
    const payload = await inbound(e, deps);
    if (payload) await deps.post("inbound", payload);
    return;
  }
  check(envelope.TopicArn === deps.deliveries && e.mail?.messageId);
  const providerId = e.mail.messageId;
  const job = e.mail.tags?.settled_job?.[0];
  check(/^[a-f0-9]{64}$/.test(job));
  // A Send notification recovers a successful SES call after the handler has timed out.
  await deps.accept(job, providerId);
  if (e.eventType === "Send") return;
  check(Object.hasOwn(states, e.eventType));
  await deps.post("delivery", {
    providerId, eventId: envelope.MessageId, status: states[e.eventType],
  });
}

const reply = (statusCode, data = {}) => ({
  statusCode, headers: { "content-type": "application/json", "cache-control": "no-store" },
  body: JSON.stringify(data),
});
function accepted(providerId, region) {
  // SES replaces Message-ID. Use the same regional convention as Nodemailer.
  const host = region === "us-east-1" ? "email" : region;
  return reply(200, { providerId, messageId: "<" + providerId + "@" + host + ".amazonses.com>" });
}
export async function outbound(request, deps) {
  try {
    const headers = request.headers ?? {};
    if (!deps.token || deps.token.length < 32 || !timingSafeEqual(
      Buffer.from(digest(headers.authorization || "")), Buffer.from(digest("Bearer " + deps.token))
    )) return reply(401);
    const id = headers["idempotency-key"];
    check(typeof id === "string" && /^[a-zA-Z0-9:._-]{1,240}$/.test(id));
    check(!request.isBase64Encoded && Buffer.byteLength(request.body || "") <= 4 * MiB);
    const input = JSON.parse(request.body);
    check(input && typeof input === "object" && !Array.isArray(input));
    const attachments = files(input.files);
    if (input.scanOnly === true) {
      check(attachments.length > 0);
      const results = await Promise.all(attachments.map(a => deps.scan(digest(a.content), a.content)));
      return results.every(result => result === "NO_THREATS_FOUND")
        ? reply(200, { clean: true }) : reply(results.includes("PENDING") ? 503 : 422, { clean: false });
    }
    const { from, replyTo, to, text, subject, displayName, inReplyTo, references = [] } = input;
    for (const addr of [from, replyTo, to]) check(singleLine(addr, 254) && address.test(addr));
    check([from, replyTo].every(a => a.endsWith("@" + deps.domain)));
    check(!to.toLowerCase().endsWith("@" + deps.domain) && singleLine(subject, 150));
    check(typeof text === "string" && text.trim() && Buffer.byteLength(text) <= 70000);
    check(!displayName || singleLine(displayName, 140));
    check(!inReplyTo || rfcId.test(inReplyTo));
    check(Array.isArray(references) && references.length <= 12 && references.every(x => rfcId.test(x)));
    const raw = await new MailComposer({
      from: { name: displayName || "Settled", address: from }, replyTo, to, subject, text,
      inReplyTo, references, attachments,
      headers: { "X-Settled-Relay": "1", "X-Auto-Response-Suppress": "All" },
      disableFileAccess: true, disableUrlAccess: true,
    }).compile().build();
    const job = digest(id);
    const old = await deps.claim(job, digest(request.body));
    if (old) {
      if (old.hash !== digest(request.body)) return reply(409, { error: "key_conflict" });
      return old.providerId ? accepted(old.providerId, deps.region) : reply(409, { error: "pending" });
    }
    // No automatic SES retries. A timeout can mean that the message was accepted.
    const providerId = await deps.send({ from, to, raw, job });
    await deps.accept(job, providerId);
    return accepted(providerId, deps.region);
  } catch (error) {
    return reply(error instanceof Invalid || error instanceof SyntaxError ? 400 : 503);
  }
}
