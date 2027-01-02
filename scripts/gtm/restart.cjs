const assert = require("node:assert/strict");
const db = new (require("pg").Client)({
  connectionString: process.env.DATABASE_URL,
});
(async () => {
  await db.connect();
  assert.equal(
    (await db.query("show data_directory")).rows[0].data_directory,
    process.env.GTM_LOCAL + "/db",
  );
  const [r] = (
    await db.query(
      "select (select count(*) from buying.orders) bookings,sum(amount) cents from buying.ledger",
    )
  ).rows;
  assert.equal(Number(r.cents), 62500);
  assert.ok(Number(r.bookings) === 38);
  console.log("cold restart", r);
  await db.end();
})();
