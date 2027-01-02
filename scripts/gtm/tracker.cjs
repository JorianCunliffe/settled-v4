// Independent oracle for a synthetic comparison worksheet, not product telemetry.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const divide = (a, b) => (a == null || !b ? null : a / b);
function calculate(group, asOf) {
  const { channel, matched, cash, minutes, hourly, rows } = group;
  const assigned = new Map(rows.map((r) => [r.code, r]));
  assert.equal(assigned.size, rows.length);
  assert.ok(!rows.some((r) => r.channel !== channel || r.public));
  const first = [],
    mature = [],
    returned = [],
    later = [],
    observed90 = [];
  for (const r of rows) {
    const d = r.events
      .filter(
        ([name, day]) =>
          ["save", "request"].includes(name) &&
          day >= 0 &&
          day <= 30 &&
          day <= asOf,
      )
      .map((e) => e[1])
      .sort((a, b) => a - b)[0];
    if (d == null) continue;
    first.push(r);
    const actions = r.events.filter(
      ([kind, day]) =>
        ["revise", "proceeds", "review"].includes(kind) &&
        day > d &&
        day <= asOf,
    );
    if (d + 30 <= asOf) {
      mature.push(r);
      if (actions.some((e) => e[1] <= d + 30)) returned.push(r);
    }
    if (d + 90 <= asOf) {
      observed90.push(r);
      if (actions.some((e) => e[1] > d + 30 && e[1] <= d + 90)) later.push(r);
    }
  }
  const cost =
    cash == null || minutes == null || (minutes && hourly == null)
      ? null
      : cash + (minutes * hourly) / 60;
  const count = (k) =>
    rows.filter((r) => r.events.some(([kind, d]) => kind === k && d <= asOf))
      .length;
  return {
    channel,
    matched,
    assigned: rows.length,
    reached: count(channel === "card" ? "offered" : "delivered"),
    response: count(channel === "card" ? "taken" : "open"),
    scans: count("scan"),
    first: first.length,
    mature: mature.length,
    return30: divide(returned.length, mature.length),
    later90: divide(later.length, observed90.length),
    cost,
    perFirst: divide(cost, first.length),
    perReturn: divide(cost, returned.length),
    perHome: divide(cost, count("registration")),
    perInstruction: divide(cost, count("instruction")),
  };
}
function fixture(channel) {
  const row = (code, events) => ({ code, channel, events });
  const response =
    channel === "card"
      ? [
          ["offered", 0],
          ["taken", 0],
          ["scan", 1],
        ]
      : [
          ["delivered", 0],
          ["open", 0],
          ["open", 1],
        ];
  return {
    channel,
    matched: true,
    cash: 6000,
    minutes: 60,
    hourly: 3000,
    rows: [
      row("a", [
        ...response,
        ["registration", 1],
        ["request", 1],
        ["save", 2],
        ["revise", 1],
        ["proceeds", 31],
        ["instruction", 32],
        ["review", 91],
      ]),
      row("b", [[channel === "card" ? "refused" : "failed", 0]]),
      row("c", [
        ...response,
        ["save", 30],
        ["review", 30],
        ["open", 32],
        ["review", 121],
      ]),
      row("d", [...response, ["request", 31]]),
    ],
  };
}
const data = [];
for (const channel of ["card", "email"]) {
  const g = fixture(channel),
    r = calculate(g, 120);
  assert.deepEqual(r, {
    channel,
    matched: true,
    assigned: 4,
    reached: 3,
    response: 3,
    scans: channel === "card" ? 3 : 0,
    first: 2,
    mature: 2,
    return30: 0.5,
    later90: 0.5,
    cost: 9000,
    perFirst: 4500,
    perReturn: 9000,
    perHome: 9000,
    perInstruction: 9000,
  });
  assert.equal(calculate(g, 30).return30, null);
  assert.equal(calculate({ ...g, hourly: null }, 120).cost, null);
  assert.throws(() => calculate({ ...g, rows: [...g.rows, g.rows[0]] }, 120));
  assert.throws(() =>
    calculate({ ...g, rows: [{ ...g.rows[0], public: true }] }, 120),
  );
  data.push(r);
}
data.push(calculate({ ...fixture("email"), matched: false }, 120));
assert.equal(data.filter((r) => r.matched).length, 2);
fs.writeFileSync(
  process.env.GTM_LOCAL + "/logs/worksheet.json",
  JSON.stringify(data, null, 2),
);
console.log("Matched and standalone cost examples verified");
