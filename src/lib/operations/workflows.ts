import type { PoolClient } from "pg";
import { canonical, hash } from "../integrations/state";
import { LIVE } from "../campaigns/storage";
import {
  attention,
  periods,
  type Campaign,
  type Book,
} from "../campaigns/model";
import { visible, outstanding } from "../campaigns/engine";
import { check } from "../buying/core";
import { labId } from "./fixtures";
import { type Key } from "./security";
export const fingerprint = (v: unknown) =>
  hash(canonical(JSON.parse(JSON.stringify(v))));
export const visibleActor = (k: Key) => ({
  role: k.role,
  demo: false,
  id: k.principal,
  scope: k.principal,
});
const now = () => new Date().toISOString();

// Reads never invoke the writing workspace initialiser, reminder clock or lazy migration.
async function portfolio(db: PoolClient, k: Key, id?: string, lock = false) {
  const {
    rows: [row],
  } = await db.query(
    "select payload->'campaigns' as book,payload->'campaignIndex' as idx from public.integration_pilots_v1 where owner_hash=$1" +
      (lock ? " for update" : ""),
    [LIVE],
  );
  if (!row?.book) return [];
  const b: Book = row.book;
  if (row.idx) {
    const { rows } = await db.query(
      "select id,record from public.campaign_sale_records where workspace=$1 and record->>'org'=$2 and ($3::text is null or id=$3)" +
        (lock ? " for update" : ""),
      [LIVE, k.tenant, id || null],
    );
    check(
      rows.every((r) => row.idx.includes(r.id) && r.id === r.record.id),
      503,
      "index_mismatch",
    );
    b.sales = rows.map((r) => r.record);
  }
  return visible(b, visibleActor(k))
    .filter(
      (s) =>
        s.org === k.tenant && s.id === s.journey.id && (!id || s.id === id),
    )
    .map((s) => ({ sale: s, book: b }));
}
function projectSale(s: Campaign) {
  const at = now(),
    alerts = attention(s, at),
    p = periods(s, at).pop(),
    photo = s.bridge?.photo;
  const stage = s.journey.currentState;
  const pending =
    s.bridge?.events.filter((e) =>
      ["review", "suggested"].includes(e.status),
    ) || [];
  const failures = s.mail.filter((m) =>
    ["Retry", "Failed", "Bounced", "Complaint", "Delayed"].includes(m.delivery),
  );
  const overdue = outstanding(s, at);
  return {
    id: s.id,
    stage,
    assigned: !!s.coordinatorId,
    stuck: !!(
      alerts.length ||
      overdue.length ||
      failures.length ||
      pending.length
    ),
    alerts,
    targetHours: p?.target,
    entered: p?.at,
    nextCheck: s.nextCheck,
    tasks: s.journey.checklist
      .filter((t) => t.state === stage)
      .map(({ owner, done }, i) => ({ ordinal: i + 1, owner, done })),
    promises: pending.map((e) => ({
      owner: e.owner,
      due: e.due,
      overdue: !!e.due && e.due < at,
      kind:
        e.kind === "Commitment"
          ? "commitment"
          : e.kind === "Conditional promise"
            ? "conditional"
            : "review",
      status: e.status,
    })),
    photography: photo && {
      step: photo.step,
      owner: photo.owner,
      due: photo.due,
      held: !!photo.hold,
    },
    bridge: s.bridge?.mode || "off",
    evidence: {
      documents: s.journey.documents?.length || 0,
      history: s.history.length,
      overdue: overdue.length,
      inspectionsUnreported: s.opens.filter((o) => !o.reported).length,
      offersPending: s.offers.filter((o) => o.decision === "Pending").length,
    },
    deliveries: failures.slice(-25).map((m) => ({
      state: m.delivery,
      attempts: m.attempts || 0,
      retryAt: m.transport?.retryAt,
    })),
    failedCount: failures.length,
    transitions: s.journey.timeline
      .slice(-10)
      .map(({ actor, at, from, to }) => ({ actor, at, from, to })),
  };
}

async function bookings(
  db: PoolClient,
  k: Key,
  id: string | undefined,
  after: string,
  take: number,
  lock: boolean,
) {
  const { rows } = await db.query(
    `select id,actor,state,ack,disputed,paid,deadline,pool,host,revision,returned,at,xmin::text as stamp
 from buying.orders where pool=$1 and host=$2 and ($3::uuid is null or id=$3)
 and id>$4 order by id limit $5 ${lock ? "for update" : ""}`,
    [k.pool, k.tenant, id || null, after, take],
  );
  const ids = rows.map((r) => r.id);
  const more = lock ? " for update" : "";
  const cases = (
    await db.query(
      "select booking,id,kind,status,due,source from buying.cases where booking=any($1) order by id" +
        more,
      [ids],
    )
  ).rows;
  const mail = (
    await db.query(
      "select booking,id,status,purpose,attempts,due from buying.outbox where booking=any($1) order by id" +
        more,
      [ids],
    )
  ).rows;
  const events = (
    await db.query(
      "select booking,kind,occurred from buying.job_events where booking=any($1) order by occurred,id",
      [ids],
    )
  ).rows;
  const changes = (
    await db.query(
      "select booking,id,state from buying.changes where booking=any($1) order by id" +
        more,
      [ids],
    )
  ).rows;
  return rows.map((o) => {
    const tasks = cases.filter((t) => t.booking === o.id),
      deliveries = mail.filter((t) => t.booking === o.id);
    const evidence = events
      .filter((t) => t.booking === o.id)
      .map(({ kind, occurred }) => ({ kind, occurred }));
    const pending = changes.filter(
      (t) => t.booking === o.id && t.state === "pending",
    ).length;
    const overdue =
      o.state === "booked" &&
      !o.ack &&
      !!o.deadline &&
      +o.deadline < Date.now();
    const alerts = [
      ...(overdue ? ["confirmation_overdue"] : []),
      ...(o.disputed ? ["disputed"] : []),
      ...(tasks.some((t) => t.status === "open") ? ["open_case"] : []),
      ...(deliveries.some((d) =>
        ["failed", "bounce", "uncertain"].includes(d.status),
      )
        ? ["delivery_failure"]
        : []),
      ...(pending ? ["change_pending"] : []),
    ];
    return {
      order: o,
      deliveries,
      tasks,
      raw: { o, tasks, deliveries, evidence, pending },
      data: {
        id: o.id,
        stage: o.state,
        entered: o.at,
        stuck: alerts.length > 0,
        alerts,
        confirmed: o.ack,
        paid: o.paid,
        returnedUnits: o.returned,
        tasks: tasks.map(({ id, kind, status, due }) => ({
          id,
          kind,
          status,
          due,
        })),
        evidence,
        promises:
          o.state === "booked" && !o.ack
            ? [{ kind: "confirmation", due: o.deadline, overdue }]
            : [],
        deliveries,
      },
    };
  });
}
export type Item = {
  data: { id: string; stage: string; stuck: boolean };
  raw: unknown;
  sale?: Campaign;
  book?: Book;
  order?: Record<string, any>;
  deliveries?: Record<string, any>[];
  tasks?: Record<string, any>[];
};
export const zero = "00000000-0000-0000-0000-000000000000";
export async function workflows(
  db: PoolClient,
  k: Key,
  id?: string,
  after = zero,
  limit = 25,
  lock = false,
) {
  let items: Item[];
  if (k.kind === "sale") {
    const sales = await portfolio(db, k, id, lock);
    items = sales
      .filter((x) => x.sale.id > after)
      .sort((a, b) => (a.sale.id < b.sale.id ? -1 : 1))
      .slice(0, limit + 1)
      .map(({ sale, book }) => ({
        book,
        sale,
        data: projectSale(sale),
        raw: sale,
      }));
  } else if (k.kind === "order")
    items = await bookings(db, k, id, after, limit + 1, lock);
  else
    items =
      (!id || id === labId) && after < labId
        ? [
            {
              raw: "sandbox-v1",
              data: { id: labId, stage: "sandbox", stuck: false },
            },
          ]
        : [];
  const next = items.length > limit ? items[limit - 1].data.id : null;
  const { rows } = await db.query(
    "select resource,owner,version from ops.triage where kind=$1 and tenant=$2 and pool=$3 and resource=any($4)" +
      (lock ? " for update" : ""),
    [k.kind, k.tenant, k.pool, items.map((i) => i.data.id)],
  );
  const page = items.slice(0, limit).map((item) => {
    const t = rows.find((r) => r.resource === item.data.id);
    const view = {
      ...item.data,
      kind: k.kind,
      acknowledgement: t?.owner
        ? t.owner === k.principal
          ? "mine"
          : "assigned"
        : "none",
      revision: fingerprint([item.raw, t?.version || "0"]),
    };
    return { ...item, view };
  });
  if (id) check(page.length, 404, "not_found");
  return { page, next };
}
