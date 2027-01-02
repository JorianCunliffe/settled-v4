import { randomBytes, createHash } from "node:crypto";
import { canonical } from "../integrations/state";
import { z } from "zod";
import type { PoolClient } from "pg";
import type { SessionUser } from "../session";
import { getPool } from "../seller-journey-db";
import { loginTable } from "../identity-table";

export const str = z.string().trim().min(1).max(500),
  id = str.regex(/^[\w-]{1,100}$/),
  date = z.string().datetime({ offset: true }),
  cents = z.number().int().min(0).max(1e11),
  postcode = z.string().regex(/^4\d{3}$/);
export const secret = () => randomBytes(24).toString("base64url");
export const hash = (s: string) => createHash("sha256").update(s).digest("hex");
export const on = (key: string) => process.env["BUYING_" + key] === "true";
export class Fault extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(code.replaceAll("_", " "));
  }
}
export function check(
  value: unknown,
  status = 409,
  code = "state_changed",
): asserts value {
  if (!value) throw new Fault(status, code);
}
export function gate(key: string) {
  check(on(key), 403, "feature_paused");
}
export class Context {
  actor = "";
  constructor(
    readonly db: PoolClient,
    readonly user: SessionUser | null,
    readonly op: string,
    readonly body: unknown,
  ) {}
  async rows(sql: string, ...args: unknown[]) {
    return (await this.db.query(sql, args)).rows;
  }
  async find(sql: string, ...args: unknown[]) {
    return (await this.rows(sql, ...args))[0];
  }
  async one(sql: string, ...args: unknown[]) {
    const row = await this.find(sql, ...args);
    check(row, 404, "not_found");
    return row;
  }
  async role(role: string, scope: string) {
    await this.one(
      "select 1 from grants where actor=$1 and role=$2 and scope=$3 and until_at>clock_timestamp() for share",
      this.actor,
      role,
      scope,
    );
  }
  async audit(subject: string, reason?: string) {
    await this.rows(
      "insert into audit(actor,action,subject,reason) values($1,$2,$3,$4)",
      this.actor,
      this.op,
      subject,
      reason,
    );
  }
}
export type Handler = (ctx: Context) => Promise<unknown>;
export async function transact(
  user: SessionUser | null,
  op: string,
  body: unknown,
  key: string,
  handler: Handler,
) {
  const pool = getPool();
  check(pool, 503, "storage_unavailable");
  const db = await pool.connect();
  try {
    await db.query("begin");
    const c = new Context(db, user, op, body);
    const publicRead = op.startsWith("GET preview/") || op === "GET public";
    if (!publicRead) {
      check(
        user && user.phone && user.id !== "demo-seller",
        401,
        "sign_in_required",
      );
      const t = await loginTable(db, "phone");
      check(
        await c.find(
          `select 1 from public.${t} where id=$1 and phone=$2 and role=$3 for share`,
          user.id,
          user.phone,
          user.role,
        ),
        401,
        "sign_in_required",
      );
    }
    await db.query("set local search_path=buying,pg_catalog");
    if (!publicRead && user) {
      await c.rows(
        "insert into accounts(kind,legacy) values('phone',$1) on conflict do nothing",
        user.id,
      );
      c.actor = (
        await c.one(
          "select id from accounts where kind='phone' and legacy=$1 for share",
          user.id,
        )
      ).id;
    }
    let result;
    if (op.startsWith("GET ")) result = await handler(c);
    else {
      check(/^[\w-]{8,100}$/.test(key), 422, "idempotency_key_required");
      const fp = hash(canonical(body));
      await c.rows(
        "select pg_advisory_xact_lock(hashtextextended($1,0))",
        JSON.stringify([c.actor, op, key]),
      );
      const replay = await c.find(
        "select * from replays where actor=$1 and operation=$2 and key=$3",
        c.actor,
        op,
        key,
      );
      if (replay) {
        check(replay.fingerprint === fp, 409, "key_reused");
        if (replay.result.access)
          await c.role(replay.result.access.role, replay.result.access.scope);
        result = replay.result;
      } else {
        result = await handler(c);
        await c.rows(
          "insert into replays values($1,$2,$3,$4,$5)",
          c.actor,
          op,
          key,
          fp,
          JSON.stringify(result),
        );
      }
    }
    await db.query("commit");
    return result;
  } catch (e) {
    await db.query("rollback");
    throw e;
  } finally {
    db.release();
  }
}
