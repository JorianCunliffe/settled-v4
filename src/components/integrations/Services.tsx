"use client";
import { useEffect, useState } from "react";
import { sampleJourney } from "@/lib/seller-journey";
import { api, request, money, useBusy, type M } from "./client";
import s from "./Services.module.scss";

const base = "/journeys/" + sampleJourney.id;
const titles = {
  form_6: "Form 6 appointment",
  marketing_approval: "Photography & floor plan",
  conjunction: "Conjunction agreement",
  sale_contract: "Contract of sale",
};
type Kit = {
  orders: M["SignatureOrder"][];
  trackOrders: M["TrackOrder"][];
  checkOrder: M["CheckOrder"];
  modes: { docusign: boolean; bronid: boolean };
  approved: boolean;
  simulatedEnvelopes: string[];
  testCases: string[];
  pendingOwners: string[];
};
const tabs = ["Signing", "Identity checks", "Settlement"];
export default function Services() {
  const [kit, setKit] = useState<Kit>();
  const [data, setData] = useState<M["JourneyServices"]>();
  const [events, setEvents] = useState<M["Milestone"][]>([]);
  const [tab, setTab] = useState(0);
  const [form, setForm] = useState("");
  const [note, setNote] = useState("");
  const [when, setWhen] = useState("");
  const { run, busy, error } = useBusy();
  async function load() {
    const records = await request<M["JourneyServices"]>(base + "/services");
    const config = await request<Kit>(base + "/test-kit");
    const t = records.trackers[0];
    setEvents(
      t
        ? (
            await request<M["Timeline"]>(
              base + "/settlement-trackers/" + t.id + "/events",
            )
          ).events
        : [],
    );
    setData(records);
    setKit(config);
  }
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    setTab(
      params.has("check") || params.get("stage") === "identity"
        ? 1
        : params.get("stage") === "settlement"
          ? 2
          : 0,
    );
    setForm(params.get("check") ?? "");
    void run(load);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  function send(path: string, body: unknown, message = "") {
    void run(async () => {
      setNote("");
      await request(base + path, body);
      await load();
      setNote(message);
    });
  }
  function simulate(action: string, r: { id: string; version: number }) {
    send("/simulate/" + action, { id: r.id, expectedVersion: r.version });
  }
  const check = data?.checks[0],
    t = data?.trackers[0];
  const mockCheck = check && kit?.testCases.includes(check.id);
  return (
    <>
      <section className={s.intro}>
        <span>Private test sale</span>
        <h1>
          Sale <em>services</em>
        </h1>
        <p>{sampleJourney.propertyAddress}</p>
      </section>
      <div className={s.layout}>
        <aside>
          <div className={s.tabs}>
            {tabs.map((label, i) => (
              <button
                key={label}
                aria-pressed={i === tab}
                onClick={() => {
                  setTab(i);
                  setNote("");
                }}
              >
                0{i + 1} &nbsp; {label}
              </button>
            ))}
          </div>
          <p className={s.notice}>
            Practice only. These actions use synthetic records. They cannot
            appoint an agent, approve real spending or move money.
          </p>
          <button
            className={s.secondary}
            disabled={busy}
            onClick={() => void run(load)}
          >
            Refresh status
          </button>
        </aside>
        <fieldset className={s.main} disabled={busy} aria-live="polite">
          {error && <p role="alert">{error}</p>}
          {note && <p className={s.notice}>{note}</p>}
          {!kit || !data ? (
            <p>Loading sale services…</p>
          ) : tab === 0 ? (
            <>
              <div className={s.summary}>
                <span className={s.label}>
                  Docusign ·{" "}
                  {kit.modes.docusign ? "Developer sandbox" : "Simulation"}
                </span>
                <h2>Agreements & approvals</h2>
                <p>
                  Review each PDF before requesting a test signature.{" "}
                  {kit.approved
                    ? "The current photography quote has a sample approval."
                    : "Marketing spend is awaiting approval."}
                </p>
              </div>
              {kit.orders.map((order) => {
                const sig = data.signatures.find(
                  (x) => x.order.document.sha256 === order.document.sha256,
                );
                const mock = sig && kit.simulatedEnvelopes.includes(sig.id);
                return (
                  <article key={order.purpose} className={s.card}>
                    <span className={s.label}>
                      {sig?.status.replaceAll("_", " ") ?? "Draft"} · Revision{" "}
                      {order.document.revision}
                    </span>
                    <h3>
                      {titles[order.purpose]}{" "}
                      {order.totalAudCents && money(order.totalAudCents)}
                    </h3>
                    <div className={s.actions}>
                      <a
                        target="_blank"
                        rel="noreferrer"
                        className={s.secondary}
                        href={api + base + "/test-kit/" + order.purpose}
                      >
                        Preview PDF ↗
                      </a>
                      {(!sig ||
                        ["declined", "voided"].includes(sig.status)) && (
                        <button
                          className={s.primary}
                          onClick={() => send("/signatures", order)}
                        >
                          {kit.modes.docusign
                            ? "Send to test inbox"
                            : "Request signature"}
                        </button>
                      )}
                      {sig && sig.status === "sent" && (
                        <>
                          {mock && (
                            <>
                              <button
                                className={s.primary}
                                onClick={() => simulate("sign", sig)}
                              >
                                Simulate signing
                              </button>
                              <button
                                className={s.secondary}
                                onClick={() => simulate("decline", sig)}
                              >
                                Decline
                              </button>
                            </>
                          )}
                          <button
                            className={s.secondary}
                            onClick={() =>
                              send("/signatures/" + sig.id + "/void", {
                                expectedVersion: sig.version,
                                reason: "withdrawn",
                              })
                            }
                          >
                            Void request
                          </button>
                        </>
                      )}
                      {sig?.status === "completed" &&
                        (["signed", "certificate"] as const).map((k) => (
                          <a
                            className={s.secondary}
                            target="_blank"
                            rel="noreferrer"
                            key={k}
                            href={
                              api +
                              base +
                              "/signatures/" +
                              sig.id +
                              "/files/" +
                              k
                            }
                          >
                            {k === "signed" ? "Signed copy" : "Certificate"} ↗
                          </a>
                        ))}
                      {order.totalAudCents && (
                        <button
                          className={s.secondary}
                          onClick={() =>
                            send(
                              "/simulate/revise",
                              { quoteVersionId: order.quoteVersionId },
                              "Revised quote created. A new signature is required.",
                            )
                          }
                        >
                          Revise quote (+$25)
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </>
          ) : tab === 1 ? (
            <article className={s.card}>
              <span className={s.label}>
                bronID ·{" "}
                {(check ? !mockCheck : kit.modes.bronid)
                  ? "Developer sandbox"
                  : "Simulation"}
              </span>
              <h2>Seller identity check</h2>
              <p>
                Use fictional details only. A verified identity still requires a
                separate compliance decision.
              </p>
              {check && (
                <div className={s.fact}>
                  <strong>
                    {check.partyId === "trust_1"
                      ? "Sample family trust"
                      : "Jordan Lee"}{" "}
                    · {check.status.replaceAll("_", " ")}
                  </strong>
                </div>
              )}
              <div className={s.actions}>
                {(!check || check.status === "closed") && (
                  <>
                    <button
                      className={s.primary}
                      onClick={() => send("/aml-checks", kit.checkOrder)}
                    >
                      Start individual check
                    </button>
                    <button
                      className={s.secondary}
                      onClick={() =>
                        send("/aml-checks", {
                          ...kit.checkOrder,
                          partyId: "trust_1",
                          entityKind: "trust",
                        })
                      }
                    >
                      Simulate trust check
                    </button>
                  </>
                )}
                {check &&
                  check.status === "action_required" &&
                  (form === check.id && mockCheck ? (
                    <button
                      className={s.primary}
                      onClick={() => {
                        setForm("");
                        simulate("submit", check);
                      }}
                    >
                      Submit sample identity
                    </button>
                  ) : (
                    <button
                      className={s.primary}
                      onClick={() =>
                        void run(async () => {
                          const grant = await request<M["Launch"]>(
                            base + "/aml-checks/" + check.id + "/launch",
                            {},
                          );
                          window.location.assign(grant.url);
                        })
                      }
                    >
                      Open verification
                    </button>
                  ))}
                {check &&
                  check.status === "in_review" &&
                  kit.pendingOwners.includes(check.id) && (
                    <button
                      className={s.primary}
                      onClick={() => simulate("beneficiary", check)}
                    >
                      Verify sample beneficial owner
                    </button>
                  )}
                {check &&
                  check.status === "in_review" &&
                  mockCheck &&
                  (
                    [
                      "satisfied",
                      "request_information",
                      "escalate",
                      "do_not_proceed",
                    ] as const
                  ).map((d) => (
                    <button
                      key={d}
                      disabled={
                        d === "satisfied" &&
                        kit.pendingOwners.includes(check.id)
                      }
                      className={d === "satisfied" ? s.primary : s.secondary}
                      onClick={() =>
                        send(
                          "/aml-checks/" + check.id + "/reviews",
                          {
                            decision: d,
                            expectedVersion: check.version,
                            policyVersionId: kit.checkOrder.policyVersionId,
                            evidenceId: check.id,
                          },
                          "Test review recorded · " + d.replaceAll("_", " "),
                        )
                      }
                    >
                      {d === "satisfied"
                        ? "Complete test review"
                        : d.replaceAll("_", " ")}
                    </button>
                  ))}
                {check && check.status === "in_review" && !mockCheck && (
                  <p>Review the sandbox result in bronID.</p>
                )}
              </div>
            </article>
          ) : (
            <article className={s.card}>
              <span className={s.label}>
                {t?.source === "practitioner" ? "Practitioner" : "PEXA"} ·
                Simulation
              </span>
              <h2>Settlement timeline</h2>
              <p>
                Follow progress on the sample contract. Settlement and receipt
                of funds are separate confirmations.
              </p>
              {(!t || t.status === "closed") && (
                <div className={s.actions}>
                  {kit.trackOrders.map((o) => (
                    <button
                      key={o.source}
                      className={s.primary}
                      onClick={() => send("/settlement-trackers", o)}
                    >
                      {o.source === "pexa"
                        ? "Simulate PEXA link"
                        : "Use practitioner updates"}
                    </button>
                  ))}
                </div>
              )}
              {t && (
                <>
                  {t.status === "active" && t.source === "practitioner" && (
                    <label>
                      Test settlement time (your local time)
                      <input
                        type="datetime-local"
                        value={when}
                        onChange={(e) => setWhen(e.target.value)}
                      />
                    </label>
                  )}
                  <div className={s.actions}>
                    {t.status === "active" &&
                      (t.source === "pexa" ? (
                        <>
                          <button
                            className={s.primary}
                            onClick={() => simulate("reschedule", t)}
                          >
                            Simulate one-day delay
                          </button>
                          <button
                            className={s.secondary}
                            onClick={() => simulate("settle", t)}
                          >
                            Simulate settlement
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            className={s.primary}
                            disabled={!when}
                            onClick={() =>
                              send("/settlement-trackers/" + t.id + "/events", {
                                expectedVersion: t.version,
                                kind: t.latest ? "rescheduled" : "scheduled",
                                occurredAt: new Date().toISOString(),
                                scheduledAt: new Date(when).toISOString(),
                                evidenceId: "practice_confirmation",
                              })
                            }
                          >
                            Confirm test date
                          </button>
                          {t.latest && (
                            <button
                              className={s.secondary}
                              onClick={() =>
                                send(
                                  "/settlement-trackers/" + t.id + "/events",
                                  {
                                    expectedVersion: t.version,
                                    kind: "completed",
                                    occurredAt: new Date().toISOString(),
                                    evidenceId: "practice_confirmation",
                                  },
                                )
                              }
                            >
                              Confirm sample settlement
                            </button>
                          )}
                        </>
                      ))}
                    <button
                      className={s.secondary}
                      onClick={() =>
                        send(
                          "/settlement-trackers/" + t.id + "/revoke",
                          {
                            reason: "consent_withdrawn",
                            expectedVersion: t.version,
                          },
                          "Access revoked. This timeline is no longer available.",
                        )
                      }
                    >
                      Revoke access
                    </button>
                  </div>
                  {events.map((event) => (
                    <div key={event.eventId} className={s.fact}>
                      <strong>
                        {event.kind} ·{" "}
                        {event.source === "pexa"
                          ? "PEXA simulation"
                          : "Test practitioner"}
                      </strong>
                      <p>
                        {new Date(
                          event.scheduledAt ?? event.occurredAt,
                        ).toLocaleString("en-AU", {
                          dateStyle: "medium",
                          timeStyle: "short",
                        })}
                      </p>
                    </div>
                  ))}
                </>
              )}
            </article>
          )}
        </fieldset>
      </div>
    </>
  );
}
