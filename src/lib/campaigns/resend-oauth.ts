// Server only. Route handlers authenticate a Settled administrator first.
// Resend CIMD uses these exact URLs in every step, never the request Host.
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
} from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { getPool } from "../seller-journey-db";

const origin = "https://www.settled360.com";
const base = origin + "/api/campaigns/resend/";
const api = "https://api.resend.com/oauth/";
export const clientMetadata = {
  client_id: base + "client.json",
  client_name: "Settled 360 Email Bridge",
  client_uri: origin,
  redirect_uris: [base + "callback"],
  grant_types: ["authorization_code", "refresh_token"],
  response_types: ["code"],
  token_endpoint_auth_method: "none",
  // Sending-only scope cannot read inbound mail or register delivery events.
  scope: "full_access",
};
const redirect = clientMetadata.redirect_uris[0];
const reconnect = "Connect Resend in Settled to continue.";
const invalid =
  "This Resend connection request expired or is invalid. Start again.";
type Purpose = "webhook" | "pkce" | "grant" | "session";
function key(purpose: Purpose) {
  const secret = process.env.SETTLED_MAIL_SECRET || process.env.AUTH_SECRET;
  if (!secret || secret.length < 32)
    throw Error("Settled mail secret is unavailable.");
  return createHmac("sha256", secret)
    .update("settled360:resend:v1:" + purpose)
    .digest();
}
function seal(value: string, purpose: Purpose): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(purpose), iv);
  const data = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return (
    "v1." + Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64url")
  );
}
function open(value: string, purpose: Purpose): string {
  try {
    if (!/^v1\.[A-Za-z0-9_-]+$/.test(value)) throw Error();
    const data = Buffer.from(value.slice(3), "base64url");
    if (data.length < 28 || data.toString("base64url") !== value.slice(3))
      throw Error();
    const decipher = createDecipheriv(
      "aes-256-gcm",
      key(purpose),
      data.subarray(0, 12),
    );
    decipher.setAuthTag(data.subarray(12, 28));
    return Buffer.concat([
      decipher.update(data.subarray(28)),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw Error("Stored Resend credentials are unavailable.");
  }
}
export function encryptedSecret(value: string): string {
  return seal(value, "webhook");
}
export function decryptedSecret(value: string): string {
  return open(value, "webhook");
}
function digest(text: string) {
  return createHash("sha256").update(text).digest("base64url");
}
function binding(session: string) {
  if (typeof session !== "string" || !session.trim()) throw Error(invalid);
  return createHmac("sha256", key("session"))
    .update(session)
    .digest("base64url");
}

// One Settled-managed provider grant. No email, access token, verifier or
// session ID is stored in clear text or on a campaign or demo record.
const schema = new WeakMap<Pool, Promise<void>>();
async function store() {
  const pool = getPool();
  if (!pool) throw Error("Settled mail requires PostgreSQL.");
  if (!schema.has(pool)) {
    const ready = (async () => {
      await pool.query(`CREATE TABLE IF NOT EXISTS settled_resend_grant (
        id smallint PRIMARY KEY CHECK (id=1),
        generation bigint NOT NULL DEFAULT 0,
        credentials text
      )`);
      await pool.query(`CREATE TABLE IF NOT EXISTS settled_resend_state (
        id smallint PRIMARY KEY CHECK (id=1),
        generation bigint NOT NULL,
        state_hash text NOT NULL,
        session_hash text NOT NULL,
        verifier text NOT NULL,
        expires timestamptz NOT NULL
      )`);
      await pool.query(
        "INSERT INTO settled_resend_grant(id) VALUES (1) ON CONFLICT DO NOTHING",
      );
    })();
    schema.set(
      pool,
      ready.catch((e) => {
        schema.delete(pool);
        throw e;
      }),
    );
  }
  await schema.get(pool);
  return pool;
}

type Row = { generation: string; credentials: string | null };
async function locked<T>(
  fn: (db: PoolClient, row: Row) => Promise<T>,
): Promise<T> {
  const db = await (await store()).connect();
  try {
    await db.query("BEGIN");
    const result = await db.query<Row>(
      "SELECT generation, credentials FROM settled_resend_grant WHERE id=1 FOR UPDATE",
    );
    const output = await fn(db, result.rows[0]);
    await db.query("COMMIT");
    return output;
  } catch (e) {
    await db.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    db.release();
  }
}

export async function startResend(session: string): Promise<string> {
  const sessionHash = binding(session);
  const state = randomBytes(24).toString("base64url");
  const verifier = randomBytes(64).toString("base64url");
  await locked(async (db, row) => {
    if (row.credentials)
      throw Error("Disconnect the existing Resend grant first.");
    await db.query(
      "UPDATE settled_resend_grant SET generation=generation+1 WHERE id=1",
    );
    await db.query("DELETE FROM settled_resend_state WHERE id=1");
    await db.query(
      `INSERT INTO settled_resend_state(id,generation,state_hash,session_hash,verifier,expires)
      SELECT 1,generation,$1,$2,$3,clock_timestamp()+interval '10 minutes'
      FROM settled_resend_grant WHERE id=1`,
      [digest(state), sessionHash, seal(verifier, "pkce")],
    );
  });
  const args = new URLSearchParams({
    client_id: clientMetadata.client_id,
    response_type: "code",
    redirect_uri: redirect,
    state,
    scope: clientMetadata.scope,
    code_challenge: digest(verifier),
    code_challenge_method: "S256",
  });
  return api + "authorize?" + args.toString();
}

type Grant = { access: string; refresh: string; expires: number };
async function post(path: "token" | "revoke", params: Record<string, string>) {
  return fetch(api + path, {
    method: "POST",
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: new URLSearchParams({
      client_id: clientMetadata.client_id,
      ...params,
    }).toString(),
  });
}

// Never forward a provider error body, network error or parsed credential.
async function exchange(
  params: Record<string, string>,
): Promise<Grant | "retry" | null> {
  try {
    const start = Date.now();
    const r = await post("token", params);
    if (r.status === 429 || r.status === 503) return "retry";
    if (!r.ok) return null;
    const data = await r.json();
    const opaque = (v: unknown): v is string =>
      typeof v === "string" && /^[!-~]{1,16384}$/.test(v);
    if (
      !opaque(data.access_token) ||
      !opaque(data.refresh_token) ||
      data.refresh_token === params.refresh_token ||
      data.token_type?.toLowerCase() !== "bearer" ||
      typeof data.scope !== "string" ||
      !data.scope.split(/\s+/).includes(clientMetadata.scope) ||
      !Number.isSafeInteger(data.expires_in) ||
      data.expires_in < 1
    )
      return null;
    return {
      access: data.access_token,
      refresh: data.refresh_token,
      expires: start + Math.min(data.expires_in, 900) * 1000,
    };
  } catch {
    return null;
  }
}
async function save(db: PoolClient, grant: Grant | null) {
  await db.query(
    "UPDATE settled_resend_grant SET credentials=$1,generation=generation+1 WHERE id=1",
    [grant ? seal(JSON.stringify(grant), "grant") : null],
  );
}

export async function completeResend(
  session: string,
  code: string,
  state: string,
): Promise<void> {
  if (
    typeof state !== "string" ||
    typeof code !== "string" ||
    !/^[A-Za-z0-9_-]{32}$/.test(state) ||
    !/^[!-~]{1,4096}$/.test(code)
  )
    throw Error(invalid);
  const sessionHash = binding(session);
  // Consume first, even if the provider or a subsequent write fails. The
  // generation check invalidates an in-flight callback if disconnected.
  const pending = await (
    await store()
  ).query<{ generation: string; verifier: string }>(
    `DELETE FROM settled_resend_state WHERE id=1 AND state_hash=$1 AND session_hash=$2
      AND expires > clock_timestamp() RETURNING generation,verifier`,
    [digest(state), sessionHash],
  );
  const proof = pending.rows[0];
  if (!proof) throw Error(invalid);
  await locked(async (db, row) => {
    if (row.generation !== proof.generation || row.credentials)
      throw Error(invalid);
    const grant = await exchange({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirect,
      code_verifier: open(proof.verifier, "pkce"),
    });
    if (!grant || grant === "retry")
      throw Error("Resend could not confirm the connection. Start again.");
    await save(db, grant);
  });
}
function credentials(row: Row): Grant {
  if (!row.credentials) throw Error(reconnect);
  return JSON.parse(open(row.credentials, "grant"));
}
export async function resendConnected(): Promise<boolean> {
  if (!getPool()) return false;
  const q = await (
    await store()
  ).query<Row>("SELECT credentials FROM settled_resend_grant WHERE id=1");
  if (!q.rows[0]?.credentials) return false;
  try {
    return !!credentials(q.rows[0]).refresh;
  } catch {
    return false;
  }
}
export async function resendToken(): Promise<string> {
  const token = await locked(async (db, row) => {
    const current = credentials(row);
    if (current.expires > Date.now() + 60000) return current.access;
    // Hold the database lock through exchange and rotation. A known rate limit
    // can be retried. Never replay an old refresh token on an uncertain result.
    const next = await exchange({
      grant_type: "refresh_token",
      refresh_token: current.refresh,
    });
    if (next === "retry")
      throw Error("Resend is temporarily unavailable. Try again shortly.");
    await save(db, next);
    return next?.access;
  });
  if (!token) throw Error(reconnect);
  return token;
}

export async function disconnectResend(): Promise<void> {
  const revoked = await locked(async (db, row) => {
    await db.query("DELETE FROM settled_resend_state WHERE id=1");
    await save(db, null);
    if (!row.credentials) return true;
    try {
      const r = await post("revoke", {
        token: credentials(row).refresh,
        token_type_hint: "refresh_token",
      });
      return r.ok;
    } catch {
      return false;
    }
  });
  if (!revoked)
    throw Error(
      "Settled disconnected locally. Revoke the grant in Resend team settings.",
    );
}
