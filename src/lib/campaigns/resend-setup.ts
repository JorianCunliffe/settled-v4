import { createHmac, randomBytes } from "node:crypto";
import { getPool } from "../seller-journey-db";
import { normalisePhone } from "../session";
import {
  decryptedSecret,
  encryptedSecret,
  resendConnected,
  resendToken,
  disconnectResend,
} from "./resend-oauth";

export const mailOrigin = "https://www.settled360.com";
export const mailHost = "mail.settled360.com";
export const eventTarget = mailOrigin + "/api/campaigns/resend/events";
export const setupCookie = "__Host-settled-mail";
export const sessionOptions = {
  httpOnly: true,
  secure: true,
  sameSite: "lax" as const,
  path: "/",
  maxAge: 1800,
};
const env = process.env;
const required = [
  "email.received",
  "email.delivered",
  "email.delivery_delayed",
  "email.bounced",
  "email.complained",
  "email.failed",
  "email.suppressed",
];
const ids = /^[a-z0-9-]{8,120}$/i;
export class SetupProblem extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}
const adminPhones = () =>
  (env.ADMIN_PHONES || "").split(",").map(normalisePhone).filter(Boolean);
const mac = (purpose: string, value: string) =>
  createHmac("sha256", env.SETTLED_MAIL_SECRET!)
    .update(purpose + ":" + value)
    .digest("hex");
export function setupAvailable() {
  return !!(
    env.VERCEL_ENV === "production" &&
    getPool() &&
    env.SETTLED_MAIL_SECRET &&
    env.SETTLED_MAIL_SECRET.length >= 32 &&
    adminPhones().length &&
    env.TWILIO_ACCOUNT_SID &&
    env.TWILIO_AUTH_TOKEN &&
    env.TWILIO_VERIFY_SERVICE_SID
  );
}
async function db() {
  const pool = getPool();
  if (!pool) throw new Error("No persistent database");
  await pool.query(`CREATE TABLE IF NOT EXISTS settled_mail_access (
    phone_hash text PRIMARY KEY, last_request timestamptz, window_start timestamptz,
    requests integer NOT NULL DEFAULT 0, attempts integer NOT NULL DEFAULT 0,
    challenge text, session_hash text, expires timestamptz
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS settled_mail_route (
    id integer PRIMARY KEY CHECK(id=1), domain_id text, hook_id text, hook_secret text
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS settled_mail_setup_lease (
   id integer PRIMARY KEY CHECK(id=1), owner text, expires timestamptz
  )`);
  return pool;
}
// The demo account and existing seller cookies confer no setup permissions.
export async function operator(token?: string) {
  if (!token || !/^[a-f0-9]{64}$/.test(token) || !setupAvailable())
    return false;
  const { rows } = await (
    await db()
  ).query(
    "SELECT phone_hash FROM settled_mail_access WHERE session_hash=$1 AND expires>now()",
    [mac("session", token)],
  );
  return (
    rows.length === 1 &&
    adminPhones().some((p) => p && mac("admin", p) === rows[0].phone_hash)
  );
}
async function twilio(path: string, fields: Record<string, string>) {
  const auth = Buffer.from(
    env.TWILIO_ACCOUNT_SID + ":" + env.TWILIO_AUTH_TOKEN,
  ).toString("base64");
  const response = await fetch(
    "https://verify.twilio.com/v2/Services/" +
      encodeURIComponent(env.TWILIO_VERIFY_SERVICE_SID!) +
      "/" +
      path,
    {
      method: "POST",
      headers: {
        Authorization: "Basic " + auth,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams(fields),
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(9000),
    },
  );
  return response.ok ? response.json() : {};
}
export async function requestOperatorCode(input: string) {
  const phone = normalisePhone(input);
  if (!phone || !adminPhones().includes(phone)) return;
  const pool = await db(),
    id = mac("admin", phone);
  // Rate limit across all Vercel instances and reserve before calling the provider.
  const { rows } = await pool.query(
    `INSERT INTO settled_mail_access AS a
    (phone_hash,last_request,window_start,requests) VALUES($1,now(),now(),1)
    ON CONFLICT(phone_hash) DO UPDATE SET
      last_request=now(),attempts=0,challenge=NULL,
      requests=CASE WHEN a.window_start<now()-interval '1 hour' THEN 1 ELSE a.requests+1 END,
      window_start=CASE WHEN a.window_start<now()-interval '1 hour' THEN now() ELSE a.window_start END
    WHERE a.last_request<now()-interval '1 minute'
      AND (a.window_start<now()-interval '1 hour' OR a.requests<5)
    RETURNING phone_hash`,
    [id],
  );
  if (!rows.length) return;
  const data = await twilio("Verifications", { To: phone, Channel: "sms" });
  if (
    !/^VE[a-zA-Z0-9]{32}$/.test(data.sid) ||
    data.to !== phone ||
    data.status !== "pending"
  )
    throw new SetupProblem(
      "SMS verification is unavailable. Please try later.",
      503,
    );
  await pool.query(
    "UPDATE settled_mail_access SET challenge=$1 WHERE phone_hash=$2",
    [data.sid, id],
  );
}
export async function verifyOperator(input: string, code: string) {
  const phone = normalisePhone(input);
  const invalid = new SetupProblem(
    "Check the admin phone number and code, or request a fresh code.",
    403,
  );
  if (!phone || !adminPhones().includes(phone) || !/^\d{4,10}$/.test(code))
    throw invalid;
  const pool = await db(),
    id = mac("admin", phone);
  const { rows } = await pool.query(
    `UPDATE settled_mail_access SET attempts=attempts+1
    WHERE phone_hash=$1 AND challenge IS NOT NULL AND attempts<5 AND last_request>now()-interval '10 minutes'
    RETURNING challenge`,
    [id],
  );
  if (!rows[0]) throw invalid;
  const sid = rows[0].challenge;
  const data = await twilio("VerificationCheck", {
    VerificationSid: sid,
    Code: code,
  });
  if (data.status !== "approved" || data.to !== phone || data.sid !== sid)
    throw invalid;
  const token = randomBytes(32).toString("hex");
  const session = await pool.query(
    `UPDATE settled_mail_access SET challenge=NULL,session_hash=$1,expires=now()+interval '30 minutes'
    WHERE phone_hash=$2 AND challenge=$3 RETURNING phone_hash`,
    [mac("session", token), id, sid],
  );
  if (!session.rows.length) throw invalid;
  return token;
}

async function provider(
  token: string,
  path: string,
  method = "GET",
  payload?: object,
) {
  const r = await fetch("https://api.resend.com/" + path, {
    method,
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
    },
    body: payload ? JSON.stringify(payload) : undefined,
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(8500),
  });
  if (!r.ok && !(method === "DELETE" && r.status === 404)) {
    if (r.status === 429)
      throw new SetupProblem("Resend is busy. Try again in a minute.", 429);
    throw new SetupProblem(
      "Resend could not complete this step. Check the selected team, permissions and domain availability.",
      502,
    );
  }
  return method === "DELETE" ? {} : r.json();
}
type Row = { domain_id?: string; hook_id?: string; hook_secret?: string };
async function route(): Promise<Row> {
  return (
    (await (await db()).query("SELECT * FROM settled_mail_route WHERE id=1"))
      .rows[0] || {}
  );
}
export async function signingSecret() {
  const r = await route();
  return r.hook_id && r.hook_secret ? decryptedSecret(r.hook_secret) : null;
}
type RecordValue = {
  name: string;
  type: string;
  value: string;
  priority?: number;
  status?: string;
  record?: string;
};
function dns(records: RecordValue[]) {
  return records
    .filter(
      (r) => ["CNAME", "TXT", "MX"].includes(r.type) && r.record !== "Tracking",
    )
    .map(({ type, name, value, priority, status, record }) => {
      const label = name.replace(/\.$/, "").toLowerCase();
      const fqdn =
        label === "@" ||
        !label ||
        (label === "mail" && type === "MX" && record !== "SPF")
          ? mailHost
          : label.endsWith("." + mailHost) || label === mailHost
            ? label
            : label.endsWith(".mail")
              ? label + ".settled360.com"
              : label + "." + mailHost;
      if (
        !(fqdn === mailHost || fqdn.endsWith("." + mailHost)) ||
        !/^[a-z0-9._-]+$/.test(fqdn)
      )
        throw new SetupProblem(
          "Review the DNS name in Resend before proceeding.",
        );
      return { name: fqdn, type, value, priority, status };
    });
}
async function domainInfo(token: string, state: Row) {
  if (!state.domain_id || !ids.test(state.domain_id)) return;
  const item = await provider(token, "domains/" + state.domain_id);
  if (item.id !== state.domain_id || item.name !== mailHost)
    throw new SetupProblem("The linked Resend domain does not match Settled.");
  const records = dns(item.records || []);
  if (
    item.capabilities?.receiving !== "enabled" ||
    item.capabilities?.sending !== "enabled"
  )
    return {
      records,
      verified: false,
      reason:
        "Enable sending and receiving for this subdomain in the linked Resend team.",
    };
  if (item.open_tracking || item.click_tracking)
    return {
      records,
      verified: false,
      reason:
        "Turn off open and click tracking on the Settled mail domain in Resend.",
    };
  const verified =
    item.status === "verified" &&
    item.capabilities?.receiving === "enabled" &&
    item.capabilities?.sending === "enabled" &&
    records.some(
      (x) => x.type === "MX" && x.name === mailHost && x.status === "verified",
    ) &&
    records.every((x) => x.status === "verified");
  return { records, verified };
}
export async function setupStatus() {
  const domain = mailHost;
  if (!(await resendConnected())) return { step: "connect", domain };
  const state = await route();
  if (!state.domain_id) return { step: "domain", domain };
  const token = await resendToken();
  const info = await domainInfo(token, state);
  if (!info?.verified)
    return {
      step: "dns",
      domain,
      records: info?.records,
      reason: info?.reason,
    };
  if (!state.hook_id || !state.hook_secret) return { step: "webhook", domain };
  if (!ids.test(state.hook_id))
    throw new SetupProblem("Review the linked webhook.");
  const hook = await provider(token, "webhooks/" + state.hook_id);
  if (
    hook.endpoint !== eventTarget ||
    hook.status !== "enabled" ||
    hook.signing_secret !== decryptedSecret(state.hook_secret) ||
    !required.every((e) => hook.events?.includes(e))
  ) {
    return {
      step: "repair",
      domain,
      reason:
        "Check the Settled webhook and event settings in Resend. If the signing secret changed, pause forwarding and disconnect before reconnecting.",
    };
  }
  return { step: "ready", domain };
}
export async function configureResend(action: string) {
  const pool = await db();
  const owner = randomBytes(24).toString("hex");
  // A short durable lease works with a transaction-pooled database without
  // holding a connection through provider round trips.
  const lock = await pool.query(
    `INSERT INTO settled_mail_setup_lease(id, owner, expires)
    VALUES(1,$1,now()+interval '2 minutes') ON CONFLICT(id) DO UPDATE
    SET owner=$1, expires=now()+interval '2 minutes'
    WHERE settled_mail_setup_lease.expires < now() RETURNING id`,
    [owner],
  );
  if (!lock.rows.length)
    throw new SetupProblem("Setup is already running. Refresh shortly.", 409);
  try {
    const state = await route();
    if (action === "disconnect") {
      let remote = true;
      try {
        if (state.hook_id && ids.test(state.hook_id)) {
          const token = await resendToken();
          const hook = await provider(token, "webhooks/" + state.hook_id);
          if (hook.endpoint !== eventTarget)
            throw new Error("Webhook mismatch");
          await provider(token, "webhooks/" + state.hook_id, "DELETE");
        }
      } catch {
        remote = false;
      }
      await pool.query("DELETE FROM settled_mail_route WHERE id=1");
      try {
        await disconnectResend();
      } catch {
        remote = false;
      }
      if (!remote)
        throw new SetupProblem(
          "Disconnected locally. Check the Settled webhook and revoke any remaining grant in Resend.",
          502,
        );
      return;
    }
    const token = await resendToken();
    if (action === "domain" && !state.domain_id) {
      const list = await provider(token, "domains?limit=100");
      let item = list.data?.find((d: { name: string }) => d.name === mailHost);
      const created = !item;
      if (!item)
        item = await provider(token, "domains", "POST", {
          name: mailHost,
          tls: "enforced",
          capabilities: { sending: "enabled", receiving: "enabled" },
        });
      if (item.name !== mailHost || !ids.test(item.id))
        throw new SetupProblem("Check the Resend domain.");
      if (created)
        await provider(token, "domains/" + item.id, "PATCH", {
          open_tracking: false,
          click_tracking: false,
        });
      await pool.query(
        "INSERT INTO settled_mail_route(id,domain_id) VALUES(1,$1)",
        [item.id],
      );
    } else if (
      action === "check" &&
      state.domain_id &&
      ids.test(state.domain_id)
    ) {
      await domainInfo(token, state);
      await provider(token, "domains/" + state.domain_id + "/verify", "POST");
    } else if (action === "webhook" && !state.hook_id) {
      const info = await domainInfo(token, state);
      if (!info?.verified)
        throw new SetupProblem(
          "Verify the sending and receiving records first.",
          409,
        );
      const data = await provider(token, "webhooks", "POST", {
        endpoint: eventTarget,
        events: required,
      });
      if (
        !ids.test(data.id) ||
        !/^whsec_[a-zA-Z0-9+/=_-]{20,}$/.test(data.signing_secret)
      )
        throw new SetupProblem("Unable to verify the new webhook.");
      await pool.query(
        "UPDATE settled_mail_route SET hook_id=$1,hook_secret=$2 WHERE id=1 AND domain_id=$3",
        [data.id, encryptedSecret(data.signing_secret), state.domain_id],
      );
    } else throw new SetupProblem("Refresh before continuing setup.", 409);
  } finally {
    await pool.query(
      "DELETE FROM settled_mail_setup_lease WHERE id=1 AND owner=$1",
      [owner],
    );
  }
}
