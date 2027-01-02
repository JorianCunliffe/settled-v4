import { verifySessionToken as decode, demoSellerId } from "./session";
import { getPool } from "./seller-journey-db";
import { loginTable } from "./identity-table";
export * from "./session";

// Changing a verified number invalidates every session issued to the old
// number, including sessions used for existing property APIs.
export async function verifySessionToken(token: string) {
  const user = await decode(token);
  if (!user || !user.phone || user.id === demoSellerId) return user;
  const pool = getPool();
  if (!pool) return process.env.BUYING_IDENTITY === "true" ? null : user;
  const table = await loginTable(pool, "phone");
  const { rows } = await pool.query(
    `select role from ${table} where id=$1 and phone=$2`,
    [user.id, user.phone],
  );
  return rows[0]?.role === user.role ? user : null;
}
