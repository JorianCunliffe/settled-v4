import { Context, check } from "./core";
type Fact = {
  assigned: Date;
  activated: Date | null;
  delivery: string;
  events: { kind: string; at: string }[];
  receipts: number;
  property: number;
  costs: number;
  minutes: number;
  turnover: number;
  savings: number;
  evidence: string[];
};
const ratio = (n: number, d: number) => (d ? n / d : null);
const day = 86400000;
const local = (d: Date) =>
  new Date(d.getTime() + 10 * 3600000).toISOString().slice(0, 10);
export function summary(facts: Fact[], now = Date.now()) {
  const homes = facts.filter((x) => x.activated);
  const mature = (n: number) =>
    homes.filter((r) => now - r.activated!.getTime() >= n * day);
  const actions = (r: Fact, n: number) =>
    r.events.filter((e) => {
      const elapsed = Date.parse(e.at) - r.activated!.getTime();
      return elapsed >= 0 && elapsed <= n * day;
    });
  const returned = mature(30).filter((r) =>
    actions(r, 30).some(
      (e) =>
        local(new Date(e.at)) > local(r.activated!) &&
        ["request", "order", "comparison", "pass_open"].includes(e.kind),
    ),
  ).length;
  const total = (
    key: "receipts" | "costs" | "property" | "minutes" | "turnover" | "savings",
  ) => homes.reduce((n, f) => n + Number(f[key]), 0);
  const cash = total("receipts"),
    costs = total("costs");
  return {
    assigned: facts.length,
    refused: facts.filter((x) => x.delivery === "refused").length,
    failed: facts.filter((x) => x.delivery === "failed").length,
    funnel: Object.fromEntries(
      [
        "visit",
        "phone",
        "eligible",
        "pass_request",
        "pass_issued",
        "pass_saved",
        "pass_open",
        "request",
        "order",
        "completion",
        "refund",
      ].map((kind) => [
        kind,
        facts.filter((f) => f.events.some((e) => e.kind === kind)).length,
      ]),
    ),
    unknown: facts.filter((x) => x.delivery === "unknown").length,
    delivered: facts.filter((x) => x.delivery === "delivered").length,
    activated: homes.length,
    perThousand: ratio(homes.length * 1000, facts.length),
    comparison30: homes.filter((r) =>
      actions(r, 30).some((e) => e.kind === "comparison"),
    ).length,
    observed30: mature(30).length,
    return30: ratio(returned, mature(30).length),
    hours: total("minutes") / 60,
    costs,
    evidence: [...new Set(homes.flatMap((f) => f.evidence))],
    buying: {
      paid30: homes.filter((r) =>
        actions(r, 30).some((e) => e.kind === "paid_completion"),
      ).length,
      repeat90: mature(90).filter(
        (r) =>
          actions(r, 90).filter((e) => e.kind === "paid_completion").length >=
          2,
      ).length,
      observed90: mature(90).length,
      immature: mature(90).length !== homes.length,
      cash,
      turnover: total("turnover"),
      savings: total("savings"),
      contributionPerHome: ratio(cash - costs, homes.length),
      propertyCash: total("property"),
    },
  };
}
export async function reports(c: Context) {
  if (!c.op.startsWith("GET trial-reports/")) return;
  const trial = c.op.split("/")[1];
  const t = await c.one("select * from trials where id=$1", trial);
  const internal = await c.find(
    "select 1 from grants where actor=$1 and role='analyst' and scope=$2 and until_at>now()",
    c.actor,
    t.host,
  );
  if (!internal) await c.role("viewer", t.host);
  const facts = await c.rows(
    `select p.arm,p.channel,p.assigned,p.delivery,a.at activated,
 coalesce((select jsonb_agg(jsonb_build_object('at',e.at,'kind',e.kind)) from events e where e.home=a.home or e.placement=p.id),'[]') events,
 coalesce((select sum(case kind when 'receipt' then amount when 'reversal' then -amount else 0 end) from cash where home=a.home),0) receipts,
 coalesce((select sum(amount) from cash where home=a.home and kind in ('service','acquisition','reward')),0) costs,
 coalesce((select sum(amount) from cash where home=a.home and kind='property'),0) property,
 coalesce((select sum(minutes) from cash where home=a.home),0) minutes,
 coalesce((select array_agg(evidence) from cash where home=a.home),'{}') evidence,
 coalesce((select sum(price*(units-returned)) from orders where home=a.home and state='completed' and paid),0) turnover,
 coalesce((select sum(l.amount) from orders o join ledger l on l.booking=o.id where o.home=a.home),0) savings
 from placements p left join activations a on a.placement=p.id where p.trial=$1 order by p.assigned`,
    trial,
  );
  const arms = new Map<string, typeof facts>();
  for (const r of facts) {
    const month = local(r.assigned).slice(0, 7),
      key = r.arm + "." + month;
    arms.set(key, [...(arms.get(key) || []), r]);
  }
  const groups = Array.from(arms, ([key, rows]) => ({
    trial,
    host: t.host,
    month: key.split(".")[1],
    route: rows[0].channel,
    arm: rows[0].arm,
    ...summary(rows as Fact[]),
  }));
  if (!internal) {
    // Withhold the entire comparison including complements, dates and costs.
    if (
      groups.length < 2 ||
      groups.some((g) => g.activated < 10 || g.assigned - g.activated < 10)
    )
      return { suppressed: true };
    return groups.map(({ arm, month, assigned, activated }) => ({
      arm,
      month,
      assigned,
      activated,
    }));
  }
  await c.role("export", t.host);
  const months = new Map<string, typeof facts>();
  for (const f of facts)
    if (f.activated) {
      const k = local(f.activated).slice(0, 7);
      months.set(k, [...(months.get(k) || []), f]);
    }
  return {
    tracker: groups.map(({ buying, ...r }) => r),
    buying: groups.map(({ buying, trial, host, month, arm }) => ({
      trial,
      host,
      month,
      arm,
      ...buying,
    })),
    acquisition: Array.from(months, ([month, rows]) => ({
      month,
      homes: rows.length,
      minimumDays: Math.floor(
        (Date.now() - Math.max(...rows.map((r) => +r.activated))) / day,
      ),
      ...summary(rows as Fact[]).buying,
    })),
  };
}
