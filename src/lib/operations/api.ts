import { z } from "zod";
import type { PoolClient } from "pg";
import { getPool } from "../seller-journey-db";
import { check, Fault, on } from "../buying/core";
import {
  enabled,
  credential,
  quota,
  authorise,
  permit,
  input,
  uuid,
  type Key,
} from "./security";
import { command, writes } from "./commands";
import { workflows } from "./workflows";
import { relayEnabled, aiEnabled } from "../campaigns/transport";
import { providers, scenarios } from "./fixtures";

const page = {
  after: uuid.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(25),
};
const filters = z
  .object({
    ...page,
    stage: z
      .string()
      .regex(/^[a-z_]{1,50}$/)
      .optional(),
    stuck: z.enum(["true", "false"]).optional(),
  })
  .strict();
async function json(req: Request) {
  check(
    req.headers.get("content-type")?.split(";")[0] === "application/json",
    415,
    "json_required",
  );
  const reader = req.body?.getReader();
  check(reader, 422, "invalid_request");
  let raw = "";
  const decoder = new TextDecoder();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    raw += decoder.decode(value, { stream: true });
    check(raw.length <= 4096, 413, "too_large");
  }
  try {
    return JSON.parse(raw + decoder.decode());
  } catch {
    throw new Fault(422, "invalid_request");
  }
}
async function route(
  db: PoolClient,
  req: Request,
  k: Key,
  path: string[],
  payload: unknown,
) {
  const [name, id] = path;
  const search = new URL(req.url).searchParams;
  const params = Object.fromEntries(search);
  check(
    [...search].length === Object.keys(params).length,
    422,
    "duplicate_filter",
  );
  if (req.method === "POST") {
    check(
      path.length === 1 && (name === "plans" || name === "commits"),
      404,
      "not_found",
    );
    check(!search.size && !req.headers.has("origin"), 403, "machine_only");
    const key = uuid.parse(req.headers.get("idempotency-key"));
    const data = payload;
    return command(
      db,
      k,
      key,
      name === "plans"
        ? input.parse(data)
        : z
            .object({ plan: uuid, approve: z.literal(true) })
            .strict()
            .parse(data),
    );
  }
  check(
    path.length === 1 ||
      (path.length === 2 && ["workflows", "jobs"].includes(name)),
    404,
    "not_found",
  );
  if (id || !["workflows", "jobs", "audit"].includes(name))
    check(!search.size, 422, "unsupported_filter");
  if (name === "health")
    return {
      status: "ok",
      version: 1,
      build:
        process.env.VERCEL_GIT_COMMIT_SHA || process.env.GTM_SHA || "local",
      storage: "connected",
      kind: k.kind,
      role: k.role,
      scopes: k.scopes,
      commands: writes(),
      outboundFromOperations: false,
      ordering: on("ORDER"),
      enrolment: on("ENROL"),
    };
  if (name === "pool") {
    check(k.kind === "order", 403, "wrong_resource");
    const {
      rows: [pool],
    } = await db.query(
      `select p.state,p.revision,p.window_from,p.window_to,o.closes,s.enabled,h.state as host_state
    from buying.pools p join buying.sponsors s on s.pool=p.id join buying.hosts h on h.id=s.host
    left join buying.offers o on o.pool=p.id and o.revision=p.revision where s.host=$1 and p.id=$2`,
      [k.tenant, k.pool],
    );
    check(pool, 404, "not_found");
    return pool;
  }
  if (name === "providers")
    return {
      controls: {
        relay: relayEnabled(),
        analysis: aiEnabled(),
        memberDelivery: on("OUTBOUND"),
        wallet: on("PASS"),
        smsConfigured: !!(
          process.env.TWILIO_ACCOUNT_SID &&
          process.env.TWILIO_AUTH_TOKEN &&
          process.env.TWILIO_VERIFY_SERVICE_SID
        ),
      },
      providers: Object.keys(providers).map((provider) => ({
        provider,
        readiness: "unverified",
        fixture: k.kind === "lab" && k.scopes.includes("fixture") && writes(),
      })),
      scenarios: k.kind === "lab" ? scenarios : [],
    };
  if (name === "workflows") {
    const q = filters.parse(params);
    const { page: rows, next } = await workflows(
      db,
      k,
      id && uuid.parse(id),
      q.after,
      q.limit,
    );
    if (id) return rows[0].view;
    return {
      items: rows
        .map((r) => r.view)
        .filter(
          (v) =>
            (!q.stage || v.stage === q.stage) &&
            (!q.stuck || String(v.stuck) === q.stuck),
        ),
      next,
    };
  }
  if (name === "audit") {
    permit(k, "audit");
    const q = z
      .object({
        resource: uuid,
        before: z
          .string()
          .regex(/^\d{1,18}$/)
          .optional(),
        limit: page.limit,
      })
      .strict()
      .parse(params);
    await workflows(db, k, q.resource);
    const { rows } = await db.query(
      "select seq,credential as actor,action,reason,plan,phase,at from ops.audit where credential=$1 and resource=$2 and ($3::bigint is null or seq<$3) order by seq desc limit $4",
      [k.id, q.resource, q.before || null, q.limit + 1],
    );
    return {
      items: rows.slice(0, q.limit),
      next: rows.length > q.limit ? rows[q.limit - 1].seq : null,
    };
  }
  if (name === "jobs") {
    permit(k, "enqueue");
    check(k.kind === "lab", 403, "synthetic_only");
    const q = z.object(page).strict().parse(params);
    const { rows } = await db.query(
      `select id,suite,created,case when state='queued' and created<now()-interval '10 minutes' then 'expired' else state end state,result from ops.jobs
 where credential=$1 and ($2::uuid is null or id=$2) and ($3::uuid is null or id>$3) order by id limit $4`,
      [k.id, id ? uuid.parse(id) : null, q.after || null, q.limit + 1],
    );
    if (id) {
      check(rows.length, 404, "not_found");
      return rows[0];
    }
    return {
      items: rows.slice(0, q.limit),
      next: rows.length > q.limit ? rows[q.limit - 1].id : null,
    };
  }
  throw new Fault(404, "not_found");
}
function reply(body: object, status = 200) {
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      ...(status === 429 ? { "Retry-After": "60" } : {}),
      ...(status === 401 ? { "WWW-Authenticate": "Bearer" } : {}),
    },
  });
}
export async function serve(
  req: Request,
  { params }: { params: { path: string[] } },
) {
  let db: PoolClient | undefined;
  try {
    check(enabled(), 503, "operations_disabled");
    const digest = credential(req);
    const payload = req.method === "POST" ? await json(req) : null;
    const pool = getPool();
    check(pool, 503, "storage_unavailable");
    db = await pool.connect();
    await quota(db, digest);
    await db.query("begin");
    await db.query("set local lock_timeout='3s'");
    await db.query("set local statement_timeout='5s'");
    const key = await authorise(db, digest);
    const result = await route(db, req, key, params.path, payload);
    check(
      (
        await db.query(
          "select 1 from ops.keys where id=$1 and expires>clock_timestamp() and revoked is null",
          [key.id],
        )
      ).rowCount,
      401,
      "unauthorized",
    );
    await db.query("commit");
    return reply({
      mode: key.mode,
      source: key.mode === "synthetic" ? "fixture" : "settled",
      result,
    });
  } catch (e) {
    if (db) await db.query("rollback").catch(() => {});
    if (e instanceof Fault) return reply({ code: e.code }, e.status);
    if (e instanceof z.ZodError) return reply({ code: "invalid_request" }, 422);
    return reply({ code: "operations_unavailable" }, 503);
  } finally {
    db?.release();
  }
}
