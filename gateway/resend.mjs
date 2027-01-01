// Server only. The caller verifies the webhook signature and checks membership
// and consent in Settled. This adapter never reads user-supplied URLs.
import { Buffer } from "node:buffer";

const hostPattern = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const line = (value, max) =>
  typeof value === "string" &&
  value.length <= max &&
  !/[\x00-\x1f\x7f\u2028\u2029]/.test(value);
const rfc = (id) =>
  line(id, 483) && /^<[^<>\s@]{1,240}@[^<>\s@]{1,240}>$/.test(id);
const resourceId = (id) => line(id, 128) && /^[a-zA-Z0-9_-]+$/.test(id);
const empty = (values) =>
  values == null || (Array.isArray(values) && !values.length);
const notice =
  "[Settled withheld the attachments. No files were delivered. For review photos, ask the sender to upload them inside Settled.]";

function check(ok, reason = "Invalid relay message") {
  if (!ok) throw new Error(reason);
}

// Deliberately accept only one bare address or a simple display name and
// address. Never select the first address from a list or honour Reply-To
// on received mail as proof of who sent it.
function address(value, allowDisplay = false) {
  check(line(value, 512));
  const match =
    allowDisplay && value.match(/^(?:"[^"<>@]*"|[^<>,;@"()]+)?\s*<([^<>]+)>$/);
  const email = (match ? match[1] : value).toLowerCase();
  const [local, host] = email.split("@");
  check(
    email.length <= 254 &&
      email.split("@").length === 2 &&
      /^[a-z0-9._%+-]{1,64}$/.test(local) &&
      !/^\.|\.\.|\.$/.test(local) &&
      hostPattern.test(host),
  );
  return email;
}

async function request(path, apiKey, fetchImpl, post) {
  check(line(apiKey, 16384) && apiKey.trim(), "Missing Resend credentials");
  const headers = { Authorization: "Bearer " + apiKey };
  if (post) {
    headers["Content-Type"] = "application/json";
    headers["Idempotency-Key"] = post.key;
  }
  const response = await fetchImpl("https://api.resend.com/emails" + path, {
    method: post ? "POST" : "GET",
    headers,
    body: post ? JSON.stringify(post.data) : undefined,
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(5500),
  });
  if (!response.ok)
    throw new Error("Resend request failed (" + response.status + ")");
  return response.json();
}

export async function sendResend(
  payload,
  { apiKey, domain, fetchImpl = fetch },
) {
  check(line(domain, 253) && hostPattern.test(domain));
  const from = address(payload.from),
    to = address(payload.to),
    replyTo = address(payload.replyTo);
  const suffix = "@" + domain;
  check(
    from.endsWith(suffix) && replyTo.endsWith(suffix) && !to.endsWith(suffix),
  );
  check(from === replyTo || from === "campaign" + suffix);
  check(
    empty(payload.cc) &&
      empty(payload.bcc) &&
      empty(payload.files) &&
      empty(payload.attachments) &&
      !payload.scanOnly &&
      !payload.html &&
      !payload.headers,
  );
  const {
    subject,
    text,
    messageId,
    displayName = "Settled",
    inReplyTo,
    references = [],
  } = payload;
  check(line(messageId, 240) && /^[a-zA-Z0-9:._-]+$/.test(messageId));
  check(
    line(subject, 150) &&
      line(displayName, 140) &&
      !/[<>@"\\]/.test(displayName),
  );
  check(
    typeof text === "string" &&
      text.trim() &&
      !text.includes("\0") &&
      Buffer.byteLength(text) <= 70000,
  );
  check(inReplyTo == null || rfc(inReplyTo));
  check(
    Array.isArray(references) &&
      references.length <= 12 &&
      references.every(rfc),
  );
  const headers = { "X-Settled-Relay": "1", "X-Auto-Response-Suppress": "All" };
  if (inReplyTo) headers["In-Reply-To"] = inReplyTo;
  if (references.length) headers.References = references.join(" ");
  const created = await request("", apiKey, fetchImpl, {
    key: messageId,
    data: {
      from: '"' + displayName + '" <' + from + ">",
      to: [to],
      reply_to: replyTo,
      subject,
      text,
      headers,
    },
  });
  check(resourceId(created?.id), "Missing Resend ID");
  // Only a retrieved, provider-issued RFC Message-ID can anchor later replies.
  // The caller must use the same idempotency key if this lookup is retried.
  const sent = await request("/" + created.id, apiKey, fetchImpl);
  check(
    sent?.id === created.id && rfc(sent.message_id),
    "Missing sent Message-ID",
  );
  return { providerId: created.id, messageId: sent.message_id };
}

function participants(data, suffix) {
  check(
    Array.isArray(data.to) &&
      data.to.length === 1 &&
      empty(data.cc) &&
      empty(data.bcc),
    "Ambiguous recipients",
  );
  const to = address(data.to[0], true),
    from = address(data.from, true);
  check(to.endsWith(suffix), "Invalid participant");
  // Resend derives received_for from Received headers. Use only to veto a
  // conflict, never as a route or a reason to trust an alternate address.
  if (!empty(data.received_for)) {
    check(
      Array.isArray(data.received_for) &&
        data.received_for.length === 1 &&
        address(data.received_for[0], true) === to,
      "Conflicting recipient",
    );
  }
  check(rfc(data.message_id), "Invalid received Message-ID");
  return { from, to };
}

function readHeaders(headers) {
  check(headers && typeof headers === "object" && !Array.isArray(headers));
  const out = Object.create(null);
  for (const [key, value] of Object.entries(headers)) {
    const name = key.toLowerCase();
    if (
      !/^(from|to|cc|bcc|message-id|in-reply-to|references|return-path|list-id|auto-submitted|precedence|content-type|x-settled-relay|x-autoreply|x-autorespond)$/.test(
        name,
      )
    )
      continue;
    check(
      !Object.hasOwn(out, name) && typeof value === "string",
      "Ambiguous header",
    );
    out[name] = value.replace(/\r?\n[ \t]+/g, " ").trim();
    check(line(out[name], 16000), "Invalid mail header");
  }
  return out;
}

// Only call with an email.received event verified against the raw webhook body.
export async function receiveResend(
  event,
  { apiKey, domain, fetchImpl = fetch },
) {
  check(line(domain, 253) && hostPattern.test(domain));
  const data = event?.data,
    suffix = "@" + domain;
  if (
    event?.type !== "email.received" ||
    !Array.isArray(data?.to) ||
    !data.to.some(
      (a) =>
        typeof a === "string" &&
        a.toLowerCase().replace(/>\s*$/, "").endsWith(suffix),
    )
  )
    return null;
  const { to, from } = participants(data, suffix);
  if (to === "campaign" + suffix || from.endsWith(suffix)) return null;
  const eventId = data.email_id;
  check(resourceId(eventId), "Invalid Resend ID");
  // CID mode keeps inline image bytes out of the response. Never download
  // raw or attachment URLs, even if the message has no plain text part.
  const mail = await request(
    "/receiving/" + eventId + "?html_format=cid",
    typeof apiKey === "function" ? await apiKey(to, from) : apiKey,
    fetchImpl,
  );
  check(
    mail?.id === eventId && mail.authentication?.dmarc === "pass",
    "Unverified Resend receipt",
  );
  const retrieved = participants(mail, suffix);
  check(
    from === retrieved.from &&
      to === retrieved.to &&
      data.message_id === mail.message_id,
    "Conflicting receipt",
  );
  const h = readHeaders(mail.headers);
  if (
    h["x-settled-relay"] != null ||
    h["list-id"] != null ||
    h["x-autoreply"] != null ||
    h["x-autorespond"] != null ||
    !/^no$/i.test(h["auto-submitted"] ?? "no") ||
    /^(bulk|junk|list|auto_reply)$/i.test(h.precedence) ||
    /^multipart\/report\b/i.test(h["content-type"]) ||
    h["return-path"] === "<>"
  )
    return null;
  check(
    !h.cc &&
      !h.bcc &&
      (h.from == null || address(h.from, true) === from) &&
      (h.to == null || address(h.to, true) === to) &&
      (h["message-id"] == null || h["message-id"] === mail.message_id),
    "Conflicting headers",
  );
  const subject = mail.subject || "Reply";
  check(
    line(subject, 150) &&
      (data.subject == null || (data.subject || "Reply") === subject),
  );
  const inReplyTo = h["in-reply-to"];
  const refs = h.references ? h.references.split(/\s+/) : [];
  check(
    (inReplyTo == null || rfc(inReplyTo)) && refs.every(rfc),
    "Invalid reply chain",
  );
  check(
    [data.attachments, mail.attachments].every(
      (a) => a == null || Array.isArray(a),
    ),
  );
  const withheld = !!(data.attachments?.length || mail.attachments?.length);
  check(mail.text == null || typeof mail.text === "string");
  const text = [mail.text?.trim(), withheld && notice]
    .filter(Boolean)
    .join("\n\n");
  check(
    text && !text.includes("\0") && Buffer.byteLength(text) <= 65536,
    "Invalid or missing plain text",
  );
  return {
    eventId,
    originalKey: "resend:" + eventId,
    authenticated: true,
    to,
    from,
    text,
    subject,
    messageId: mail.message_id,
    inReplyTo,
    references: refs.slice(-12),
    files: [],
    ...(withheld ? { withheld: true } : {}),
  };
}
