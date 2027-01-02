import { purchases } from "./orders";
import { z } from "zod";
import { randomInt } from "node:crypto";
import {
  Context,
  check,
  id,
  str,
  postcode,
  date,
  cents,
  gate,
  hash,
  on,
} from "./core";
import { active } from "./hosts";

export async function home(c: Context) {
  return (
    await c.one("select home from households where actor=$1 for share", c.actor)
  ).home as string;
}
export async function eligible(c: Context, host: string, pool?: string) {
  await c.one(
    "select 1 from affiliations where actor=$1 and host=$2 and until_at>clock_timestamp() for share",
    c.actor,
    host,
  );
  const p = pool
    ? await c.one(
        "select p.* from pools p join sponsors s on p.id=s.pool where s.host=$1 and p.id=$2 and s.enabled for share",
        host,
        pool,
      )
    : null;
  await active(c, host, p?.category, p?.area);
  return home(c);
}
export async function track(
  c: Context,
  kind: string,
  source: string,
  house?: string,
  placement?: string,
) {
  await c.rows(
    "insert into events(home,placement,kind,source) values($1,$2,$3,$4) on conflict do nothing",
    house || null,
    placement || null,
    kind,
    source,
  );
}
export async function allowed(c: Context, actor: string, purpose: string) {
  return (
    (
      await c.find(
        "select allowed from choices where actor=$1 and purpose=$2 order by id desc limit 1",
        actor,
        purpose,
      )
    )?.allowed === true
  );
}
const quote = z.object({
  price: cents,
  rate: z.number().int().min(0).max(10000),
  marketing: cents,
  withdrawal: cents,
  other: cents,
  inclusions: str,
  basis: z.enum(["percent", "fixed"]),
  fixed: cents.optional(),
});
export function net(q: z.infer<typeof quote>) {
  const fee =
    q.basis === "percent" ? Math.round((q.price * q.rate) / 10000) : q.fixed;
  check(fee !== undefined, 422, "missing_fixed_fee");
  return q.price - fee - q.marketing - q.other;
}
const token = id.min(22);
async function placement(c: Context, code: string, lock = false) {
  const p = await c.one(
    "select i.*,p.category,p.spec,p.area,p.window_from,p.window_to,p.terms,p.state,p.revision from placements i join pools p on i.pool=p.id join sponsors s on s.host=i.host and s.pool=i.pool where i.digest=$1 and s.enabled and i.until_at>clock_timestamp()" +
      (lock ? " for update of i" : ""),
    hash(code),
  );
  const h = await active(c, p.host, p.category, p.area);
  check(
    !["paused", "closed"].includes(p.state) && p.window_to > new Date(),
    403,
    "offer_closed",
  );
  return { ...p, name: h.name, copy: h.agreement.copy };
}
export async function members(c: Context) {
  const { op, body, actor } = c;
  if (op === "POST access") {
    await c.role("admin", "membership");
    const b = z
      .object({
        target: id,
        role: z.enum([
          "coordinator",
          "operator",
          "supplier",
          "analyst",
          "viewer",
          "finance",
          "export",
          "recipient",
          "provider",
          "recovery",
          "issuer",
          "delivery",
          "reviewer",
          "reconcile",
        ]),
        scope: id,
        until: date,
        reason: str,
      })
      .parse(body);
    check(b.target !== actor, 403, "independent_review_required");
    await c.rows(
      "insert into grants values($1,$2,$3,$4) on conflict(actor,role,scope) do update set until_at=excluded.until_at",
      b.target,
      b.role,
      b.scope,
      b.until,
    );
    await c.audit(b.target, b.role + " " + b.scope + " " + b.reason);
    return { id: b.target };
  }
  if (op === "POST restrict") {
    const b = z
      .object({ host: id, pool: id, enabled: z.boolean(), reason: str })
      .parse(body);
    await c.role("operator", b.host);
    await c.one(
      "update sponsors set enabled=$3 where host=$1 and pool=$2 returning pool",
      b.host,
      b.pool,
      b.enabled,
    );
    await c.audit(b.pool, b.reason);
    return { id: b.pool };
  }
  if (op === "POST revoke") {
    const b = z.object({ host: id, member: id, reason: str }).parse(body);
    await c.role("operator", b.host);
    await c.one(
      "update affiliations set until_at=now() where host=$1 and actor=$2 returning host",
      b.host,
      b.member,
    );
    await c.audit(b.member, b.reason);
    return { id: b.member };
  }
  if (op === "POST pools") {
    const b = z
      .object({
        id,
        category: id,
        spec: str,
        area: postcode,
        from: date,
        to: date,
        terms: str,
        hosts: z.array(id).nonempty(),
        reason: str,
      })
      .parse(body);
    check(Date.parse(b.from) < Date.parse(b.to), 422, "invalid_window");
    await c.role("coordinator", b.id);
    await c.rows(
      "insert into pools(id,category,spec,area,window_from,window_to,terms) values($1,$2,$3,$4,$5,$6,$7)",
      b.id,
      b.category,
      b.spec,
      b.area,
      b.from,
      b.to,
      b.terms,
    );
    for (const h of b.hosts) {
      await c.role("operator", h);
      await active(c, h, b.category, b.area);
      await c.rows("insert into sponsors(pool,host) values($1,$2)", b.id, h);
    }
    await c.audit(b.id, b.reason);
    return { id: b.id };
  }
  if (op === "POST placements") {
    gate("ENROL");
    const b = z
      .object({
        host: id,
        pool: id,
        code: token,
        channel: id,
        until: date,
        trial: id.optional(),
        subject: id.optional(),
        protocol: str.optional(),
        experiment: z.enum(["benefit", "channel"]).optional(),
      })
      .parse(body);
    await c.role("operator", b.host);
    const p = await c.one(
      "select p.* from pools p join sponsors s on p.id=s.pool where s.host=$1 and s.pool=$2 and s.enabled",
      b.host,
      b.pool,
    );
    await active(c, b.host, p.category, p.area);
    check(
      Date.parse(b.until) > Date.now() &&
        !["closed", "paused"].includes(p.state),
      422,
      "invalid_placement",
    );
    let arm = "public",
      channel = b.channel;
    if (b.trial) {
      check(
        b.subject && b.protocol && b.experiment && p.state === "open",
        422,
        "trial_requires_live_offer",
      );
      await c.one(
        "select 1 from offers where pool=$1 and revision=$2 and closes>clock_timestamp()",
        b.pool,
        p.revision,
      );
      const protocol = [
        b.trial,
        b.host,
        b.pool,
        b.experiment,
        b.channel,
        b.protocol,
      ];
      await c.rows(
        "insert into trials values($1,$2,$3,$4,$5,$6) on conflict do nothing",
        ...protocol,
      );
      await c.one(
        "select 1 from trials where id=$1 and host=$2 and pool=$3 and experiment=$4 and channel=$5 and protocol=$6",
        ...protocol,
      );
      arm = randomInt(2)
        ? b.experiment === "benefit"
          ? "plus"
          : "email"
        : b.experiment === "benefit"
          ? "property"
          : "card";
      if (b.experiment === "channel") channel = arm;
    }
    const row = await c.one(
      "insert into placements(digest,host,pool,channel,trial,subject,arm,until_at) values($1,$2,$3,$4,$5,$6,$7,$8) returning id,arm,channel",
      hash(b.code),
      b.host,
      b.pool,
      channel,
      b.trial,
      b.trial ? hash(b.subject!) : null,
      arm,
      b.until,
    );
    await track(c, "assigned", row.id, undefined, row.id);
    return row;
  }
  if (op === "POST delivery") {
    const b = z
      .object({
        placement: id,
        state: z.enum(["delivered", "refused", "failed", "revoked"]),
      })
      .parse(body);
    const p = await c.one(
      "select host from placements where id=$1",
      b.placement,
    );
    await c.role("operator", p.host);
    await c.rows(
      "update placements set delivery=$2,until_at=case when $2='revoked' then now() else until_at end where id=$1",
      b.placement,
      b.state,
    );
    await track(c, b.state, b.placement, undefined, b.placement);
    return { id: b.placement };
  }
  if (op === "GET public")
    return c.rows(
      "select distinct p.spec,p.area from pools p join sponsors s on p.id=s.pool join hosts h on h.id=s.host where h.state='active' and (h.agreement->>'until')::timestamptz>now() and s.enabled and p.state in ('interest','open') and exists(select from placements where pool=p.id and host=h.id and trial is null and until_at>now())",
    );
  if (op.startsWith("GET preview/")) {
    gate("ENROL");
    const p = await placement(c, op.split("/")[1]);
    const offer =
      p.state === "open" && p.arm !== "property"
        ? await c.find(
            "select details->>'price' price,closes from offers where pool=$1 and revision=$2 and closes>now()",
            p.pool,
            p.revision,
          )
        : null;
    await track(c, "visit", p.id, undefined, p.id);
    return {
      name: p.name,
      copy: p.copy,
      expires: p.until_at,
      ...(p.arm === "property"
        ? { property: true }
        : {
            spec: p.spec,
            area: p.area,
            from: p.window_from,
            to: p.window_to,
            terms: p.terms,
            state: offer ? "open" : p.state === "open" ? "closed" : p.state,
            price: offer?.price,
            closes: offer?.closes,
            pool: p.pool,
          }),
    };
  }
  if (op === "POST proofs") {
    const b = z
      .object({
        host: id,
        code: token,
        until: date,
        review: id.optional(),
        evidence: str.optional(),
      })
      .parse(body);
    await c.role("operator", b.host);
    await active(c, b.host);
    let target;
    if (b.review) {
      check(b.evidence, 422, "missing_evidence");
      target = (
        await c.one(
          "update cases set status='approved' where id=$1 and scope=$2 and kind='verification' and status='open' returning actor",
          b.review,
          b.host,
        )
      ).actor;
    }
    await c.rows(
      "insert into proofs(digest,host,until_at,approved_for,evidence) values($1,$2,$3,$4,$5)",
      hash(b.code),
      b.host,
      b.until,
      target,
      b.evidence,
    );
    await c.audit(b.host, "issue proof");
    return { issued: true };
  }
  if (op === "POST claims") {
    gate("ENROL");
    const b = z
      .object({ code: token, proof: token.optional(), join: token.optional() })
      .parse(body);
    const p = await placement(c, b.code, true);
    check(
      !p.trial || !p.claimant || p.claimant === actor,
      403,
      "already_claimed",
    );
    await track(c, "phone", actor + ":" + p.id, undefined, p.id);
    if (!b.proof)
      return c.one(
        "insert into cases(actor,scope,kind,owner) values($1,$2,'verification',$2) returning id,status",
        actor,
        p.host,
      );
    const proof = await c.one(
      "select * from proofs where digest=$1 and host=$2 and until_at>now() for update",
      hash(b.proof),
      p.host,
    );
    check(
      (!proof.approved_for || proof.approved_for === actor) &&
        (!proof.claimant || proof.claimant === actor),
      403,
      "invalid_proof",
    );
    if (!proof.claimant) {
      await c.rows(
        "update proofs set claimant=$2 where digest=$1",
        proof.digest,
        actor,
      );
      if (p.trial)
        await c.rows(
          "update placements set claimant=$2 where id=$1",
          p.id,
          actor,
        );
      if (b.join) {
        const link = await c.one(
          "delete from household_invites where digest=$1 and until_at>now() returning home",
          hash(b.join),
        );
        await c.rows(
          "insert into households(actor,home) values($1,$2)",
          actor,
          link.home,
        );
      } else
        await c.rows(
          "insert into households(actor) values($1) on conflict do nothing",
          actor,
        );
      await c.rows(
        "insert into affiliations values($1,$2,$3,$4) on conflict(actor,host) do update set until_at=greatest(affiliations.until_at,excluded.until_at)",
        actor,
        p.host,
        proof.until_at,
        p.id,
      );
      const house = await home(c);
      await track(c, "verified", actor, house, p.id);
      await track(c, "eligible", actor + p.host, house, p.id);
      await c.rows(
        "insert into activations(home,placement) values($1,$2) on conflict do nothing",
        house,
        p.id,
      );
      await track(c, "activated", house, house, p.id);
    }
    await eligible(c, p.host);
    return {
      host: p.host,
      path: p.arm === "property" ? "/members/compare" : "/buy/" + p.pool,
    };
  }
  if (op === "POST household") {
    const b = z.object({ code: token, host: id }).parse(body);
    await c.rows(
      "insert into household_invites values($1,$2,now()+interval '1 day')",
      hash(b.code),
      await eligible(c, b.host),
    );
    return { issued: true };
  }
  if (op === "PUT preferences") {
    const b = z
      .object({
        purpose: z.enum(["deals", "property", "measurement"]),
        allowed: z.boolean(),
        version: z.literal("v1"),
      })
      .parse(body);
    await c.rows(
      "insert into choices(actor,purpose,allowed,version) values($1,$2,$3,$4)",
      actor,
      b.purpose,
      b.allowed,
      b.version,
    );
    if (!b.allowed && b.purpose === "property")
      await c.rows(
        "update authorities set state='withdrawn',changed=now() where actor=$1 and state='pending'",
        actor,
      );
    if (!b.allowed)
      await c.rows(
        "update outbox set status='suppressed' where actor=$1 and purpose=$2 and status='waiting'",
        actor,
        b.purpose,
      );
    return b;
  }
  if (op === "POST support") {
    const b = z
      .object({
        kind: z.enum([
          "recovery",
          "correction",
          "closure",
          "access",
          "comparison",
          "category",
          "alert",
        ]),
        details: str,
      })
      .parse(body);
    const row = await c.one(
      "insert into cases(actor,kind,details,scope,owner) values($1,$2,$3,'support','support') returning id,status",
      actor,
      b.kind,
      b.details,
    );
    if (b.kind === "comparison")
      await track(c, "comparison", row.id, await home(c));
    return row;
  }
  if (op === "POST comparisons") {
    gate("COMPARE");
    const b = z
      .object({ quotes: z.tuple([quote, quote]), previous: id.optional() })
      .parse(body);
    if (b.previous)
      await c.one(
        "select 1 from comparisons where id=$1 and actor=$2",
        b.previous,
        actor,
      );
    const result = b.quotes.map(net);
    const r = await c.one(
      "insert into comparisons(actor,quotes,previous) values($1,$2,$3) returning id",
      actor,
      JSON.stringify(b.quotes),
      b.previous,
    );
    await track(c, "comparison", r.id, await home(c));
    return { id: r.id, net: result };
  }
  if (op === "GET me") {
    const affiliations = await c.rows(
      "select a.host,h.name,a.until_at from affiliations a join hosts h on h.id=a.host where a.actor=$1 and a.until_at>now() and h.state='active' and (h.agreement->>'until')::timestamptz>now()",
      actor,
    );
    const offers = await c.rows(
      "select p.*,s.host from affiliations a join sponsors s using(host) join pools p on p.id=s.pool join hosts h on h.id=a.host where a.actor=$1 and a.until_at>now() and h.state='active' and (h.agreement->'areas') ? p.area and (h.agreement->'categories') ? p.category and (h.agreement->>'from')::timestamptz<=now() and s.enabled and (h.agreement->>'until')::timestamptz>now()",
      actor,
    );
    return {
      account: actor,
      affiliations,
      ...(await purchases(c)),
      offers,
      cases: await c.rows(
        "select id,booking,kind,status,due,remedy from cases where actor=$1",
        actor,
      ),
      choices: await c.rows(
        "select distinct on(purpose) purpose,allowed from choices where actor=$1 order by purpose,id desc",
        actor,
      ),
      comparisons: await c.rows(
        "select * from comparisons where actor=$1 order by at desc",
        actor,
      ),
      passes: await c.rows(
        "select id,provider,state,case when expires>now() then link end link from passes where actor=$1 and state<>'revoked'",
        actor,
      ),
      plans: await c.rows(
        "select id,detail from plans where actor=$1 and active",
        actor,
      ),
      personal: await c.rows(
        "select detail from records where actor=$1",
        actor,
      ),
      catalogue: on("CATALOGUE"),
      planning: on("PLAN"),
      records: on("RECORDS"),
      introductions: on("INTRO"),
      managed: on("MANAGED"),
      authorities: await c.rows(
        "select id,scope,state from authorities where actor=$1",
        actor,
      ),
      pass: on("PASS"),
      compare: on("COMPARE"),
      ordering: on("ORDER"),
    };
  }
}
