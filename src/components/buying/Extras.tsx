import { useEffect, useState } from "react";
import { api, data, money, when, type Row, type Send } from "./Members";
type Props = { me: Row; send: Send };
function Sponsor({ me }: { me: Row }) {
  return (
    <label>
      Organisation
      <select name="host" required>
        {me.affiliations.map((a: Row) => (
          <option key={a.host} value={a.host}>
            {a.name}
          </option>
        ))}
      </select>
    </label>
  );
}
export function Introduction({ me, send }: Props) {
  const [recipients, set] = useState<Row[]>([]);
  useEffect(() => {
    api("recipients")
      .then(set)
      .catch(() => set([]));
  }, []);
  return (
    <>
      {me.comparisons.length > 0 &&
        recipients.map((r) => (
          <details key={r.id}>
            <summary>Request contact from {r.name}</summary>
            <p>
              {r.purpose}. Interests · {r.interests}. Only the name and email
              below and this purpose go to {r.name}. Your quotes and shopping
              stay private. Enable property contact in Member home before
              requesting contact.
            </p>
            <form
              onSubmit={(e) => {
                const d = data(e);
                send("introductions", {
                  ...d,
                  recipient: r.id,
                  quote: me.comparisons[0].id,
                  interests: r.interests,
                  purpose: r.purpose,
                  priorContact: false,
                  appointed: false,
                  authorise: true,
                });
              }}
            >
              <Sponsor me={me} />
              <label>
                Your name
                <input required name="name" />
              </label>
              <label>
                Contact email
                <input name="email" type="email" required />
              </label>
              <label>
                <input type="checkbox" required />I have no existing appointment
                or previous contact with this agent for this work.
              </label>
              <label>
                <input type="checkbox" required />I authorise this introduction
                to {r.name}.
              </label>
              <button>Request introduction</button>
            </form>
          </details>
        ))}
      {me.authorities.map((a: Row) => (
        <section key={a.id}>
          <p>
            {a.scope.recipient} · {a.state}
          </p>
          {a.state === "pending" && (
            <button onClick={() => send("withdraw", { authority: a.id })}>
              Withdraw before release
            </button>
          )}
          {a.state === "released" && me.managed && (
            <details>
              <summary>Instruct Settled to manage a sale</summary>
              <p>
                This creates or links a managed sale with {a.scope.recipient}{" "}
                and your selected organisation. The property mailbox needs
                separate permission.
              </p>
              <form
                onSubmit={(e) => {
                  const d = data(e);
                  send(
                    "instructions",
                    {
                      ...d,
                      target: +d.target,
                      authority: a.id,
                      instruction: a.id,
                      instruct: true,
                    },
                    (r) => {
                      location.assign("/dashboard?view=seller&sale=" + r.id);
                    },
                  );
                }}
              >
                <label>
                  Property address
                  <input required name="address" />
                </label>
                <label>
                  Property description
                  <input required name="description" />
                </label>
                <label>
                  Target ($)
                  <input required type="number" min="1" name="target" />
                </label>
                <label>
                  Membership reference
                  <input required name="member" />
                </label>
                <label>
                  <input required type="checkbox" />I instruct Settled to start
                  this sale.
                </label>
                <button>Confirm seller instruction</button>
              </form>
            </details>
          )}
        </section>
      ))}
    </>
  );
}
export function Extras({ me, send }: Props) {
  const [items, set] = useState<Row[]>();
  return (
    <>
      {me.catalogue && (
        <section>
          <h2>Local benefits</h2>
          <form
            onSubmit={(e) => {
              set([]);
              api("catalogue/" + data(e).area)
                .then(set)
                .catch(() => set([]));
            }}
          >
            <label>
              Postcode
              <input name="area" pattern="4[0-9]{3}" required />
            </label>
            <button>Find benefits</button>
          </form>
          {items?.length === 0 && <p>No verified offers available.</p>}
          {items?.map(({ id, detail: d, remaining }) => (
            <article key={id}>
              <h3>
                {d.title} ·{" "}
                {money(
                  d.price + (d.travel ? d.travel.tax + d.travel.charges : 0),
                )}
              </h3>
              <p>
                {d.eligibility}. Excludes {d.exclusions}. Until {when(d.until)}{" "}
                · {remaining} available. Reference {d.reference}
              </p>
              {d.travel && (
                <p>
                  {when(d.travel.from)} to {when(d.travel.to)} ·{" "}
                  {d.travel.guests} guests. {d.travel.cancel}.{" "}
                  {d.travel.sharing
                    ? "Household sharing permitted."
                    : "Individual only."}
                </p>
              )}
            </article>
          ))}
          {me.discounts.map((r: Row) => (
            <p key={r.source}>
              {r.state} · {money(+r.discount)}
            </p>
          ))}
        </section>
      )}
      {me.planning && (
        <details>
          <summary>Plan a purchase or request a review</summary>
          <p>
            No order or referral. Alerts require the future deals preference.
          </p>
          <form
            onSubmit={(e) => {
              const d = data(e);
              send("plans", {
                ...d,
                alert: !!d.alert,
                budget: Math.round(+d.budget * 100),
                target: new Date(d.target + "T12:00:00+10:00").toISOString(),
              });
            }}
          >
            <Sponsor me={me} />
            <label>
              Type
              <select name="kind">
                <option value="purchase">Purchase</option>
                <option value="bill">Bill review</option>
                <option value="moving">Moving services</option>
              </select>
            </label>
            <label>
              Category
              <input required name="category" />
            </label>
            <label>
              Specification
              <input required name="spec" />
            </label>
            <label>
              Postcode
              <input required name="area" />
            </label>
            <label>
              Target date
              <input type="date" required name="target" />
            </label>
            <label>
              Budget ($)
              <input type="number" required name="budget" />
            </label>
            <label>
              <input type="checkbox" name="alert" />
              Alert me to matching groups
            </label>
            <button>Save plan</button>
          </form>
          {me.plans.map((p: Row) => (
            <p key={p.id}>
              {p.detail.spec} · {when(p.detail.target)}{" "}
              <button onClick={() => send("stop-plan", { id: p.id })}>
                Withdraw plan
              </button>
            </p>
          ))}
        </details>
      )}
      {me.records && (
        <details>
          <summary>Private home records</summary>
          <form
            onSubmit={(e) => {
              const d = data(e);
              send("records", {
                ...d,
                optIn: true,
                cost: Math.round(+d.cost * 100),
                estimate: Math.round(+d.estimate * 100),
              });
            }}
          >
            <label>
              Maintenance
              <input required name="maintenance" />
            </label>
            <label>
              Document reference
              <input required name="document" />
            </label>
            <label>
              Moving plans
              <input required name="moving" />
            </label>
            <label>
              Cost ($)
              <input type="number" required name="cost" />
            </label>
            <label>
              Estimate ($)
              <input type="number" required name="estimate" />
            </label>
            <label>
              <input type="checkbox" required />
              Save this private record
            </label>
            <button>Save home record</button>
          </form>
          {me.personal.map(({ detail: d }: Row, i: number) => (
            <article key={i}>
              {d.maintenance} · {money(d.cost)} · {d.document} · {d.moving} ·
              Estimate {money(d.estimate)}
            </article>
          ))}
        </details>
      )}
    </>
  );
}
