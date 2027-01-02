import { alertPlans } from "./benefits";
import { z } from "zod";
import { Context, check, gate, id, str, date, cents, postcode } from "./core";
import { active } from "./hosts";
import { eligible, track } from "./members";
const qty = z.number().int().min(1).max(100);
const slot = z.object({ id, starts: date, units: qty });
const bid = z.object({
  supplier: id,
  name: str,
  contact: str,
  checks: str,
  evidence: str,
  spec: str,
  area: postcode,
  includes: str,
  excludes: str,
  tax: cents,
  travel: cents,
  installation: cents,
  price: cents.positive(),
  extra: cents,
  until: date,
  slots: z.array(slot).nonempty(),
  cancel: str,
  honour: z.literal(true),
  address: z.boolean(),
  feeTerms: str.optional(),
  fee: cents.optional(),
});
export async function offers(c: Context) {
  const { op, actor, body } = c;
  const [method, resource, pool, action] = op.split(/[ /]/);
  if (method === "PUT" && resource === "requests") {
    const b = z
      .object({
        host: id,
        area: postcode,
        dates: str,
        units: qty,
        budget: cents.optional(),
        revision: z.number().int(),
        state: z.enum(["interested", "withdrawn"]),
      })
      .parse(body);
    const p = await c.one("select * from pools where id=$1 for share", pool);
    if (b.state === "interested") {
      gate("ENROL");
      check(
        p.area === b.area &&
          ["interest", "open"].includes(p.state) &&
          p.window_to > new Date(),
        422,
        "invalid_area_or_period",
      );
      await eligible(c, b.host, pool);
    }
    const house = (
      await c.one("select home from households where actor=$1", actor)
    ).home;
    const old = await c.find(
      "select * from demand where home=$1 and pool=$2 for update",
      house,
      pool,
    );
    check(!old || old.actor === actor, 409, "household_already_registered");
    check(
      (old?.revision || 0) === b.revision &&
        !!(old || b.state === "interested"),
    );
    const r = await c.one(
      "insert into demand values($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict(home,pool) do update set host=$4,units=$5,dates=$6,budget=$7,state=$8,revision=$9 where demand.revision=$9-1 and demand.actor=$3 returning revision",
      house,
      pool,
      actor,
      b.host,
      b.units,
      b.dates,
      b.budget,
      b.state,
      b.revision + 1,
    );
    if (b.state === "interested")
      await track(c, "request", house + pool, house);
    return r;
  }
  if (resource !== "pools" || !pool) return;
  if (action === "supplier") {
    const supplier = id.parse(op.split("/")[3]);
    await c.role("supplier", supplier);
    await c.one(
      "select 1 from bids where pool=$1 and supplier=$2",
      pool,
      supplier,
    );
    return {
      demand: await counts(c, pool),
      scope: await c.one(
        "select spec,area,window_from,window_to from pools where id=$1",
        pool,
      ),
      bids: await c.rows(
        "select terms from bids where pool=$1 and supplier=$2",
        pool,
        supplier,
      ),
    };
  }
  await c.role("coordinator", pool);
  const p = await c.one("select * from pools where id=$1 for update", pool);
  if (method === "GET")
    return {
      ...p,
      demand: await counts(c, pool),
      bids: await c.rows("select * from bids where pool=$1", pool),
      orders: await c.rows(
        "select id,slot,state,deadline,ack,paid,disputed from orders where pool=$1",
        pool,
      ),
      cases: await c.rows(
        "select id,kind,status,owner,due,details,booking from cases where scope=$1",
        pool,
      ),
    };
  if (action === "bids") {
    const b = bid.parse(body);
    check(
      p.spec === b.spec &&
        p.area === b.area &&
        Date.parse(b.until) > Date.now() &&
        !b.extra &&
        (!b.fee || b.feeTerms),
      422,
      "incompatible_bid",
    );
    check(
      b.slots.every(
        (s) =>
          Date.parse(s.starts) >= p.window_from.getTime() &&
          Date.parse(s.starts) <= p.window_to.getTime(),
      ),
      422,
      "invalid_dates",
    );
    await c.audit(pool, "bid");
    return c.one(
      "insert into bids(pool,supplier,terms) values($1,$2,$3) returning id",
      pool,
      b.supplier,
      b,
    );
  }
  if (action === "baseline") {
    const b = z
      .object({
        host: id.optional(),
        member: id.optional(),
        price: cents.positive(),
        asOf: date,
        expires: date,
        evidence: str,
        spec: str,
        delivered: z.literal(true),
        available: z.literal(true),
      })
      .parse(body);
    check(
      b.spec === p.spec &&
        Date.parse(b.asOf) <= Date.now() &&
        Date.parse(b.expires) > Date.now(),
      422,
      "incompatible_price",
    );
    if (b.host) {
      await c.role("operator", b.host);
      await active(c, b.host, p.category, p.area);
    }
    const house = b.member
      ? (
          await c.one(
            "select home from demand where actor=$1 and pool=$2",
            b.member,
            pool,
          )
        ).home
      : null;
    await c.audit(pool, "comparison");
    return c.one(
      "insert into baselines(pool,host,home,price,as_of,expires,evidence,scope) values($1,$2,$3,$4,$5,$6,$7,$8) returning id",
      pool,
      b.host,
      house,
      b.price,
      b.asOf,
      b.expires,
      b.evidence,
      b.spec,
    );
  }
  if (action === "state") {
    const b = z
      .object({ state: z.enum(["closed", "paused", "interest"]), reason: str })
      .parse(body);
    await c.rows("update pools set state=$2 where id=$1", pool, b.state);
    await c.audit(pool, b.reason);
    return { state: b.state };
  }
  if (action === "publish") {
    gate("ORDER");
    const b = z
      .object({
        bid: id,
        reason: str,
        approval: str,
        allocation: str,
        terms: str,
        closes: date,
        revision: z.number().int(),
      })
      .parse(body);
    check(p.revision === b.revision);
    const t = bid.parse(
      (
        await c.one(
          "select terms from bids where pool=$1 and id=$2",
          pool,
          b.bid,
        )
      ).terms,
    );
    check(
      Date.parse(b.closes) > Date.now() &&
        Date.parse(b.closes) <= Date.parse(t.until) &&
        t.slots.every((s) => Date.parse(s.starts) > Date.parse(b.closes)),
      422,
      "expired_quote",
    );
    const hosts = await c.rows(
      "select host from sponsors where pool=$1 and enabled for share",
      pool,
    );
    check(hosts.length);
    for (const h of hosts) await active(c, h.host, p.category, p.area);
    const revision = p.revision + 1;
    const {
      name,
      contact,
      spec,
      includes,
      excludes,
      price,
      cancel,
      address,
      supplier,
    } = t;
    await c.rows(
      "insert into offers values($1,$2,$3,$4,$5)",
      pool,
      revision,
      b.bid,
      {
        name,
        contact,
        spec,
        includes,
        excludes,
        price,
        cancel,
        address,
        supplier,
        allocation: b.allocation,
        terms: b.terms,
      },
      b.closes,
    );
    for (const s of t.slots)
      await c.rows(
        "insert into slots values($1,$2,$3,$4,$5)",
        pool,
        revision,
        s.id,
        s.starts,
        s.units,
      );
    await c.rows(
      "update pools set revision=$2,state='open' where id=$1",
      pool,
      revision,
    );
    await c.audit(pool, b.reason + " · " + b.approval);
    await alertPlans(c, { ...p, price: t.price });
    return { revision };
  }
}
async function counts(c: Context, pool: string) {
  return c.one(
    "select count(distinct d.home)::int homes,coalesce(sum(d.units),0)::int units from demand d join affiliations a on a.actor=d.actor and a.host=d.host join hosts h on h.id=a.host where d.pool=$1 and d.state='interested' and a.until_at>now() and h.state='active' and (h.agreement->>'from')::timestamptz<=now() and (h.agreement->>'until')::timestamptz>now() and exists(select from sponsors s where s.host=d.host and s.pool=d.pool and s.enabled)",
    pool,
  );
}
