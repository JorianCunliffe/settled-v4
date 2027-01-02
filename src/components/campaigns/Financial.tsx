import { createPortal } from "react-dom";
import { useState, type ReactNode } from "react";
import {
  dateLabel,
  money,
  local,
  type Campaign,
  type Dashboard,
} from "@/lib/campaigns/model";
import { retained, sumMoney } from "@/lib/campaigns/commission";
import {
  reference,
  difference,
  type Benchmark,
} from "@/lib/campaigns/performance";
import css from "./Dashboard.module.scss";

const labels = {
  volume: "Settled sales",
  commissions: "Total commissions",
  agentShare: "Agent commissions",
  fees: "Gross platform fees",
  benefit: "Organisation earnings",
  net: "Settled income",
  saving: "Member savings",
  unallocated: "Unallocated organisation share",
  average: "Average per settlement",
  target: "Sales vs seller targets",
  guide: "Sales vs agent guides",
};
export type Metric = keyof typeof labels;
type Item = {
  title: string;
  subtitle: string;
  amount: number;
  facts: [string, string][];
};

function entries(
  d: Dashboard,
  metric: Metric,
  org?: string,
  month?: string,
  sale?: Campaign,
  direct?: boolean,
): Item[] {
  if (d.role === "owner")
    return d.statement
      .filter(
        (r) =>
          (!month || month === r.month) &&
          (direct === undefined || r.direct === direct),
      )
      .map((r, i) => ({
        title:
          "Settlement " +
          (i + 1) +
          " · " +
          (r.direct ? "Direct" : "Agent sale"),
        subtitle: r.month + " · Verified member",
        amount: metric === "saving" ? r.saving : r.benefit,
        facts:
          metric === "saving"
            ? [["Recorded saving", money(r.saving)]]
            : r.total === undefined
              ? [["Recorded earnings", money(r.benefit)]]
              : [
                  ["Total commission", money(r.total)],
                  [
                    "Your share · " +
                      r.rate +
                      "%" +
                      (r.basis === "platform"
                        ? " of platform share · " + r.version
                        : ""),
                    money(r.benefit),
                  ],
                ],
      }));
  const staff = d.role === "admin" || d.role === "coordinator";
  const benchmark: Benchmark | undefined =
    metric === "target" || metric === "guide" ? metric : undefined;
  return (sale ? [sale] : d.sales).flatMap((s) => {
    const x = s.sold;
    if (
      !x ||
      (org && (!s.verified || org !== s.org)) ||
      (benchmark && s.direct)
    )
      return [];
    const c = x.commission;
    const base = benchmark && reference(s, benchmark);
    if (benchmark && !base) return [];
    const at = s.journey.timeline.find((t) => t.to === "settled")?.at;
    const agent = s.direct
      ? "Direct sale"
      : d.agents.find((a) => a.id === s.agent)?.name || "Agent sale";
    const group = s.verified && d.groups.find((g) => g.id === s.org)?.name;
    const facts: [string, string][] = [["Sale price", money(x.price)]];
    if (base)
      facts.push(
        [metric === "target" ? "Seller target" : "Agent guide", money(base)],
        ["Difference", difference(x.price, base).amount],
      );
    if (c) {
      facts.push(["Commission · " + c.percent + "%", money(c.total)]);
      if (!s.direct) facts.push(["Agent · 65%", money(c.agent)]);
    }
    if (staff) {
      facts.push([
        c
          ? "Gross platform fee · " + (s.direct ? "100%" : "35%")
          : "Recorded fee",
        money(x.fee),
      ]);
      if (group)
        facts.push([
          group +
            " · " +
            x.rate +
            "% of " +
            (x.rule?.basis === "platform"
              ? "platform share · " + x.rule.version
              : c
                ? "commission"
                : "fee"),
          money(x.benefit),
        ]);
      if (c?.unallocated)
        facts.push([
          "No verified organisation · unallocated",
          money(c.unallocated),
        ]);
      facts.push(
        [
          "Settled income" + (c ? (s.direct ? " · 75%" : " · 25%") : ""),
          money(retained(x)),
        ],
        ["Member saving", money(x.saving)],
      );
    }
    const amounts = {
      volume: x.price,
      commissions: c?.total || 0,
      agentShare: c?.agent || 0,
      fees: x.fee,
      benefit: x.benefit,
      net: retained(x),
      saving: x.saving,
      unallocated: c?.unallocated || 0,
      average: x.benefit,
      target: x.price,
      guide: x.price,
    };
    return [
      {
        title: s.journey.propertyAddress,
        subtitle:
          agent +
          " · " +
          (at
            ? "Settled " + dateLabel(local(at).slice(0, 10))
            : "Sold " + dateLabel(x.date)),
        amount: amounts[metric],
        facts,
      },
    ];
  });
}

export function Financial({
  d,
  metric,
  children,
  className = "",
  org,
  month,
  sale,
  direct,
}: {
  d: Dashboard;
  metric: Metric;
  children: ReactNode;
  className?: string;
  org?: string;
  month?: string;
  sale?: Campaign;
  direct?: boolean;
}) {
  const [open, set] = useState<HTMLElement | null>(null);
  const rows = open ? entries(d, metric, org, month, sale, direct) : [];
  const total = sumMoney(rows.map((r) => r.amount));
  const heading =
    labels[metric] +
    (direct === undefined ? "" : direct ? " · Direct sales" : " · Agent sales");
  const agent = d.role === "agent",
    owner = d.role === "owner";
  const partner = d.groups.find(
    (g) => g.id === (org || (owner ? d.scope : "")),
  )?.name;
  return (
    <>
      <button
        type="button"
        data-finance={metric}
        aria-haspopup="dialog"
        className={css.financial + " " + className}
        onClick={(event) => set(event.currentTarget.closest("main"))}
      >
        {children}
      </button>
      {open &&
        createPortal(
          <dialog
            aria-label={heading}
            className={css.ledger}
            ref={(el) => {
              if (el && !el.open) el.showModal();
            }}
            onClose={() => set(null)}
            onClick={(e) => {
              if (e.target === e.currentTarget) e.currentTarget.close();
            }}
          >
            <article data-ledger="">
              <div data-head="">
                <b>{heading}</b>
                <button
                  type="button"
                  onClick={(e) => e.currentTarget.closest("dialog")?.close()}
                >
                  Close ×
                </button>
              </div>
              <h2>
                {metric === "average"
                  ? rows.length
                    ? money(total / rows.length)
                    : "—"
                  : money(total)}
              </h2>
              <p>
                {partner && partner + " · "}
                {month && month + " · "}
                {rows.length} {rows.length === 1 ? "settlement" : "settlements"}{" "}
                · AUD{d.demo ? " · Simulation" : ""}
              </p>
              {metric === "average" && !!rows.length && (
                <p>
                  {money(total)} ÷ {rows.length} settlements
                </p>
              )}
              {owner ? (
                <p>
                  Your share is 10% of the commission on agent sales and 25% on
                  direct sales.
                </p>
              ) : agent ? (
                <p>Agent earnings are 65% of each commission.</p>
              ) : (
                <p>
                  On agent sales the agent receives 65%. Settled collects 35%,
                  pays the organisation 10% of the full commission and retains
                  25%. Direct sales charge 1% of the price, split 75% to Settled
                  and 25% to the organisation.
                </p>
              )}
              {!rows.length && (
                <p>No qualifying settlements for this selection.</p>
              )}
              {rows.map((row, i) => (
                <details key={i} open={i === 0}>
                  <summary>
                    <span>
                      {row.title}
                      <small>{row.subtitle}</small>
                    </span>
                    <b>{money(row.amount)}</b>
                  </summary>
                  {row.facts.map(([label, amount]) => (
                    <div key={label}>
                      <span>{label}</span>
                      <b>{amount}</b>
                    </div>
                  ))}
                </details>
              ))}
            </article>
          </dialog>,
          open,
        )}
    </>
  );
}

export function CommissionField({ percent = 2.5 }: { percent?: number }) {
  return (
    <label>
      Commission (% of sale price)
      <input
        name="commissionRate"
        type="number"
        min="0.01"
        step="0.01"
        max="100"
        required
        defaultValue={percent}
      />
    </label>
  );
}
