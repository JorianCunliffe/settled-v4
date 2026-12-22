import {
  aggregate,
  hours,
  local,
  money,
  periods,
  type Campaign,
} from "./model";

export function monthlyEarnings(sales: Campaign[]) {
  const months = new Map<
    string,
    { month: string; count: number; benefit: number }
  >();
  for (const s of sales) {
    if (!s.sold || !s.verified) continue;
    const entry = s.journey.timeline.find((e) => e.to === "settled");
    if (!entry) continue;
    const month = local(entry.at).slice(0, 7);
    const row = months.get(month) || { month, count: 0, benefit: 0 };
    row.count++;
    row.benefit =
      (Math.round(row.benefit * 100) + Math.round(s.sold.benefit * 100)) / 100;
    months.set(month, row);
  }
  return Array.from(months.values()).sort((a, b) =>
    b.month.localeCompare(a.month),
  );
}
export type Benchmark = "target" | "guide";
function amount(raw: string | undefined) {
  const text = raw?.trim();
  if (!text || !/^\$?\s*(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(text))
    return null;
  const n = Number(text.replace(/[$,\s]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
}
// Use the latest explicitly labelled, single price supplied by the agent before launch.
// Free text, ranges and absent guides are excluded rather than treated as zero.
export function reference(s: Campaign, by: Benchmark) {
  if (by === "target") return amount(s.journey.targetPrice);
  const message = s.mail
    .slice()
    .reverse()
    .find(
      (m) =>
        m.from === "agent" &&
        m.stage === "ready_for_listing" &&
        /(?:^|[;\n])\s*price guide\s*[:=]/i.test(m.body),
    );
  return amount(
    message?.body.match(/(?:^|[;\n])\s*price guide\s*[:=]\s*([^;\n]+)/i)?.[1],
  );
}
export function difference(actual: number, base: number) {
  const delta = actual - base;
  const sign = delta > 0 ? "+" : delta < 0 ? "−" : "";
  return {
    delta,
    amount: sign + money(Math.abs(delta)),
    percent: sign + ((100 * Math.abs(delta)) / base).toFixed(1) + "%",
  };
}
export function prices(sales: Campaign[], by: Benchmark) {
  let count = 0,
    hit = 0,
    actual = 0,
    base = 0;
  for (const s of sales) {
    if (!s.sold) continue;
    const value = reference(s, by);
    if (!value) continue;
    count++;
    if (s.sold.price >= value) hit++;
    actual += s.sold.price;
    base += value;
  }
  return {
    base,
    actual,
    hit,
    count,
    change: count ? difference(actual, base) : null,
  };
}
export function review(sales: Campaign[], at: string, by: Benchmark) {
  const summary = aggregate(sales, at);
  const results = prices(sales, by);
  const prep = summary.stages.find((r) => r.state === "prep_in_progress")!;
  const market = summary.stages.find((r) => r.state === "live_on_portals")!;
  const pending = sales
    .filter((s) => !s.sold)
    .flatMap((s) =>
      periods(s, at)
        .filter((p) => !p.end && p.over > 0)
        .map((p) => ({
          street: s.journey.propertyAddress.split(",")[0],
          ...p,
        })),
    );
  const delays = sales.flatMap((s) =>
    s.opens
      .filter((o) => hours(o.at, o.reported || at) > 24)
      .map((o) => ({
        street: s.journey.propertyAddress.split(",")[0],
        ...o,
        elapsed: hours(o.at, o.reported || at),
      })),
  );
  return { summary, results, prep, market, pending, delays };
}
