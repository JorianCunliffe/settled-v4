import { Context, check, id, str, cents, gate, date, on } from "./core";
import { z } from "zod";
import { home, eligible, allowed, track } from "./members";
import { task } from "./orders";
import { loginTable } from "../identity-table";

export async function value(c: Context) {
  const { op, body, actor } = c;
  if (op === "POST passes") {
    const b = z
      .object({
        provider: z.enum(["apple", "google"]),
        host: id,
        replace: z.boolean().optional(),
        revoke: z.boolean().optional(),
      })
      .parse(body);
    if (b.revoke || b.replace)
      await c.rows(
        "update passes set state='revoked',link=null,revision=revision+1 where actor=$1 and provider=$2 and state<>'revoked'",
        actor,
        b.provider,
      );
    if (b.revoke) return { revoked: true };
    gate("PASS");
    const h = await eligible(c, b.host);
    const r = await c.one(
      "insert into passes(actor,provider) values($1,$2) returning id",
      actor,
      b.provider,
    );
    await track(c, "pass_request", r.id, h);
    return r;
  }
  if (op === "POST issuer") {
    gate("PASS");
    const b = z
      .object({
        id,
        revision: z.number().int(),
        state: z.enum(["issued", "saved", "failed"]),
        link: z.string().url().optional(),
        expires: date.optional(),
      })
      .parse(body);
    const row = await c.one(
      "select * from passes where id=$1 and revision=$2 and state<>'revoked' for update",
      b.id,
      b.revision,
    );
    await c.role("issuer", row.provider);
    if (b.state === "issued") {
      check(
        b.link &&
          b.expires &&
          Date.parse(b.expires) > Date.now() &&
          Date.parse(b.expires) < Date.now() + 900000,
        422,
        "short_link_required",
      );
      const u = new URL(b.link);
      check(
        u.protocol === "https:" &&
          u.origin ===
            process.env["BUYING_" + row.provider.toUpperCase() + "_ORIGIN"],
        403,
        "unapproved_issuer",
      );
    } else if (b.state === "saved") check(row.state === "issued");
    await c.rows(
      "update passes set state=$2,link=$3,expires=$4 where id=$1",
      row.id,
      b.state,
      b.state === "issued" ? b.link : null,
      b.expires,
    );
    await track(
      c,
      "pass_" + b.state,
      row.id,
      (await c.one("select home from households where actor=$1", row.actor))
        .home,
    );
    return { id: row.id };
  }
  if (op.startsWith("GET issuer/")) {
    const provider = id.parse(op.split("/")[1]);
    await c.role("issuer", provider);
    return c.rows(
      "select id,revision,state,'Settled' as label,'/members/pass/'||id as path from passes where provider=$1 and (state='revoked' or $2)",
      provider,
      on("PASS"),
    );
  }
  if (op.startsWith("POST open/")) {
    const r = await c.one(
      "select id from passes where id=$1 and actor=$2 and state in ('saved','issued')",
      op.split("/")[1],
      actor,
    );
    await track(c, "pass_open", r.id, await home(c));
    return { path: "/members" };
  }
  if (op.startsWith("GET jobs/")) {
    const supplier = op.split("/")[1];
    await c.role("supplier", supplier);
    const t = await loginTable(c.db, "phone");
    return c.rows(
      `select o.id,o.units,o.address,o.snapshot->>'spec' as spec,o.snapshot->>'starts' as starts,o.price,u.phone from orders o join accounts a on a.id=o.actor join public.${t} u on u.id=a.legacy where o.snapshot->>'supplier'=$1 and o.state='booked'`,
      supplier,
    );
  }
  if (op === "POST reconcile") {
    const b = z
      .object({
        source: id,
        order: id,
        kind: z.enum([
          "invoice",
          "receipt",
          "reversal",
          "service",
          "reward",
          "acquisition",
          "property",
        ]),
        amount: cents,
        minutes: z.number().int().nonnegative(),
        evidence: str,
        terms: str.optional(),
      })
      .parse(body);
    const o = await c.one(
      "select o.*,b.terms from orders o join offers f using(pool,revision) join bids b on f.bid=b.id where o.id=$1 for update of o",
      b.order,
    );
    await c.role("finance", o.pool);
    check(o.actor !== actor, 403, "independent_review_required");
    if (["invoice", "receipt", "reversal"].includes(b.kind)) {
      check(
        o.terms.feeTerms &&
          b.terms === o.terms.feeTerms &&
          o.paid &&
          !o.disputed &&
          o.state === "completed",
        409,
        "no_approved_fee",
      );
      const totals = await c.one(
        "select coalesce(sum(amount) filter(where kind='invoice'),0) billed,coalesce(sum(case when kind='receipt' then amount when kind='reversal' then -amount else 0 end),0) cash from cash where booking=$1",
        o.id,
      );
      check(
        b.kind === "reversal"
          ? b.amount <= +totals.cash
          : b.kind === "invoice"
            ? +totals.billed + b.amount <= Number(o.terms.fee) * o.units
            : +totals.cash + b.amount <= +totals.billed,
      );
    }
    await c.rows(
      "insert into cash(source,home,booking,kind,amount,minutes,evidence,terms) values($1,$2,$3,$4,$5,$6,$7,$8)",
      b.source,
      o.home,
      o.id,
      b.kind,
      b.amount,
      b.minutes,
      b.evidence,
      b.terms,
    );
    await c.audit(b.order, b.kind);
    return { source: b.source };
  }
  if (op === "POST monitor") {
    const b = z.object({ pool: id }).parse(body);
    await c.role("coordinator", b.pool);
    const overdue = await c.rows(
      "select * from orders where pool=$1 and not ack and state='booked' and deadline<now()+interval '1 hour'",
      b.pool,
    );
    for (const o of overdue) await task(c, o, "unconfirmed", "ack:" + o.id);
    return { overdue: overdue.length };
  }
  if (op === "POST notifications") {
    const b = z
      .object({
        event: id,
        message: id,
        status: z.enum(["sent", "failed", "bounce", "uncertain", "retry"]),
      })
      .parse(body);
    await c.role("delivery", "member");
    const row = await c.one(
      "select * from outbox where id=$1 for update",
      b.message,
    );
    const added = await c.find(
      "insert into delivery_events(id,message,state) values($1,$2,$3) on conflict do nothing returning id",
      b.event,
      b.message,
      b.status,
    );
    if (!added) return { id: row.id };
    check(
      row.status !== "suppressed" &&
        (b.status === "bounce" || row.status !== "sent") &&
        (b.status !== "retry" || row.status === "failed"),
    );
    await c.rows(
      "update outbox set status=$2 where id=$1",
      row.id,
      b.status === "retry" ? "waiting" : b.status,
    );
    if (["bounce", "uncertain", "failed"].includes(b.status)) {
      if (b.status === "bounce")
        await c.rows(
          "insert into suppressed values($1,'bounce') on conflict do nothing",
          row.actor,
        );
      await c.rows(
        "insert into cases(actor,scope,booking,kind,owner,source) values($1,'support',$2,$3,'support',$4) on conflict do nothing",
        row.actor,
        row.booking,
        b.status,
        "delivery:" + row.id,
      );
    }
    return { id: row.id };
  }
}

// A verified adapter calls this inside a short transaction. A crash after
// commit leaves a pending reconciliation, never an automatic second send.
export async function prepareDelivery(c: Context) {
  gate("OUTBOUND");
  await c.role("delivery", "member");
  const row = await c.find(
    "select * from outbox where status='waiting' and purpose<>'supplier' and due<=now() order by due for update skip locked limit 1",
  );
  if (!row) return null;
  const t = await loginTable(c.db, "phone");
  const destination = await c.find(
    `select u.phone from accounts a join public.${t} u on u.id=a.legacy where a.id=$1 and not exists(select from suppressed where actor=a.id) for share`,
    row.actor,
  );
  const ok =
    destination?.phone &&
    (["deals", "property"].includes(row.purpose)
      ? await allowed(c, row.actor, row.purpose)
      : await c.find(
          "select 1 from orders where actor=$1 and id=$2 and (state='cancelled')=$3 for share",
          row.actor,
          row.booking,
          row.purpose === "cancelled",
        ));
  await c.rows(
    "update outbox set status=$2,attempts=attempts+1 where id=$1",
    row.id,
    ok ? "uncertain" : "suppressed",
  );
  if (ok)
    return {
      event: row.id,
      to: destination.phone,
      purpose: row.purpose,
      path: row.booking ? "/orders/" + row.booking : "/members",
    };
  return null;
}
