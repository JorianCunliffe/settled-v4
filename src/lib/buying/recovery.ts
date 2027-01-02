import { z } from "zod";
import { Context, check, id, str } from "./core";
import { loginTable } from "../identity-table";
import { normalisePhone } from "../session";
import { verifyWithTwilio } from "../phone-verification";

// Recovery requires independent review plus a fresh verification of the new
// number. It can only move the phone on the original identity.
export async function recovery(c: Context, verify = verifyWithTwilio) {
  if (c.op !== "POST recovery") return;
  await c.role("recovery", "support");
  const b = z
    .object({ case: id, phone: str, code: str, evidence: str })
    .parse(c.body);
  const phone = normalisePhone(b.phone);
  check(phone, 422, "invalid_number");
  const account = await c.one(
    "select a.legacy,a.id from accounts a join cases s on s.actor=a.id where s.kind='recovery' and s.status='open' and s.id=$1 and a.kind='phone' for update of s",
    b.case,
  );
  check(account.id !== c.actor, 403, "independent_review_required");
  check((await verify(phone, b.code)) === true, 403, "verification_required");
  const table = await loginTable(c.db, "phone");
  await c.one(
    `update public.${table} set phone=$1 where id=$2 and phone<>$1 returning id`,
    phone,
    account.legacy,
  );
  await c.rows("update cases set status='resolved' where id=$1", b.case);
  await c.audit(b.case, b.evidence);
  return { id: b.case, access: { role: "recovery", scope: "support" } };
}
