// The real Settled transport with an ephemeral database and an allowlisted
// in-process Resend double. No DNS, real inboxes, API keys or outbound requests.
import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { mutate } from "../src/lib/campaigns/engine";
import { bridgeExample } from "../src/lib/campaigns/example";
import { emptyBook, type Party } from "../src/lib/campaigns/model";
import sharp from "sharp";
import { reviewImages } from "../src/lib/campaigns/review-images";
import { campaignTx, LIVE, readUploads } from "../src/lib/campaigns/storage";
import {
  dispatch,
  handleResend,
  relayEnabled,
} from "../src/lib/campaigns/transport";
import {
  completeResend,
  encryptedSecret,
  startResend,
} from "../src/lib/campaigns/resend-oauth";
import {
  eventTarget,
  mailHost,
  signingSecret,
} from "../src/lib/campaigns/resend-setup";

type Outbound = {
  from: string;
  to: string[];
  reply_to: string;
  text: string;
  subject: string;
  headers: Record<string, string>;
  attachments?: unknown[];
};
async function test() {
  const db = new PGlite();
  await db.waitReady;
  const query = db.query.bind(db);
  let mutex = Promise.resolve();
  globalThis.sellerJourneyPool = {
    query,
    async connect() {
      const prev = mutex;
      let release!: () => void;
      mutex = new Promise<void>((r) => (release = r));
      await prev;
      return { query, release };
    },
  } as any;
  const book = emptyBook();
  const id = bridgeExample(book);
  const sale = book.sales[0];
  delete sale.bridgeExample;
  const agent = book.agents[0];
  for (const key of [
    "CAMPAIGN_AI_URL",
    "CAMPAIGN_AI_TOKEN",
    "CAMPAIGN_MAIL_URL",
    "CAMPAIGN_MAIL_TOKEN",
    "CAMPAIGN_INBOUND_SECRET",
    "CAMPAIGN_MAIL_DOMAIN",
    "RESEND_API_KEY",
  ])
    delete process.env[key];
  Object.assign(process.env, {
    DATABASE_URL: "postgres://invalid.invalid/isolated",
    AUTH_SECRET: randomUUID(),
    SETTLED_MAIL_SECRET: randomUUID(),
    CRON_SECRET: randomUUID(),
    VERCEL_ENV: "production",
    CAMPAIGN_MAIL_PROVIDER: "resend",
    CAMPAIGN_RELAY_SALES: "",
    CAMPAIGN_BRIDGE_MODE: "auto",
    CAMPAIGN_AUTO_SALES: id,
  });
  const key = randomBytes(32),
    secret = "whsec_" + key.toString("base64"),
    access = randomBytes(1250).toString("base64url");
  const sent = new Map<string, { provider: string; message: Outbound }>();
  const source = new Map<string, object>();
  const postKeys: string[] = [];
  const unexpected: string[] = [];
  let reads = 0,
    lookupFailure = false;
  globalThis.fetch = async (target, options = {}) => {
    const url = new URL(String(target));
    if (
      url.origin === "https://api.resend.com" &&
      url.pathname === "/oauth/token"
    ) {
      const params = new URLSearchParams(String(options.body));
      assert.equal(params.get("grant_type"), "authorization_code");
      return Response.json({
        access_token: access,
        refresh_token: randomUUID(),
        scope: "full_access",
        token_type: "Bearer",
        expires_in: 900,
      });
    }
    const headers = new Headers(options.headers);
    if (
      url.origin !== "https://api.resend.com" ||
      headers.get("authorization") !== "Bearer " + access ||
      options.redirect !== "error" ||
      options.cache !== "no-store"
    ) {
      unexpected.push("unauthorised request");
      throw Error("Unexpected provider credentials or URL");
    }
    if (url.pathname === "/emails" && options.method === "POST") {
      const k = headers.get("idempotency-key")!;
      assert(k);
      postKeys.push(k);
      const message = JSON.parse(String(options.body)) as Outbound;
      if (sent.has(k)) assert.deepEqual(sent.get(k)!.message, message);
      else sent.set(k, { provider: randomUUID(), message });
      return Response.json({ id: sent.get(k)!.provider });
    }
    const incoming = url.pathname.match(/^\/emails\/receiving\/([a-z0-9-]+)$/);
    if (
      incoming &&
      options.method === "GET" &&
      url.search === "?html_format=cid" &&
      source.has(incoming[1])
    ) {
      reads++;
      return Response.json(source.get(incoming[1]));
    }
    if (
      options.method === "GET" &&
      [...sent.values()].some((x) => url.pathname === "/emails/" + x.provider)
    ) {
      if (lookupFailure) return new Response(null, { status: 503 });
      const provider = url.pathname.slice(8);
      return Response.json({
        id: provider,
        message_id: "<" + provider + "@resend.invalid>",
      });
    }
    unexpected.push(url.hostname + url.pathname);
    throw Error("Unexpected request");
  };
  const session = randomUUID();
  const auth = new URL(await startResend(session));
  await completeResend(
    session,
    "fixture-code",
    auth.searchParams.get("state")!,
  );
  assert.equal(await signingSecret(), null);
  await query(
    "INSERT INTO settled_mail_route(id,domain_id,hook_id,hook_secret) VALUES(1,$1,$2,$3)",
    [randomUUID(), randomUUID(), encryptedSecret(secret)],
  );
  assert.equal(await signingSecret(), secret);
  await campaignTx(LIVE, (w) => {
    w.campaigns = book;
  });
  const load = () =>
    campaignTx(LIVE, (w) => structuredClone(w.campaigns!.sales[0]));
  const act = (role: Party, kind: string, data: Record<string, string> = {}) =>
    campaignTx(LIVE, (w) =>
      mutate(
        w.campaigns!,
        {
          role,
          demo: false,
          id: role === "seller" ? sale.sellerId : agent.userId,
          scope: "",
        },
        { kind, id, version: String(w.campaigns!.version), ...data },
        relayEnabled(),
        mailHost,
      ),
    );
  assert(!relayEnabled());
  process.env.CAMPAIGN_RELAY_SALES = randomUUID();
  assert(relayEnabled());
  await assert.rejects(act("seller", "requestVerification"), /contacts/);
  assert.equal(sent.size, 0);
  process.env.CAMPAIGN_RELAY_SALES = id;
  for (const role of ["seller", "agent"] as const) {
    await act(role, "requestVerification");
    await dispatch(4);
    const verification = [...sent.values()].at(-1)!.message;
    assert.deepEqual(verification.to, [
      role === "seller" ? sale.contact : agent.email,
    ]);
    assert.equal(verification.reply_to, "campaign@" + mailHost);
    const code = verification.text.match(/\b\d{6}\b/)![0];
    await act(role, "verifyInbox", { code });
  }
  await dispatch(4);
  const ready = await load();
  assert(ready.contactApproved);
  assert.equal(sent.size, 4);
  assert(ready.mail.every((m) => m.delivery === "Relayed"));
  console.log(
    "PASS Resend-only OAuth, encrypted webhook, sale allowlist, verified inboxes and introductions",
  );

  function signed(type: string, data: object, svix = "msg_" + randomUUID()) {
    const body = JSON.stringify({ type, data });
    const stamp = String(Math.floor(Date.now() / 1000));
    const sig = createHmac("sha256", key)
      .update([svix, stamp, body].join("."))
      .digest("base64");
    return new Request(eventTarget, {
      method: "POST",
      headers: {
        "svix-id": svix,
        "svix-timestamp": stamp,
        "svix-signature": "v1," + sig,
      },
      body,
    });
  }
  function receive(
    role: Party,
    text: string,
    reply?: string,
    withheld = false,
  ) {
    const email_id = randomUUID();
    const data = {
      email_id,
      message_id: "<" + email_id + "@sender.invalid>",
      subject: "Photographer options",
      from: role === "agent" ? agent.email : sale.contact,
      to: [role === "agent" ? ready.aliases.seller : ready.aliases.agent],
      cc: [],
      bcc: [],
      attachments: withheld
        ? [{ id: "hidden", filename: "attachment.jpg" }]
        : [],
    };
    source.set(email_id, {
      ...data,
      id: email_id,
      authentication: { dmarc: "pass" },
      text,
      headers: reply ? { "In-Reply-To": reply, References: reply } : {},
      received_for: data.to,
    });
    return { data, request: () => signed("email.received", data) };
  }
  const options = receive(
    "agent",
    "Please choose a photographer.\nA. Northlight Studio\nB. Coast Photography",
  );
  const invalid = options.request();
  invalid.headers.set("svix-signature", "v1,bad");
  await assert.rejects(handleResend(invalid), /signature/);
  assert.equal(reads, 0);
  assert.deepEqual(await handleResend(options.request()), { received: true });
  const waiting = await load();
  const offer = waiting.mail.at(-1)!;
  assert.equal(waiting.bridge?.photo?.step, "choice");
  assert.equal(offer.delivery, "Relayed");
  const outbound = sent.get(offer.id)!;
  assert.deepEqual(outbound.message.to, [sale.contact]);
  assert.equal(outbound.message.reply_to, ready.aliases.agent);
  assert(outbound.message.from.includes("<" + ready.aliases.agent + ">"));
  assert.equal(
    offer.transport!.rfcId,
    "<" + outbound.provider + "@resend.invalid>",
  );
  assert.deepEqual(await handleResend(options.request()), { duplicate: true });
  assert.equal(sent.size, 5);
  const delivery = {
    email_id: outbound.provider,
    from: outbound.message.from,
    to: outbound.message.to,
  };
  const delivered = signed("email.delivered", delivery);
  assert.deepEqual(await handleResend(delivered.clone()), { received: true });
  assert.deepEqual(await handleResend(delivered), { duplicate: true });
  await handleResend(signed("email.delivery_delayed", delivery));
  assert.equal((await load()).mail.at(-1)!.delivery, "Delivered");
  console.log(
    "PASS sender alias, authenticated inbound, receipt replay, delivery and delayed event ordering",
  );

  const withheld = receive(
    "seller",
    "Let’s go with B.",
    offer.transport!.rfcId,
    true,
  );
  await handleResend(withheld.request());
  const after = await load();
  const warning = after.mail.at(-1)!;
  assert.deepEqual(after.bridge, waiting.bridge);
  assert.equal(warning.transport!.analyse, false);
  const warned = sent.get(warning.id)!.message;
  assert.match(warned.text, /withheld the attachments/);
  assert(!warned.attachments);
  const selected = receive(
    "seller",
    "Let’s go with A.",
    offer.transport!.rfcId,
  );
  process.env.CAMPAIGN_RELAY_SALES = "";
  const beforePause = reads;
  assert.deepEqual(await handleResend(selected.request()), { ignored: true });
  process.env.CAMPAIGN_RELAY_SALES = randomUUID();
  await assert.rejects(handleResend(selected.request()), /Inactive/);
  assert.equal(reads, beforePause, "Paused sales must not retrieve mail");
  process.env.CAMPAIGN_RELAY_SALES = id;
  await assert.rejects(
    handleResend(
      signed("email.received", {
        ...selected.data,
        from: "wrong@example.invalid",
      }),
    ),
    /Sender mismatch/,
  );
  await assert.rejects(
    handleResend(
      signed("email.received", {
        ...selected.data,
        to: ["agent.unknown@" + mailHost],
      }),
    ),
    /Inactive/,
  );
  assert.equal(
    reads,
    beforePause,
    "Ineligible envelopes must not retrieve mail",
  );
  assert.deepEqual((await load()).bridge, waiting.bridge);
  await handleResend(selected.request());
  assert.deepEqual(await handleResend(selected.request()), { duplicate: true });
  const decided = await load();
  const decision = decided.mail.at(-1)!;
  assert.equal(decision.parentId, offer.id);
  assert.equal(decided.bridge?.photo?.selected, "A");
  assert.equal(decided.bridge?.photo?.step, "booking");
  assert.equal(decided.journey.currentState, "prep_in_progress");
  const reply = sent.get(decision.id)!.message;
  assert.deepEqual(reply.to, [agent.email]);
  assert.equal(reply.reply_to, ready.aliases.seller);
  assert.equal(reply.headers["In-Reply-To"], options.data.message_id);
  assert.equal(reply.headers.References, options.data.message_id);
  assert.equal(sent.size, 7);
  console.log(
    "PASS withheld attachment cannot progress a sale, paused sale denial, seller decision and reply references",
  );

  // Simulate send acceptance with a failed provider Message-ID lookup. A retry
  // must use identical content/key and must stop before provider key expiry.
  const age = async (hours: number) =>
    campaignTx(LIVE, (w) => {
      const t = w.campaigns!.sales[0].mail.at(-1)!.transport!;
      t.retryAt = 0;
      t.firstAttempt = Date.now() - hours * 3600000;
    });
  await act("agent", "mail", {
    subject: "Schedule",
    body: "I will check the available dates.",
  });
  lookupFailure = true;
  await dispatch(4);
  const uncertain = (await load()).mail.at(-1)!;
  assert.equal(uncertain.delivery, "Retry");
  assert(uncertain.transport?.firstAttempt);
  await age(22);
  await dispatch(4);
  assert.deepEqual(postKeys.slice(-2), [uncertain.id, uncertain.id]);
  assert.equal(sent.size, 8);
  const attempts = postKeys.length;
  await age(23);
  lookupFailure = false;
  await dispatch(4);
  assert.equal((await load()).mail.at(-1)!.delivery, "Failed");
  assert.equal(postKeys.length, attempts);
  const validPng = await sharp({
    create: { width: 720, height: 420, channels: 3, background: "#109add" },
  })
    .png()
    .withMetadata()
    .toBuffer();
  const src = {
    name: "review.png",
    type: "image/png",
    data: validPng.toString("base64"),
  };
  const [copy] = await reviewImages(readUploads([src]));
  assert.equal(copy.file.name, "review.jpg");
  assert.equal(copy.file.type, "image/jpeg");
  const converted = await sharp(Buffer.from(copy.data, "base64")).metadata();
  assert.equal(converted.format, "jpeg");
  assert(!converted.exif && !converted.xmp && !converted.iptc);
  await assert.rejects(
    reviewImages(readUploads([{ ...src, inline: true }])),
    /JPG/,
  );
  await assert.rejects(
    reviewImages(
      readUploads([
        { ...src, data: validPng.subarray(0, 30).toString("base64") },
      ]),
    ),
    /photo/,
  );
  await assert.rejects(
    reviewImages(
      readUploads([
        {
          name: "review.pdf",
          type: "application/pdf",
          data: Buffer.from("%PDF-a document").toString("base64"),
        },
      ]),
    ),
    /JPG/,
  );
  const date = new Date(Date.now() + 10 * 86400000).toLocaleDateString(
    "en-AU",
    {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "Australia/Brisbane",
    },
  );
  await act("agent", "mail", {
    subject: "Booking",
    body: "Northlight Studio is booked for " + date + " at 4 pm.",
    parentId: decision.id,
  });
  await dispatch(4);
  const booked = await load();
  assert.equal(booked.bridge?.photo?.step, "delivery");
  await campaignTx(LIVE, async (w, files) => {
    const b = w.campaigns!;
    mutate(
      b,
      { role: "agent", demo: false, id: agent.userId, scope: "" },
      {
        kind: "mail",
        id,
        version: String(b.version),
        subject: "Delivery",
        body: "Here are the photos for review.",
        parentId: booked.mail.at(-1)!.id,
      },
      true,
      mailHost,
      [copy.file],
    );
    await files.put(b.sales[0], [copy]);
  });
  await dispatch(4);
  const review = await load();
  assert.equal(review.bridge?.photo?.step, "approval");
  assert.deepEqual(review.bridge?.photo?.files, [copy.file.id]);
  const external = sent.get(review.mail.at(-1)!.id)!.message;
  assert.match(external.text, /private property mailbox/);
  assert(!external.attachments);
  assert(
    !JSON.stringify(external).includes(copy.file.name) &&
      !JSON.stringify(external).includes(copy.data),
  );
  assert.equal(
    await campaignTx(LIVE, (w, f) => f.get(w.campaigns!.sales[0], copy.file)),
    copy.data,
  );
  console.log(
    "PASS private review from booking to seller sign-off request, invalid file rejection, metadata removed, no files in email",
  );
  await handleResend(signed("email.bounced", delivery));
  assert.equal((await load()).contactApproved, false);
  assert.deepEqual(unexpected, []);
  console.log(
    "PASS retry key preservation, 23-hour cutoff and hard-bounce revocation",
  );
  await db.close();
}
test().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
