import type { PoolClient } from "pg";
import { randomUUID } from "node:crypto";
import { Context, check, on } from "../buying/core";
import { task } from "../buying/orders";
import { value } from "../buying/value";
import { mutate, Invalid } from "../campaigns/engine";
import { bridgeBlocks } from "../campaigns/bridge";
import { campaignTx, LIVE } from "../campaigns/storage";
import { simulate } from "./fixtures";
import { type Key, type Command, permit, staff, input } from "./security";
import { workflows, visibleActor, fingerprint } from "./workflows";

export const writes = () => process.env.OPS_COMMANDS === "true";
function approval(c: Command) {
  return ["assign", "advance", "reopen"].includes(c.action);
}
async function evaluate(db: PoolClient, k: Key, c: Command, plan?: string) {
  const { resource: id, action } = c;
  const commit = !!plan;
  const [item] = (await workflows(db, k, id, undefined, 1, true)).page;
  check(
    item.view.revision === c.revision && item.view.stage === c.stage,
    409,
    "revision_changed",
  );
  if (k.kind === "lab") {
    if (c.action === "fixture") return { sample: simulate(c) };
    check(c.action === "enqueue", 403, "synthetic_only");
    const {
      rows: [row],
    } = await db.query(
      "select count(*) from ops.jobs where credential=$1 and state='queued' and created>now()-interval '10 minutes'",
      [k.id],
    );
    check(+row.count < 5, 429, "queue_full");
    if (plan)
      await db.query(
        "insert into ops.jobs(id,credential,suite) values($1,$2,$3)",
        [plan, k.id, c.suite],
      );
    return { suite: c.suite, job: plan, state: commit ? "queued" : "planned" };
  }
  if (action === "acknowledge" || action === "release") {
    const claim = action === "acknowledge";
    check(
      claim
        ? item.view.stuck && item.view.acknowledgement === "none"
        : item.view.acknowledgement === "mine",
      409,
      "assignment_changed",
    );
    if (commit)
      await db.query(
        `insert into ops.triage as t(kind,tenant,pool,resource,owner) values($1,$2,$3,$4,$5)
   on conflict(kind,tenant,pool,resource) do update set owner=excluded.owner,version=t.version+1`,
        [k.kind, k.tenant, k.pool, id, claim ? k.principal : null],
      );
    return { triage: claim ? "mine" : "none" };
  }
  if (item.sale && item.book) {
    const s = item.sale,
      b = item.book;
    check(!s.sold && !s.direct && !s.bridgeExample, 409, "protected_sale");
    let change: {
      kind: string;
      to?: string;
      coordinatorId?: string;
      reason?: string;
    };
    if (process.env.CAMPAIGN_MAIL_URL || process.env.CAMPAIGN_RELAY_SALES) {
      const {
        rows: [record],
      } = await db.query(
        "select payload->'campaignIndex' as idx from public.integration_pilots_v1 where owner_hash=$1",
        [LIVE],
      );
      check(record?.idx, 409, "storage_review_required");
    }
    if (action === "assign") {
      check(
        k.role === "admin" && k.delegate && k.delegate !== s.coordinatorId,
        403,
        "approved_delegate_required",
      );
      await staff(db, k.delegate, "coordinator");
      check(
        s.journey.currentState !== "live_on_portals",
        409,
        "active_listing",
      );
      change = { kind: "assignCoordinator", coordinatorId: k.delegate };
    } else {
      check(
        k.role === "coordinator" && s.coordinatorId === k.principal,
        403,
        "assigned_coordinator_required",
      );
      check(
        (action === "advance" && c.stage === "intake") ||
          (action === "reopen" && c.stage === "agent_matching"),
        409,
        "protected_transition",
      );
      check(
        !s.journey.appointedAgentId && !s.prepMandate && !bridgeBlocks(s),
        409,
        "outstanding_authority",
      );
      check(
        action !== "advance" ||
          !s.journey.checklist.some((t) => t.state === c.stage && !t.done),
        409,
        "tasks_incomplete",
      );
      change = {
        kind: "move",
        to: action === "advance" ? "agent_matching" : "intake",
        reason: "Staff review · " + c.reason,
      };
    }
    const apply = (book: typeof b) => {
      const row = book.sales.find((x) => x.id === id);
      check(
        row && fingerprint(row) === fingerprint(s),
        409,
        "revision_changed",
      );
      const size = row.mail.length;
      try {
        mutate(
          book,
          visibleActor(k),
          { ...change, id, version: String(book.version) },
          false,
          "invalid",
        );
      } catch (e) {
        if (e instanceof Invalid) check(false, 409, "campaign_precondition");
        throw e;
      }
      check(row.mail.length === size, 409, "contact_prohibited");
    };
    if (commit)
      await campaignTx(
        LIVE,
        (w) => {
          check(w.campaigns, 409, "workspace_missing");
          apply(w.campaigns);
        },
        db,
      );
    else apply(structuredClone(b));
    return { operation: change.kind, to: change.to };
  }
  check(item.order && k.actor, 403, "wrong_resource");
  const o = item.order;
  await db.query("set local search_path=buying,pg_catalog");
  const ctx = new Context(db, null, "POST notifications", {});
  ctx.actor = k.actor;
  if (action === "escalate") {
    check(
      o.state === "booked" && !o.ack && o.deadline && +o.deadline < Date.now(),
      409,
      "not_overdue",
    );
    check(
      !item.tasks?.some((t) => t.source === "ack:" + id),
      409,
      "already_escalated",
    );
    if (commit) await task(ctx, o, "unconfirmed", "ack:" + id);
    return { operation: "open_internal_case" };
  }
  check(
    c.action === "retry" && k.mode === "synthetic" && !on("OUTBOUND"),
    403,
    "synthetic_only",
  );
  await ctx.role("delivery", "member");
  const message = item.deliveries?.find((m) => m.id === c.message);
  check(
    message?.status === "failed" &&
      message.purpose === "confirmation" &&
      o.state === "booked" &&
      !o.disputed &&
      !o.ack &&
      message.attempts < 3,
    409,
    "unsafe_retry",
  );
  check(
    await ctx.find(
      "select 1 from outbox where id=$1 and actor=$2 and not exists(select 1 from suppressed where actor=$2)",
      c.message,
      o.actor,
    ),
    409,
    "suppressed",
  );
  if (commit) {
    const delivery = new Context(db, null, "POST notifications", {
      message: c.message,
      status: "retry",
      event: randomUUID(),
    });
    delivery.actor = k.actor;
    await value(delivery);
  }
  return { operation: "requeue_only" };
}

export async function command(
  db: PoolClient,
  k: Key,
  key: string,
  body: Command | { plan: string },
) {
  check(writes(), 403, "commands_disabled");
  const binding = fingerprint(k);
  const {
    rows: [prior],
  } = await db.query(
    "select *,expires>clock_timestamp() as fresh from ops.plans where credential=$1 and request_id=$2 for update",
    [k.id, key],
  );
  const committing = "plan" in body;
  if (committing) check(prior && prior.id === body.plan, 409, "plan_mismatch");
  const c = committing ? input.parse(prior.body) : body;
  permit(k, c.action);
  if (prior) {
    check(
      prior.binding === binding && fingerprint(prior.body) === fingerprint(c),
      409,
      "key_reused",
    );
    await workflows(db, k, c.resource, undefined, 1, true);
    if (prior.result) return { ...prior.result, replayed: true };
    check(prior.fresh, 409, "plan_expired");
  }
  if (committing && approval(c)) {
    check(
      prior.approved_by && prior.approved_by !== k.principal,
      403,
      "independent_approval_required",
    );
    await staff(db, prior.approved_by, "admin");
  }
  const effect = await evaluate(db, k, c, committing ? prior.id : undefined);
  const plan =
    prior ||
    (
      await db.query(
        "insert into ops.plans(credential,request_id,body,binding) values($1,$2,$3,$4) returning id,expires",
        [k.id, key, c, binding],
      )
    ).rows[0];
  const phase = committing ? "committed" : "planned";
  const result = {
    phase,
    plan: plan.id,
    expires: plan.expires,
    resource: c.resource,
    action: c.action,
    independentApproval: approval(c),
    effect,
  };
  if (committing)
    await db.query("update ops.plans set result=$2 where id=$1", [
      plan.id,
      result,
    ]);
  if (committing || !prior)
    await db.query(
      "insert into ops.audit(credential,principal,resource,action,reason,plan,phase) values($1,$2,$3,$4,$5,$6,$7)",
      [k.id, k.principal, c.resource, c.action, c.reason, plan.id, phase],
    );
  return result;
}
