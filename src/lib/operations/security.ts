import type { PoolClient } from "pg";
import { z } from "zod";
import { loginTable } from "../identity-table";
import { check, hash, on } from "../buying/core";
import { demoSignInEnabled } from "../session";
import { fixtureInput } from "./fixtures";

export const uuid = z
  .string()
  .uuid()
  .transform((x) => x.toLowerCase());
const fields = {
  resource: uuid,
  stage: z.string().regex(/^[a-z_]{1,50}$/),
  revision: z.string().regex(/^[a-f0-9]{64}$/),
  reason: z.enum([
    "overdue",
    "delivery_failure",
    "staff_handover",
    "approved_review",
    "regression",
  ]),
};
export const input = z.discriminatedUnion("action", [
  z
    .object({
      ...fields,
      action: z.enum([
        "acknowledge",
        "release",
        "assign",
        "advance",
        "reopen",
        "escalate",
      ]),
    })
    .strict(),
  z.object({ ...fields, action: z.literal("retry"), message: uuid }).strict(),
  z
    .object({ ...fields, action: z.literal("fixture"), ...fixtureInput.shape })
    .strict(),
  z
    .object({
      ...fields,
      action: z.literal("enqueue"),
      suite: z.enum(["contracts", "fees"]),
    })
    .strict(),
]);
export type Command = z.infer<typeof input>;
export type Key = {
  id: string;
  principal: string;
  role: "admin" | "coordinator";
  kind: "sale" | "order" | "lab";
  tenant: string;
  pool: string;
  delegate: string | null;
  scopes: string[];
  actor?: string;
  mode: "live" | "synthetic";
};
export function enabled() {
  const e = process.env;
  if (e.OPS_ENABLED !== "true" || !e.AUTH_SECRET || demoSignInEnabled())
    return false;
  if (e.OPS_MODE === "live")
    return e.VERCEL_ENV === "production" && !e.GTM_LOCAL;
  return (
    e.OPS_MODE === "synthetic" &&
    !e.VERCEL &&
    !e.VERCEL_ENV &&
    !on("OUTBOUND") &&
    !!e.GTM_LOCAL &&
    /^postgres:\/\/tester:[a-f0-9-]+@127\.0\.0\.1:56387\/settled_test\?sslmode=disable$/.test(
      e.DATABASE_URL || "",
    )
  );
}
export async function environment(db: PoolClient) {
  const {
    rows: [e],
  } = await db.query(
    "select mode,current_database() as db,host(inet_server_addr()) as ip from ops.environment where singleton",
  );
  check(e && e.mode === process.env.OPS_MODE, 503, "environment_mismatch");
  if (e.mode === "synthetic") {
    const dir = (await db.query("show data_directory")).rows[0].data_directory;
    check(
      e.db === "settled_test" &&
        e.ip === "127.0.0.1" &&
        dir === process.env.GTM_LOCAL + "/db",
      503,
      "isolation_required",
    );
  }
}
export async function staff(db: PoolClient, id: string, role: string) {
  const table = await loginTable(db, "phone");
  const owners = JSON.parse(process.env.CAMPAIGN_OWNERS || "{}");
  check(
    id !== "demo-seller" &&
      !Object.hasOwn(owners, id) &&
      (
        await db.query(
          `select 1 from public.${table} where id::text=$1 and role=$2 for share`,
          [id, role],
        )
      ).rowCount,
    403,
    "staff_required",
  );
}
export function permit(k: Key, s: string) {
  check(k.scopes.includes(s), 403, "scope_required");
}
export async function authorise(db: PoolClient, digest: string) {
  await environment(db);
  const {
    rows: [key],
  } = await db.query(
    "select id,principal,role,kind,tenant,pool,delegate,scopes from ops.keys where digest=$1 and revoked is null and expires>clock_timestamp() and issued<=now() for update",
    [digest],
  );
  check(key, 401, "unauthorized");
  const k: Key = { ...key, mode: process.env.OPS_MODE };
  await staff(db, k.principal, k.role);
  if (k.kind === "lab")
    check(k.mode === "synthetic" && k.role === "admin", 403, "synthetic_only");
  if (k.kind === "order") {
    const {
      rows: [a],
    } = await db.query(
      "select a.id from buying.accounts a join buying.grants g on g.actor=a.id where a.kind='phone' and a.legacy=$1 and g.role='coordinator' and g.scope=$2 and g.until_at>clock_timestamp() for share",
      [k.principal, k.pool],
    );
    check(a, 403, "pool_grant_required");
    k.actor = a.id;
  }
  permit(k, "read");
  return k;
}
// Bounded row per valid credential. Quota is independent of domain transactions.
export async function quota(db: PoolClient, digest: string) {
  const {
    rows: [r],
  } = await db.query(
    `insert into ops.quota as q
 select id,date_trunc('minute',now()),1 from ops.keys where digest=$1 and revoked is null and expires>now()
 on conflict(credential) do update set minute=excluded.minute,hits=case when q.minute=excluded.minute then q.hits+1 else 1 end returning hits`,
    [digest],
  );
  check(r, 401, "unauthorized");
  check(r.hits <= 90, 429, "rate_limited");
}
export function credential(request: Request) {
  const token = request.headers
    .get("authorization")
    ?.match(/^Bearer (ops_[A-Za-z0-9_-]{43})$/)?.[1];
  check(token, 401, "unauthorized");
  return hash(token);
}
