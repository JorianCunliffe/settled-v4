import { useState } from "react";
import Link from "next/link";
import { data, money, when, type Row, type Send } from "./Members";

type Props = { me: Row; send: Send; refId: string };
export function Offer({ me, send, refId }: Props) {
  const groups = me.offers.filter((r: Row) => r.id === refId),
    p = groups[0];
  const [sponsor, set] = useState(""),
    [units, qty] = useState(1);
  const request = me.requests.find((r: Row) => r.pool === refId);
  if (!p)
    return <p>Group unavailable. Check your eligibility or contact support.</p>;
  const host = sponsor || p.host;
  const slots = me.inventory.filter((r: Row) => r.pool === refId);
  return (
    <>
      <small>
        {p.category} · {p.area}
      </small>
      <h1>{p.spec}</h1>
      <p>{p.terms}</p>
      <label>
        Sponsoring organisation
        <select value={host} onChange={(e) => set(e.target.value)}>
          {groups.map((r: Row) => (
            <option value={r.host} key={r.host}>
              {me.affiliations.find((a: Row) => a.host === r.host)?.name}
            </option>
          ))}
        </select>
      </label>
      {["closed", "paused"].includes(p.state) ? (
        <p>This group is {p.state}. Existing bookings remain in Member home.</p>
      ) : (
        <>
          <details open={!slots.length}>
            <summary>Register interest</summary>
            <p>
              No deposit or commitment. You decide when the final price is
              available.
            </p>
            <form
              onSubmit={(e) => {
                const d = data(e);
                send(
                  "requests/" + p.id,
                  {
                    host,
                    area: d.area,
                    units: +d.units,
                    dates: d.dates,
                    budget: d.budget ? Math.round(+d.budget * 100) : undefined,
                    state: "interested",
                    revision: request?.revision || 0,
                  },
                  () => "Interest saved.",
                );
              }}
            >
              <label>
                Postcode
                <input name="area" required defaultValue={p.area} />
              </label>
              <label>
                Units
                <input
                  name="units"
                  required
                  type="number"
                  min="1"
                  max="100"
                  defaultValue={request?.units || 1}
                />
              </label>
              <label>
                Preferred dates
                <input name="dates" required defaultValue={request?.dates} />
              </label>
              <label>
                Budget ($, optional)
                <input
                  name="budget"
                  type="number"
                  min="0"
                  defaultValue={request?.budget ? request.budget / 100 : ""}
                />
              </label>
              <button>
                {request?.state === "interested"
                  ? "Update interest"
                  : "Save interest"}
              </button>
            </form>
            {request?.state === "interested" && (
              <button
                onClick={() =>
                  send("requests/" + p.id, {
                    ...request,
                    area: p.area,
                    budget: undefined,
                    state: "withdrawn",
                  })
                }
              >
                Withdraw interest
              </button>
            )}
          </details>
          {p.state === "open" &&
            me.ordering &&
            (slots.length ? (
              <>
                <h2>Available times</h2>
                {slots.map((r: Row) => {
                  const t = r.details;
                  return (
                    <section key={r.slot}>
                      <small>{when(r.starts)}</small>
                      <h2>
                        {t.name} · {money(t.price)} each
                      </h2>
                      <p>
                        {t.includes}. Excludes {t.excludes}. {t.terms}.{" "}
                        {t.allocation}.
                      </p>
                      <p>
                        Cancellation · {t.cancel}
                        <br />
                        Book by {when(r.closes)} · {t.contact}
                      </p>
                      <form
                        onSubmit={(e) => {
                          const d = data(e);
                          send(
                            "orders",
                            {
                              pool: p.id,
                              revision: r.revision,
                              host,
                              slot: r.slot,
                              units,
                              amount: units * t.price,
                              accepted: true,
                              address: d.address,
                            },
                            (r) => {
                              location.assign("/orders/" + r.id);
                            },
                          );
                        }}
                      >
                        <label>
                          Quantity (up to {r.units})
                          <input
                            type="number"
                            required
                            min="1"
                            max={r.units}
                            value={units || ""}
                            onChange={(e) => qty(+e.target.value)}
                          />
                        </label>
                        {t.address && (
                          <label>
                            Service address
                            <input
                              required
                              name="address"
                              autoComplete="street-address"
                            />
                          </label>
                        )}
                        <label>
                          <input required type="checkbox" />I agree to the price
                          and terms. Share my mobile, booking details
                          {t.address ? " and address" : ""} with {t.name}. I pay
                          the supplier after service.
                        </label>
                        <button>
                          Confirm {money(units * t.price)} booking
                        </button>
                      </form>
                    </section>
                  );
                })}
              </>
            ) : (
              <button
                onClick={() =>
                  send(
                    "waitlist",
                    { host, pool: p.id },
                    () => "Added to waitlist. No automatic booking.",
                  )
                }
              >
                Join waitlist
              </button>
            ))}
        </>
      )}
      <Link href="/members">My bookings</Link>
    </>
  );
}
export function Receipt({ me, send, refId }: Props) {
  const o = me.orders.find((r: Row) => r.id === refId);
  if (!o) return <p>Booking unavailable.</p>;
  const t = o.snapshot;
  return (
    <>
      <small>Booking · {o.state}</small>
      <h1>{t.spec}</h1>
      <article>
        <h2>
          {money(o.price * o.units)} · {o.units} units
        </h2>
        <p>
          {when(t.starts)}
          <br />
          {t.name} · {t.contact}
        </p>
        <p>
          {t.terms}. {t.includes}. Excludes {t.excludes}. Cancellation ·{" "}
          {t.cancel}
        </p>
        <p>
          Reference {o.id}
          <br />
          Sponsor ·{" "}
          {me.affiliations.find((a: Row) => a.host === o.host)?.name || o.host}
        </p>
        <p>
          {o.disputed
            ? "Disputed · awaiting review"
            : o.state === "cancelled"
              ? "Cancelled"
              : o.paid
                ? "Payment recorded"
                : "Pay supplier after service"}{" "}
          ·{" "}
          {o.ack
            ? "Acknowledged"
            : o.state === "booked"
              ? "Awaiting confirmation by " + when(o.deadline)
              : o.state}
        </p>
        {t.comparison != null && (
          <p>
            Comparable price {money(t.comparison)} per unit on {when(t.asOf)}.{" "}
            {t.comparison < o.price && "A lower price was available."}
          </p>
        )}
        {t.comparison != null &&
          me.history
            .filter((x: Row) => x.booking === o.id)
            .map((x: Row) => (
              <p key={x.at}>
                {x.units < 0 ? "Refund adjustment" : "Verified saving"} ·{" "}
                {money(x.amount)}
              </p>
            ))}
        <button onClick={() => window.print()}>Print receipt</button>
      </article>
      {o.state === "booked" && !o.paid && (
        <details>
          <summary>Cancel booking</summary>
          <p>{t.cancel}</p>
          <button onClick={() => send("orders/" + o.id + "/cancel", {})}>
            Confirm cancellation
          </button>
        </details>
      )}
      {me.changes
        .filter((r: Row) => r.booking === o.id)
        .map((r: Row) => (
          <section key={r.id}>
            <h2>Proposed change</h2>
            <p>
              {r.spec} · {r.terms}. Your original booking stands unless you
              accept.
            </p>
            <button
              onClick={() =>
                send("orders/" + o.id + "/accept", {
                  change: r.id,
                  accepted: true,
                })
              }
            >
              Accept {money(r.price * o.units)} change
            </button>
          </section>
        ))}
      <section>
        <h2>Get help with this order</h2>
        <form onSubmit={(e) => send("cases", { order: o.id, ...data(e) })}>
          <label>
            Issue
            <select name="kind">
              {[
                "contact",
                "no-show",
                "damage",
                "failure",
                "withdrawal",
                "dispute",
              ].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <label>
            Tell us what happened
            <textarea name="details" required />
          </label>
          <button>Open case</button>
        </form>
      </section>
    </>
  );
}
