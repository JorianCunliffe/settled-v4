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
      facts
        .slice(0, 50)
        .map((x) => ({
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
