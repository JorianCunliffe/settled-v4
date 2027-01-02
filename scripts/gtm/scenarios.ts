import assert from "node:assert/strict";
import { summary } from "../../src/lib/buying/reports";
import { net } from "../../src/lib/buying/members";

// Fixed cohorts and relative dates. Production UUIDs and race winners intentionally vary.
export async function extend({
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
}: any) {
  const pool = "seasonal",
    spec = "Annual service",
    reason = "fixture",
    base = "pools/" + pool + "/";
  for (const role of ["coordinator", "finance"]) await grants(0, role, pool);
  const group = {
    id: pool,
    spec,
    area,
    category,
    terms: "test",
    from: at(1),
    to: at(20),
    hosts: [host],
    reason,
  };
  await assert.rejects(staff("pools", { ...group, area: "4000" }), {
    code: "host_unavailable",
  });
  await assert.rejects(staff("pools", { ...group, category: "excluded" }), {
    code: "host_unavailable",
  });
  await assert.rejects(
    staff("hosts", {
      host,
      name: "Test",
      agreement: { ...agreement, approval: "" },
      reason,
      state: "active",
      revision: 2,
    }),
    { name: "ZodError" },
  );
  await staff("pools", group);
  await assert.rejects(call(24, "GET pools/" + pool), { status: 404 });
  const demand = "PUT requests/" + pool;
  await call(1, demand, req);
  await call(1, demand, { ...req, units: 3, revision: 1 });
  assert.deepEqual((await call(0, "GET pools/" + pool)).demand, {
    homes: 1,
    units: 3,
  });
  await call(1, demand, { ...req, state: "withdrawn", revision: 2 });
  assert.deepEqual((await call(0, "GET pools/" + pool)).demand, {
    homes: 0,
    units: 0,
  });
  const book = { ...booking, pool, slot: "s0", units: 1, amount: 11000 };
  await assert.rejects(call(1, "POST orders", book), {
    code: "renew_acceptance",
  });
  console.log("X01 host scope, demand update and withdrawal before sale");
  const slots = Array.from({ length: 26 }, (_, i) => ({
    id: "s" + i,
    starts: at(6 + i / 24),
    units: 1,
  }));
  const offer = { ...bid, spec, slots, supplier: "alpha" };
  for (const diff of [
    { extra: 300 },
    { spec: "partial" },
    { until: at(-1) },
    { fee: 25 },
  ])
    await assert.rejects(staff(base + "bids", { ...offer, ...diff }), {
      code: "incompatible_bid",
    });
  const selected = await staff(base + "bids", offer);
  const other = await staff(base + "bids", {
    ...offer,
    supplier: "bravo",
    price: 12500,
    feeTerms: "synthetic",
    fee: 100,
  });
  assert.equal((await call(0, "GET pools/" + pool)).bids.length, 2);
  await grants(2, "supplier", "bravo");
  await assert.rejects(call(2, "GET pools/" + pool), { status: 404 });
  await assert.rejects(call(2, "GET jobs/alpha"), { status: 404 });
  await staff(base + "baseline", {
    price: 13500,
    spec,
    asOf: at(-1),
    expires: until,
    evidence: "member",
    delivered: true,
    available: true,
    host,
  });
  await staff(base + "publish", {
    ...publish,
    bid: selected.id,
    reason: "same scope at lower cost",
  });
  console.log("X02 competing bids and confidential selection");
  const placement = {
    host,
    pool,
    channel: "matched",
    until,
    protocol: "same offer",
    experiment: "channel",
    trial: "matched",
  };
  const codes: string[] = [];
  for (let i = 0; i < 5; i++) {
    const code = "synthetic-invitation-channel-" + i;
    codes.push(code);
    const item = { ...placement, subject: "subject-" + i, code };
    const assigned = await staff("placements", item);
    assert.ok(["email", "card"].includes(assigned.arm));
    assert.equal(assigned.arm, assigned.channel);
    await assert.rejects(
      staff("placements", { ...item, code: code + "-retry" }),
    );
    const state = ["delivered", "failed", "refused", "revoked"][i];
    if (state) await staff("delivery", { placement: assigned.id, state });
  }
  await assert.rejects(call(-1, "GET preview/" + codes[3]), { status: 404 });
  const preview = await call(-1, "GET preview/" + codes[0]);
  assert.equal(Number(preview.price), 11000);
  for (const key of [
    "supplier",
    "agreement",
    "evidence",
    "subject",
    "claimant",
  ])
    assert.ok(!(key in preview));
  const manual = await call(24, "POST claims", { code: codes[0] });
  assert.equal(manual.status, "open");
  await assert.rejects(call(24, "POST orders", book), { status: 404 });
  const proof = "synthetic-reviewed-proof-0001";
  await staff("proofs", {
    host,
    code: proof,
    until,
    evidence: "test",
    review: manual.id,
  });
  await assert.rejects(call(2, "POST claims", { code: codes[0], proof }), {
    code: "invalid_proof",
  });
  await call(24, "POST claims", { code: codes[0], proof });
  await assert.rejects(
    call(2, "POST claims", { code: codes[0], proof: await issue() }),
    { code: "already_claimed" },
  );
  const report = await call(0, "GET trial-reports/matched");
  const total = (key: string) =>
    report.tracker.reduce((n: number, x: any) => n + x[key], 0);
  assert.deepEqual(
    ["assigned", "failed", "refused", "activated", "unknown"].map(total),
    [5, 1, 1, 1, 1],
  );
  await grants(3, "viewer", "south");
  await assert.rejects(call(3, "GET trial-reports/matched"), { status: 404 });
  assert.deepEqual(await call(24, "GET trial-reports/matched"), {
    suppressed: true,
  });
  console.log(
    "X03 matched attribution, failed and refused, reviewed claim, tenant boundaries",
  );
  const account = (await call(24, "GET me")).account;
  const old = await call(24, "POST orders", { ...book, slot: "s24" });
  await staff("revoke", { host, member: account, reason });
  await assert.rejects(call(24, "POST orders", { ...book, slot: "s25" }), {
    status: 404,
  });
  assert.ok(
    (await call(24, "GET me")).orders.some((o: any) => o.id === old.id),
  );
  await call(24, "POST cases", {
    kind: "failure",
    order: old.id,
    details: "test",
  });
  await call(24, "POST orders/" + old.id + "/cancel");
  for (const kind of ["access", "correction", "closure", "comparison"])
    assert.equal(
      (await call(2, "POST support", { kind, details: "test" })).status,
      "open",
    );
  console.log("X04 post-revocation servicing, access and correction cases");
  const orders = [];
  for (let i = 0; i < 24; i++) {
    const o = await call((i % 10) + 1, "POST orders", {
      ...book,
      slot: "s" + i,
    });
    orders.push(o.id);
    for (const kind of ["completion", "payment"]) {
      const event = {
        event: "volume-" + kind + i,
        proof: "volume-" + kind + i,
        kind,
        occurred: at(0),
        units: 1,
        amount: 11000,
      };
      await staff("orders/" + o.id + "/events", event);
      await staff("orders/" + o.id + "/events", event);
    }
    await assert.rejects(
      staff("reconcile", {
        order: o.id,
        source: "fee-" + i,
        kind: "invoice",
        amount: 100,
        minutes: 0,
        evidence: "test",
      }),
      { code: "no_approved_fee" },
    );
  }
  const totals = await rows(
    "select count(*)::int jobs,sum(o.price)::int turnover,sum(l.amount)::int saving from buying.orders o join buying.ledger l on o.id=l.booking where o.pool=$1 and o.paid and o.state='completed'",
    pool,
  );
  assert.deepEqual(totals, [{ jobs: 24, turnover: 264000, saving: 60000 }]);
  console.log("X05 24 jobs, 264000 turnover, 60000 saving, no unagreed fee");
  assert.equal((await call(2, "POST waitlist", { host, pool })).waiting, true);
  const held = await call(2, "POST orders", { ...book, slot: "s25" });
  const path = "orders/" + held.id + "/";
  const proposal = await staff(path + "proposal", {
    price: 12500,
    spec,
    terms: "revised",
  });
  await assert.rejects(
    call(3, "POST " + path + "accept", { change: proposal.id, accepted: true }),
    { status: 404 },
  );
  const order = async () =>
    (await call(2, "GET me")).orders.find((r: any) => r.id === held.id);
  assert.equal(Number((await order()).price), 11000);
  await call(2, "POST " + path + "accept", {
    change: proposal.id,
    accepted: true,
  });
  assert.equal(Number((await order()).price), 12500);
  const dispute = await call(2, "POST cases", {
    order: held.id,
    kind: "dispute",
    details: "extra charge",
  });
  assert.equal((await order()).disputed, true);
  await staff("resolve", {
    id: dispute.id,
    owner: "support",
    remedy: "reviewed",
    due: until,
    status: "resolved",
  });
  assert.equal((await order()).disputed, false);
  await staff(base + "publish", { ...publish, bid: other.id, revision: 1 });
  await assert.rejects(call(4, "POST orders", { ...book, slot: "s24" }), {
    code: "renew_acceptance",
  });
  await assert.rejects(
    call(4, "POST orders", { ...book, slot: "s24", revision: 2 }),
    { code: "check_terms" },
  );
  assert.equal(
    Number(
      (await call(1, "GET me")).orders.find((o: any) => o.id === orders[0])
        .price,
    ),
    11000,
  );
  await staff(base + "state", { state: "closed", reason });
  await assert.rejects(call(-1, "GET preview/" + codes[0]), {
    code: "offer_closed",
  });
  await call(2, "POST " + path + "cancel");
  console.log(
    "X06 waitlist, price consent, dispute, immutable booking, closure",
  );
  // Seed balanced disclosure cells independently of the randomised assignment test.
  await rows(
    "insert into buying.trials values('balanced',$1,$2,'channel','fixture','fixture')",
    host,
    pool,
  );
  await rows(
    `with inserted as (
 insert into buying.placements(digest,host,pool,channel,trial,subject,arm,until_at,assigned)
 select 'synthetic-'||n,$1,$2,arm,'balanced','test-'||n,arm,now()+interval '1 day','2025-04-04' from generate_series(1,40) n cross join lateral (select case when n<=20 then 'card' else 'email' end arm) ch returning id,subject)
 insert into buying.activations(home,placement) select gen_random_uuid(),id from inserted where split_part(subject,'-',2)::int%2=0`,
    host,
    pool,
  );
  const aggregate = await call(24, "GET trial-reports/balanced");
  assert.equal(aggregate.length, 2);
  for (const row of aggregate) {
    assert.deepEqual(Object.keys(row).sort(), [
      "activated",
      "arm",
      "assigned",
      "month",
    ]);
    assert.deepEqual([row.activated, row.assigned], [10, 20]);
  }
  console.log("X08 balanced host view contains safe totals only");
  const a = { ...quote, basis: "fixed", fixed: 1800000, marketing: 300000 },
    b = { ...quote, basis: "fixed", fixed: 2000000 };
  assert.equal(net(b) - net(a), 100000);
  assert.equal(
    net({ ...quote, rate: 200 }) -
      net({ ...quote, price: 98000000, rate: 100 }),
    980000,
  );
  const t = Date.UTC(2024, 0, 1),
    day = 86400000;
  const fact = (start: number, ...days: number[]) => ({
    assigned: new Date(t),
    activated: new Date(t + start * day),
    events: days.map((d) => ({
      kind: "paid_completion",
      at: new Date(t + d * day).toISOString(),
    })),
    delivery: "delivered",
    receipts: 1000,
    property: 90000,
    costs: 600,
    minutes: 6,
    turnover: 10000,
    savings: 500,
    evidence: ["source"],
  });
  const f = [fact(0, 1, 90), fact(0, 1, 91), fact(11, 12, 13), fact(85, 86)];
  f[0].events.push({
    kind: "comparison",
    at: new Date(t + 30 * day).toISOString(),
  });
  f[1].events.push({ kind: "visit", at: new Date(t + 5 * day).toISOString() });
  const m = summary(f, t + 100 * day);
  assert.equal(m.comparison30, 1);
  assert.equal(m.observed30, 3);
  assert.equal(m.return30, 1 / 3);
  assert.equal(m.buying.observed90, 2);
  assert.equal(m.buying.repeat90, 1);
  assert.ok(m.buying.immature);
  assert.equal(m.buying.contributionPerHome, 400);
  assert.equal(m.buying.propertyCash, 360000);
  console.log("X07 net proceeds and independently matured 30/90 day cohorts");
}

export async function finance({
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
}: any) {
  const host = "south",
    pool = "invoiced",
    spec = "Test service",
    path = "pools/" + pool + "/";
  for (const role of ["coordinator", "finance"]) await grants(0, role, pool);
  await staff("pools", {
    id: pool,
    category,
    spec,
    area,
    from: at(2),
    to: at(25),
    terms: "test",
    hosts: [host],
    reason: "test",
  });
  const b = await staff(path + "bids", {
    ...bid,
    spec,
    feeTerms: "fixture",
    fee: 100,
  });
  await staff(path + "publish", { ...publish, bid: b.id });
  const o = await call(1, "POST orders", { ...booking, pool, host });
  const charge = (kind: string, source: string, amount: number) =>
    staff("reconcile", {
      order: o.id,
      kind,
      source,
      evidence: "test",
      terms: "fixture",
      minutes: 0,
      amount,
    });
  await assert.rejects(charge("invoice", "early", 200), {
    code: "no_approved_fee",
  });
  for (const kind of ["completion", "payment", "refund"]) {
    if (kind === "refund") {
      await assert.rejects(charge("receipt", "unbilled", 200));
      await charge("invoice", "invoice", 200);
      await assert.rejects(charge("invoice", "excess", 1));
      await charge("receipt", "receipt", 200);
    }
    await staff("orders/" + o.id + "/events", {
      kind,
      units: 2,
      amount: 22000,
      occurred: at(0),
      proof: "fee-" + kind,
      event: "fee-" + kind,
    });
  }
  await charge("reversal", "reverse", 200);
  await assert.rejects(charge("reversal", "double", 200));
  const [r] = await rows(
    "select sum(case kind when 'receipt' then amount when 'reversal' then -amount else 0 end)::int balance from buying.cash where booking=$1",
    o.id,
  );
  assert.equal(r.balance, 0);
  console.log("X09 agreed fee cap, receipt and full reversal");
}
