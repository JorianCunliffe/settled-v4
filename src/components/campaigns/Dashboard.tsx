"use client";
import Link from "next/link";
import { useState, useEffect, useRef, type ReactNode } from "react";
import SettledLogo from "@/components/common/SettledLogo";
import {
  roles,
  campaignMoves,
  periods,
  local,
  stamp,
  dateLabel,
  money,
  duration,
  status,
  nextAction,
  attention,
  hours,
  metrics,
  channels,
  measures,
  type Dashboard as Data,
  type Campaign,
  type Role,
  type Summary,
} from "@/lib/campaigns/model";
import {
  stateMeta,
  actorLabels,
  type JourneyActor,
} from "@/lib/seller-journey";
import { prompt } from "@/lib/campaigns/extract";
import css from "./Dashboard.module.scss";
import { Financial, CommissionField, type Metric } from "./Financial";
import { CampaignRatings, RatingList, PrivateInbox } from "./SellerRatings";
import { hasFinal, finalPrompt } from "@/lib/campaigns/ratings";
import { Earnings, Comparison, AgentReview, Delta } from "./Performance";
import {
  reference,
  difference,
  type Benchmark,
} from "@/lib/campaigns/performance";

type Values = Record<string, string>;
type Submit = (kind: string, v?: Values) => void;
type Context = { d: Data; send: Submit };
const fmt = (n: number) => n.toLocaleString("en-AU");
function Field({
  name,
  label,
  type = "text",
  optional = false,
  initial = "",
  max,
}: {
  name: string;
  label: string;
  type?: string;
  optional?: boolean;
  initial?: string;
  max?: number;
}) {
  return (
    <label>
      {label}
      <input
        name={name}
        type={type}
        min={type === "number" ? 0 : undefined}
        max={max}
        maxLength={type === "text" ? 240 : undefined}
        required={!optional}
        defaultValue={initial}
      />
    </label>
  );
}
function Form({
  kind,
  title,
  children,
  send,
  extra,
}: {
  kind: string;
  title: string;
  children?: ReactNode;
  send: Submit;
  extra?: Values;
}) {
  return (
    <form
      aria-label={title}
      onSubmit={(e) => {
        e.preventDefault();
        send(kind, {
          ...(Object.fromEntries(new FormData(e.currentTarget)) as Values),
          ...extra,
        });
      }}
    >
      {children}
      <button className={css.primary} type="submit">
        {title}
      </button>
    </form>
  );
}
function Tiles({
  items,
  d,
}: {
  items: [string, string | number, string, Metric?][];
  d?: Data;
}) {
  return (
    <div className={css.tiles}>
      {items.map(([label, n, description, metric]) => {
        const content = (
          <>
            <span>{label}</span>
            <strong>{typeof n === "number" ? fmt(n) : n}</strong>
            <small>{description}</small>
          </>
        );
        return metric && d ? (
          <Financial key={label} metric={metric} d={d}>
            {content}
          </Financial>
        ) : (
          <div key={label}>{content}</div>
        );
      })}
    </div>
  );
}
function Stages({ summary }: { summary: Summary }) {
  return (
    <section>
      <div className={css.between}>
        <h2>Time by stage</h2>
        <small>Mean of completed stages</small>
      </div>
      <div className={css.key}>
        <span>Stage</span>
        <span>Baseline</span>
        <span>Mean</span>
        <span>Late</span>
      </div>
      {summary.stages.map((r) => (
        <div key={r.name} className={css.bar}>
          <span>{r.name}</span>
          <div
            className={css.meter}
            data-target={duration(r.target)}
            title={duration(r.target) + " target"}
          >
            <i
              style={{ width: Math.min((r.mean / r.target) * 75, 100) + "%" }}
            />
          </div>
          <b>{r.count ? duration(r.mean) : "—"}</b>
          <span className={r.late ? css.warn : ""}>{r.late}</span>
        </div>
      ))}
      <small>
        The line marks each stage target. Late counts include open stages.
      </small>
    </section>
  );
}
function Reach({ s }: { s: Summary }) {
  return (
    <section>
      <h2>Campaign reach</h2>
      <div className={css.numbers}>
        {[
          ["Online views", s.views],
          ["Clicks", s.clicks],
          ["Open homes", s.opens],
          ["Visiting parties", s.visits],
          ["Offers", s.offers],
          ["Emails", s.emails],
        ].map(([k, v]) => (
          <div key={k}>
            {k}
            <b>{fmt(Number(v))}</b>
          </div>
        ))}
      </div>
      <div className={css.track}>
        <i
          style={{ width: (s.opens ? (s.onTime / s.opens) * 100 : 0) + "%" }}
        />
      </div>
      <p>
        {s.onTime} of {s.opens} inspections reported within 24 hours
      </p>
      <small>
        {s.lateReports} late · {s.opens - s.reported} awaiting an update
      </small>
    </section>
  );
}
function Setup({ d, send }: { d: Data; send: Submit }) {
  return (
    <div className={css.grid}>
      <section>
        <h2>Professional organisations</h2>
        {d.partners.map((g) => (
          <div key={g.id} className={css.line}>
            <div>
              {g.name}
              <small>
                {!d.demo && <small>Owner access ID · {g.id}</small>}
                {g.summary.members} verified · {g.summary.closed} settled · 10%
                of agent commissions · 25% of direct commissions
              </small>
            </div>
            <Financial d={d} metric="benefit" org={g.id}>
              <b>{money(g.summary.benefit)}</b>
            </Financial>
          </div>
        ))}
        <details open={!d.groups.length}>
          <summary>Add organisation</summary>
          <Form kind="group" title="Save organisation" send={send}>
            <Field name="name" label="Organisation name" />
          </Form>
        </details>
      </section>
      <section>
        <h2>Agent directory</h2>
        {d.agents.map((a) => (
          <details key={a.id}>
            <summary>
              {a.name} · {a.agency}
            </summary>
            <p>
              {a.suburb} · {a.specialty}
            </p>
            <small>
              {a.email} · {a.phone}
            </small>
            <RatingList
              rows={d.publicRatings.filter((r) => r.agentId === a.id)}
            />
          </details>
        ))}
        <details open={!d.agents.length}>
          <summary>Add agent</summary>
          <Form kind="agent" title="Save agent" send={send}>
            <Field name="name" label="Full name" />
            <Field name="agency" label="Agency" />
            <Field name="suburb" label="Service area" />
            <Field name="specialty" label="Specialty" />
            <Field name="phone" label="Phone" />
            <Field name="email" label="Contact email" type="email" />
            {!d.demo && <Field name="userId" label="Agent account ID" />}
          </Form>
        </details>
      </section>
    </div>
  );
}
function Start({ d, send }: Context) {
  return (
    <section>
      <h2>Start a sale</h2>
      <p>
        Nominate an agent or sell directly through Settled for a 1% commission.
      </p>
      {!!d.agents.length && (
        <details open={!!d.publicRatings.length}>
          <summary>Compare seller ratings</summary>
          {d.agents.map((a) => (
            <RatingList
              key={a.id}
              rows={d.publicRatings.filter((r) => r.agentId === a.id)}
              title={a.name + " · " + a.agency}
            />
          ))}
        </details>
      )}
      <Form kind="start" title="Open sale" send={send}>
        <Field name="name" label="Seller name" />
        <Field name="email" label="Seller email" type="email" />
        <Field name="address" label="Property address" />
        <Field name="description" label="Property details" />
        <Field name="target" label="Target price ($)" type="number" />
        <label>
          Sale route
          <select name="agent">
            {d.agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} · {a.agency}
              </option>
            ))}
            <option value="direct">Direct through Settled · 1%</option>
          </select>
        </label>
        <label>
          Professional organisation
          <select name="org">
            <option value="">Independent</option>
            {d.groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </label>
        <Field name="member" label="Member number (if applicable)" optional />
      </Form>
    </section>
  );
}
function Portfolio({
  d,
  send,
  choose,
}: {
  d: Data;
  send: Submit;
  choose: (s: Campaign) => void;
}) {
  const s = d.summary;
  const [filter, setFilter] = useState("All");
  const [by, setBy] = useState<Benchmark>("target");
  const staff = d.role === "admin" || d.role === "coordinator";
  const rows = d.sales
    .slice()
    .reverse()
    .sort((a, b) => Number(!!a.sold) - Number(!!b.sold));
  const visible = rows.filter(
    (s) =>
      filter === "All" ||
      (filter === "Active"
        ? !s.sold
        : filter === "Settled"
          ? s.sold
          : attention(s, d.asOf).length),
  );
  return (
    <>
      {d.role === "seller" ? (
        <Start d={d} send={send} />
      ) : (
        <>
          <Tiles
            d={d}
            items={[
              [
                "Active sales",
                s.active,
                s.alerts +
                  (s.alerts === 1 ? " needs attention" : " need attention"),
              ],
              [
                "Settled homes",
                s.closed,
                money(s.volume) + " in sales",
                "volume",
              ],
              staff
                ? [
                    "Total commissions",
                    money(s.commissions),
                    "Before distribution",
                    "commissions",
                  ]
                : [
                    "My commissions",
                    money(s.agentShare),
                    "65% of commission",
                    "agentShare",
                  ],
              staff
                ? [
                    "Settled income",
                    money(s.net),
                    "After organisation share",
                    "net",
                  ]
                : ["Open homes", s.opens, s.reported + " updates sent"],
              [
                "Time to settlement",
                s.closed ? duration(s.average) : "—",
                "Mean across settled sales",
              ],
            ]}
          />
          <PrivateInbox d={d} choose={choose} />
          {staff ? (
            <Comparison d={d} send={send} by={by} set={setBy} choose={choose} />
          ) : (
            <AgentReview d={d} send={send} by={by} set={setBy} />
          )}
          <div className={staff ? css.grid : undefined}>
            <section className={css.queue}>
              <div className={css.between}>
                <h2>{staff ? "Next actions" : "My active campaigns"}</h2>
                <span className={css.pill}>{s.alerts} overdue</span>
              </div>
              {rows
                .filter((x) => !x.sold)
                .map((x) => (
                  <button key={x.id} onClick={() => choose(x)}>
                    <b>{x.journey.propertyAddress.split(",")[0]}</b>
                    <span>{nextAction(x)}</span>
                    <small
                      className={attention(x, d.asOf).length ? css.warn : ""}
                    >
                      {attention(x, d.asOf).join(" · ") || "On track"} ↗
                    </small>
                  </button>
                ))}
              {!s.active && <p>All caught up. No open campaigns.</p>}
              <div className={css.divider} />
              <small>
                {s.lateReports} late inspection updates · {s.emails} emails
                recorded
              </small>
            </section>
            {staff && (
              <section>
                <h2>Commission breakdown</h2>
                {(
                  [
                    ["commissions", "Total commissions"],
                    ["agentShare", "Agent share"],
                    ["fees", "Gross platform fees"],
                    ["benefit", "Organisation share"],
                    ["unallocated", "Unallocated organisation share"],
                    ["net", "Settled income"],
                    ["saving", "Recorded member savings"],
                  ] as const
                ).map(([key, label]) =>
                  key === "unallocated" && !s.unallocated ? null : (
                    <Financial
                      key={key}
                      metric={key}
                      d={d}
                      className={css.line}
                    >
                      <span>{label}</span>
                      <b>{money(s[key])}</b>
                    </Financial>
                  ),
                )}
              </section>
            )}
          </div>
        </>
      )}
      <section>
        <div className={css.between}>
          <h2>Sales register</h2>
          <div className={css.filters}>
            {["All", "Active", "Settled", "Overdue"].map((f) => (
              <button
                key={f}
                aria-pressed={f === filter}
                onClick={() => setFilter(f)}
              >
                {f}
              </button>
            ))}
          </div>
        </div>
        <div className={css.tableHead}>
          <span>Property</span>
          <span>Agent</span>
          <span>Stage</span>
          <span>Elapsed</span>
          <span>{by === "target" ? "Seller target" : "Agent guide"}</span>
          <span>Achieved</span>
          <span>Difference</span>
        </div>
        {visible.map((x) => {
          const history = periods(x, d.asOf);
          const baseline = reference(x, by);
          return (
            <button className={css.row} key={x.id} onClick={() => choose(x)}>
              <span>
                <b>{x.journey.propertyAddress.split(",")[0]}</b>
                <small>
                  {x.journey.propertyAddress.split(",").slice(1).join(",")}
                </small>
              </span>
              <span>
                {x.direct
                  ? "Direct"
                  : d.agents.find((a) => a.id === x.agent)?.name}
              </span>
              <span>
                <i className={x.sold ? css.pill : css.hot}>{status(x)}</i>
              </span>
              <span>
                {duration(history.reduce((a, r) => a + r.elapsed, 0))}
              </span>
              <span
                data-label={by === "target" ? "Seller target" : "Agent guide"}
              >
                {baseline ? money(baseline) : "—"}
              </span>
              <span data-label="Achieved">
                {x.sold ? money(x.sold.price) : "Pending"}
              </span>
              <span data-label="Difference">
                {x.sold && baseline ? (
                  <Delta change={difference(x.sold.price, baseline)} />
                ) : (
                  "—"
                )}
              </span>
            </button>
          );
        })}
        {!visible.length && <p>No sales in this view.</p>}
      </section>
      {d.role !== "seller" && (
        <div className={css.grid}>
          <Stages summary={s} />
          <Reach s={s} />
        </div>
      )}
      {staff && (
        <section>
          <h2>Partner outcomes</h2>
          {d.partners.map((p) => (
            <Financial
              d={d}
              metric="benefit"
              org={p.id}
              className={css.line}
              key={p.id}
            >
              <div>
                {p.name}
                <small>
                  {p.summary.members} verified · {p.summary.reports} reports ·{" "}
                  {p.summary.closed} settled · {money(p.summary.saving)} saved
                </small>
              </div>
              <b>{money(p.summary.benefit)}</b>
            </Financial>
          ))}
        </section>
      )}
    </>
  );
}
type Detail = Context & { s: Campaign };
function Workflow({ d, send, s }: Detail) {
  const j = s.journey,
    stage = j.currentState;
  const awaitingReview =
    stage === "settled" &&
    d.role === "seller" &&
    !s.sold?.closed &&
    !hasFinal(d.sellerFeedback[s.id]);
  const tasks = j.checklist.filter((t) => t.state === stage);
  const mine = tasks.filter((t) => t.owner === d.role && !t.done);
  const moves = campaignMoves(s, d.role as JourneyActor);
  const group = d.groups.find((g) => g.id === s.org);
  const target = reference(s, "target"),
    guide = reference(s, "guide");
  return (
    <>
      <div className={css.grid}>
        <section>
          <div className={css.between}>
            <h2>{stateMeta[stage].label}</h2>
            <span className={css.pill}>
              {tasks.filter((t) => t.done).length} / {tasks.length}
            </span>
          </div>
          <p>{awaitingReview ? finalPrompt : nextAction(s)}</p>
          {tasks.map((t) => (
            <div className={css.line} key={t.title}>
              <span>
                {t.done ? "✓ " : ""}
                {t.title}
                <small>{actorLabels[t.owner]}</small>
              </span>
              {!t.done && t.owner === d.role && (
                <button
                  className={css.secondary}
                  disabled={awaitingReview && mine.length === 1}
                  onClick={() => send("task", { title: t.title })}
                >
                  Done
                </button>
              )}
            </div>
          ))}
          {mine.length > 1 && (
            <button
              className={css.primary}
              disabled={awaitingReview}
              onClick={() => send("task", { title: "all" })}
            >
              Complete my tasks
            </button>
          )}
          {moves.map((move) => (
            <details
              key={move.to}
              open={
                move.to !== "intake" &&
                !(stage === "under_offer" && move.to === "live_on_portals")
              }
            >
              <summary>{move.label}</summary>
              <Form
                kind="move"
                send={send}
                title={"Confirm · " + move.label}
                extra={{ to: move.to }}
              >
                <Field
                  name="reason"
                  label="Progress or cause of delay"
                  optional
                />
                {move.to === "settled" && (
                  <>
                    <Field name="date" label="Reported sold date" type="date" />
                    <Field
                      name="source"
                      label="Source URL"
                      type="url"
                      optional
                    />
                    {s.direct ? (
                      <p>Direct commission · 1% of sale price</p>
                    ) : (
                      <CommissionField />
                    )}
                    <Field
                      name="saving"
                      label="Member saving ($)"
                      type="number"
                    />
                  </>
                )}
              </Form>
            </details>
          ))}
        </section>
        <section>
          <h2>Sale details</h2>
          <p>{j.propertyAddress}</p>
          <p>{s.description}</p>
          <div className={css.line}>
            Seller<b>{j.sellerName}</b>
          </div>
          <div className={css.line}>
            Sale route
            <b>
              {s.direct
                ? "Direct through Settled"
                : d.agents.find((a) => a.id === s.agent)?.name}
            </b>
          </div>
          <div className={css.line}>
            Seller target<b>{j.targetPrice}</b>
          </div>
          {guide && (
            <div className={css.line}>
              Agent price guide<b>{money(guide)}</b>
            </div>
          )}
          {s.sold && target && (
            <div className={css.line}>
              Result vs seller target
              <Delta change={difference(s.sold.price, target)} />
            </div>
          )}
          {!s.direct &&
            !d.demo &&
            ["admin", "coordinator"].includes(d.role) &&
            !s.contactApproved && (
              <details>
                <summary>Seller contact verification</summary>
                <p>
                  Confirm ownership and consent for {s.contact} before enabling
                  external delivery.
                </p>
                <button
                  className={css.secondary}
                  onClick={() => send("approveContact")}
                >
                  Confirm verified address
                </button>
              </details>
            )}
          {group && (
            <div className={css.line}>
              {group.name}
              <b>{s.verified ? "Verified" : "Pending"}</b>
            </div>
          )}
          {group &&
            !s.verified &&
            (d.role === "coordinator" || d.role === "admin") && (
              <>
                <small>
                  Check member number {s.member} against the register.
                </small>
                <Form kind="verify" title="Confirm membership" send={send}>
                  <Field
                    name="reports"
                    label="Reports requested"
                    type="number"
                  />
                </Form>
              </>
            )}
          {s.sold ? (
            <>
              <div className={css.line}>
                Sold on {dateLabel(s.sold.date)}
                <b>{money(s.sold.price)}</b>
              </div>
              {s.sold.source && (
                <a href={s.sold.source} target="_blank" rel="noreferrer">
                  Public sold record ↗
                </a>
              )}
              <p>{money(s.sold.saving)} recorded savings</p>
              {s.sold.commission && (
                <Financial
                  d={d}
                  metric="commissions"
                  sale={s}
                  className={css.line}
                >
                  <span>Commission · {s.sold.commission.percent}%</span>
                  <b>{money(s.sold.commission.total)}</b>
                </Financial>
              )}
              {d.demo &&
                !s.direct &&
                ["admin", "coordinator"].includes(d.role) && (
                  <details>
                    <summary>Edit example commission</summary>
                    <Form
                      kind="commission"
                      title="Update commission"
                      send={send}
                    >
                      <CommissionField percent={s.sold.commission?.percent} />
                    </Form>
                  </details>
                )}
            </>
          ) : (
            <Form kind="note" send={send} title="Record update">
              <Field name="note" label="Next action or blocker" />
            </Form>
          )}
          {s.note && <p>{s.note}</p>}
        </section>
      </div>
      <Timeline d={d} s={s} />
    </>
  );
}
function Timeline({ d, s }: { d: Data; s: Campaign }) {
  return (
    <section>
      <h2>Journey timing</h2>
      <p>Elapsed time against each stage target, including any delay.</p>
      {periods(s, d.asOf).map((r) => (
        <div className={css.line} key={r.at + r.label}>
          <div>
            <b>{r.label}</b>
            <small>
              {stamp(r.at)} → {r.end ? stamp(r.end) : "In progress"} · {r.owner}
            </small>
            <span>{r.reason}</span>
          </div>
          <div>
            <b>
              {duration(r.elapsed)} / {duration(r.target)}
            </b>
            <small className={r.over ? css.warn : ""}>
              {r.over ? duration(r.over) + " over" : "On time"}
            </small>
          </div>
        </div>
      ))}
    </section>
  );
}
function CampaignTab({ d, s, send }: Detail) {
  const live = s.journey.currentState === "live_on_portals";
  const agent =
    (d.role === "agent" || (s.direct && d.role === "coordinator")) && live;
  const m = metrics(s);
  const agentMail = s.mail
    .filter((m) => m.from === (s.direct ? "system" : "agent"))
    .reverse();
  const waiting = s.opens.some((o) => !o.reported);
  return (
    <>
      <Tiles
        items={[
          [
            "Views",
            m.sources.length ? m.views : "—",
            m.sources.length + " channels",
          ],
          ["Clicks", m.sources.length ? m.clicks : "—", m.saves + " saves"],
          ["Parties through", m.parties, s.opens.length + " open homes"],
          ["Offers", m.offers, m.enquiries + " enquiries"],
        ]}
      />
      <div className={css.grid}>
        <section>
          <h2>Marketing activity</h2>
          {!d.demo && d.role === "admin" && <small>Campaign ID · {s.id}</small>}
          {m.sources.map((x) => (
            <div key={x.channel} className={css.line}>
              <div>
                <b>{x.channel}</b>
                <small>
                  {stamp(x.at)} · {fmt(x.views)} views · {fmt(x.clicks)} clicks
                </small>
                <small>
                  {x.enquiries} enquiries · {x.saves} saves · {x.bookings}{" "}
                  bookings · {x.floorplans} plan views
                </small>
              </div>
            </div>
          ))}
          {!m.sources.length && <p>Awaiting portal data.</p>}
          {(agent || (live && ["admin", "coordinator"].includes(d.role))) && (
            <details>
              <summary>Add portal figures</summary>
              <p>
                Enter cumulative totals. Only the latest snapshot per channel is
                counted.
              </p>
              <Form kind="stats" title="Save figures" send={send}>
                <label>
                  Channel
                  <select name="channel">
                    {channels.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </label>
                {measures.map((k) => (
                  <Field
                    key={k}
                    name={k}
                    label={
                      k === "floorplans"
                        ? "Floor plan views"
                        : k[0].toUpperCase() + k.slice(1)
                    }
                    type="number"
                  />
                ))}
              </Form>
            </details>
          )}
          {s.nextCheck && (
            <p>Next automated agent check-in due {stamp(s.nextCheck)}.</p>
          )}
        </section>
        <section>
          <h2>Open homes</h2>
          {s.opens.map((o) => {
            const lag = hours(o.at, o.reported || d.asOf);
            return (
              <div key={o.at} className={css.line}>
                <div>
                  <b>{stamp(o.at)}</b>
                  <small className={lag > 24 ? css.warn : ""}>
                    {o.reported ? "Updated after " : "Waiting "}
                    {duration(lag)} · 24h target
                  </small>
                  {o.reported && (
                    <>
                      <p>
                        {o.parties} parties · {o.offers} offers
                      </p>
                      <span>{o.feedback}</span>
                    </>
                  )}
                </div>
              </div>
            );
          })}
          {!s.opens.length && <p>No inspections recorded.</p>}
          {agent && !waiting && (
            <button className={css.secondary} onClick={() => send("open")}>
              Record open home
            </button>
          )}
          {agent && waiting && (
            <Form
              kind="report"
              title={
                s.direct ? "Send inspection update" : "Email inspection update"
              }
              send={send}
            >
              <Field name="parties" label="Parties through" type="number" />
              <Field name="offers" label="Offers to date" type="number" />
              <Field name="feedback" label="Buyer feedback" />
              <Field name="next" label="Next action" />
            </Form>
          )}
        </section>
      </div>
      <section>
        <h2>{s.direct ? "Platform updates" : "Agent communication summary"}</h2>
        {agentMail.slice(0, 5).map((x) => (
          <div key={x.id} className={css.line}>
            <div>
              <small>
                {stamp(x.at)} · {stateMeta[x.stage].label} · {x.facts.source}
              </small>
              <b>{x.facts.summary}</b>
              {x.facts.next && <p>Next · {x.facts.next}</p>}
            </div>
          </div>
        ))}
        {!s.direct && !agentMail.length && (
          <p>Awaiting the first agent email.</p>
        )}
      </section>
      <section>
        <h2>Offer register</h2>
        {s.offers.map((o, i) => (
          <div key={i}>
            <div className={css.line}>
              <div>
                <b>{money(o.amount)}</b> · {o.conditions}
                <small>{stamp(o.at)}</small>
              </div>
              <b>
                {o.decision} {o.counter ? money(o.counter) : ""}
              </b>
            </div>
            {o.decision === "Pending" && d.role === "seller" && live && (
              <Form
                kind="decision"
                send={send}
                title="Send decision"
                extra={{ index: String(i) }}
              >
                <label>
                  Response
                  <select required defaultValue="" name="decision">
                    <option value="">Choose</option>
                    <option>Countered</option>
                    <option>Declined</option>
                    <option>Accepted</option>
                  </select>
                </label>
                <Field
                  name="counter"
                  type="number"
                  label="Counteroffer ($)"
                  optional
                />
              </Form>
            )}
          </div>
        ))}
        {!s.offers.length && <p>No written offers yet.</p>}
        {agent && (
          <Form kind="offer" send={send} title="Present offer">
            <Field name="amount" type="number" label="Offer amount ($)" />
            <Field name="conditions" label="Terms and expiry" />
          </Form>
        )}
      </section>
    </>
  );
}
function Inbox({ d, s, send }: Detail) {
  const stage = s.journey.currentState;
  const [filter, setFilter] = useState("");
  const party = s.direct
    ? null
    : d.role === "agent" || d.role === "seller"
      ? d.role
      : null;
  const messages = s.mail
    .filter((m) => !filter || m.stage === filter)
    .reverse();
  return (
    <>
      <section>
        <h2>Property mailbox</h2>
        {s.direct ? (
          <p>Direct sale · Updates appear here in Settled.</p>
        ) : (
          <p>
            Seller · {s.aliases.seller}
            <br />
            Agent · {s.aliases.agent}
          </p>
        )}
        <small>
          {!s.direct && d.relay && s.contactApproved
            ? "Email relay enabled"
            : "Private in-app delivery only"}{" "}
          ·{" "}
          {d.ai
            ? "AI extraction with rules fallback"
            : "Rule-based extraction · AI offline"}
        </small>
        {party && (
          <Form
            kind="mail"
            title={"Send to " + (party === "agent" ? "seller" : "agent")}
            send={send}
          >
            <Field name="subject" label="Subject" />
            <label className={css.wide}>
              Message
              <textarea name="body" rows={4} required maxLength={4000} />
            </label>
          </Form>
        )}
        <details>
          <summary>AI prompt · {stateMeta[stage].label}</summary>
          <p>{prompt(stage, party || "agent")}</p>
        </details>
      </section>
      <section>
        <div className={css.between}>
          <h2>Correspondence ({messages.length})</h2>
          <select
            aria-label="Filter by stage"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="">All stages</option>
            {Array.from(new Set(s.journey.timeline.map((e) => e.to))).map(
              (st) => (
                <option key={st} value={st}>
                  {stateMeta[st].label}
                </option>
              ),
            )}
          </select>
        </div>
        {messages.map((m) => (
          <article key={m.id}>
            <small>
              {m.from === "system" ? "Settled" : actorLabels[m.from]} →{" "}
              {actorLabels[m.to]} · {stamp(m.at)} · {stateMeta[m.stage].label} ·{" "}
              {m.delivery}
            </small>
            <h3>{m.subject}</h3>
            <p style={{ whiteSpace: "pre-wrap" }}>{m.body}</p>
            <details>
              <summary>Extracted details · {m.facts.source}</summary>
              <p>{m.facts.summary}</p>
              {Object.entries(m.facts.fields).map(([k, v]) => (
                <div key={k} className={css.line}>
                  <b>{k}</b>
                  {v}
                </div>
              ))}
              {m.facts.next && <p>Next · {m.facts.next}</p>}
              <small>{prompt(m.stage, m.from)}</small>
            </details>
          </article>
        ))}
        {!messages.length && <p>No correspondence in this view.</p>}
      </section>
    </>
  );
}
export default function Dashboard({ start }: { start: string }) {
  const [d, set] = useState<Data>();
  const [selected, select] = useState("");
  const [panel, show] = useState("Sales");
  const [at, time] = useState("");
  const [busy, wait] = useState(true);
  const [error, fail] = useState("");
  const seq = useRef(0);
  const s = d?.sales.find((x) => x.id === selected);
  async function load(
    view: string,
    scope = "",
    action?: Values,
    keep = "",
    tab = "Sales",
  ) {
    const call = ++seq.current;
    wait(true);
    fail("");
    try {
      const res = await fetch(
        "/api/campaigns?" + new URLSearchParams({ view, scope }),
        action
          ? {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(action),
            }
          : { cache: "no-store" },
      );
      const data = await res.json();
      if (call !== seq.current) return;
      if (!res.ok) throw Error(data.message || "Unable to load campaigns.");
      const updated: Data = data;
      const preview =
        updated.demo && (view === "photography" || view === "negotiation");
      const target = preview
        ? updated.scope
        : action?.kind === "start"
          ? updated.sales[updated.sales.length - 1]?.id
          : keep;
      const found = updated.sales.find((x) => x.id === target);
      set(updated);
      select(found?.id || "");
      show(
        found
          ? preview
            ? view === "negotiation"
              ? "Campaign"
              : "Journey"
            : action?.kind === "start"
              ? "Journey"
              : tab
          : tab === "Directory" && updated.role === "admin"
            ? "Directory"
            : "Sales",
      );
      if (!at) time(local(updated.asOf));
    } catch (e) {
      if (call === seq.current)
        fail(e instanceof Error ? e.message : "Please refresh.");
    } finally {
      if (call === seq.current) wait(false);
    }
  }
  useEffect(() => {
    void load(start);
  }, [start]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!d)
    return (
      <main className={css.page}>
        <section>{error || "Opening dashboard…"}</section>
      </main>
    );
  const send: Submit = (kind, v = {}) => {
    void load(
      d.role,
      d.scope,
      { kind, ...v, id: selected, version: String(d.version), at },
      selected,
      panel,
    );
  };
  const go = (id = "", tab = "Sales") => {
    select(id);
    show(tab);
    window.scrollTo(0, 0);
  };
  function changeRole(role: string) {
    const scope =
      role === "agent"
        ? s?.agent
        : role === "seller"
          ? s?.id
          : role === "owner"
            ? s?.org
            : undefined;
    void load(
      role,
      scope || "",
      undefined,
      s?.id,
      role === "owner" ? "Sales" : panel,
    );
    window.scrollTo(0, 0);
  }
  const owner = d.role === "owner";
  const current = d.people.find((p) => p.id === d.scope);
  const title = s
    ? s.journey.propertyAddress.split(",")[0]
    : owner
      ? d.groups[0]?.name || "Member outcomes"
      : panel === "Directory"
        ? "Directory"
        : d.role === "admin"
          ? "Settled overview"
          : d.role === "agent"
            ? current?.name || d.agents[0]?.name || "Agent portfolio"
            : d.role === "seller"
              ? "My sales"
              : "Concierge desk";
  const args = { d, send };
  return (
    <main className={css.page}>
      <header>
        <Link href="/" aria-label="Settled home">
          <SettledLogo priority width={106} height={40} />
        </Link>
        <nav>
          <Link href="/sell">Sale plan</Link>
          <Link href="/reports">Property reports</Link>
          <Link href="/services">Services</Link>
        </nav>
        <span className={css.pill}>
          {d.demo ? "Private demo" : "Signed in"}
        </span>
      </header>
      <fieldset disabled={busy} aria-busy={busy} data-version={d.version}>
        {d.demo && (
          <div className={css.switcher}>
            <label>
              View as
              <select
                aria-label="View as"
                value={d.role}
                onChange={(e) => changeRole(e.target.value)}
              >
                {Object.entries(roles).map(([k, v]) => (
                  <option value={k} key={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            {d.people.length > 0 && (
              <select
                aria-label="Participant"
                value={d.scope}
                onChange={(e) => {
                  void load(d.role, e.target.value);
                }}
              >
                {d.people.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            )}
            <small>
              {owner
                ? "Illustrative earnings · No payments"
                : "Mock activity · No external emails"}
            </small>
            {!owner && (
              <label>
                Event time (AEST)
                <input
                  aria-label="Event time"
                  type="datetime-local"
                  value={at}
                  onChange={(e) => time(e.target.value)}
                />
              </label>
            )}
            {d.role === "admin" && (
              <button className={css.secondary} onClick={() => send("clock")}>
                Advance clock
              </button>
            )}
          </div>
        )}
        <div className={css.intro}>
          <div>
            <span className={css.eyebrow}>
              {roles[d.role]} / {dateLabel(d.asOf)}
            </span>
            <h1>{title}</h1>
            {s && (
              <p>
                {s.journey.sellerName} ·{" "}
                {s.journey.propertyAddress.split(",").slice(1).join(",")} ·{" "}
                {status(s)}
              </p>
            )}
          </div>
          <div className={css.filters}>
            {s ? (
              <button onClick={() => go()}>← All sales</button>
            ) : d.role === "admin" ? (
              ["Sales", "Directory"].map((t) => (
                <button
                  key={t}
                  aria-pressed={t === panel}
                  onClick={() => go("", t)}
                >
                  {t}
                </button>
              ))
            ) : null}
            <button
              onClick={() => load(d.role, d.scope, undefined, selected, panel)}
            >
              Refresh ↻
            </button>
          </div>
        </div>
        {s && (
          <div className={css.tabs}>
            {["Journey", "Campaign", "Email", "History"].map((t) => (
              <button
                aria-pressed={t === panel}
                key={t}
                onClick={() => show(t)}
              >
                {t}
              </button>
            ))}
            {d.role === "seller" && (
              <button
                type="button"
                onClick={() =>
                  document
                    .getElementById("seller-review")
                    ?.scrollIntoView({ block: "start" })
                }
              >
                Rate &amp; comment ↓
              </button>
            )}
          </div>
        )}
        {s && s.journey.currentState === "settled" && d.role === "seller" && (
          <CampaignRatings key={s.id} {...args} s={s} />
        )}
        <div
          key={
            (selected || panel === "Directory" ? d.version : "overview") +
            "-" +
            d.role +
            "-" +
            d.scope +
            "-" +
            selected
          }
        >
          {s ? (
            panel === "Email" ? (
              <Inbox {...args} s={s} />
            ) : panel === "Campaign" ? (
              <CampaignTab {...args} s={s} />
            ) : panel === "History" ? (
              <>
                <Timeline d={d} s={s} />
                <section>
                  <h2>Activity history</h2>
                  {s.history
                    .slice()
                    .reverse()
                    .map((e, i) => (
                      <div className={css.line} key={i}>
                        <div>
                          <small>
                            {stamp(e.at)} · {roles[e.actor]}
                          </small>
                          {e.action}
                        </div>
                      </div>
                    ))}
                </section>
              </>
            ) : (
              <Workflow {...args} s={s} />
            )
          ) : owner ? (
            <Earnings d={d} />
          ) : panel === "Directory" ? (
            <Setup {...args} />
          ) : (
            <Portfolio {...args} choose={(x) => go(x.id, "Journey")} />
          )}
        </div>
        {s &&
          !(s.journey.currentState === "settled" && d.role === "seller") && (
            <CampaignRatings
              key={d.role + s.id + s.journey.currentState}
              {...args}
              s={s}
            />
          )}
        <footer>
          {d.demo
            ? "Demonstration only. People, correspondence, timing and benefits are simulated. Sold dates and prices link to public sources where available."
            : "Activity is shown in Brisbane time."}
          {d.canFreeze && d.role === "admin" && panel === "Directory" && (
            <details>
              <summary>Save private example</summary>
              <p>Keep a fixed copy of this demonstration for review.</p>
              <button className={css.secondary} onClick={() => send("freeze")}>
                Save snapshot
              </button>
              {d.snapshot && <output>{d.snapshot}</output>}
            </details>
          )}
        </footer>
      </fieldset>
      {error && (
        <div role="alert" className={css.error}>
          {error} <button onClick={() => fail("")}>Dismiss</button>
        </div>
      )}
      {busy && (
        <div className={css.saving} role="status">
          Updating…
        </div>
      )}
    </main>
  );
}
