// Synthetic webhooks and a local fetch double. No provider connection.
import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { verifyResend, resendEvent } from "../src/lib/campaigns/resend-events";

const key = randomBytes(32);
const secret = "whsec_" + key.toString("base64");
const domain = "relay.example.invalid";
const alias = "agent." + randomUUID() + "@" + domain;
const data = {
  email_id: randomUUID(),
  message_id: "<receipt@example.invalid>",
  subject: "Changed subject",
  from: "seller@example.invalid",
  to: [alias],
  cc: [],
  bcc: [],
  attachments: [],
};
function envelope(type: string, changes: object = {}, offset = 0) {
  const id = "msg_" + randomUUID();
  const stamp = String(Math.floor(Date.now() / 1000) + offset);
  const raw =
    JSON.stringify({ type, data: { ...data, ...changes } }, null, 2) + "\n";
  const signature = createHmac("sha256", key)
    .update([id, stamp, raw].join("."))
    .digest("base64");
  const headers = new Headers({
    "svix-id": id,
    "svix-timestamp": stamp,
    "svix-signature": "v1," + signature,
  });
  return { raw, headers, id };
}
function fixture() {
  const calls: string[] = [];
  const options = {
    domain,
    secret,
    apiKey: "fixture-only",
    fetchImpl: async (target: RequestInfo | URL, init?: RequestInit) => {
      calls.push(String(target));
      assert.equal(
        String(target),
        "https://api.resend.com/emails/receiving/" +
          data.email_id +
          "?html_format=cid",
      );
      assert.equal(init?.method, "GET");
      return Response.json({
        ...data,
        id: data.email_id,
        authentication: { dmarc: "pass" },
        headers: { "In-Reply-To": "<parent@example.invalid>" },
        text: "Let’s go with A.",
      });
    },
  };
  return { options, calls };
}

test("exact raw JSON, timestamp, Svix ID and signing key must match", () => {
  const { raw, headers } = envelope("email.received", {
    subject: "Photo à Cairns",
  });
  assert(verifyResend(raw, headers, secret));
  assert(!verifyResend(raw.trim(), headers, secret));
  assert(!verifyResend(JSON.stringify(JSON.parse(raw)), headers, secret));
  assert(
    !verifyResend(raw, headers, "whsec_" + randomBytes(32).toString("base64")),
  );
  assert(!verifyResend(raw, headers, secret + "!"));
  for (const name of ["svix-id", "svix-timestamp", "svix-signature"]) {
    const copy = new Headers(headers);
    copy.delete(name);
    assert(!verifyResend(raw, copy, secret));
    copy.set(name, "msg_another");
    assert(!verifyResend(raw, copy, secret));
  }
});
test("signature rotation supports several versions but requires one exact v1 signature", () => {
  const { raw, headers } = envelope("email.received");
  const valid = headers.get("svix-signature")!;
  const wrong = "v1," + randomBytes(32).toString("base64");
  headers.set("svix-signature", [wrong, "v2,future", valid].join(" "));
  assert(verifyResend(raw, headers, secret));
  for (const bad of [
    valid.replace("v1,", "v2,"),
    valid + "!",
    valid.slice(0, -1),
    wrong,
  ]) {
    headers.set("svix-signature", bad);
    assert(!verifyResend(raw, headers, secret));
  }
});
test("reject old and future signatures before retrieval, including a modified body", async () => {
  const { options, calls } = fixture();
  for (const offset of [-301, 302]) {
    const { raw, headers } = envelope("email.received", {}, offset);
    await assert.rejects(resendEvent(raw, headers, options), /signature/);
  }
  const { raw, headers } = envelope("email.received");
  await assert.rejects(resendEvent(raw + " ", headers, options), /signature/);
  assert.equal(calls.length, 0);
});
test("signed inbound passes the retrieved evidence and stable source ID into Settled", async () => {
  const { options, calls } = fixture();
  const { raw, headers } = envelope("email.received");
  const result = await resendEvent(raw, headers, options);
  assert.equal(result?.kind, "inbound");
  assert.equal(result?.payload.eventId, data.email_id);
  assert.equal(result?.payload.inReplyTo, "<parent@example.invalid>");
  assert.equal(result?.payload.text, "Let’s go with A.");
  assert.equal(calls.length, 1);
});
test("signed delivery callbacks have stable IDs, no API calls and no extra data", async () => {
  const { options, calls } = fixture();
  for (const [name, status] of Object.entries({
    delivered: "delivered",
    bounced: "bounced",
    complained: "complained",
    delivery_delayed: "delayed",
    failed: "failed",
    suppressed: "failed",
  })) {
    const { raw, headers, id } = envelope("email." + name, {
      from: '"Alex via Settled" <' + alias + ">",
      to: [data.from],
    });
    const event = await resendEvent(raw, headers, options);
    assert.deepEqual(event, {
      kind: "delivery",
      payload: { eventId: id, providerId: data.email_id, status },
    });
    assert.deepEqual(await resendEvent(raw, headers, options), event);
  }
  const verification = envelope("email.delivered", {
    from: "campaign@" + domain,
  });
  assert.equal(
    (await resendEvent(verification.raw, verification.headers, options))?.kind,
    "delivery",
  );
  assert.equal(calls.length, 0);
});
test("ignore other projects, spoofed display names and unrelated event types without fetching", async () => {
  const { options, calls } = fixture();
  for (const { raw, headers } of [
    envelope("email.received", { to: ["agent.other@other.invalid"] }),
    envelope("email.received", { to: ["other@" + domain] }),
    envelope("email.clicked", { from: alias }),
    envelope("email.sent", { from: alias }),
    envelope("email.bounced", { from: alias + ".other.invalid" }),
    envelope("email.failed", { from: alias + " <agent.other@else.invalid>" }),
    envelope("email.complained", { from: "campaign@other.invalid, " + alias }),
    envelope("email.delivered", { from: "support@" + domain }),
  ])
    assert.equal(await resendEvent(raw, headers, options), null);
  const { raw, headers } = envelope("email.received", {
    to: [alias, "other@example.invalid"],
  });
  await assert.rejects(resendEvent(raw, headers, options), /Ambiguous/);
  assert.equal(calls.length, 0);
});
