import { Pool } from "pg";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { transact, secret, hash } from "../src/lib/buying/core";
import { handle } from "../src/lib/buying/service";
import { upsertUserByPhone, buildSessionUser } from "../src/lib/users-db";
import { createSessionToken } from "../src/lib/session";
import { verifySessionToken } from "../src/lib/server-session";
import { net } from "../src/lib/buying/members";
import { randomUUID } from "node:crypto";
const url = new URL(process.env.DATABASE_URL!);
assert.equal(url.hostname, "127.0.0.1");
assert.equal(url.pathname, "/settled_test");
const db = new Pool({ connectionString: url.href });
const rows = async (sql: string, ...args: unknown[]) =>
  (await db.query(sql, args)).rows;
const at = (day: number) => new Date(Date.now() + day * 86400000).toISOString(),
  until = at(31);
const host = "north",
  pool = "clean",
  area = "4870",
  category = "maintenance",
  spec = "Outdoor service",
  evidence = "fixture";
const agreement = {
  approval: evidence,
  categories: [category],
  brand: "Test",
  from: at(-1),
  until,
  areas: [area],
  owner: "support",
  audience: "test",
  copy: "Member invitation",
  limit: 0,
  stop: "pause",
  providerReview: evidence,
};
const user = async (i: number) =>
  buildSessionUser(
    await upsertUserByPhone({ phone: "+614" + String(i).padStart(8, "0") }),
  );
async function test() {
  for (const file of readdirSync("db/buying").sort())
    await db.query(readFileSync("db/buying/" + file, "utf8"));
  const people = await Promise.all(
    Array.from({ length: 26 }, (_, i) => user(i)),
  );
  const call = async (
    i: number,
    op: string,
    b: unknown = {},
    key: string = randomUUID(),
  ): Promise<any> => transact(i < 0 ? null : people[i], op, b, key, handle);
  const staff = (path: string, b: unknown) => call(0, "POST " + path, b);
  const grants = async (i: number, role: string, scope: string) => {
    await rows(
      "insert into buying.grants select id,$1,$2,$3 from buying.accounts where kind='phone' and legacy=$4 on conflict do nothing",
      role,
      scope,
      until,
      people[i].id,
    );
  };
  await grants(0, "coordinator", pool);
  const codes: Record<string, string> = {};
  for (const h of [host, "south"]) {
    await grants(0, "operator", h);
    await staff("hosts", {
      host: h,
      name: h,
      agreement,
      reason: "test",
      state: "active",
      revision: 0,
    });
  }
  await staff("pools", {
    id: pool,
    category,
    spec,
    area,
    from: at(2),
    to: at(25),
    terms: "Pay supplier after service",
    hosts: [host, "south"],
    reason: "same spec",
  });
  for (const h of [host, "south"]) {
    codes[h] = secret();
    await staff("placements", {
      host: h,
      pool,
      code: codes[h],
      channel: "portal",
      until,
    });
  }
  const preview = await call(-1, "GET preview/" + codes[host]);
  assert.equal(preview.spec, spec);
  assert.ok(!preview.agreement);
  const issue = async (h = host) => {
    const proof = secret();
    await staff("proofs", { host: h, code: proof, until });
    return proof;
  };
  const claim = async (i: number, h = host, proof?: string, join?: string) =>
    call(i, "POST claims", {
      code: codes[h],
      proof: proof || (await issue(h)),
      join,
    });
  const proof = await issue();
  const attempt = await Promise.allSettled([
    claim(1, host, proof),
    claim(2, host, proof),
  ]);
  assert.equal(attempt.filter((x) => x.status === "fulfilled").length, 1);
  const winner = attempt[0].status === "fulfilled" ? 1 : 2;
  await claim(winner, host, proof);
  await claim(3 - winner);
  for (let i = 3; i <= 21; i++) await claim(i);
  await claim(1, "south");
  await claim(2, "south");
  const join = secret();
  await call(1, "POST household", { host, code: join });
  await claim(22, host, undefined, join);
  assert.equal((await rows("select * from buying.activations")).length, 21);
  await call(1, "PUT preferences", {
    purpose: "deals",
    allowed: false,
    version: "v1",
  });
  const quote = {
    price: 100000000,
    rate: 250,
    marketing: 0,
    withdrawal: 0,
    other: 0,
    inclusions: "Test",
    basis: "percent" as const,
  };
  assert.equal(net({ ...quote, rate: 200 }) - net(quote), 500000);
  assert.equal(net({ ...quote, price: 98000000, rate: 100 }), 97020000);
  await call(1, "POST comparisons", {
    quotes: [quote, { ...quote, rate: 200 }],
  });
  assert.equal((await call(22, "GET me")).comparisons.length, 0);
  console.log("T02 claim race, host overlap, private T08 quote OK");
  await grants(0, "finance", pool);
  const req = {
    area,
    host,
    units: 2,
    dates: "weekdays",
    state: "interested",
    revision: 0,
  };
  for (let i = 1; i <= 10; i++)
    await call(i, "PUT requests/" + pool, {
      ...req,
      host: i <= 7 ? host : "south",
    }).catch(async (e) => {
      if (i < 8) throw e;
      await claim(i, "south");
      await call(i, "PUT requests/" + pool, { ...req, host: "south" });
    });
  for (let i = 1; i <= 2; i++)
    await call(i, "PUT requests/" + pool, {
      ...req,
      host: "south",
      revision: 1,
    });
  assert.deepEqual((await call(0, "GET pools/" + pool)).demand, {
    homes: 10,
    units: 20,
  });
  await assert.rejects(call(1, "PUT requests/" + pool, req));
  await assert.rejects(
    call(11, "PUT requests/" + pool, { ...req, area: "4000" }),
  );
  const bid = {
    supplier: "service",
    name: "Fixture supplier",
    contact: "test@example.invalid",
    checks: evidence,
    evidence,
    spec,
    area,
    includes: "service",
    excludes: "parts",
    tax: 1000,
    travel: 0,
    installation: 0,
    price: 11000,
    extra: 0,
    until: at(5),
    slots: [{ id: "last", starts: at(6), units: 2 }],
    cancel: "Cancel before service",
    honour: true,
    address: false,
  };
  const path = "pools/" + pool + "/";
  await assert.rejects(staff(path + "bids", { ...bid, extra: 500 }));
  const selected = await staff(path + "bids", bid);
  for (const price of [15000, 13500])
    await staff(path + "baseline", {
      price,
      spec,
      asOf: at(-1),
      expires: until,
      evidence,
      delivered: true,
      available: true,
      host: price === 13500 ? host : undefined,
    });
  const publish = {
    bid: selected.id,
    reason: "test",
    approval: evidence,
    allocation: "first accepted",
    terms: "Pay supplier after service",
    closes: at(1),
    revision: 0,
  };
  await staff(path + "publish", publish);
  const booking = {
    host,
    pool,
    revision: 1,
    slot: "last",
    units: 2,
    amount: 22000,
    accepted: true,
  };
  await assert.rejects(call(1, "POST orders", { ...booking, revision: 0 }));
  console.log("T03 10 homes, 20 units, stale revision rejected");
  const race = await Promise.allSettled(
    Array.from({ length: 20 }, (_, i) =>
      call(i + 1, "POST orders", booking, "last-slot"),
    ),
  );
  const won = race.findIndex((x) => x.status === "fulfilled") + 1;
  assert.ok(won, JSON.stringify(race[0]));
  assert.equal(race.filter((x) => x.status === "fulfilled").length, 1);
  const order = await call(won, "POST orders", booking, "last-slot");
  await assert.rejects(
    call(won, "POST orders", { ...booking, units: 1 }, "last-slot"),
  );
  assert.equal(
    (await rows("select * from buying.outbox where purpose='confirmation'"))
      .length,
    1,
  );
  assert.equal(
    (await rows("select * from buying.outbox where purpose='supplier'")).length,
    1,
  );
  assert.equal((await call(22, "GET me")).orders.length, 0);
  console.log("T04 one winner and confirmation", order.id);
  const event = (kind: string, units = 2, event = kind) =>
    staff("orders/" + order.id + "/events", {
      event,
      kind,
      proof: kind,
      occurred: at(0),
      units,
      amount: units * 11000,
    });
  const total = async () => (await call(won, "GET me")).savings;
  await event("payment");
  assert.equal(await total(), 0);
  await event("completion");
  assert.equal(await total(), 5000);
  await event("refund", 1);
  await event("refund", 1);
  await event("refund", 1, "duplicate");
  assert.equal(await total(), 2500);
  await event("bounce");
  await event("bounce");
  assert.equal(
    (await rows("select * from buying.cases where kind='bounce'")).length,
    1,
  );
  console.log("T05 ledger 0 → 5000 → 2500 cents, one bounce task");
  if (process.env.BUYING_BROWSER) {
    const { journey } = await import("./buying-browser");
    assert.equal(people[25].id, "returning-seller");
    const nextBid = await staff(path + "bids", {
      ...bid,
      slots: Array.from({ length: 5 }, (_, i) => ({
        id: "next-" + i,
        starts: at(8 + i),
        units: 1,
      })),
    });
    await staff(path + "publish", { ...publish, bid: nextBid.id, revision: 1 });
    await journey(
      codes,
      await Promise.all([issue(), issue(), issue()]),
      staff,
      people,
      rows,
    );
  }
  await grants(0, "issuer", "apple");
  await grants(0, "issuer", "google");
  const passOps = async (provider: string) => {
    const { id } = await call(1, "POST passes", { provider, host });
    const issued = {
      id,
      revision: 1,
      state: "issued",
      link: "https://issuer.invalid/token",
      expires: at(0.005),
    };
    await staff("issuer", issued);
    await staff("issuer", { id, revision: 1, state: "saved" });
    await call(1, "POST open/" + id);
    await assert.rejects(call(22, "POST open/" + id));
    await call(1, "POST passes", { provider, host, replace: true });
    await assert.rejects(call(1, "POST open/" + id));
  };
  await passOps("apple");
  await passOps("google");
  console.log("T06 synthetic pass lifecycle and replacement");
  const trial = "trial";
  const assignment = {
    host,
    pool,
    until,
    trial,
    code: secret(),
    channel: "email",
    subject: "synthetic",
    protocol: "same timing",
    experiment: "benefit",
  };
  await staff("placements", assignment);
  await assert.rejects(staff("placements", { ...assignment, code: secret() }));
  await call(24, "GET me");
  await grants(24, "viewer", host);
  assert.deepEqual(await call(24, "GET trial-reports/" + trial), {
    suppressed: true,
  });
  await assert.rejects(call(1, "GET trial-reports/" + trial));
  await grants(0, "analyst", host);
  await grants(0, "export", host);
  const report = await call(0, "GET trial-reports/" + trial);
  assert.equal(report.tracker[0].assigned, 1);
  assert.equal(report.tracker[0].comparison30, 0);
  const facts = Array.from({ length: 500 }, (_, i) => ({
    assigned: new Date(at(-40)),
    activated: i < 40 ? new Date(at(-35)) : null,
    events: [{ kind: i < 12 ? "order" : "visit", at: at(-33) }],
    delivery: "unknown",
    receipts: 0,
    property: 0,
    costs: 0,
    turnover: 0,
    savings: 0,
    evidence: [],
    minutes: 0,
  }));
  const { summary } = await import("../src/lib/buying/reports");
  assert.equal(summary(facts).return30, 0.3);
  assert.equal(summary(facts).perThousand, 80);
  assert.equal(summary(facts).comparison30, 0);
  assert.equal(summary([]).return30, null);
  assert.equal(
    summary(
      facts.slice(0, 50).map((x) => ({
        ...x,
        activated: new Date(),
        receipts: 1000,
        costs: 600,
      })),
    ).buying.contributionPerHome,
    400,
  );
  const uid = (await call(1, "GET me")).requests[0].actor;
  await rows(
    "insert into buying.outbox(actor,purpose,source) values($1,'deals','test')",
    uid,
  );
  await call(1, "PUT preferences", {
    purpose: "deals",
    version: "v1",
    allowed: false,
  });
  assert.equal(
    (await rows("select status from buying.outbox where source='test'"))[0]
      .status,
    "suppressed",
  );
  console.log(
    "T07/T09 suppression, assigned trial, 80 per 1000, 30% return and $4 contribution",
  );
  const { calculateTerms } = await import("../src/lib/campaigns/terms");
  const terms = {
    version: "fixture",
    effective: at(-1),
    approved: evidence,
    bp: 200,
    basis: "platform" as const,
    rounding: "cent" as const,
  };
  for (const [basis, direct, agent, benefit, net] of [
    ["gross", false, 13000, 2000, 5000],
    ["platform", false, 13000, 700, 6300],
    ["gross", true, 0, 2500, 7500],
  ] as const) {
    const r = calculateTerms(1000000, direct, true, { ...terms, basis });
    assert.deepEqual(
      [r.commission.agent, r.benefit, r.fee - r.benefit],
      [agent, benefit, net],
    );
    assert.equal(
      calculateTerms(1000000, direct, false, { ...terms, basis }).commission
        .unallocated,
      benefit,
    );
  }
  const { campaignTx, LIVE } = await import("../src/lib/campaigns/storage");
  const { emptyBook } = await import("../src/lib/campaigns/model");
  const { mutate } = await import("../src/lib/campaigns/engine");
  const { portalScope } = await import("../src/lib/campaigns/portal");
  const group = "synthetic",
    recipient = "agent",
    name = "Test agency";

  await campaignTx(LIVE, (w) => {
    const b = w.campaigns!;
    assert.equal(b.sales.length, 1);
    assert.equal(b.sales[0].sellerId, "returning-seller");
    assert.equal(b.sales[0].bridge?.photo?.step, "choice");
    b.groups.push({ id: group, name: "Test" });
    b.agents.push({
      id: recipient,
      name,
      agency: name,
      userId: "other",
      email: "agent@example.invalid",
      phone: "Test",
      suburb: "Test",
      specialty: "Test",
    });
  });
  await staff("hosts", {
    host,
    name: "Test",
    agreement: { ...agreement, group: { id: group, review: evidence } },
    revision: 1,
    state: "active",
    reason: "test",
  });
  await grants(0, "admin", "property");
  await grants(0, "recipient", recipient);
  const interests = "None",
    purpose = "Quotation follow-up";
  await assert.rejects(
    staff("recipients", {
      id: recipient,
      name,
      approval: evidence,
      until,
      interests,
      purpose,
    }),
  );
  Object.assign(process.env, {
    BUYING_INTRO: "true",
    BUYING_MANAGED: "true",
    BUYING_OUTBOUND: "true",
    BUYING_TERMS: "true",
  });
  await staff("recipients", {
    id: recipient,
    name,
    approval: evidence,
    until,
    interests,
    purpose,
  });
  const intro = {
    recipient,
    host,
    quote: (await call(1, "GET me")).comparisons[0].id,
    name: "Test",
    email: "member@example.invalid",
    purpose,
    interests,
    priorContact: false,
    appointed: false,
    authorise: true,
  };
  await assert.rejects(call(1, "POST introductions", intro));
  await call(1, "PUT preferences", {
    purpose: "property",
    allowed: true,
    version: "v1",
  });
  for (const conflict of [
    { priorContact: true },
    { appointed: true },
    { authorise: false },
  ])
    await assert.rejects(
      call(1, "POST introductions", { ...intro, ...conflict }),
      { name: "ZodError" },
    );
  console.log("GTM stop prior contacts, appointment, or absent authority");
  const pending = await call(1, "POST introductions", intro);
  await call(1, "POST withdraw", { authority: pending.id });
  await assert.rejects(
    staff("dispatch", { authority: pending.id, review: evidence }),
  );
  const authority = (await call(1, "POST introductions", intro)).id;
  const fields = await staff("dispatch", { authority, review: evidence });
  assert.equal(fields.email, intro.email);
  assert.ok(!fields.quote);
  await assert.rejects(staff("dispatch", { authority, review: evidence }));
  const input = {
    authority,
    instruction: "seller-1",
    instruct: true,
    address: "Test address",
    target: 1000000,
    description: "Test",
    member: "test",
  };
  const sale = await call(1, "POST instructions", input);
  assert.deepEqual(await call(1, "POST instructions", input), sale);
  const scope = await portalScope(people[1]);
  assert.equal(scope.managed, true);
  assert.equal(scope.journey?.id, sale.id);
  assert.equal((await portalScope(people[22])).managed, false);
  await grants(0, "finance", sale.id);
  await staff("terms", { campaign: sale.id, rule: terms, reason: "test" });
  await campaignTx(LIVE, (w) => {
    assert.equal(w.campaigns!.sales.length, 2);
    assert.equal(w.campaigns!.sales[1].relayDisabled, true);
    assert.equal(w.campaigns!.sales[1].feeRule?.basis, "platform");
  });
  await staff("reverse-terms", {
    campaign: sale.id,
    evidence,
    reason: "fixture",
  });
  console.log(
    "T08 withdrawal, one instruction, managed sale isolation, no relay, current/proposed splits and reserves",
  );
  Object.assign(process.env, {
    BUYING_CATALOGUE: "true",
    BUYING_PLAN: "true",
    BUYING_TRAVEL: "true",
    BUYING_RECORDS: "true",
  });
  await grants(0, "provider", "test");
  await grants(0, "reconcile", "test");
  const detail = {
    title: "Test",
    areas: [area],
    eligibility: "member",
    exclusions: "test",
    until,
    reference: "sku",
    contract: evidence,
    face: 10000,
    price: 9500,
  };
  await staff("catalogue", {
    id: "item",
    host,
    provider: "test",
    detail,
    remaining: 2,
  });
  const redeem = {
    item: "item",
    member: uid,
    source: "receipt",
    proof: evidence,
    paid: 9500,
    area,
    reverse: false,
  };
  assert.equal((await staff("redemption", redeem)).saving, 500);
  await staff("redemption", { ...redeem, reverse: true });
  const travel = {
    from: at(3),
    to: at(4),
    guests: 2,
    blackouts: [],
    tax: 50,
    charges: 50,
    cancel: "test",
    sharing: true,
  };
  await assert.rejects(
    staff("catalogue", {
      id: "stay",
      host,
      provider: "test",
      detail: { ...detail, title: "Free stay", travel },
      remaining: 1,
    }),
  );
  await staff("catalogue", {
    id: "stay",
    host,
    provider: "test",
    detail: { ...detail, travel },
    remaining: 1,
  });
  await staff("redemption", {
    ...redeem,
    item: "stay",
    source: "travel",
    paid: 9600,
  });
  await staff("downtime", { provider: "test", reason: "test" });
  assert.deepEqual(await call(1, "GET catalogue/" + area), []);
  assert.ok(
    (await call(1, "GET me")).cases.some(
      (x: any) => x.kind === "travel remedy",
    ),
  );
  const plan = await call(1, "POST plans", {
    host,
    kind: "purchase",
    category,
    spec,
    area,
    target: at(5),
    budget: 12000,
    alert: true,
  });
  await call(1, "POST stop-plan", { id: plan.id });
  await call(1, "POST records", {
    optIn: true,
    cost: 100,
    maintenance: "test",
    document: "private reference",
    estimate: 200,
    moving: "none",
  });
  assert.equal((await call(22, "GET me")).personal.length, 0);
  await assert.rejects(
    staff("credit", {
      id: "try",
      campaign: sale.id,
      amount: 50000,
      reverse: false,
      evidence,
    }),
  );
  // Exercise both independent approvals with a synthetic closed sale. No
  // provider, payment processor or live policy is involved.
  const campaign = sale.id;
  const credit = {
    id: "fixture-credit",
    campaign,
    amount: 50000,
    reverse: false,
    evidence,
  };
  const review = {
    campaign,
    evidence,
    authority: evidence,
    disputed: false,
    simulation: false,
  };
  await grants(22, "reviewer", campaign);
  process.env.BUYING_CREDIT = "true";
  process.env.BUYING_CREDIT_POLICY = JSON.stringify({
    approved: evidence,
    funding: evidence,
    years: 1,
    stacking: "none",
    expiry: until,
    exit: evidence,
    amount: credit.amount,
  });
  await assert.rejects(call(22, "POST settlement-review", review));
  await staff("terms", { campaign, rule: terms, reason: "fixture" });
  await campaignTx(LIVE, (w) => {
    const record = w.campaigns!.sales.find((s) => s.id === campaign)!;
    record.verified = true;
    record.sold = {
      ...calculateTerms(1000000, false, true, terms),
      price: 1000000,
      date: at(0),
      source: evidence,
      saving: 0,
      closed: at(0),
    };
  });
  await assert.rejects(
    call(22, "POST settlement-review", { ...review, disputed: true }),
  );
  await assert.rejects(staff("settlement-review", review));
  await assert.rejects(staff("credit", credit));
  await rows(
    "update buying.households set since=now()-interval '2 years' where actor=(select actor from buying.instructions where campaign=$1)",
    campaign,
  );
  await assert.rejects(staff("credit", credit));
  await assert.rejects(
    call(22, "POST settlement-review", { ...review, simulation: true }),
    { name: "ZodError" },
  );
  await call(22, "POST settlement-review", review);
  await assert.rejects(
    staff("reverse-terms", { campaign, evidence, reason: "closed" }),
    { status: 409 },
  );
  await assert.rejects(
    staff("credit", { ...credit, amount: credit.amount + 1 }),
  );
  assert.equal((await staff("credit", credit)).consumed, true);
  await assert.rejects(staff("credit", { ...credit, id: "duplicate" }));
  assert.equal(
    (await staff("credit", { ...credit, reverse: true })).reversed,
    true,
  );
  await assert.rejects(staff("credit", { ...credit, reverse: true }));
  delete process.env.BUYING_CREDIT_POLICY;
  delete process.env.BUYING_CREDIT;
  console.log(
    "G01–G04 redemption capped, reversal, travel remedy, provider pause, plan stop, records private, credit off, independent review, single consumption and reversal",
  );

  for (const [scenario, prices, expected] of [
    ["additional", [120000, 105000], 5000],
    ["equal", [100000], 0],
    ["unknown", [], 0],
    ["incompatible", [], 0],
  ] as const) {
    const key = "alt-" + scenario,
      route = "pools/" + key + "/";
    await grants(0, "coordinator", key);
    await grants(0, "finance", key);
    const variant = spec + " " + scenario;
    await staff("pools", {
      id: key,
      category,
      spec: variant,
      area,
      from: at(1),
      to: at(25),
      terms: "fixture",
      hosts: [host],
      reason: "test",
    });
    const r = await staff(route + "bids", {
      ...bid,
      spec: variant,
      price: 100000,
    });
    const compare = (price: number, spec: string, h?: string) =>
      staff(route + "baseline", {
        price,
        spec,
        asOf: at(-1),
        expires: until,
        evidence,
        delivered: true,
        available: true,
        host: h,
      });
    for (const amount of prices)
      await compare(amount, variant, amount === 120000 ? undefined : host);
    if (scenario === "incompatible")
      await assert.rejects(compare(120000, "wrong scope"));
    await staff(route + "publish", { ...publish, bid: r.id });
    const ref = await call(19, "POST orders", {
      ...booking,
      pool: key,
      units: 1,
      amount: 100000,
    });
    const job = async (kind: string) =>
      staff("orders/" + ref.id + "/events", {
        event: scenario + kind,
        kind,
        proof: scenario + kind,
        occurred: at(0),
        units: 1,
        amount: 100000,
      });
    const balance = async () =>
      Number(
        (
          await rows(
            "select coalesce(sum(amount),0) n from buying.ledger where booking=$1",
            ref.id,
          )
        )[0].n,
      );
    await job("completion");
    assert.equal(await balance(), 0);
    await job("payment");
    assert.equal(await balance(), expected);
    await job("refund");
    await job("refund");
    assert.equal(await balance(), 0);
    console.log("T05", scenario, ref.id, expected, "cents, full refund 0");
  }

  if (process.env.GTM_LOCAL) {
    const { extend } = await import("./gtm/scenarios");
    await extend({
      staff,
      call,
      grants,
      rows,
      at,
      until,
      agreement,
      bid,
      publish,
      booking,
      req,
      quote,
      area,
      host,
      category,
      issue,
    });
  }
  // Re-open a fresh revision, exercise a cancellation, pause and failure.
  const current = (await call(0, "GET pools/" + pool)).revision;
  const alt = await staff(path + "bids", {
    ...bid,
    slots: [{ id: "return", units: 1, starts: at(10) }],
  });
  await staff(path + "publish", { ...publish, bid: alt.id, revision: current });
  const fresh = {
    ...booking,
    revision: current + 1,
    slot: "return",
    units: 1,
    amount: 11000,
  };
  await staff(path + "baseline", {
    price: 10500,
    spec,
    asOf: at(-1),
    expires: until,
    evidence,
    delivered: true,
    available: true,
    host,
  });
  const first = await call(4, "POST orders", fresh);
  await call(4, "POST orders/" + first.id + "/cancel", {}, "cancel-once");
  await call(4, "POST orders/" + first.id + "/cancel", {}, "cancel-once");
  const next = await call(5, "POST orders", fresh);
  const me = await call(5, "GET me");
  assert.equal(
    me.orders.find((r: any) => r.id === next.id).snapshot.comparison,
    10500,
  );
  await staff("hosts", {
    host,
    name: "Test",
    agreement,
    revision: 2,
    state: "paused",
    reason: "trial",
  });
  await assert.rejects(call(5, "POST orders", fresh));
  await call(5, "POST cases", {
    order: next.id,
    kind: "failure",
    details: "fixture",
  });
  await staff("orders/" + next.id + "/events", {
    kind: "failure",
    units: 0,
    amount: 0,
    occurred: at(0),
    proof: "failure",
    event: "failure",
  });
  assert.equal((await call(0, "GET pools/" + pool)).state, "paused");
  assert.ok(
    (await call(5, "GET me")).orders.some((r: any) => r.id === next.id),
  );
  assert.ok((await call(5, "GET me")).cases.length);
  assert.equal((await rows("select count(*) n from buying.cash"))[0].n, "0");
  console.log("Pause, support, cancellation and cheaper alternative OK");

  if (process.env.GTM_LOCAL) {
    const { finance } = await import("./gtm/scenarios");
    await finance({
      staff,
      call,
      rows,
      grants,
      at,
      category,
      bid,
      publish,
      booking,
      area,
    });
  }
  const session = await createSessionToken(people[21]);
  const request = await call(21, "POST support", {
    kind: "recovery",
    details: "fixture",
  });
  await grants(0, "recovery", "support");
  const { recovery } = await import("../src/lib/buying/recovery");
  const change = (ok: boolean) =>
    transact(
      people[0],
      "POST recovery",
      { case: request.id, phone: "+61499999999", code: "test", evidence },
      randomUUID(),
      (c) => recovery(c, async () => ok),
    );
  await assert.rejects(change(false));
  assert.ok(await verifySessionToken(session));
  await change(true);
  assert.equal(await verifySessionToken(session), null);
  console.log(
    "M04 reviewed synthetic replacement invalidated the previous session",
  );
}
test().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
