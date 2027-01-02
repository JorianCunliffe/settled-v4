import { z } from "zod";
import { Context, check, gate, id, str, cents, date } from "./core";
import { eligible, track } from "./members";
export async function task(
  c: Context,
  o: any,
  kind: string,
  source: string,
  details?: string,
) {
  await c.rows(
    "insert into cases(actor,scope,booking,kind,owner,source,details) values($1,$2,$3,$4,$2,$5,$6) on conflict(source) do nothing",
    o.actor,
    o.pool,
    o.id,
    kind,
    source,
    details,
  );
}
async function book(c: Context) {
  gate("ORDER");
  const b = z
    .object({
      pool: id,
      host: id,
      slot: id,
      revision: z.number().int(),
      units: z.number().int().positive(),
      amount: cents,
      accepted: z.literal(true),
      address: str.optional(),
    })
    .parse(c.body);
  const p = await c.one("select * from pools where id=$1 for share", b.pool);
  check(
    p.state === "open" && p.revision === b.revision,
    409,
    "renew_acceptance",
  );
  const house = await eligible(c, b.host, b.pool);
  const s = await c.one(
    "select * from slots where pool=$1 and revision=$2 and slot=$3 for update",
    b.pool,
    b.revision,
    b.slot,
  );
  const o = await c.one(
    "select * from offers where pool=$1 and revision=$2",
    b.pool,
    b.revision,
  );
  await eligible(c, b.host, b.pool);
  const d = o.details;
  check(
    o.closes > new Date() &&
      s.units >= b.units &&
      b.amount === d.price * b.units &&
      !!b.address === d.address,
    409,
    "check_terms",
  );
  const baseline = await c.find(
    `select * from baselines b where pool=$1 and (home is null or home=$2) and expires>clock_timestamp() and scope=$3 and (host is null or exists(select 1 from affiliations a join hosts h on h.id=a.host where a.actor=$4 and a.host=b.host and a.until_at>now() and h.state='active' and (h.agreement->>'from')::timestamptz<=now() and (h.agreement->>'until')::timestamptz>now())) order by price,as_of desc limit 1 for share`,
    b.pool,
    house,
    p.spec,
    c.actor,
  );
  const snapshot = {
    ...d,
    starts: s.starts,
    comparison: baseline ? Number(baseline.price) : null,
    asOf: baseline?.as_of,
  };
  const r = await c.one(
    `insert into orders(actor,home,pool,revision,host,slot,units,address,price,baseline,snapshot,deadline) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,least($12::timestamptz,now()+interval '12 hours')) returning id`,
    c.actor,
    house,
    b.pool,
    b.revision,
    b.host,
    b.slot,
    b.units,
    b.address,
    d.price,
    baseline?.id,
    snapshot,
    s.starts,
  );
  await c.rows(
    "insert into outbox(actor,purpose,source,booking) values($1,'confirmation',$2,$3),($1,'supplier',$4,$3)",
    c.actor,
    "confirm:" + r.id,
    r.id,
    "supplier:" + r.id,
  );
  await c.rows(
    "update demand set state='matched', revision=revision+1 where home=$1 and pool=$2",
    house,
    b.pool,
  );
  await track(c, "order", r.id, house);
  await c.audit(r.id, "accepted");
  return r;
}

const event = z.object({
  event: id,
  kind: z.enum([
    "payment",
    "completion",
    "refund",
    "ack",
    "bounce",
    "failure",
    "dispute",
    "reminder",
  ]),
  proof: str,
  units: z.number().int().min(0).max(100),
  amount: cents,
  occurred: date,
});
async function record(c: Context, o: any) {
  const b = event.parse(c.body);
  await c.role(
    ["payment", "refund"].includes(b.kind) ? "finance" : "coordinator",
    o.pool,
  );
  check(Date.parse(b.occurred) <= Date.now(), 422, "future_evidence");
  const existing = await c.find(
    "select * from job_events where id=$1 or (booking=$2 and kind=$3 and proof=$4)",
    b.event,
    o.id,
    b.kind,
    b.proof,
  );
  if (existing) {
    check(
      existing.booking === o.id &&
        existing.kind === b.kind &&
        existing.proof === b.proof &&
        existing.units === b.units &&
        Number(existing.amount) === b.amount,
    );
    return { id: o.id };
  }
  await c.rows(
    "insert into job_events values($1,$2,$3,$4,$5,$6,$7)",
    b.event,
    o.id,
    b.kind,
    b.proof,
    b.units,
    b.amount,
    b.occurred,
  );
  const price = Number(o.price),
    delta =
      o.snapshot.comparison == null
        ? 0
        : Math.max(0, o.snapshot.comparison - price);
  await c.audit(o.id, b.kind);
  if (b.kind === "payment" || b.kind === "completion") {
    check(o.state !== "cancelled");
    if (b.units !== o.units || b.amount !== price * o.units) {
      await task(c, o, "mismatch", "mismatch:" + b.event);
      return { id: o.id, review: true };
    }
    if (b.kind === "payment") {
      check(!o.paid);
      o.paid = true;
      await c.rows("update orders set paid=true where id=$1", o.id);
    } else {
      check(o.state === "booked");
      o.state = "completed";
      await c.rows("update orders set state='completed' where id=$1", o.id);
      await track(c, "completion", o.id, o.home);
    }
    if (o.paid && o.state === "completed") {
      await c.rows(
        "insert into ledger(booking,source,units,amount) values($1,$2,$3,$4)",
        o.id,
        b.event,
        o.units,
        delta * o.units,
      );
      await track(c, "paid_completion", o.id, o.home);
    }
  } else if (b.kind === "refund") {
    check(
      o.paid &&
        o.state === "completed" &&
        b.units > 0 &&
        b.units + o.returned <= o.units &&
        b.amount === price * b.units,
    );
    const post = await c.one(
      "select id from ledger where booking=$1 and original is null",
      o.id,
    );
    await c.rows(
      "insert into ledger(booking,source,units,amount,original) values($1,$2,$3,$4,$5)",
      o.id,
      b.event,
      -b.units,
      -b.units * delta,
      post.id,
    );
    await c.rows(
      "update orders set returned=returned+$2 where id=$1",
      o.id,
      b.units,
    );
    await track(c, "refund", b.event, o.home);
  } else if (b.kind === "ack")
    await c.rows("update orders set ack=true where id=$1", o.id);
  else if (b.kind === "reminder")
    await c.rows(
      "insert into outbox(actor,purpose,source,booking) values($1,'reminder',$2,$3)",
      o.actor,
      b.event,
      o.id,
    );
  else {
    if (b.kind === "failure")
      await c.rows("update pools set state='paused' where id=$1", o.pool);
    if (b.kind === "dispute")
      await c.rows("update orders set disputed=true where id=$1", o.id);
    await task(c, o, b.kind, b.kind + ":" + o.id);
  }
  return { id: o.id };
}
export async function orders(c: Context) {
  const { op, body, actor } = c;
  if (op === "POST orders") return book(c);
  if (op === "POST waitlist") {
    const b = z.object({ pool: id, host: id }).parse(body),
      h = await eligible(c, b.host, b.pool);
    await c.rows(
      "insert into waitlist values($1,$2,$3) on conflict do nothing",
      h,
      b.pool,
      actor,
    );
    return { waiting: true };
  }
  if (op === "POST cases") {
    const b = z
      .object({
        order: id,
        kind: z.enum([
          "no-show",
          "damage",
          "failure",
          "withdrawal",
          "dispute",
          "contact",
        ]),
        details: str,
      })
      .parse(body);
    const o = await c.one(
      "select * from orders where id=$1 and actor=$2 for update",
      b.order,
      actor,
    );
    if (b.kind === "dispute")
      await c.rows("update orders set disputed=true where id=$1", o.id);
    return c.one(
      "insert into cases(actor,scope,booking,kind,details,owner) values($1,$2,$3,$4,$5,$2) returning id,status",
      actor,
      o.pool,
      o.id,
      b.kind,
      b.details,
    );
  }
  if (op === "POST resolve") {
    const b = z
      .object({
        id,
        owner: str,
        remedy: str,
        due: date,
        status: z.enum(["open", "resolved"]),
      })
      .parse(body);
    const r = await c.one("select * from cases where id=$1 for update", b.id);
    await c.role("coordinator", r.scope);
    await c.audit(b.id, "case " + b.status);
    await c.rows(
      "update cases set owner=$2,remedy=$3,due=$4,status=$5 where id=$1",
      b.id,
      b.owner,
      b.remedy,
      b.due,
      b.status,
    );
    if (r.kind === "dispute" && b.status === "resolved")
      await c.rows(
        "update orders set disputed=false where id=$1 and not exists(select from cases where booking=$1 and kind='dispute' and status='open')",
        r.booking,
      );
    return { id: r.id };
  }
  if (!op.startsWith("POST orders/")) return;
  const [, key, action] = op.split("/");
  const o = await c.one("select * from orders where id=$1 for update", key);
  if (action === "events") return record(c, o);
  if (action === "proposal") {
    await c.role("coordinator", o.pool);
    const b = z
      .object({ price: cents.positive(), spec: str, terms: str })
      .parse(body);
    check(o.state === "booked" && !o.paid);
    return c.one(
      "insert into changes(booking,price,spec,terms) values($1,$2,$3,$4) returning id",
      key,
      b.price,
      b.spec,
      b.terms,
    );
  }
  check(o.actor === actor, 404, "not_found");
  if (action === "cancel") {
    check(!o.paid && o.state === "booked");
    await c.rows("update orders set state='cancelled' where id=$1", o.id);
    await c.rows(
      "update outbox set status='suppressed' where booking=$1 and status='waiting'",
      o.id,
    );
    await c.rows(
      "insert into outbox(actor,purpose,source,booking) values($1,'cancelled',$2,$3)",
      actor,
      "cancel:" + o.id,
      o.id,
    );
    await c.audit(o.id, "cancelled");
    return { id: o.id };
  }
  if (action === "accept") {
    gate("ORDER");
    await eligible(c, o.host, o.pool);
    const b = z.object({ change: id, accepted: z.literal(true) }).parse(body);
    check(!o.paid && o.state === "booked");
    const r = await c.one(
      "update changes set state='accepted' where id=$1 and booking=$2 and state='pending' returning *",
      b.change,
      o.id,
    );
    await c.rows(
      "update changes set state='expired' where booking=$1 and state='pending'",
      o.id,
    );
    await c.rows(
      "update orders set price=$2,snapshot=$3,baseline=null,ack=false where id=$1",
      o.id,
      r.price,
      {
        ...o.snapshot,
        previous: o.snapshot,
        price: Number(r.price),
        spec: r.spec,
        terms: r.terms,
        comparison: null,
        asOf: null,
      },
    );
    await c.audit(o.id, "accepted change " + b.change);
    return { id: o.id };
  }
}
export async function purchases(c: Context) {
  const orders = await c.rows(
    "select id,pool,host,revision,slot,units,price,snapshot,state,paid,returned,disputed,ack,deadline from orders where actor=$1 order by at desc",
    c.actor,
  );
  const history = await c.rows(
    "select l.booking,l.amount,l.units,l.at from ledger l join orders o on o.id=l.booking where o.actor=$1 order by at",
    c.actor,
  );
  const discounts = await c.rows(
    "select source,discount,state from redemptions where actor=$1",
    c.actor,
  );
  return {
    discounts,
    orders,
    history,
    savings:
      discounts.reduce(
        (a, r) => a + (r.state === "verified" ? Number(r.discount) : 0),
        0,
      ) + history.reduce((a, r) => a + Number(r.amount), 0),
    requests: await c.rows("select * from demand where actor=$1", c.actor),
    changes: await c.rows(
      "select ch.* from changes ch join orders o on ch.booking=o.id where ch.state='pending' and o.state='booked' and o.actor=$1",
      c.actor,
    ),
    inventory: await c.rows(
      `select distinct f.pool,f.revision,f.details,f.closes,s.slot,s.starts,s.units from offers f join pools p on p.id=f.pool and f.revision=p.revision join sponsors h on h.pool=p.id join affiliations a on a.host=h.host join hosts hst on hst.id=h.host and hst.state='active' and (hst.agreement->>'until')::timestamptz>now() and (hst.agreement->>'from')::timestamptz<=now() and (hst.agreement->'categories') ? p.category and (hst.agreement->'areas') ? p.area join slots s on s.pool=p.id and s.revision=f.revision where a.actor=$1 and a.until_at>now() and p.state='open' and f.closes>now() and h.enabled and not exists(select from orders o where o.pool=f.pool and o.slot=s.slot and o.state<>'cancelled') order by s.starts`,
      c.actor,
    ),
  };
}
