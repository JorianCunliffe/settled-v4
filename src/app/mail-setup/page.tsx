"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import SettledLogo from "@/components/common/SettledLogo";
import styles from "./page.module.scss";

const endpoint = "/api/campaigns/resend/setup";
const domain = "mail.settled360.com";
const steps = [
  ["signin", "Administrator"],
  ["connect", "Resend"],
  ["domain", "Mail domain"],
  ["dns", "DNS records"],
  ["webhook", "Webhook"],
] as const;
type Step = (typeof steps)[number][0] | "ready" | "repair" | "unavailable";
type RecordRow = {
  type: string;
  name: string;
  value: string;
  priority?: number;
  status?: string;
};
type Setup = { step: Step; domain: string; records?: RecordRow[]; reason?: string };
type Action = "code" | "verify" | "connect" | "domain" | "check" | "webhook" | "disconnect";

async function request(payload?: { action: Action; phone?: string; code?: string }) {
  const response = await fetch(endpoint, {
    method: payload ? "POST" : "GET",
    headers: payload ? { "Content-Type": "application/json" } : {},
    body: payload ? JSON.stringify(payload) : undefined,
    cache: "no-store",
    credentials: "same-origin",
    redirect: "error",
    signal: AbortSignal.timeout(30000),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    throw new Error(
      typeof result?.message === "string"
        ? result.message
        : "Unable to check setup. Refresh to try again.",
    );
  }
  return result;
}

function DnsField({ label, value }: { label: string; value: string }) {
  const [state, change] = useState("");
  return (
    <div className={styles.field}>
      <span>{label}</span>
      <code>{value}</code>
      <button
        className={styles.copy}
        type="button"
        aria-label={"Copy " + label.toLowerCase()}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            change("Copied");
          } catch {
            change("Select the text to copy it.");
          }
        }}
      >
        Copy
      </button>
      {state && <span role="status">{state}</span>}
    </div>
  );
}

function Records({ records }: { records: RecordRow[] }) {
  return (
    <div className={styles.records}>
      {records.map((record, index) => (
        <div className={styles.record} key={index + record.name + record.value}>
          <div className={styles.row}>
            <b>{record.type}</b>
            {record.priority != null && <span>Priority {record.priority}</span>}
            <span className={styles.tag}>{record.status || "Pending"}</span>
          </div>
          <DnsField label="Name" value={record.name} />
          <DnsField label="Value" value={record.value} />
        </div>
      ))}
    </div>
  );
}

export default function MailSetupPage() {
  const [setup, setSetup] = useState<Setup>();
  const [pending, setPending] = useState<Action | "refresh" | "">("refresh");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const lock = useRef(false);
  const step = setup?.step;
  const current = step === "ready" ? steps.length : steps.findIndex(([id]) => id === step);
  const connected = current >= 2 || step === "repair";

  async function run(action?: Action) {
    if (lock.current) return;
    lock.current = true;
    setPending(action || "refresh");
    setError("");
    setNote("");
    let navigating = false;
    try {
      if (action) {
        const result = await request(
          action === "code"
            ? { action, phone: phone.trim() }
            : action === "verify"
              ? { action, phone: phone.trim(), code }
              : { action },
        );
        if (action === "code") {
          if (result.sent !== true) throw new Error("The verification code could not be sent.");
          setCode("");
          setSent(true);
          setNote("Check your phone for the verification code.");
          return;
        }
        if (action === "verify") {
          if (result.ok !== true) throw new Error("Check the verification code and try again.");
          setCode("");
          setPhone("");
          setSent(false);
        }
        if (action === "connect") {
          let consent: URL | undefined;
          try {
            consent = new URL(result.url);
          } catch {}
          if (
            !consent ||
            consent.origin !== "https://api.resend.com" ||
            consent.pathname !== "/oauth/authorize" ||
            consent.username ||
            consent.password ||
            consent.hash
          )
            throw new Error(
              "Settled could not verify the Resend authorisation link. Refresh setup and try again.",
            );
          window.location.assign(consent.href);
          navigating = true;
          return;
        }
        setConfirm(false);
      }
      const state: Setup = await request();
      if (
        !["ready", "repair", "unavailable", ...steps.map(([id]) => id)].includes(state.step) ||
        (state.step !== "unavailable" && state.domain !== domain)
      ) {
        throw new Error("Unexpected setup response. Refresh before making changes.");
      }
      setSetup(state);
      if (action === "check" && state.step === "dns")
        setNote("Verification is still pending. DNS changes can take time. Check again later.");
      if (action === "disconnect" && state.step === "connect")
        setNote("The Resend connection has been removed.");
      if (!action && new URLSearchParams(window.location.search).get("error") === "1") {
        setError("Resend authorisation did not complete. Check the selected team and try again.");
        window.history.replaceState(window.history.state, "", window.location.pathname);
      }
    } catch (err) {
      setError(
        err instanceof Error && !(err instanceof TypeError)
          ? err.message
          : "The request did not finish. Refresh the status before retrying.",
      );
    } finally {
      if (!navigating) {
        setPending("");
        lock.current = false;
      }
    }
  }

  useEffect(() => {
    void run();
    // Returning from the consent page can restore a suspended browser session.
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) {
        lock.current = false;
        void run();
      }
    };
    window.addEventListener("pageshow", restored);
    return () => window.removeEventListener("pageshow", restored);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const button = (action: Action, label: string) => (
    <button className={styles.primary} type="button" onClick={() => run(action)}>
      {pending === action ? "Working…" : label}
    </button>
  );

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <Link href="/" aria-label="Settled home">
          <SettledLogo width={106} height={40} priority />
        </Link>
        <span>Administrator settings</span>
      </header>
      <div className={styles.wrap}>
        <div className={styles.heading}>
          <div>
            <div className={styles.eyebrow}>Settled 360</div>
            <h1>Connect property email</h1>
          </div>
          <button
            className={styles.secondary}
            type="button"
            disabled={!!pending}
            onClick={() => run()}
          >
            {pending === "refresh" ? "Checking…" : "Refresh status"}
          </button>
        </div>
        <div className={styles.grid}>
          <aside className={styles.sidebar}>
            <div className={styles.eyebrow}>Email bridge</div>
            <h2>{domain}</h2>
            <ol aria-label="Connection progress">
              {steps.map(([id, name], i) => (
                <li
                  key={id}
                  aria-current={i === current ? "step" : undefined}
                  data-done={i < current}
                >
                  <span aria-hidden="true">{i < current ? "✓" : i + 1}</span>
                  {name}
                  {i < current && <span className={styles.sr}>complete</span>}
                </li>
              ))}
            </ol>
            <p>
              Connecting Resend does not start customer mail. Each sale needs an appointed agent and
              two verified inboxes.
            </p>
          </aside>
          <fieldset className={styles.card} disabled={!!pending} aria-busy={!!pending}>
            {!setup && <h2>{pending ? "Checking your connection…" : "Setup unavailable"}</h2>}
            {step === "unavailable" && (
              <>
                <h2>Setup unavailable</h2>
                <p>
                  Check the administrator and email settings for this Settled deployment, then
                  refresh.
                </p>
              </>
            )}
            {step === "signin" && (
              <>
                <div className={styles.eyebrow}>Administrator access</div>
                <h2>{sent ? "Enter your verification code" : "Verify your mobile"}</h2>
                <p>
                  Only a production Settled administrator can change email settings. Demo accounts
                  cannot connect a team.
                </p>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void run(sent ? "verify" : "code");
                  }}
                >
                  <label>
                    Administrator mobile
                    <input
                      type="tel"
                      autoComplete="tel"
                      required
                      readOnly={sent}
                      value={phone}
                      maxLength={24}
                      placeholder="04XX XXX XXX"
                      onChange={(e) => setPhone(e.target.value)}
                    />
                  </label>
                  {sent && (
                    <label>
                      SMS code
                      <input
                        autoComplete="one-time-code"
                        inputMode="numeric"
                        pattern="[0-9]{4,10}"
                        maxLength={10}
                        required
                        value={code}
                        onChange={(e) => setCode(e.target.value)}
                      />
                    </label>
                  )}
                  <div className={styles.row}>
                    <button type="submit" className={styles.primary}>
                      {pending === "code"
                        ? "Sending…"
                        : pending === "verify"
                          ? "Verifying…"
                          : sent
                            ? "Verify code"
                            : "Send SMS code"}
                    </button>
                    {sent && (
                      <>
                        <button
                          type="button"
                          className={styles.secondary}
                          onClick={() => run("code")}
                        >
                          Resend code
                        </button>
                        <button
                          type="button"
                          className={styles.text}
                          onClick={() => {
                            setCode("");
                            setSent(false);
                            setError("");
                            setNote("");
                          }}
                        >
                          Change number
                        </button>
                      </>
                    )}
                  </div>
                </form>
              </>
            )}
            {step === "connect" && (
              <>
                <div className={styles.eyebrow}>Team permissions</div>
                <h2>Choose your Resend team</h2>
                <p>
                  Sign in to your existing Resend account, select a team and review the permissions.
                  You’ll return here after approving access. You do not need to enter an API key.
                </p>
                <div className={styles.notice}>
                  <b>Use a dedicated Settled team</b>
                  <p>
                    Retrieving received mail requires full access to the selected team. Webhook
                    events can include metadata from the entire team. Settled processes only events
                    for its own mail aliases.
                  </p>
                </div>
                {button("connect", "Continue to Resend")}
              </>
            )}
            {step === "domain" && (
              <>
                <div className={styles.eyebrow}>Mail domain</div>
                <h2>Add the Settled subdomain</h2>
                <p>
                  Add <b>{domain}</b> to your connected Resend team for seller and agent addresses.
                  Settled will show the DNS records to verify next.
                </p>
                {button("domain", "Add mail domain")}
              </>
            )}
            {step === "dns" && (
              <>
                <div className={styles.eyebrow}>Domain verification</div>
                <h2>Verify the DNS records</h2>
                <p>
                  Check these records in the DNS settings for <b>{domain}</b>. Leave the main
                  Settled domain’s existing mail records unchanged.
                </p>
                {setup?.records?.length ? (
                  <Records records={setup.records} />
                ) : (
                  <p>Waiting for the records from Resend.</p>
                )}
                {button("check", "Check DNS records")}
              </>
            )}
            {step === "webhook" && (
              <>
                <div className={styles.eyebrow}>Message events</div>
                <h2>Connect the Settled webhook</h2>
                <p>
                  Resend will notify Settled when messages arrive or delivery status changes. These
                  notifications can include team-wide metadata. Settled processes only events for
                  its own mail aliases.
                </p>
                {button("webhook", "Connect webhook")}
              </>
            )}
            {step === "repair" && <h2>Review the webhook</h2>}
            {step === "ready" && (
              <>
                <div className={styles.eyebrow}>Setup complete</div>
                <h2>Resend is connected</h2>
                <p>
                  The domain and webhook are configured. Verify a test sale in both directions
                  before enabling forwarding for customers.
                </p>
                <Link className={styles.primary} href="/dashboard">
                  Open campaign dashboard
                </Link>
              </>
            )}
            {(step === "ready" || step === "connect" || step === "webhook") && (
              <p className={styles.notice}>
                The live relay forwards text only. Attachments remain in Resend and recipients get a
                notice that files were withheld. Verified participants can share review photos inside Settled.
              </p>
            )}
            {setup?.reason && <p className={styles.notice}>{setup.reason}</p>}
            {note && (
              <p className={styles.notice} role="status">
                {note}
              </p>
            )}
            {error && (
              <p className={styles.error} role="alert">
                {error}
              </p>
            )}
            {connected && (
              <div className={styles.disconnect}>
                {!confirm ? (
                  <button type="button" className={styles.text} onClick={() => setConfirm(true)}>
                    Disconnect Resend
                  </button>
                ) : (
                  <>
                    <b>Disconnect this team?</b>
                    <p>
                      Removing the connection can interrupt forwarding for active sales. Check the
                      affected mailboxes before continuing.
                    </p>
                    <div className={styles.row}>
                      <button
                        type="button"
                        className={styles.secondary}
                        onClick={() => setConfirm(false)}
                      >
                        Keep connected
                      </button>
                      <button
                        type="button"
                        className={styles.danger}
                        onClick={() => run("disconnect")}
                      >
                        Confirm disconnect
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}
          </fieldset>
        </div>
      </div>
    </main>
  );
}
