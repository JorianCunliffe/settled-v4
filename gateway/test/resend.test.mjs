// These tests use only invented addresses and a local Fetch double.
import assert from "node:assert/strict";
import test from "node:test";
import { sendResend, receiveResend } from "../resend.mjs";

const domain = "relay.example.invalid",
  apiKey = "example-test-token";
const alias = "agent.slot@" + domain;
const seller = "seller@example.invalid";
const api = "https://api.resend.com/emails";
const key = "local-activity-id";
const providerId = "57c55f00-4895-48c7-a00c-ebdd05b05ec8";
const messageId = "<provider@example.invalid>";
const parent = "<original@example.invalid>";
const payload = {
  from: alias,
  replyTo: alias,
  to: seller,
  displayName: "Agent via Settled",
  subject: "Site photos",
  text: "A or B?",
  messageId: key,
  inReplyTo: parent,
  references: ["<first@example.invalid>", parent],
  files: [],
};
function fixture() {
  const data = {
    email_id: providerId,
    from: seller,
    to: [alias],
    cc: [],
    bcc: [],
    message_id: messageId,
    received_for: [],
    subject: "Different subject",
    attachments: [],
  };
  const event = { type: "email.received", data };
  const received = {
    ...structuredClone(data),
    id: providerId,
    authentication: { dmarc: "pass" },
    text: "Let’s go with A.",
    html: "<strong>ignore</strong>",
    headers: {
      From: '"Seller, Example" <' + seller + ">",
      To: "Agent <" + alias + ">",
      "Message-ID": messageId,
      "In-Reply-To": parent,
      References: "<first@example.invalid>\r\n " + parent,
    },
  };
  const calls = [];
  const options = {
    domain,
    apiKey,
    async fetchImpl(url, init) {
      calls.push({ url, init });
      assert.equal(init.redirect, "error");
      assert.equal(init.cache, "no-store");
      assert.equal(
        new Headers(init.headers).get("authorization"),
        "Bearer " + apiKey,
      );
      assert.ok(init.signal instanceof AbortSignal);
      if (url === api + "/receiving/" + providerId + "?html_format=cid") {
        assert.equal(init.method, "GET");
        return Response.json(received);
      }
      if (url === api && init.method === "POST")
        return Response.json({ id: providerId });
      if (url === api + "/" + providerId && init.method === "GET") {
        return Response.json({ id: providerId, message_id: messageId });
      }
      assert.fail("Unexpected API request");
    },
  };
  return { event, received, options, calls };
}

test("one sender, one recipient, mapped reply headers and the provider RFC ID on stable retries", async () => {
  const { options, calls } = fixture();
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(await sendResend(payload, options), {
      providerId,
      messageId,
    });
  }
  assert.equal(calls.length, 4);
  for (const index of [0, 2]) {
    const { init } = calls[index];
    assert.equal(new Headers(init.headers).get("idempotency-key"), key);
    assert.deepEqual(JSON.parse(init.body), {
      from: '"Agent via Settled" <' + alias + ">",
      to: [seller],
      reply_to: alias,
      subject: payload.subject,
      text: payload.text,
      headers: {
        "X-Settled-Relay": "1",
        "X-Auto-Response-Suppress": "All",
        "In-Reply-To": parent,
        References: payload.references.join(" "),
      },
    });
  }
});

test("system messages can assign a participant reply address", async () => {
  const { options, calls } = fixture();
  await sendResend(
    { ...payload, from: "campaign@" + domain, displayName: "Settled" },
    options,
  );
  assert.equal(JSON.parse(calls[0].init.body).reply_to, alias);
});

test("reject invalid send inputs before a network request", async () => {
  const { options, calls } = fixture();
  for (const patch of [
    { from: seller },
    { replyTo: seller },
    { replyTo: "seller.else@" + domain },
    { to: alias },
    { to: [seller] },
    { to: "a@example.invalid,b@example.invalid" },
    { cc: [seller] },
    { bcc: [seller] },
    { subject: "test\r\nCc: " + seller },
    { displayName: "me <other@example.invalid>" },
    { references: ["not-an-id"] },
    { inReplyTo: parent + "\nBcc: x" },
    { text: "" },
    { text: "x".repeat(70001) },
    { messageId: "k\r\n" },
    { scanOnly: true },
    { files: [{ name: "estimate.pdf" }] },
    { headers: { Bcc: seller } },
    { html: "<img>" },
  ])
    await assert.rejects(sendResend({ ...payload, ...patch }, options));
  assert.equal(calls.length, 0);
});

test("do not fabricate a Message-ID or follow provider-controlled URLs", async () => {
  for (const sent of [
    { id: providerId },
    { id: "wrong", message_id: messageId },
    { id: providerId, message_id: "bad" },
  ]) {
    await assert.rejects(
      sendResend(payload, {
        domain,
        apiKey,
        fetchImpl: async (url) =>
          Response.json(url === api ? { id: providerId } : sent),
      }),
      /Message-ID/,
    );
  }
  let calls = 0;
  await assert.rejects(
    sendResend(payload, {
      domain,
      apiKey,
      async fetchImpl() {
        calls++;
        return Response.json({ id: "../unsafe" });
      },
    }),
  );
  assert.equal(calls, 1);
  await assert.rejects(
    sendResend(payload, {
      domain,
      apiKey,
      fetchImpl: async () => new Response("private body", { status: 429 }),
    }),
    /failed \(429\)/,
  );
});

test("verified plain text and reply metadata survive a changed subject", async () => {
  const { event, received, options, calls } = fixture();
  event.data.received_for = [alias];
  received.received_for = [alias];
  assert.deepEqual(await receiveResend(event, options), {
    authenticated: true,
    from: seller,
    to: alias,
    messageId,
    eventId: providerId,
    originalKey: "resend:" + providerId,
    text: received.text,
    subject: event.data.subject,
    inReplyTo: parent,
    references: payload.references,
    files: [],
  });
  assert.equal(calls.length, 1);
});

test("unrelated domains, other webhook types and alias loops do not fetch mail", async () => {
  const { event, options, calls } = fixture();
  assert.equal(
    await receiveResend({ ...event, type: "email.delivered" }, options),
    null,
  );
  for (const data of [
    { to: ["other@else.invalid"] },
    { to: [alias + ".invalid"] },
    { from: alias },
    { to: ["campaign@" + domain] },
  ]) {
    assert.equal(
      await receiveResend(
        { ...event, data: { ...event.data, ...data } },
        options,
      ),
      null,
    );
  }
  assert.equal(calls.length, 0);
});

test("mixed recipients or conflicting event provenance are refused", async () => {
  for (const patch of [
    { to: [alias, alias] },
    { cc: [seller] },
    { bcc: [seller] },
    { received_for: [seller] },
    { email_id: "https://other.invalid" },
    { message_id: "not-rfc" },
    { from: "test@example.invalid, " + seller },
  ]) {
    const { event, options, calls } = fixture();
    Object.assign(event.data, patch);
    await assert.rejects(receiveResend(event, options));
    assert.equal(calls.length, 0);
  }
  for (const patch of [
    { to: [alias, alias] },
    { to: ["seller.first@" + domain] },
    { from: "agent@example.invalid" },
    { cc: [seller] },
    { bcc: [seller] },
    { received_for: [seller] },
    { id: "other" },
    { message_id: parent },
    { subject: "Changed" },
    { text: null },
    { text: "a".repeat(65537) },
    { headers: { To: seller } },
    { headers: { From: alias } },
    { headers: { "In-Reply-To": "invalid" } },
    { headers: { References: "not valid" } },
  ]) {
    const { event, received, options } = fixture();
    Object.assign(received, patch);
    await assert.rejects(receiveResend(event, options));
  }
});

test("require receiver-computed DMARC pass even when a header claims pass", async () => {
  for (const authentication of [
    null,
    {},
    { dmarc: "gray" },
    { dmarc: "unknown" },
    { dmarc: "fail" },
    { spf: "pass", dkim: "pass" },
  ]) {
    const { event, received, options } = fixture();
    received.authentication = authentication;
    received.headers["Authentication-Results"] = "dmarc=pass";
    await assert.rejects(receiveResend(event, options), /Unverified/);
  }
});

test("suppress vacation replies, loops, lists and bounces", async () => {
  for (const patch of [
    { "Auto-Submitted": "auto-replied" },
    { "List-ID": "newsletter" },
    { "X-Settled-Relay": "1" },
    { "Return-Path": "<>" },
    { "X-Autoreply": "Yes" },
    { "Content-Type": "multipart/report; report-type=delivery-status" },
  ]) {
    const { event, received, options } = fixture();
    Object.assign(received.headers, patch);
    assert.equal(await receiveResend(event, options), null);
  }
});

test("withhold files without fetching URLs or leaking private metadata", async () => {
  for (const source of ["event", "api", "files-only"]) {
    const { event, received, options, calls } = fixture();
    const file = {
      filename: "secret.pdf",
      download_url: "https://untrusted.invalid",
    };
    if (source === "event") event.data.attachments = [file];
    else received.attachments = [file];
    if (source === "files-only") received.text = null;
    const result = await receiveResend(event, options);
    assert.equal(result.withheld, true);
    assert.deepEqual(result.files, []);
    assert.match(result.text, /withheld the attachments/i);
    assert.doesNotMatch(
      JSON.stringify(result),
      /secret\.pdf|untrusted|<strong>/,
    );
    assert.equal(calls.length, 1);
  }
});
