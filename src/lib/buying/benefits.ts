import { eligible } from "./members";
import {
  Context,
  check,
  gate,
  id,
  str,
  date,
  cents,
  postcode,
  on,
} from "./core";

import { active } from "./hosts";
import { z } from "zod";
const travel = z.object({
  from: date,
  to: date,
  guests: z.number().int().positive(),
  blackouts: z.array(date),
  tax: cents,
  charges: cents,
  cancel: str,
  sharing: z.boolean(),
});
const detail = z.object({
  title: str,
  areas: z.array(postcode).nonempty(),
  eligibility: str,
  exclusions: str,
  until: date,
  reference: str,
  contract: str,
  face: cents,
  price: cents,
  travel: travel.optional(),
});
export async function benefits(c: Context) {
  const { op, body, actor } = c;
  if (op === "POST catalogue") {
    gate("CATALOGUE");
    const b = z
      .object({
        id,
        provider: id,
        host: id,
        detail,
        remaining: z.number().int().positive(),
      })
      .parse(body);
    await c.role("provider", b.provider);
    await c.role("operator", b.host);
    const a = await active(c, b.host),
      t = b.detail.travel;
    check(
      b.detail.areas.every((area) => a.agreement.areas.includes(area)),
      422,
      "territory",
    );
    if (t) {
      gate("TRAVEL");
      check(
        Date.parse(t.to) > Date.parse(t.from) &&
          !t.blackouts.some(
            (d) =>
              Date.parse(d) >= Date.parse(t.from) &&
              Date.parse(d) < Date.parse(t.to),
          ),
        422,
        "unavailable_dates",
      );
      check(
        !/free/i.test(b.detail.title) || !(t.tax + t.charges + b.detail.price),
        422,
        "mandatory_costs",
      );
    }
    await c.audit(b.id, "contracted inventory");
    return c.one(
      "insert into catalogue(id,host,provider,detail,remaining) values($1,$2,$3,$4,$5) returning id",
      b.id,
      b.host,
      b.provider,
      b.detail,
      b.remaining,
    );
  }
  if (op === "POST downtime") {
    const b = z.object({ provider: id, reason: str }).parse(body);
    await c.role("provider", b.provider);
    await c.rows(
      "update catalogue set enabled=false where provider=$1",
      b.provider,
    );
    await c.rows(
      `insert into cases(actor,scope,kind,owner,source) select r.actor,i.host,'travel remedy',i.host,'travel:'||r.source from redemptions r join catalogue i on r.item=i.id where i.provider=$1 and i.detail?'travel' and r.state='verified' on conflict do nothing`,
      b.provider,
    );
    await c.audit(b.provider, b.reason);
    return { paused: true };
  }
  if (op.startsWith("GET catalogue/")) {
    gate("CATALOGUE");
    const area = postcode.parse(op.split("/")[1]);
    return c.rows(
      `select i.id,i.detail,i.remaining from catalogue i join affiliations a on a.host=i.host join hosts h on h.id=a.host where a.actor=$1 and a.until_at>now() and h.state='active' and (h.agreement->>'until')::timestamptz>now() and i.enabled and i.remaining>0 and i.detail->'areas' ? $2 and (i.detail->>'until')::timestamptz>now() and ($3 or not (i.detail?'travel'))`,
      actor,
      area,
      on("TRAVEL"),
    );
  }
  if (op === "POST redemption") {
    const b = z
      .object({
        item: id,
        member: id,
        source: id,
        proof: str,
        paid: cents,
        area: postcode,
        reverse: z.boolean(),
        sponsor: id.optional(),
      })
      .parse(body);
    const r = await c.one(
      "select * from catalogue where id=$1 for update",
      b.item,
    );
    await c.role("reconcile", r.provider);
    check(b.member !== actor, 403, "independent_review_required");
    const t = r.detail.travel;
    if (b.reverse) {
      await c.one(
        "update redemptions set state='reversed' where source=$1 and actor=$2 and item=$3 and state='verified' returning source",
        b.source,
        b.member,
        b.item,
      );
      await c.rows(
        "update catalogue set remaining=remaining+1 where id=$1",
        r.id,
      );
      await c.audit(b.source, b.proof);
      return { reversed: true };
    }
    gate("CATALOGUE");
    if (t) gate("TRAVEL");
    check(
      r.enabled &&
        Date.parse(r.detail.until) > Date.now() &&
        r.detail.areas.includes(b.area),
      403,
      "unavailable",
    );
    await active(c, r.host, undefined, b.area);
    if (b.sponsor) {
      check(t?.sharing, 403, "sharing_not_allowed");
      await c.one(
        "select 1 from households a join households b using(home) where a.actor=$1 and b.actor=$2",
        b.sponsor,
        b.member,
      );
    }
    await c.one(
      "select 1 from affiliations where host=$1 and actor=$2 and until_at>now()",
      r.host,
      b.sponsor || b.member,
    );
    if (!r.remaining) {
      check(t, 409, "unavailable");
      return c.one(
        "insert into cases(actor,scope,kind,owner,source) values($1,$2,'travel remedy',$2,$3) returning id",
        b.member,
        r.host,
        "travel:" + b.source,
      );
    }
    const cost = r.detail.price + (t ? t.tax + t.charges : 0);
    check(b.paid === cost, 422, "confirm_delivered_cost");
    const saving = Math.max(0, r.detail.face - cost);
    await c.rows(
      "update catalogue set remaining=remaining-1 where id=$1",
      r.id,
    );
    await c.rows(
      "insert into redemptions values($1,$2,$3,1,$4,$5,'verified',now())",
      b.source,
      b.member,
      b.item,
      saving,
      b.proof,
    );
    await c.audit(b.source, "verified redemption");
    return { saving };
  }
  if (op === "POST plans") {
    gate("PLAN");
    const b = z
      .object({
        host: id,
        kind: z.enum(["purchase", "bill", "moving"]),
        category: id,
        spec: str,
        area: postcode,
        target: date,
        budget: cents,
        alert: z.boolean(),
      })
      .parse(body);
    await eligible(c, b.host);
    check(Date.parse(b.target) > Date.now(), 422, "target_in_past");
    return c.one(
      "insert into plans(actor,detail) values($1,$2) returning id",
      actor,
      b,
    );
  }
  if (op === "POST stop-plan") {
    const b = z.object({ id }).parse(body);
    await c.one(
      "update plans set active=false where id=$1 and actor=$2 returning id",
      b.id,
      actor,
    );
    await c.rows(
      "update outbox set status='suppressed' where actor=$1 and source like $2 and status='waiting'",
      actor,
      "plan:" + b.id + ":%",
    );
    return { id: b.id };
  }
  if (op === "POST records") {
    gate("RECORDS");
    const b = z
      .object({
        optIn: z.literal(true),
        cost: cents,
        maintenance: str,
        document: str,
        estimate: cents,
        moving: str,
      })
      .parse(body);
    return c.one(
      "insert into records(actor,detail) values($1,$2) returning id",
      actor,
      b,
    );
  }
  if (op === "POST credit") {
    gate("CREDIT");
    gate("TERMS");
    const b = z
      .object({
        id,
        campaign: id,
        amount: cents,
        reverse: z.boolean(),
        evidence: str,
      })
      .parse(body);
    await c.role("finance", b.campaign);
    const r = await c.one(
      "select * from instructions where campaign=$1 and actor<>$2 for update",
      b.campaign,
      actor,
    );
    if (b.reverse) {
      await c.one(
        "update credits set state='reversed' where campaign=$1 and id=$2 and state='consumed' returning id",
        b.campaign,
        b.id,
      );
      await c.audit(b.id, b.evidence);
      return { reversed: true };
    }
    const policy = z
      .object({
        approved: str,
        funding: str,
        years: z.number().int().positive(),
        stacking: str,
        expiry: date,
        exit: str,
        amount: cents.positive(),
      })
      .parse(JSON.parse(process.env.BUYING_CREDIT_POLICY || "{}"));
    check(b.amount === policy.amount && Date.parse(policy.expiry) > Date.now());
    await c.one(
      "select 1 from households where actor=$1 and since<=now()-make_interval(years=>$2)",
      r.actor,
      policy.years,
    );
    await c.one(
      "select 1 from decisions where campaign=$1 and kind='verified_settlement' and actor<>$2",
      r.campaign,
      actor,
    );
    await c.rows(
      "insert into credits values($1,$2,$3,$4,$5,'consumed',now())",
      b.id,
      r.actor,
      r.campaign,
      b.amount,
      policy,
    );
    await c.audit(b.id, b.evidence);
    return { consumed: true };
  }
}
export async function alertPlans(c: Context, p: any) {
  if (!on("PLAN")) return;
  await c.rows(
    `insert into outbox(actor,purpose,source)
 select pl.actor,'deals','plan:'||pl.id||':'||$1 from plans pl join sponsors s on s.host=pl.detail->>'host' and s.pool=$1 and s.enabled where pl.active and pl.detail->>'alert'='true' and pl.detail->>'kind'='purchase' and pl.detail->>'category'=$2 and pl.detail->>'spec'=$3 and pl.detail->>'area'=$4 and (pl.detail->>'target')::timestamptz between $5 and $6 and (pl.detail->>'budget')::bigint>=$7 and (select allowed from choices where actor=pl.actor and purpose='deals' order by id desc limit 1) on conflict do nothing`,
    p.id,
    p.category,
    p.spec,
    p.area,
    p.window_from,
    p.window_to,
    p.price,
  );
}
