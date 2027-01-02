import { z } from "zod";
import { Context, gate, check, id, date, str } from "./core";
import { eligible, allowed } from "./members";
import { active } from "./hosts";
import { campaignTx, LIVE } from "../campaigns/storage";
import { mutate } from "../campaigns/engine";
import { liveDomain } from "../campaigns/mail-settings";

import type { Book } from "../campaigns/model";

const rule = z.object({
  version: id,
  basis: z.enum(["gross", "platform"]),
  bp: z.number().int().min(1).max(10000),
  effective: date,
  approved: str,
  rounding: z.literal("cent"),
});
const instruction = z.object({
  instruction: id,
  authority: id,
  instruct: z.literal(true),
  address: str,
  target: z.number().int().positive(),
  description: str,
  member: str.max(40),
});
// Enter the existing campaign lock only on an explicit property action.
// The same database transaction owns the instruction and the campaign.
async function propertyBook<T>(c: Context, fn: (b: Book) => T) {
  await c.rows("set local search_path=public,pg_catalog");
  const result = await campaignTx(
    LIVE,
    (w) => {
      check(w.campaigns, 503, "campaigns_unavailable");
      return fn(w.campaigns);
    },
    c.db,
  );
  await c.rows("set local search_path=buying,pg_catalog");
  return result;
}
export async function property(c: Context) {
  const { op, body, actor } = c;
  if (op === "POST recipients") {
    gate("INTRO");
    await c.role("admin", "property");
    const b = z
      .object({
        id,
        name: str,
        interests: str,
        purpose: str,
        approval: str,
        until: date,
      })
      .parse(body);
    await c.rows(
      "insert into recipients values($1,$2,$3,$4,$5,$6)",
      b.id,
      b.name,
      b.interests,
      b.purpose,
      b.approval,
      b.until,
    );
    await c.audit(b.id, "recipient approved");
    return { id: b.id };
  }
  if (op === "GET recipients") {
    gate("INTRO");
    return c.rows(
      "select id,name,interests,purpose from recipients where until_at>now()",
    );
  }
  if (op === "POST introductions") {
    gate("INTRO");
    const b = z
      .object({
        recipient: id,
        host: id,
        quote: id,
        name: str,
        email: z.string().email(),
        purpose: str,
        interests: str,
        priorContact: z.literal(false),
        appointed: z.literal(false),
        authorise: z.literal(true),
      })
      .parse(body);
    await eligible(c, b.host);
    check(
      await allowed(c, actor, "property"),
      403,
      "contact_permission_required",
    );
    await c.one(
      "select 1 from comparisons where id=$1 and actor=$2",
      b.quote,
      actor,
    );
    const r = await c.one(
      "select * from recipients where id=$1 and purpose=$2 and interests=$3 and until_at>now()",
      b.recipient,
      b.purpose,
      b.interests,
    );
    const created = await c.one(
      "insert into authorities(actor,recipient,quote,host,scope) values($1,$2,$3,$4,$5) returning id",
      actor,
      r.id,
      b.quote,
      b.host,
      {
        name: b.name,
        email: b.email,
        purpose: b.purpose,
        interests: b.interests,
        recipient: r.name,
        priorContact: false,
        appointed: false,
      },
    );
    await c.audit(created.id, "specific authority");
    return created;
  }
  if (op === "POST withdraw") {
    const b = z.object({ authority: id }).parse(body);
    return c.one(
      "update authorities set state='withdrawn',changed=now() where id=$1 and actor=$2 and state='pending' returning id",
      b.authority,
      actor,
    );
  }
  if (op === "POST dispatch") {
    gate("INTRO");
    gate("OUTBOUND");
    const b = z.object({ authority: id, review: str }).parse(body);
    const a = await c.one(
      "select a.* from authorities a join recipients r on a.recipient=r.id where a.id=$1 and a.state='pending' and r.until_at>now() for update of a",
      b.authority,
    );
    await c.role("recipient", a.recipient);
    check(await allowed(c, a.actor, "property"), 403, "withdrawn");
    await c.rows(
      "update authorities set state='released',changed=now() where id=$1",
      a.id,
    );
    await c.audit(a.id, b.review);
    // Authenticated handoff only. Exclude quote, attribution and household.
    return {
      name: a.scope.name,
      email: a.scope.email,
      purpose: a.scope.purpose,
      access: { role: "recipient", scope: a.recipient },
    };
  }
  if (op === "POST instructions") {
    gate("MANAGED");
    const b = instruction.parse(body);
    check(c.user?.role === "seller", 403, "seller_required");
    const a = await c.one(
      "select * from authorities where id=$1 and actor=$2 and state='released' for update",
      b.authority,
      actor,
    );
    const prior = await c.find(
      "select * from instructions where authority=$1",
      a.id,
    );
    if (prior) {
      check(prior.id === b.instruction);
      return { id: prior.campaign };
    }
    const group = (await active(c, a.host)).agreement.group?.id;
    check(group, 403, "mapping_required");
    const seller = c.user!.id;
    check(
      !Object.hasOwn(JSON.parse(process.env.CAMPAIGN_OWNERS || "{}"), seller),
      403,
      "seller_required",
    );
    const result = await propertyBook(c, (book) => {
      const existing = book.sales.find(
        (s) =>
          s.sellerId === seller &&
          !s.sold?.closed &&
          s.journey.propertyAddress.toLowerCase() === b.address.toLowerCase(),
      );
      if (existing) return existing.id;
      check(
        book.groups.some((x) => x.id === group) &&
          book.agents.some(
            (x) => x.id === a.recipient && x.name === a.scope.recipient,
          ),
        409,
        "review_mapping",
      );
      const created = mutate(
        book,
        { id: seller, scope: seller, demo: false, role: "seller" },
        {
          version: String(book.version),
          kind: "start",
          agent: a.recipient,
          org: group,
          member: b.member,
          name: a.scope.name,
          email: a.scope.email,
          address: b.address,
          description: b.description,
          target: b.target,
        },
        false,
        liveDomain() || "mail.settled360.com",
      );
      check(typeof created === "string");
      const sale = book.sales.find((s) => s.id === created)!;
      sale.relayDisabled = true;
      return created;
    });
    await c.rows(
      "insert into instructions(id,actor,authority,campaign) values($1,$2,$3,$4)",
      b.instruction,
      actor,
      a.id,
      result,
    );
    await c.audit(result, "seller instruction " + b.instruction);
    return { id: result };
  }
  if (op === "POST terms") {
    gate("TERMS");
    const b = z.object({ campaign: id, rule, reason: str }).parse(body);
    await c.role("finance", b.campaign);
    check(Date.parse(b.rule.effective) <= Date.now(), 422, "future_terms");
    await c.one(
      "select 1 from instructions where campaign=$1 and actor<>$2",
      b.campaign,
      actor,
    );
    await propertyBook(c, (book) => {
      const sale = book.sales.find((s) => s.id === b.campaign);
      check(sale && !sale.sold && !sale.direct);
      sale.feeRule = b.rule;
      book.version++;
    });
    await c.rows(
      "insert into decisions(campaign,kind,record,actor) values($1,'terms',$2,$3)",
      b.campaign,
      b.rule,
      actor,
    );
    await c.audit(b.campaign, b.reason);
    return { id: b.campaign };
  }
  if (op === "POST settlement-review") {
    gate("TERMS");
    const b = z
      .object({
        campaign: id,
        evidence: str,
        disputed: z.literal(false),
        authority: str,
        simulation: z.literal(false),
      })
      .parse(body);
    await c.role("reviewer", b.campaign);
    await c.one(
      "select 1 from instructions where campaign=$1 and actor<>$2",
      b.campaign,
      actor,
    );
    const record = await propertyBook(c, (book) => {
      const sale = book.sales.find((s) => s.id === b.campaign);
      check(
        sale?.sold?.closed &&
          sale.verified &&
          sale.sold.rule &&
          sale.sold.verifiedAtCalculation,
      );
      return { ...b, terms: sale.sold.rule, benefit: sale.sold.benefit };
    });
    await c.rows(
      "insert into decisions(campaign,kind,record,actor) values($1,'verified_settlement',$2,$3)",
      b.campaign,
      record,
      actor,
    );
    await c.audit(b.campaign, "verified settlement");
    return { id: b.campaign };
  }
  if (op === "POST reverse-terms") {
    gate("TERMS");
    const b = z
      .object({ campaign: id, evidence: str, reason: str })
      .parse(body);
    await c.role("finance", b.campaign);
    const previous = await c.one(
      "select * from decisions where campaign=$1 order by at desc limit 1 for update",
      b.campaign,
    );
    check(previous.kind === "terms");
    await propertyBook(c, (book) => {
      const sale = book.sales.find((s) => s.id === b.campaign);
      check(sale && !sale.sold);
      delete sale.feeRule;
      book.version++;
    });
    await c.rows(
      "insert into decisions(campaign,kind,record,actor) values($1,'reversal',$2,$3)",
      b.campaign,
      { previous: previous.id, evidence: b.evidence },
      actor,
    );
    await c.audit(b.campaign, b.reason);
    return { id: b.campaign };
  }
}
