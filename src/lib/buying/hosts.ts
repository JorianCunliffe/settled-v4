import { z } from "zod";
import { Context, check, id, date, str, cents, postcode } from "./core";
const agreement = z.object({
  approval: str,
  categories: z.array(id).nonempty(),
  brand: str,
  from: date,
  until: date,
  areas: z.array(postcode).nonempty(),
  owner: str,
  audience: str,
  copy: str,
  limit: cents,
  stop: str,
  providerReview: str,
  group: z.object({ id: id, review: str }).optional(),
});
export async function active(
  c: Context,
  host: string,
  category?: string,
  area?: string,
) {
  const h = await c.one("select * from hosts where id=$1 for share", host);
  const a = agreement.parse(h.agreement);
  check(
    h.state === "active" &&
      Date.parse(a.from) <= Date.now() &&
      Date.parse(a.until) > Date.now() &&
      (!category || a.categories.includes(category)) &&
      (!area || a.areas.includes(area)),
    403,
    "host_unavailable",
  );
  return h;
}
export async function hosts(c: Context) {
  if (c.op === "GET hosts")
    return c.rows(
      "select h.* from hosts h join grants g on h.id=g.scope where g.actor=$1 and g.role='operator' and g.until_at>now()",
      c.actor,
    );
  if (c.op === "POST hosts") {
    const b = z
      .object({
        host: id,
        name: str,
        agreement,
        state: z.enum(["paused", "active", "archived"]),
        revision: z.number().int(),
        reason: str,
      })
      .parse(c.body);
    await c.role("operator", b.host);
    check(
      Date.parse(b.agreement.until) > Date.parse(b.agreement.from),
      422,
      "invalid_dates",
    );
    const old = await c.find(
      "select * from hosts where id=$1 for update",
      b.host,
    );
    check((old?.revision || 0) === b.revision && old?.state !== "archived");
    await c.rows(
      "insert into hosts values($1,$2,$3,$4,$5) on conflict(id) do update set name=$2,agreement=$3,state=$4,revision=$5 where hosts.revision=$5-1 returning id",
      b.host,
      b.name,
      b.agreement,
      b.state,
      b.revision + 1,
    );
    await c.rows(
      "insert into agreements select id,revision,agreement,state from hosts where id=$1",
      b.host,
    );
    await c.audit(b.host, b.reason);
    return { id: b.host, revision: b.revision + 1 };
  }
}
