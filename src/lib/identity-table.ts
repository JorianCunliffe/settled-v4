import type { Pool, PoolClient } from "pg";

// The two legacy logins historically competed to create users. Never rename
// the installed table or interpret a profile phone number as a verified login.
export async function loginTable(
  db: Pool | PoolClient,
  kind: "phone" | "email",
) {
  const { rows } = await db.query(
    "select attname from pg_attribute where attrelid=to_regclass('public.users') and attnum>0 and not attisdropped",
  );
  const columns = new Set(rows.map((r) => r.attname));
  if (columns.has("phone") && columns.has("password_hash"))
    throw Error("Ambiguous users schema");
  if (columns.has(kind === "phone" ? "phone" : "password_hash")) return "users";
  return kind === "phone" ? "phone_users" : "email_users";
}
