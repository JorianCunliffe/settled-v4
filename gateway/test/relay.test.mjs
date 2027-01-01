import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { simpleParser } from "mailparser";
import { inbound, outbound, notification, signed } from "../mail.mjs";

const domain = "mail.settled.invalid";
const token = "synthetic-credential-for-local-tests-only";
const alias = "seller.q26@" + domain;
const from = "agent.s54@" + domain;
const pdf = { name: "estimate.pdf", type: "application/pdf", data: Buffer.from("%PDF-1.7\n%%EOF").toString("base64") };
const original = {
  from, replyTo: from, to: "seller@example.invalid", displayName: "Alex via Settled",
  text: "A or B?", subject: "Photography", messageId: "local-id", files: [pdf],
  references: ["<ask@example.invalid>"], inReplyTo: "<ask@example.invalid>",
};
const event = {
  notificationType: "Received",
  mail: { messageId: "provider-in", source: original.to },
  receipt: {
    recipients: [from], action: { type: "S3", bucketName: "demo", objectKey: "raw/provider-in" },
    spamVerdict: { status: "PASS" }, virusVerdict: { status: "PASS" }, dmarcVerdict: { status: "PASS" },
  },
};
function packet(data = original, id = "local-id") {
  return { headers: { authorization: "Bearer " + token, "idempotency-key": id }, body: JSON.stringify(data) };
}
function fixture() {
  const seen = new Map(), sent = [], posted = [];
  return {
    seen, sent, posted, domain, token, receipts: "incoming", deliveries: "outgoing", region: "ap-southeast-2", bucket: "demo",
    async claim(job, hash) { if (seen.has(job)) return seen.get(job); seen.set(job, { hash }); },
    async accept(job, providerId) { seen.get(job).providerId = providerId; },
    async send(input) { sent.push(input); return "send-abc"; },
    async post(route, body) { posted.push({ route, body }); },
    async scan() { return "NO_THREATS_FOUND"; },
    async read(key) {
      assert.equal(key, "raw/provider-in");
      return Buffer.from([
        "From: Sam <" + original.to + ">", "To: " + from, "Subject: Re: Photography",
        "Message-ID: <seller-response@example.invalid>", "In-Reply-To: <send-abc@ap-southeast-2.amazonses.com>",
        "References: <ask@example.invalid> <send-abc@ap-southeast-2.amazonses.com>",
        "Content-Type: multipart/mixed; boundary=example", "", "--example", "Content-Type: text/plain", "", "A please",
        "--example", 'Content-Type: application/pdf; name="estimate.pdf"', "Content-Disposition: attachment; filename=estimate.pdf",
        "Content-Transfer-Encoding: base64", "", pdf.data, "--example--", "",
      ].join("\r\n"));
    },
  };
}
test("round trip preserves author, reply route, actual provider ID, quoted references and attachment", async () => {
  const deps = fixture();
  const result = await outbound(packet(), deps);
  assert.equal(result.statusCode, 200);
  const m = await simpleParser(deps.sent[0].raw);
  assert.equal(m.from.value[0].name, "Alex via Settled");
  assert.equal(m.from.value[0].address, from);
  assert.equal(m.to.value[0].address, original.to);
  assert.equal(m.replyTo.value[0].address, from);
  assert.equal(m.text.trim(), "A or B?");
  assert.equal(m.inReplyTo, original.inReplyTo);
  assert.equal(m.attachments[0].content.toString("base64"), pdf.data);
  await notification({ TopicArn: deps.receipts, Message: JSON.stringify(event) }, deps);
  const { route, body } = deps.posted[0];
  assert.equal(route, "inbound");
  assert.equal(body.to, from);
  assert.equal(body.authenticated, true);
  assert.equal(body.from, original.to);
  assert.equal(body.text, "A please");
  assert.equal(body.inReplyTo, JSON.parse(result.body).messageId);
  assert.deepEqual(body.references, [...original.references, body.inReplyTo]);
  assert.deepEqual(body.files, [pdf]);
});
test("signed payload covers the exact timestamp and UTF-8 body", () => {
  const r = signed({ text: "It’s A" }, token, "1800000000");
  const sig = createHmac("sha256", token).update('1800000000.{"text":"It’s A"}').digest("hex");
  assert.equal(r.headers["x-settled-signature"], sig);
  assert.equal(r.headers["x-settled-timestamp"], "1800000000");
  assert.equal(r.redirect, "error");
});
test("reject mixed routing, failed authentication, malware, non-original object and spoofed headers", async () => {
  const deps = fixture();
  for (const changes of [{ recipients: [from, alias] }, { recipients: [alias] }, { dmarcVerdict: {} },
    { virusVerdict: { status: "FAIL" } }, { spamVerdict: { status: "FAIL" } }, { action: { type: "S3", bucketName: "wrong" } }]) {
    await assert.rejects(() => inbound({ ...event, receipt: { ...event.receipt, ...changes } }, deps));
  }
  for (const destination of [[from, alias], [alias], []]) {
    await assert.rejects(() => inbound({ ...event, mail: { ...event.mail, destination } }, deps),
      /Conflicting envelope recipients/);
  }
  assert.equal((await inbound({ ...event, mail: { ...event.mail, destination: [from] } }, deps)).to, from);
  for (const field of ["Cc: agent@example.invalid", "From: impostor@example.invalid", "In-Reply-To: <other@example.invalid>"]) {
    await assert.rejects(() => inbound(event, { ...deps, read: async key => field + "\r\n" + await deps.read(key) }));
  }
  await assert.rejects(() => notification({ TopicArn: "other", Message: JSON.stringify(event) }, deps));
});
test("suppress vacation replies, lists, relay loops and delivery reports", async () => {
  const deps = fixture();
  for (const field of ["Auto-Submitted: auto-replied", "List-ID: test", "X-Settled-Relay: 1"]) {
    assert.equal(await inbound(event, { ...deps, read: async key => field + "\r\n" + await deps.read(key) }), null);
  }
  assert.equal(await inbound({ ...event, mail: { ...event.mail, source: "<>" } }, deps), null);
});
test("reject invalid bearer, external From, header injection and looping outbound recipients", async () => {
  const deps = fixture();
  assert.equal((await outbound({ ...packet(), headers: {} }, deps)).statusCode, 401);
  for (const patch of [{ from: original.to }, { to: alias }, { subject: "Test\r\nBcc: x@example.invalid" },
    { inReplyTo: "\r\nSubject: spoof" }, { files: [{ ...pdf, name: "sample.exe" }] }]) {
    assert.equal((await outbound(packet({ ...original, ...patch }), deps)).statusCode, 400);
  }
  assert.equal(deps.sent.length, 0);
});
test("verification notices support the system alias", async () => {
  const deps = fixture(), address = "campaign@" + domain;
  const r = await outbound(packet({ ...original, from: address, replyTo: address, files: [] }), deps);
  assert.equal(r.statusCode, 200);
});
test("scan-only requires clean verdicts, never dispatches and refuses oversized files", async () => {
  const deps = fixture(), req = packet({ scanOnly: true, files: [pdf] });
  assert.equal(JSON.parse((await outbound(req, deps)).body).clean, true);
  for (const status of ["PENDING", "THREATS_FOUND", "ACCESS_DENIED", "UNSUPPORTED", undefined]) {
    const r = await outbound(req, { ...deps, scan: async () => status });
    assert.notEqual(r.statusCode, 200);
    assert.equal(JSON.parse(r.body).clean, false);
  }
  const data = Buffer.alloc(2 * 1024 * 1024 + 1).toString("base64");
  assert.equal((await outbound(packet({ scanOnly: true, files: [{...pdf, data}] }), deps)).statusCode, 400);
  assert.equal(deps.sent.length, 0);
});
test("concurrent requests deduplicate, changed payload cannot reuse the key", async () => {
  const deps = fixture();
  const first = await Promise.all([outbound(packet(), deps), outbound(packet(), deps)]);
  assert.ok(first.some(r => r.statusCode === 200));
  const saved = await outbound(packet(), deps);
  assert.equal(saved.statusCode, 200);
  assert.equal((await outbound(packet({ ...original, text: "changed" }), deps)).statusCode, 409);
  assert.equal(deps.sent.length, 1);
});
test("unknown send is held until the provider callback reconciles it, then all delivery states propagate", async () => {
  const deps = fixture();
  deps.send = async input => { deps.sent.push(input); throw Error("timeout"); };
  assert.equal((await outbound(packet(), deps)).statusCode, 503);
  assert.equal((await outbound(packet(), deps)).statusCode, 409);
  function sns(eventType) {
    return { TopicArn: deps.deliveries, MessageId: "event-" + eventType, Message: JSON.stringify({
      eventType, mail: { messageId: "send-abc", tags: { settled_job: [deps.sent[0].job] } },
    }) };
  }
  await notification(sns("Send"), deps);
  assert.equal((await outbound(packet(), deps)).statusCode, 200);
  assert.equal(deps.sent.length, 1);
  for (const status of ["Delivery", "Bounce", "Complaint", "DeliveryDelay", "Reject"]) {
    await notification(sns(status), deps);
  }
  assert.deepEqual(deps.posted.map(p => p.body.status), ["delivered", "bounced", "complained", "delayed", "failed"]);
  assert.ok(deps.posted.every(p => p.route === "delivery" && p.body.providerId === "send-abc"));
});
test("embedded signatures stay available without becoming property photos", async () => {
  const deps = fixture();
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const raw = Buffer.from([
    "From: Sam <" + original.to + ">", "To: " + from, "Subject: Re: Photography",
    "Message-ID: <receipt@example.invalid>", "MIME-Version: 1.0",
    "Content-Type: multipart/mixed; boundary=photos", "", "--photos",
    "Content-Type: text/plain", "", "Here are the photos for review.",
    "--photos", "Content-Type: image/png", "Content-Disposition: inline",
    "Content-ID: <signature@example.invalid>", "Content-Transfer-Encoding: base64", "", png,
    "--photos", "Content-Type: image/png", "Content-Disposition: attachment; filename=front.png",
    "Content-Transfer-Encoding: base64", "", png, "--photos--", "",
  ].join("\r\n"));
  const payload = await inbound(event, { ...deps, read: async () => raw });
  assert.deepEqual(payload.files, [
    { name: "embedded-1.png", type: "image/png", data: png, inline: true },
    { name: "front.png", type: "image/png", data: png },
  ]);
});
