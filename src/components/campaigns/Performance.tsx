import { useState } from "react";
import {
  dateLabel,
  duration,
  local,
  money,
  roles,
  stamp,
  type Agent,
  type Dashboard,
  type Campaign,
  type Summary,
} from "@/lib/campaigns/model";
import {
  reference,
  difference,
  review,
  type Benchmark,
} from "@/lib/campaigns/performance";
import { RatingList, Score } from "./SellerRatings";
import { Financial } from "./Financial";
import css from "./Dashboard.module.scss";

type Send = (action: string, fields?: Record<string, string>) => void;
type Result = ReturnType<typeof review>;
type Stage = Summary["stages"][number];
const monthLabel = (month: string) =>
  new Date(month + "-01T12:00:00Z").toLocaleDateString("en-AU", {
    month: "long",
    year: "numeric",
    timeZone: "Australia/Brisbane",
  });
export function Earnings({ d }: { d: Dashboard }) {
  const s = d.summary,
    g = d.partners[0];
  if (!g)
    return <section>Choose an organisation to view its earnings.</section>;
  const current = local(d.asOf).slice(0, 7);
  const thisMonth = d.earnings.find((row) => row.month === current);
  return (
    <>
      <div className={css.earnings}>
        <section className={css.feature}>
          <span className={css.eyebrow}>Your earnings to date</span>
          <h2>
            <Financial d={d} metric="benefit">
              {money(s.benefit)}
            </Financial>
          </h2>
          <p>
            Earned from {s.closed} settled {s.closed === 1 ? "sale" : "sales"}
          </p>
          <div className={css.divider} />
          <div className={css.between}>
            <span>{monthLabel(current)}</span>
            <Financial d={d} month={current} metric="benefit">
              <b>{money(thisMonth?.benefit || 0)}</b>
            </Financial>
          </div>
          <small>
            {d.demo
              ? "Illustrative earnings only. No funds have been paid."
              : "Earnings are recorded at settlement. Payouts are not tracked here."}
          </small>
        </section>
        <section>
          <h2>How you earn</h2>
          <Financial d={d} metric="benefit" direct={false} className={css.line}>
            <span>Share of commission on agent sales</span>
            <b>10%</b>
          </Financial>
          <Financial d={d} metric="benefit" direct={true} className={css.line}>
            <span>Share of commission on direct sales</span>
            <b>25%</b>
          </Financial>
          <Financial d={d} metric="average" className={css.line}>
            <span>Average earnings per settlement</span>
            <b>{s.closed ? money(s.benefit / s.closed) : "—"}</b>
          </Financial>
          <div className={css.line}>
            <span>Sales still in progress</span>
            <b>{s.active}</b>
          </div>
          <p>
            Only settled sales by verified members count towards earnings. Open
            sales are excluded until they settle.
          </p>
        </section>
      </div>
      <section>
        <div className={css.between}>
          <h2>Monthly earnings</h2>
          <small>By settlement month · AUD</small>
        </div>
        {d.earnings.length ? (
          d.earnings.map((row) => (
            <Financial
              d={d}
              metric="benefit"
              month={row.month}
              key={row.month}
              className={css.statement}
            >
              <b>{monthLabel(row.month)}</b>
              <span>
                {row.count} {row.count === 1 ? "settlement" : "settlements"}
              </span>
              <strong>{money(row.benefit)}</strong>
            </Financial>
          ))
        ) : (
          <p>There are no eligible settlements yet.</p>
        )}
      </section>
      <section className={css.outcomes}>
        <b>Member outcomes</b>
        <span>
          {s.members} verified {s.members === 1 ? "member" : "members"}
        </span>
        <span>
          {s.reports} report {s.reports === 1 ? "request" : "requests"}
        </span>
        <Financial d={d} metric="saving">
          {money(s.saving)} saved by members
        </Financial>
      </section>
    </>
  );
}

export function Baseline({
  by,
  set,
}: {
  by: Benchmark;
  set: (value: Benchmark) => void;
}) {
  return (
    <label className={css.baseline}>
      Compare sold prices with
      <select
        aria-label="Price baseline"
        value={by}
        onChange={(e) => set(e.target.value as Benchmark)}
      >
        <option value="target">Seller target</option>
        <option value="guide">Agent price guide</option>
      </select>
    </label>
  );
}
export function Delta({ change }: { change: Result["results"]["change"] }) {
  return change ? (
    <span className={change.delta < 0 ? css.warn : css.positive}>
      <b>{change.amount}</b> <small>{change.percent}</small>
    </span>
  ) : (
    <span>—</span>
  );
}
export function StageMean({ stage }: { stage: Stage }) {
  const diff = stage.mean - stage.target;
  return (
    <span className={diff > 0 ? css.warn : undefined}>
      <b>{stage.count ? duration(stage.mean) : "—"}</b>
      <small>
        {stage.count
          ? diff === 0
            ? "At baseline"
            : duration(Math.abs(diff)) + (diff < 0 ? " faster" : " slower")
          : "No completed stages"}
      </small>
    </span>
  );
}
const label = (by: Benchmark) =>
  by === "target" ? "seller target" : "agent guide";
function Timing({ r }: { r: Result }) {
  return (
    <div className={css.timing}>
      {[r.prep, r.market].map((t) => (
        <div key={t.name}>
          <span>
            {t.state === "prep_in_progress" ? "Preparation" : "Live to offer"}
          </span>
          <StageMean stage={t} />
          <small>
            {duration(t.target)} baseline · {t.count} completed
          </small>
        </div>
      ))}
      <div>
        <span>On-time reports</span>
        <b>
          {r.summary.opens ? r.summary.onTime + " / " + r.summary.opens : "—"}
        </b>
        <small>Within 24 hours</small>
        <small>{r.summary.opens - r.summary.reported} still due</small>
      </div>
    </div>
  );
}
function Feedback({
  d,
  r,
  agent,
  send,
  by,
}: {
  d: Dashboard;
  r: Result;
  agent: Agent;
  send: Send;
  by: Benchmark;
}) {
  const notes = d.reviews.filter((n) => n.agentId === agent.id).reverse();
  const { results: p, summary: s, market, prep } = r;
  return (
    <div className={css.feedback}>
      <div>
        <h3>Performance notes</h3>
        <small>Calculated from {agent.name}’s campaigns</small>
        <ul>
          {p.count > 0 && (
            <li>
              {p.hit} of {p.count} matched or exceeded the {label(by)}. Combined
              result was{" "}
              {p.change!.delta === 0
                ? "on target"
                : money(Math.abs(p.change!.delta)) +
                  (p.change!.delta > 0 ? " above" : " below") +
                  " the benchmark"}
              .
            </li>
          )}
          {market.count > 0 && (
            <li>
              Listings took {duration(market.mean)} on average to reach an
              accepted offer against a {market.target / 24}-day baseline.
            </li>
          )}
          {prep.late > 0 && (
            <li>
              {prep.late} preparation{" "}
              {prep.late === 1 ? "stage ran" : "stages ran"} beyond{" "}
              {duration(prep.target)}. Confirm supplier dates early and record
              any hold-ups.
            </li>
          )}
          {r.pending.map((t) => (
            <li className={css.warn} key={t.street}>
              {t.street} is {duration(t.over)} over the {t.label.toLowerCase()}{" "}
              target. {t.reason}
            </li>
          ))}
          {r.delays.length > 0 ? (
            <li className={css.warn}>
              {r.delays.length} open-home{" "}
              {r.delays.length === 1 ? "update missed" : "updates missed"} the
              24-hour deadline. Send results after each inspection, even when
              there are no offers.
            </li>
          ) : s.opens > 0 && s.opens === s.onTime ? (
            <li>
              All {s.opens} open-home updates reached sellers within 24 hours.
            </li>
          ) : null}
          {!p.count && !market.count && !s.opens && !r.pending.length && (
            <li>
              More feedback will appear as stages are completed and inspections
              are reported.
            </li>
          )}
        </ul>
        {!!r.delays.length && (
          <details>
            <summary>Review late updates</summary>
            {r.delays.map((o) => (
              <p key={o.street + o.at}>
                {o.street} · {stamp(o.at)} · {duration(o.elapsed)}{" "}
                {o.reported ? "to report" : "waiting"}
              </p>
            ))}
          </details>
        )}
      </div>
      <div>
        <h3>Shared notes</h3>
        <small>Visible to {agent.name} and Settled staff only.</small>
        {notes.map((n) => (
          <div key={n.id} className={css.comment}>
            <small>
              {n.author === "agent" ? agent.name : roles[n.author]} ·{" "}
              {dateLabel(n.at)}
            </small>
            <p>{n.text}</p>
          </div>
        ))}
        <form
          key={notes.length}
          aria-label={"Feedback for " + agent.name}
          onSubmit={(e) => {
            e.preventDefault();
            send("review", {
              agentId: agent.id,
              text: String(new FormData(e.currentTarget).get("text")),
            });
          }}
        >
          <label className={css.wide}>
            Add a performance note
            <textarea
              name="text"
              maxLength={1200}
              rows={2}
              required
              placeholder="Record feedback or a follow-up…"
            />
          </label>
          <button className={css.primary}>Save note</button>
        </form>
      </div>
    </div>
  );
}
type Props = {
  d: Dashboard;
  send: Send;
  by: Benchmark;
  set: (by: Benchmark) => void;
};
export function AgentReview({ d, send, by, set }: Props) {
  const a = d.agents[0];
  if (!a)
    return (
      <section>
        Your account is waiting to be linked to an agent profile.
      </section>
    );
  const r = review(d.sales, d.asOf, by);
  const p = r.results;
  return (
    <section>
      <div className={css.between}>
        <div>
          <h2>My performance</h2>
          <small>
            {a.agency} · {a.suburb} · {a.specialty}
          </small>
        </div>
        <Baseline by={by} set={set} />
      </div>
      <div className={css.score}>
        <Financial d={d} metric={by} className={css.priceBand}>
          <small>Achieved vs {label(by)}</small>
          <Delta change={p.change} />
          <small>
            {p.count
              ? money(p.actual) + " sold · " + money(p.base) + " benchmark"
              : "Awaiting comparable sales"}
          </small>
        </Financial>
        <Timing r={r} />
      </div>
      <RatingList rows={d.publicRatings.filter((r) => r.agentId === a.id)} />
      <Feedback d={d} r={r} agent={a} send={send} by={by} />
    </section>
  );
}
export function Comparison({
  d,
  send,
  by,
  set,
  choose,
}: { choose: (s: Campaign) => void } & Props) {
  const [open, expand] = useState("");
  const r = review(
    d.sales.filter((s) => !s.direct),
    d.asOf,
    by,
  );
  const p = r.results;
  return (
    <section>
      <div className={css.between}>
        <h2>Agent performance</h2>
        <Baseline by={by} set={set} />
      </div>
      <div className={css.matrix}>
        <div className={css.columns}>
          <span>Agent</span>
          <span>
            Preparation<small>{duration(r.prep.target)} baseline</small>
          </span>
          <span>
            Live to offer<small>{duration(r.market.target)} baseline</small>
          </span>
          <span>
            Reports<small>Within 24h</small>
          </span>
          <span>{by === "target" ? "Seller target" : "Agent guide"}</span>
          <span>Achieved</span>
          <span>Difference</span>
          <span />
        </div>
        {d.agents.map((a) => {
          const sales = d.sales.filter((x) => x.agent === a.id);
          const results = review(sales, d.asOf, by);
          const { summary: s, results: price } = results;
          const active = open === a.id;
          return (
            <div key={a.id}>
              <button
                aria-label={"Review " + a.name}
                aria-expanded={active}
                className={css.agentRow}
                onClick={() => expand(active ? "" : a.id)}
              >
                <span>
                  <b>{a.name}</b>
                  <small>
                    <Score
                      rows={d.publicRatings.filter((r) => r.agentId === a.id)}
                    />
                  </small>
                  <small>
                    {s.active} active · {s.closed} settled
                  </small>
                </span>
                <span data-label="Prep">
                  <StageMean stage={results.prep} />
                </span>
                <span data-label="Live to offer">
                  <StageMean stage={results.market} />
                </span>
                <span data-label="Reports in 24h">
                  <b>{s.opens ? s.onTime + " / " + s.opens : "—"}</b>
                  <small className={s.lateReports ? css.warn : ""}>
                    {s.lateReports} late
                  </small>
                </span>
                <span data-label={by === "target" ? "Target" : "Guide"}>
                  {price.count ? money(price.base) : "—"}
                </span>
                <span data-label="Achieved">
                  <b>{price.count ? money(price.actual) : "—"}</b>
                </span>
                <span data-label="Difference">
                  <Delta change={price.change} />
                </span>
                <span className={css.reviewButton}>
                  {active ? "Close −" : "Review +"}
                </span>
              </button>
              {active && (
                <div className={css.expanded}>
                  <div className={css.between}>
                    <h3>{a.agency}</h3>
                    <small>
                      {a.email} · {a.phone}
                    </small>
                  </div>
                  {sales.map((x) => {
                    const base = reference(x, by);
                    return (
                      <button
                        key={x.id}
                        className={css.listing}
                        onClick={() => choose(x)}
                      >
                        <span>{x.journey.propertyAddress}</span>
                        <span>
                          {base ? money(base) : "—"} →{" "}
                          {x.sold ? money(x.sold.price) : "In progress"} ↗
                        </span>
                      </button>
                    );
                  })}
                  <details>
                    <summary>All stage timings · {a.name}</summary>
                    <p>
                      Completed stages are averaged. Late counts also include
                      unfinished stages that are past their target.
                    </p>
                    {s.stages.map((t) => (
                      <div className={css.line} key={t.state}>
                        <div>
                          <b>{t.name}</b>
                          <small>
                            {duration(t.target)} baseline · {t.count} completed
                            · {t.late} late
                          </small>
                        </div>
                        <StageMean stage={t} />
                      </div>
                    ))}
                  </details>
                  <RatingList
                    rows={d.publicRatings.filter((r) => r.agentId === a.id)}
                  />
                  <Feedback agent={a} d={d} send={send} r={results} by={by} />
                </div>
              )}
            </div>
          );
        })}
      </div>
      {p.count ? (
        <Financial d={d} metric={by} className={css.total}>
          <b>All comparable sales</b>
          <span>
            {p.hit} of {p.count} at or above {label(by)}
          </span>
          <span>
            {money(p.base)} → {money(p.actual)}
          </span>
          <Delta change={p.change} />
        </Financial>
      ) : (
        <p>No settled sales with a comparable {label(by)}.</p>
      )}
      <small>
        Timing shows completed stages against Settled’s targets. Price
        comparisons include settled sales with a recorded {label(by)}.{" "}
        {by === "guide"
          ? "Guides come from the agent’s pre-launch emails."
          : ""}
      </small>
    </section>
  );
}
