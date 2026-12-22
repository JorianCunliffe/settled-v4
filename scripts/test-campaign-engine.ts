// Run with tsx. Local memory and mocked transports only.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  mutate,
  view,
  tick,
  communicate,
  type Actor,
} from "../src/lib/campaigns/engine";
import {
  emptyBook,
  money,
  metrics,
  dates,
  attention,
} from "../src/lib/campaigns/model";
import { fields, extract, prompt } from "../src/lib/campaigns/extract";
import {
  monthlyEarnings,
  prices,
  reference,
  review,
} from "../src/lib/campaigns/performance";
import { pinDatabaseTls } from "../src/lib/seller-journey-db";
import { journeyStates } from "../src/lib/seller-journey";
import { hash, transaction } from "../src/lib/integrations/state";
import {
  inbound,
  schedule,
  dispatch,
  portal,
} from "../src/lib/campaigns/server";

import {
  settlement,
  retained,
  sumMoney,
  upgradeDemoSales,
} from "../src/lib/campaigns/commission";

async function test() {
  assert.equal(money(4012.5), "$4,012.50");
  assert.equal(money(194500), "$194,500");
  const amounts = [1605000, 1065000, 1870000, 1330000, 1910000].map((price) =>
    settlement(price, false, true),
  );
  assert.equal(sumMoney(amounts.map((s) => s.commission.total)), 194500);
  assert.equal(sumMoney(amounts.map((s) => s.fee)), 68075);
  assert.equal(sumMoney(amounts.map((s) => s.benefit)), 19450);
  assert.equal(sumMoney(amounts.map((s) => s.commission.agent)), 126425);
  assert.deepEqual(settlement(1000000, true, true, 999), {
    fee: 10000,
    benefit: 2500,
    rate: 25,
    commission: { percent: 1, total: 10000, agent: 0, unallocated: 0 },
  });
  assert.equal(settlement(1000000, false, true, 275).commission.total, 27500);
  for (const bp of [0, 2.1, 10001])
    assert.throws(() => settlement(1000000, false, true, bp));
  for (const direct of [true, false])
    for (const verified of [true, false])
      for (const price of [999999, 999994, 1400015, 1605000, 2384321]) {
        const x = settlement(price, direct, verified);
        const net = retained({ ...x, price, date: "", source: "", saving: 0 });
        assert.equal(
          sumMoney([
            net,
            x.benefit,
            x.commission.agent,
            x.commission.unallocated,
          ]),
          x.commission.total,
        );
        assert.equal(x.benefit > 0, verified);
      }
  console.log(
    "PASS commission allocation, direct rate, custom rates, rounding and unallocated shares",
  );
  const url = "postgres://test.invalid/db?sslmode=require&test=1";
  assert.equal(pinDatabaseTls(url), url.replace("require", "verify-full"));
  assert.equal(
    pinDatabaseTls(url + "&uselibpqcompat=true"),
    url + "&uselibpqcompat=true",
  );
  assert.equal(
    pinDatabaseTls("postgres://test.invalid/db"),
    "postgres://test.invalid/db",
  );
  for (const key of ["DATABASE_URL", "POSTGRES_URL", "POSTGRES_PRISMA_URL"])
    assert(!process.env[key], "Use a clean test environment");
  const b = emptyBook();
  const actor = (role: Actor["role"], id = role as string): Actor => ({
    role,
    id,
    demo: false,
    scope: id,
  });
  const write = (
    role: Actor["role"],
    kind: string,
    data: Record<string, unknown>,
  ) =>
    mutate(
      b,
      actor(role),
      { version: String(b.version), kind, ...data },
      false,
      "example.invalid",
    );
  write("admin", "group", { name: "Test group", rate: 5 });
  write("admin", "agent", {
    name: "Agent",
    agency: "Demo",
    email: "agent@example.invalid",
    phone: "000",
    userId: "agent",
    suburb: "Test",
    specialty: "Test",
  });
  const org = b.groups[0].id;
  write("seller", "start", {
    agent: b.agents[0].id,
    org,
    member: "M1",
    name: "Sale name",
    email: "seller@example.invalid",
    address: "Test Place",
    description: "Test",
    target: 1000,
  });
  const s = b.sales[0],
    id = s.id;
  const owner = actor("owner", org);
  assert.equal(view(b, owner, false, false).summary.members, 0);
  write("coordinator", "verify", { id, reports: 2 });
  const summary = view(b, owner, false, false);
  assert.equal(summary.summary.members, 1);
  assert.equal(summary.sales.length, 0);
  assert.equal(summary.agents.length, 0);
  assert.doesNotMatch(
    JSON.stringify(summary),
    /Test Place|Sale name|@example|M1/,
  );
  assert.equal(
    view(b, actor("owner", "other"), false, false).summary.starts,
    0,
  );
  for (const role of ["seller", "agent"] as const) {
    assert.equal(view(b, actor(role), false, false).sales.length, 1);
    assert.equal(view(b, actor(role, "another"), false, false).sales.length, 0);
    assert.throws(
      () =>
        mutate(
          structuredClone(b),
          actor(role, "another"),
          { id, kind: "mail", version: String(b.version) },
          false,
          "test",
        ),
      /unavailable/,
    );
  }
  assert.throws(
    () =>
      mutate(
        structuredClone(b),
        owner,
        { id, kind: "task", version: String(b.version) },
        false,
        "test",
      ),
    /unavailable/,
  );
  assert.throws(
    () =>
      mutate(
        structuredClone(b),
        actor("agent"),
        { id, kind: "move", to: "agent_matching", version: String(b.version) },
        false,
        "test",
      ),
    /assigned role/,
  );
  assert.throws(
    () =>
      mutate(
        structuredClone(b),
        actor("seller"),
        { id, kind: "mail", version: "0" },
        false,
        "test",
      ),
    /changed/,
  );
  const agentId = b.agents[0].id;
  write("admin", "review", { agentId, text: "Private review" });
  write("agent", "review", { agentId, text: "Private reply" });
  assert.equal(view(b, actor("coordinator"), false, false).reviews.length, 2);
  assert.equal(view(b, actor("agent"), false, false).reviews.length, 2);
  assert.equal(
    s.history.some((e) => e.action.includes("Private")),
    false,
  );
  for (const user of [actor("seller"), owner, actor("agent", "another")]) {
    const dto = view(b, user, false, false);
    assert.equal(dto.reviews.length, 0);
    assert.doesNotMatch(JSON.stringify(dto), /Private review|Private reply/);
    assert.throws(
      () =>
        mutate(
          structuredClone(b),
          user,
          {
            kind: "review",
            agentId,
            text: "Hidden",
            version: String(b.version),
          },
          false,
          "test",
        ),
      /feedback/,
    );
  }
  const closed = structuredClone(s);
  closed.sold = {
    price: 1100,
    benefit: 22.2,
    rate: 5,
    fee: 444,
    saving: 75,
    date: "2026-11-26",
  };
  closed.journey.timeline = [
    {
      to: "prep_in_progress",
      from: "agent_appointed",
      actor: "agent",
      at: "2026-11-20T15:00:00Z",
      note: "",
    },
    {
      from: "prep_in_progress",
      to: "ready_for_listing",
      actor: "agent",
      at: "2026-11-29T15:00:00Z",
      note: "",
    },
    {
      from: "under_offer",
      to: "settled",
      actor: "coordinator",
      at: "2026-11-30T15:00:00Z",
      note: "",
    },
  ];
  const example = structuredClone(closed);
  upgradeDemoSales([example]);
  assert.equal(example.sold?.commission?.total, 27.5);
  Object.assign(example.sold!, settlement(1100, false, true, 300));
  upgradeDemoSales([example]);
  assert.equal(example.sold?.commission?.total, 33);
  assert.equal(closed.sold.fee, 444);
  // Test role boundaries using real account IDs, without the demo switcher.
  {
    const portfolio = structuredClone(b);
    const sale = portfolio.sales[0];
    const act = (
      a: Actor,
      kind: string,
      fields: Record<string, unknown> = {},
    ) =>
      mutate(
        portfolio,
        a,
        { id, kind, version: String(portfolio.version), ...fields },
        false,
        "test",
      );
    const reviewAs = (a: Actor) => view(portfolio, a, false, false);
    const seller = actor("seller");
    const stage = sale.journey.currentState;
    const note = "Private settlement question";
    const fields = { stage, stars: 4, comment: "Clear communication." };
    for (const a of [
      actor("agent"),
      actor("coordinator"),
      actor("admin"),
      owner,
      actor("seller", "other"),
    ]) {
      assert.throws(() => act(a, "rating", fields));
      assert.throws(() => act(a, "privateNote", { stage, text: note }));
    }
    for (const stars of [0, 6, -1, 1.5, "", "NaN", true])
      assert.throws(() => act(seller, "rating", { ...fields, stars }));
    assert.throws(() => act(seller, "rating", { ...fields, stage: "settled" }));
    act(seller, "privateNote", { stage, text: note });
    assert.equal(reviewAs(seller).sellerFeedback[id].notes.length, 1);
    assert.equal(
      reviewAs(actor("admin")).sellerFeedback[id].notes[0].text,
      note,
    );
    for (const a of [
      actor("agent"),
      owner,
      actor("coordinator"),
      actor("seller", "other"),
    ])
      assert(!JSON.stringify(reviewAs(a)).includes(note));
    assert(!JSON.stringify(sale).includes(note));
    act(seller, "rating", fields);
    assert.equal(reviewAs(seller).publicRatings.length, 0);
    sale.journey.appointedAgentId = sale.agent;
    act(seller, "rating", { ...fields, stars: "5" });
    assert.deepEqual(reviewAs(actor("seller", "other")).publicRatings, [
      { ...fields, agentId: sale.agent, stars: 5 },
    ]);
    assert.equal(reviewAs(actor("agent")).publicRatings.length, 1);
    assert.equal(reviewAs(actor("agent", "other")).publicRatings.length, 0);
    assert.equal(reviewAs(owner).publicRatings.length, 0);
    sale.journey.currentState = "settled";
    sale.journey.timeline.push({
      ...closed.journey.timeline[2],
      at: new Date().toISOString(),
    });
    sale.sold = structuredClone(closed.sold);
    assert.throws(
      () => act(seller, "task", { title: "all" }),
      /public comment/,
    );
    act(seller, "task", { title: "Confirm receipt of settlement funds" });
    assert.throws(
      () =>
        act(seller, "task", { title: "Hand over keys and property access" }),
      /public comment/,
    );
    assert.throws(() =>
      act(seller, "rating", { stage: "settled", stars: 5, comment: "   " }),
    );
    assert.equal(sale.sold.closed, undefined);
    act(seller, "rating", { ...fields, stage: "settled" });
    act(seller, "task", { title: "all" });
    assert(sale.sold.closed);
    assert.equal(reviewAs(actor("agent")).publicRatings.length, 2);
    assert(!JSON.stringify(reviewAs(actor("agent"))).includes(note));
    console.log(
      "PASS seller-only ratings, stage validation, private notes, public projection, final handover and edits",
    );
  }
  const aReview = review([closed, s], "2026-12-01T00:00:00Z", "target");
  assert.equal(aReview.prep.mean, 216);
  assert.equal(aReview.prep.target, 168);
  assert.equal(aReview.results.change?.percent, "+10.0%");
  assert.equal(aReview.results.count, 1);
  assert.equal(prices([closed], "guide").count, 0);
  closed.journey.currentState = "ready_for_listing";
  communicate(
    closed,
    "2026-11-29T15:00:00Z",
    "agent",
    "Listing",
    "Price guide: $1,250",
    false,
  );
  assert.equal(prices([closed], "guide").change?.percent, "−12.0%");
  communicate(
    closed,
    "2026-11-29T16:00:00Z",
    "agent",
    "Listing",
    "Price guide: $1,250 to $1,400",
    false,
  );
  assert.equal(reference(closed, "guide"), null);
  assert.deepEqual(
    monthlyEarnings([closed, s, { ...closed, verified: false }]),
    [{ month: "2026-12", count: 1, benefit: 22.2 }],
  );
  console.log(
    "PASS feedback access, monthly settlement attribution, target and guide deltas, timing baselines",
  );
  for (const stage of journeyStates) {
    for (const role of ["seller", "agent"] as const) {
      const key = fields[stage][0];
      assert(prompt(stage, role).includes(key));
      assert(prompt(stage, role).includes(role));
      assert.deepEqual(extract(stage, key + ": Sample\nNext: confirm"), {
        summary: key + ": Sample",
        fields: { [key]: "Sample" },
        next: "confirm",
        source: "Rules",
      });
    }
  }
  console.log(
    "PASS real-account scope, membership, stale edits, 8 prompts × 2 directions",
  );
  const now = new Date().toISOString();
  s.journey.currentState = "live_on_portals";
  s.journey.timeline.push({
    actor: "coordinator",
    from: "ready_for_listing",
    to: "live_on_portals",
    at: dates(now, -180),
    note: "Launch",
  });
  s.nextCheck = dates(now, -180);
  tick(s, s.nextCheck, false);
  tick(s, dates(now, -180), false);
  assert.equal(s.mail.length, 1);
  assert(attention(s, dates(now, -120)).includes("Campaign reply overdue"));
  tick(s, now, false);
  tick(s, now, false);
  assert.equal(s.mail.length, 4);
  s.opens.push({ at: dates(now, -26) });
  assert(attention(s, now).includes("Open home update overdue"));
  communicate(
    s,
    now,
    "seller",
    "Re",
    "Parties: 20\nOffers: 5\nFeedback: Test",
    false,
  );
  assert(!s.opens[0].reported);
  communicate(
    s,
    now,
    "agent",
    "Re",
    "Parties: 9\nOffers: 2\nFeedback: Attended",
    false,
  );
  assert.equal(s.opens[0].parties, 9);
  assert.equal(s.offers.length, 0);
  assert.equal(s.journey.currentState, "live_on_portals");
  for (const [channel, views] of [
    ["Domain", 120],
    ["Domain", 150],
    ["Settled", 100],
  ]) {
    write("agent", "stats", {
      id,
      channel,
      views,
      clicks: 5,
      saves: 3,
      enquiries: 2,
      bookings: 1,
      floorplans: 1,
    });
  }
  assert.equal(metrics(s).views, 250);
  console.log(
    "PASS scheduled checks, overdue detection, inspection email and portal deduplication",
  );
  const secret = randomUUID();
  Object.assign(process.env, {
    CAMPAIGN_MAIL_URL: "https://mail.invalid",
    CAMPAIGN_MAIL_TOKEN: secret,
    CAMPAIGN_INBOUND_SECRET: secret,
    CAMPAIGN_MAIL_DOMAIN: "example.invalid",
    CRON_SECRET: secret,
    CAMPAIGN_AI_URL: "https://ai.invalid",
    CAMPAIGN_AI_TOKEN: secret,
  });
  const sent: any[] = [];
  let retry = true;
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(String(init?.body));
    if (url === "https://ai.invalid") {
      assert.match(body.instructions, /live on portals/);
      return Response.json({
        summary: "Test extraction",
        next: "Follow up",
        fields: { Views: "120", Offer: "fabricated" },
      });
    }
    assert.equal(url, "https://mail.invalid");
    if (retry) {
      retry = false;
      return new Response(null, { status: 503 });
    }
    sent.push(body);
    return Response.json({ ok: true });
  };
  s.mail = [];
  const key = hash("campaigns:managed:v1");
  await transaction(key, (w) => {
    w.campaigns = b;
  });
  const request = (body: unknown, token = secret) =>
    new Request("https://test.invalid", {
      method: "POST",
      headers: {
        authorization: "Bearer " + token,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
  const envelope = {
    authenticated: true,
    from: s.contact,
    to: s.aliases.agent,
    subject: "Question",
    text: "Views: 120",
    messageId: "1",
  };
  await assert.rejects(() => inbound(request(envelope, "")), /Access denied/);
  await assert.rejects(() => inbound(request(envelope)), /Unknown mailbox/);
  await transaction(key, (w) => {
    w.campaigns!.sales[0].contactApproved = true;
  });
  await assert.rejects(
    () => inbound(request({ ...envelope, from: "unknown@example.invalid" })),
    /Sender mismatch/,
  );
  await assert.rejects(
    () => inbound(request({ ...envelope, authenticated: false })),
    /verified/,
  );
  assert.deepEqual(await inbound(request(envelope)), { received: true });
  const read = () =>
    transaction(key, (w) => structuredClone(w.campaigns!.sales[0]));
  assert.equal((await read()).mail[0].delivery, "Retry");
  await dispatch(4);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].replyTo, s.aliases.seller);
  assert.equal(sent[0].to, b.agents[0].email);
  assert.deepEqual(await inbound(request(envelope)), { duplicate: true });
  assert.equal(sent.length, 1);
  await inbound(
    request({
      ...envelope,
      messageId: "2",
      from: b.agents[0].email,
      to: s.aliases.seller,
    }),
  );
  assert.equal(sent[1].to, s.contact);
  assert.equal(sent[1].replyTo, s.aliases.agent);
  for (const m of (await read()).mail) {
    assert.equal(m.facts.source, "AI");
    assert.deepEqual(m.facts.fields, { Views: "120" });
    assert.equal(m.delivery, "Relayed");
  }
  await transaction(key, (w) => {
    w.campaigns!.sales[0].nextCheck = dates(now, -1);
  });
  await assert.rejects(() => schedule(request({}, "")), /Access denied/);
  await schedule(request({}));
  await schedule(request({}));
  assert.equal(sent.length, 5);
  assert.equal(
    sent.filter((m) => m.subject === "Campaign performance check").length,
    1,
  );
  process.env.CAMPAIGN_METRICS_SECRET = secret;
  const sample = {
    id,
    channel: "Agency website",
    views: 777,
    clicks: 20,
    saves: 3,
    bookings: 2,
    enquiries: 10,
    floorplans: 12,
    observed: now,
    feedId: "listing-1",
  };
  await assert.rejects(() => portal(request(sample, "")), /Access denied/);
  assert.deepEqual(await portal(request(sample)), { received: true });
  assert.deepEqual(await portal(request(sample)), { duplicate: true });
  await assert.rejects(
    () =>
      portal(request({ ...sample, observed: dates(now, -1), feedId: "older" })),
    /newer/,
  );
  assert.equal(metrics(await read()).views, 1027);
  console.log(
    "PASS signed metrics feed, chronological updates and deduplication",
  );
  console.log(
    "PASS stubbed two-way relay, sender validation, duplicate suppression, retry, extraction validation and scheduled summary",
  );
}
test().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
