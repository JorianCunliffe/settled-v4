"use client";
import { useEffect, useState, useRef, FormEvent } from "react";
import { usePathname } from "next/navigation";
import { Offer, Receipt } from "./Shopping";
import { Introduction, Extras } from "./Extras";
import Link from "next/link";
import SettledLogo from "@/components/common/SettledLogo";
import s from "./member.module.scss";
export type Row = Record<string, any>;
export const money = (n: number) =>
  new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD" }).format(
    n / 100,
  );
export const when = (d: string) =>
  new Date(d).toLocaleString("en-AU", {
    timeZone: "Australia/Brisbane",
    dateStyle: "medium",
    timeStyle: "short",
  }) + " QLD";
export function data(e: FormEvent<HTMLFormElement>) {
  e.preventDefault();
  return Object.fromEntries(new FormData(e.currentTarget)) as Record<
    string,
    string
  >;
}
export async function api(
  path: string,
  body?: Row,
  key = crypto.randomUUID() as string,
) {
  const method = body
    ? path === "preferences" || path.startsWith("requests/")
      ? "PUT"
      : "POST"
    : "GET";
  const r = await fetch("/api/buying/" + path, {
    method,
    headers: { "Content-Type": "application/json", "Idempotency-Key": key },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  const result = await r.json();
  if (!r.ok) throw Error(result.message || "Try again later.");
  return result;
}
export type Send = (
  path: string,
  body: Row,
  success?: (r: Row) => string | void,
) => Promise<void>;
function Comparison({ me, send }: { me: Row; send: Send }) {
  const [result, set] = useState<number[]>([]);
  const [prior, setPrior] = useState<Row>();
  function compare(e: FormEvent<HTMLFormElement>) {
    const d = data(e);
    const quotes = ["A", "B"].map((k) => ({
      price: Math.round(+d[k + "price"] * 100),
      rate: Math.round(+d[k + "rate"] * 100),
      marketing: Math.round(+d[k + "marketing"] * 100),
      other: Math.round(+d[k + "other"] * 100),
      withdrawal: Math.round(+d[k + "withdrawal"] * 100),
      inclusions: d[k + "inclusions"],
      basis: "percent",
    }));
    send("comparisons", { quotes, previous: prior?.id }, (r) => {
      set(r.net);
      return "Saved privately.";
    });
  }
  return (
    <>
      <h1>Compare two agent quotes</h1>
      <p>
        Only you can see these inputs. Saving does not start a sale or contact
        an agent. Include GST in each charge. Withdrawal costs apply only if you
        leave before sale.
      </p>
      <form key={prior?.id} onSubmit={compare}>
        {["A", "B"].map((k, i) => (
          <fieldset key={k}>
            <legend>Quote {k}</legend>
            {Object.entries({
              price: "Sale price ($)",
              rate: "Commission (%)",
              marketing: "Marketing ($)",
              other: "Other sale costs ($)",
              withdrawal: "Withdrawal costs ($)",
              inclusions: "What’s included",
            }).map(([key, label]) => (
              <label key={key}>
                {label}
                <input
                  required
                  name={k + key}
                  type={key === "inclusions" ? "text" : "number"}
                  min="0"
                  step=".01"
                  defaultValue={
                    prior
                      ? key === "inclusions"
                        ? prior.quotes[i][key]
                        : prior.quotes[i][key] / 100
                      : undefined
                  }
                />
              </label>
            ))}
          </fieldset>
        ))}
        <button>Save privately and compare</button>
      </form>
      {result.length > 0 && (
        <article>
          After costs, A leaves {money(result[0])} and B leaves{" "}
          {money(result[1])}. Difference{" "}
          {money(Math.abs(result[0] - result[1]))}.
        </article>
      )}
      {me.comparisons.map((r: Row) => (
        <button
          key={r.id}
          onClick={() => {
            setPrior(r);
            window.scrollTo(0, 0);
          }}
        >
          Revise {when(r.at)}
        </button>
      ))}
      <button
        onClick={() =>
          send("support", { kind: "comparison", details: "Request staff help" })
        }
      >
        Ask Settled for help
      </button>
      {me.introductions && <Introduction me={me} send={send} />}
    </>
  );
}
export default function Members() {
  const path = usePathname(),
    join = path.startsWith("/join/"),
    verify = path === "/join/verify";
  const [me, setMe] = useState<Row>(),
    [preview, setPreview] = useState<Row>(),
    [message, msg] = useState(""),
    [area, setArea] = useState(""),
    [busy, setBusy] = useState(false);
  const lock = useRef(false);
  useEffect(() => {
    if (path.startsWith("/members/pass/")) {
      api("open/" + path.split("/")[3], {})
        .then(() => location.replace("/members"))
        .catch((e) => {
          if (e.message === "sign in required")
            location.replace("/signin?from=" + encodeURIComponent(path));
          else msg("Pass unavailable. Sign in from Member home.");
        });
      return;
    }
    if (join && !verify) {
      const code = path.split("/")[2];
      sessionStorage.setItem("placement", code);
      api("preview/" + code)
        .then(setPreview)
        .catch(() =>
          msg(
            "Invitation unavailable or expired. Ask the issuing organisation for a new link.",
          ),
        );
    } else
      api("me")
        .then(setMe)
        .catch((e) => {
          if (e.message === "sign in required")
            location.replace("/signin?from=" + encodeURIComponent(path));
          else
            msg(
              "Member access is unavailable. Please contact your issuing organisation.",
            );
        });
  }, [join, verify, path]);
  const send: Send = async (route, body, success) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    msg("");
    const fingerprint = JSON.stringify([route, body]);
    const digest = Array.from(
      new Uint8Array(
        await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(fingerprint),
        ),
      ),
    ).join("-");
    const key = sessionStorage.getItem(digest) || crypto.randomUUID();
    sessionStorage.setItem(digest, key);
    try {
      const r = await api(route, body, key);
      sessionStorage.removeItem(digest);
      msg(
        success?.(r) ||
          (r.status === "open" ? "Support reference " + r.id : "Saved."),
      );
      setMe(await api("me"));
    } catch (e) {
      msg(e instanceof Error ? e.message : "Try again.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  return (
    <main className={s.page} aria-busy={busy}>
      <header>
        <Link href="/" aria-label="Settled home">
          <SettledLogo width={112} height={42} />
        </Link>
        <nav>
          <Link href="/members">Member home</Link>
          <Link href="/dashboard?view=seller">Property dashboard</Link>
        </nav>
      </header>
      <div role="status">{message}</div>
      {join && !verify && preview && (
        <>
          <small>{preview.name} · Member invitation</small>
          <h1>{preview.property ? "Check your agent quote" : preview.spec}</h1>
          <p>{preview.copy}</p>
          {!preview.property && (
            <section>
              <h2>
                {preview.state === "open" ? "Firm offer" : "Register interest"}
              </h2>
              <p>{preview.terms}</p>
              {preview.price && (
                <p>
                  {money(+preview.price)} per unit · closes{" "}
                  {when(preview.closes)}
                </p>
              )}
              <p>
                {preview.area} · {when(preview.from)} to {when(preview.to)}
              </p>
              <label>
                Check my area
                <input
                  inputMode="numeric"
                  maxLength={4}
                  value={area}
                  onChange={(e) => setArea(e.target.value)}
                />
              </label>
              {area.length === 4 && area !== preview.area && (
                <p>
                  Outside the service area.{" "}
                  <Link href="/members#support">Request a local alert</Link>
                </p>
              )}
            </section>
          )}
          <p>
            Invitation closes {when(preview.expires)}. Use your existing card or
            rewards programme. No subscription or property enquiry required.
          </p>
          {(preview.property || area === preview.area) && (
            <a className={s.action} href="/join/verify">
              Verify my number
            </a>
          )}
        </>
      )}
      {verify && me && (
        <section>
          <small>Mobile verified</small>
          <h1>Confirm your membership</h1>
          <p>
            Enter the private code supplied by your organisation. We use your
            number for service updates. We never share your shopping history
            with your organisation.
          </p>
          <form
            onSubmit={(e) => {
              const d = data(e);
              send(
                "claims",
                {
                  code: sessionStorage.getItem("placement"),
                  proof: d.proof,
                  join: d.join || undefined,
                },
                (r) => {
                  location.assign(r.path);
                },
              );
            }}
          >
            <label>
              Membership code
              <input name="proof" autoComplete="off" required />
            </label>
            <label>
              Household invitation (optional)
              <input name="join" autoComplete="off" />
            </label>
            <button disabled={busy}>Confirm membership</button>
          </form>
          <button
            onClick={() =>
              send("claims", { code: sessionStorage.getItem("placement") })
            }
          >
            Request manual review
          </button>
        </section>
      )}
      {me &&
        !join &&
        (path.startsWith("/buy/") ? (
          <Offer me={me} send={send} refId={path.split("/")[2]} />
        ) : path.startsWith("/orders/") ? (
          <Receipt me={me} send={send} refId={path.split("/")[2]} />
        ) : path === "/members/compare" && me.compare ? (
          <Comparison me={me} send={send} />
        ) : (
          <>
            <small>Settled · Member benefits</small>
            <h1>What do you need next?</h1>
            <article>
              <small>Verified savings</small>
              <h2>{money(me.savings || 0)}</h2>Only completed, paid purchases
              count. Refunds reduce the total.
            </article>
            {me.orders.map((o: Row) => (
              <section key={o.id}>
                <small>
                  {o.state} · {when(o.snapshot.starts)}
                </small>
                <h2>{o.snapshot.spec}</h2>
                <Link href={"/orders/" + o.id}>
                  Receipt and support · {money(o.units * o.price)}
                </Link>
              </section>
            ))}
            {me.requests.map((r: Row) => (
              <p key={r.pool}>
                <Link href={"/buy/" + r.pool}>
                  {r.pool} · {r.units} · {r.state}
                </Link>
              </p>
            ))}
            <Extras me={me} send={send} />
            {me.pass && me.affiliations.length > 0 && (
              <section>
                <h2>Add to wallet</h2>
                <p>
                  Optional · Your pass opens this private page after sign-in.
                  You can also bookmark this page or print a booking.
                </p>
                {["apple", "google"].map((provider) => {
                  const r = me.passes.find((x: Row) => x.provider === provider);
                  return (
                    <div key={provider}>
                      <button
                        onClick={() =>
                          send("passes", {
                            host: me.affiliations[0].host,
                            provider,
                            replace: !!r,
                          })
                        }
                      >
                        {r ? "Replace" : "Request"}{" "}
                        {provider === "apple" ? "Apple" : "Google"} Wallet pass
                      </button>
                      {r && (
                        <>
                          <span>{r.state}</span>
                          {r.link && (
                            <a href={r.link} referrerPolicy="no-referrer">
                              Save pass
                            </a>
                          )}
                          <button
                            onClick={() =>
                              send("passes", {
                                host: me.affiliations[0].host,
                                provider,
                                revoke: true,
                              })
                            }
                          >
                            Revoke
                          </button>
                        </>
                      )}
                    </div>
                  );
                })}
              </section>
            )}
            {me.offers.length === 0 && (
              <p>
                Use an invitation from your organisation or request a category
                below.
              </p>
            )}
            {me.offers.map((o: Row) => (
              <section key={o.id + o.host}>
                <small>
                  {o.area} · {o.state}
                </small>
                <h2>{o.spec}</h2>
                <p>{o.terms}</p>
                <Link href={"/buy/" + o.id}>View group</Link>
              </section>
            ))}
            {me.compare && (
              <Link href="/members/compare">Check my agent quote</Link>
            )}
            <section>
              <h2>Your choices</h2>
              <p>
                We keep necessary service notices with each booking. All other
                contact is optional.
              </p>
              {Object.entries({
                deals: "Future deals",
                property: "Property contact",
                measurement: "Optional usage measurement",
              }).map(([purpose, label]) => (
                <label key={purpose}>
                  <input
                    type="checkbox"
                    checked={
                      !!me.choices.find((r: Row) => r.purpose === purpose)
                        ?.allowed
                    }
                    disabled={busy}
                    onChange={(e) =>
                      send("preferences", {
                        purpose,
                        allowed: e.target.checked,
                        version: "v1",
                      })
                    }
                  />
                  {label}
                </label>
              ))}
              {me.affiliations.map((a: Row) => (
                <details key={a.host}>
                  <summary>{a.name} · Invite another adult</summary>
                  <p>
                    Share only with your household. They must verify separately.
                    Histories stay private.
                  </p>
                  <button
                    onClick={() => {
                      const code = crypto.randomUUID();
                      send(
                        "household",
                        { code, host: a.host },
                        () => "Private household code for 24 hours · " + code,
                      );
                    }}
                  >
                    Create invitation
                  </button>
                </details>
              ))}
            </section>
          </>
        ))}
      {me && (
        <section id="support">
          <h2>Help and requests</h2>
          <form onSubmit={(e) => send("support", data(e))}>
            <label>
              How can we help?
              <select name="kind">
                <option value="category">Suggest a purchase</option>
                <option value="alert">Local alert</option>
                <option value="recovery">
                  Change phone or recover account
                </option>
                <option value="correction">Correct a record</option>
                <option value="closure">Close account</option>
                <option value="access">Access my data</option>
              </select>
            </label>
            <label>
              Details
              <textarea required name="details" />
            </label>
            <button>Send request</button>
          </form>
          {me.cases.map((r: Row) => (
            <p key={r.id}>
              {r.kind} · {r.status} · {r.id}
              <br />
              Next response by {when(r.due)} {r.remedy}
            </p>
          ))}
        </section>
      )}
      <footer>
        <Link href="/members#support">Get help</Link> ·{" "}
        <Link href="/members">Current offers</Link>
      </footer>
    </main>
  );
}
