// No network. The actual transaction, ingestion, queue and transport run
// against an empty, ephemeral PostgreSQL instance and a fake mail gateway.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { signed } from "../gateway/mail.mjs";
import { emptyBook, type Party } from "../src/lib/campaigns/model";
import { bridgeExample } from "../src/lib/campaigns/example";
import { mutate, view, remind } from "../src/lib/campaigns/engine";
import { campaignTx, LIVE, readUploads } from "../src/lib/campaigns/storage";
import { delivery, dispatch, inbound } from "../src/lib/campaigns/transport";
import { active } from "../src/lib/campaigns/identity";
import { managedPortalResponse } from "../src/lib/campaigns/portal";
import { createSessionToken, sessionCookieName } from "../src/lib/session";
import { NextRequest } from "next/server";
import { transaction } from "../src/lib/integrations/state";

async function test() {
  const db = new PGlite();
  await db.waitReady;
  const query = db.query.bind(db);
  // Single connection, serial access as with SELECT FOR UPDATE.
  let mutex = Promise.resolve();
  globalThis.sellerJourneyPool = {
    query,
    async connect() {
      const prev = mutex;
      let release!: () => void;
      mutex = new Promise((r) => (release = r));
      await prev;
      return { query, release };
    },
  } as any;
  const domain = "mail.example.invalid",
    secret = randomUUID(),
    url = "https://relay.example.invalid/relay";
  Object.assign(process.env, {
    DATABASE_URL: "postgres://invalid.invalid/test",
    AUTH_SECRET: randomUUID(),
    CAMPAIGN_INBOUND_SECRET: secret,
    CAMPAIGN_MAIL_TOKEN: randomUUID(),
    CAMPAIGN_MAIL_URL: url,
    CAMPAIGN_MAIL_DOMAIN: domain,
    CRON_SECRET: randomUUID(),
    VERCEL_ENV: "development",
    CAMPAIGN_BRIDGE_MODE: "auto",
    CAMPAIGN_AI_TOKEN: randomUUID(),
    CAMPAIGN_AI_URL: "https://ai.example.invalid",
  });
  const out: any[] = [];
  globalThis.fetch = async (target, options) => {
    if (String(target) === process.env.CAMPAIGN_AI_URL) throw Error("offline");
    assert.equal(target, url);
    const payload = JSON.parse(options?.body as string);
    const headers = new Headers(options?.headers);
    assert.equal(headers.get("idempotency-key"), payload.messageId);
    assert.equal(
      headers.get("authorization"),
      "Bearer " + process.env.CAMPAIGN_MAIL_TOKEN,
    );
    out.push(payload);
    return Response.json({
      messageId: "<reply-" + out.length + "@example.invalid>",
      providerId: "mail-" + out.length,
    });
  };
  const original = emptyBook();
  const id = bridgeExample(original);
  const sale = original.sales[0];
  delete sale.bridgeExample;
  sale.last = "2023-01-01T00:00:00.000Z";
  process.env.CAMPAIGN_AUTO_SALES = id;
  const actor = (role: Party) => ({
    role,
    demo: false,
    id: role === "agent" ? original.agents[0].userId : sale.sellerId,
    scope: "",
  });
  const act = (role: Party, kind: string, extra = {}) =>
    campaignTx(LIVE, (w) =>
      mutate(
        w.campaigns!,
        actor(role),
        { id, version: String(w.campaigns!.version), kind, ...extra },
        true,
        domain,
      ),
    );
  await transaction(LIVE, (w) => {
    w.campaigns = original;
  });
  const load = () =>
    campaignTx(LIVE, (w) => structuredClone(w.campaigns!.sales[0]));
  await load();
  assert.equal(
    (await query("SELECT * FROM campaign_sale_records")).rows.length,
    1,
  );
  const route = (args: object, sign = secret) =>
    new Request(url, signed(args, sign));
  for (const role of ["agent", "seller"] as const) {
    await act(role, "requestVerification");
    await dispatch(4);
    const v = out.at(-1);
    assert.equal(
      v.to,
      role === "agent" ? original.agents[0].email : sale.contact,
    );
    const code = v.text.match(/\d{6}/)[0];
    assert(
      (await act(role, "verifyInbox", { code: "00000X" }))?.verificationError,
    );
    assert.equal((await load()).relayAuth![role]?.tries, 1);
    await act(role, "verifyInbox", { code });
    if (role === "agent") assert(!(await load()).contactApproved);
  }
  await Promise.all([dispatch(4), dispatch(4)]);
  assert.equal(out.length, 4);
  const s = await load();
  await campaignTx(LIVE, (w) => {
    assert(active(w.campaigns!, s));
    const dto = JSON.stringify(view(w.campaigns!, actor("seller"), true, true));
    for (const v of [
      "relayAuth",
      "binding",
      "providerId",
      "nonce",
      original.agents[0].email,
    ])
      assert(!dto.includes(v));
  });
  console.log(
    "PASS migration, two verification codes, private metadata, concurrent workers",
  );
  // A stale /sell tab should read the campaign and cannot post to the old
  // journey, feedback or public document paths, even when forwarding is paused.
  const portal = async (role: Party, account: string) => {
    const jwt = await createSessionToken({
      id: account,
      role,
      name: "Test",
      phone: "",
      organisationId: null,
      organisationName: null,
      entitlement: "subscribed",
    });
    return new NextRequest(
      "https://settled.example.invalid/api/seller-journey",
      {
        headers: { Cookie: sessionCookieName + "=" + jwt },
      },
    );
  };
  const sellerRequest = await portal("seller", sale.sellerId);
  const agentRequest = await portal("agent", actor("agent").id);
  const outsider = await portal("seller", randomUUID());
  const read = await managedPortalResponse(sellerRequest, undefined, true);
  assert.equal(read?.status, 200);
  const snapshot = await read!.json();
  assert.deepEqual(snapshot.journey, s.journey);
  assert(!("mail" in snapshot));
  assert.equal(
    (await managedPortalResponse(agentRequest, id, true))?.status,
    200,
  );
  assert.equal((await managedPortalResponse(outsider, id, true))?.status, 404);
  assert.equal(
    await managedPortalResponse(outsider, undefined, true),
    undefined,
  );
  assert.equal((await managedPortalResponse(sellerRequest, id))?.status, 409);
  assert.equal((await managedPortalResponse(agentRequest))?.status, 409);
  process.env.CAMPAIGN_OWNERS = JSON.stringify({ [sale.sellerId]: "partner" });
  assert.equal(
    (await managedPortalResponse(sellerRequest, id, true))?.status,
    404,
  );
  delete process.env.CAMPAIGN_OWNERS;
  console.log(
    "PASS canonical sale read, stale portal edits blocked, partner and outsider denied",
  );
  const pack = {
    eventId: "evt1",
    from: original.agents[0].email,
    to: s.aliases.seller,
    authenticated: true,
    messageId: "<offer@example.invalid>",
    subject: "Photographer options",
    text: "Please choose a photographer.\nA. Northlight Studio\nB. Coast Photography",
  };
  await assert.rejects(inbound(route(pack, "wrong")), /signature/);
  await assert.rejects(
    inbound(route({ ...pack, from: "other@example.invalid" })),
    /mismatch/,
  );
  await assert.rejects(inbound(route({ ...pack, automatic: true })), /receipt/);
  await inbound(route(pack));
  assert.equal(out.length, 5);
  assert.equal(out[4].to, sale.contact);
  assert.equal(out[4].replyTo, s.aliases.agent);
  const d = { eventId: "del1", providerId: "mail-5", status: "delivered" };
  await delivery(route(d));
  await delivery(route({ ...d, eventId: "late", status: "delayed" }));
  assert.equal((await load()).mail.at(-1)?.delivery, "Delivered");
  await campaignTx(LIVE, (w) => {
    const b = w.campaigns!;
    const t = b.sales[0];
    const later = new Date(Date.now() + 3 * 864e5).toISOString();
    remind(b, t, later);
    remind(b, t, later);
    assert.equal(t.mail.filter((m) => m.transport?.reminder).length, 1);
  });
  const choice = {
    ...pack,
    eventId: "evt2",
    from: sale.contact,
    to: s.aliases.agent,
    text: "Let’s go with A.\n\nOn Monday, Agent wrote:\n> I prefer B",
    messageId: "<decision@example.invalid>",
    inReplyTo: "<reply-5@example.invalid>",
  };
  await Promise.all([inbound(route(choice)), inbound(route(choice))]);
  assert.equal((await load()).bridge?.photo?.selected, "A");
  assert.equal(out.length, 6);
  assert.equal(out[5].to, pack.from);
  assert.equal(out[5].from, s.aliases.seller);
  assert.equal(out[5].inReplyTo, pack.messageId);
  assert.equal((await load()).mail.at(-2)?.delivery, "Cancelled");
  assert.equal((await load()).mail.at(-1)?.facts.source, "Rules");
  console.log(
    "PASS signed ingress, sender check, loop suppression, reminders, idempotency, reply IDs, AI outage",
  );
  const png =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const file = { name: "image.png", type: "image/png", data: png };
  assert.throws(() => readUploads([{ ...file, type: "application/pdf" }]));
  assert.equal(readUploads([{ ...file, inline: true }])[0].file.inline, true);
  assert.equal(readUploads([file])[0].file.inline, undefined);
  await inbound(
    route({
      ...pack,
      eventId: "evt3",
      messageId: "<file@example.invalid>",
      text: "Here is a sample photo",
      files: [file],
    }),
  );
  assert.equal(out.at(-1).files[0].data, png);
  await campaignTx(LIVE, async (w, files) => {
    const s = w.campaigns!.sales[0],
      f = s.mail.at(-1)!.files![0];
    assert.equal(await files.get(s, f), png);
    await assert.rejects(files.get({ ...s, id: randomUUID() }, f));
  });
  await delivery(
    route({ eventId: "failure", providerId: "mail-7", status: "bounced" }),
  );
  assert.equal((await load()).contactApproved, false);
  await assert.rejects(inbound(route(pack)), /Inactive/);
  assert.equal((await managedPortalResponse(sellerRequest))?.status, 409);
  console.log(
    "PASS private files, cross-sale denial, bounce and route revocation",
  );
  await db.close();
}
test().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
