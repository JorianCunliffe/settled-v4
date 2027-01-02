import { Pool } from "pg";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { loginTable } from "../src/lib/identity-table";
import { upsertUserByPhone } from "../src/lib/users-db";
import { signup, login } from "../src/lib/auth";
import { transact } from "../src/lib/buying/core";
import { handle } from "../src/lib/buying/service";

async function test() {
  const url = new URL(process.env.DATABASE_URL!);
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.pathname, "/settled_test");
  const pool = new Pool({ connectionString: url.href });
  const sql = readFileSync("db/buying/001.sql", "utf8");
  const { listMemberOrganisations, deleteMemberOrganisation } =
    await import("../src/lib/member-organisations-db");
  await pool.query("drop table if exists public.member_organisations");
  assert.deepEqual((await listMemberOrganisations()).organisations, []);
  await pool.query(`create table public.member_organisations(id text primary key,name text,type text,partner boolean,notes text,created_at timestamptz default now());
    insert into public.member_organisations values('sample','Synthetic','union',true,'',now())`);
  assert.equal((await listMemberOrganisations()).organisations.length, 1);
  assert.equal(
    (
      await pool.query(
        "select 1 from pg_attribute where attrelid='public.member_organisations'::regclass and attname='archived_at'",
      )
    ).rowCount,
    0,
  );
  await pool.query(sql);
  assert.equal(
    (await deleteMemberOrganisation("sample"))?.organisations.length,
    0,
  );
  assert.equal(
    (
      await pool.query(
        "select 1 from public.member_organisations where archived_at is not null",
      )
    ).rowCount,
    1,
  );
  console.log("T01 read-only old directory, additive archive and retained ID");
  for (const shape of ["empty", "phone", "email", "pair"]) {
    // This database is disposable and reserved exclusively for these tests.
    await pool.query(
      "drop schema if exists buying cascade;drop table if exists users,phone_users,email_users,ownership",
    );
    global.usersSchemaReady = global.authSchemaReady = undefined;
    if (shape === "phone" || shape === "pair")
      await pool.query(`create table users(id text primary key,phone text unique,name text,role text,organisation_id text,subscription_status text,created_at timestamptz default now());
 insert into users values('stable','+61400000000','Test','admin','old','active',now());
 create table ownership(sale text,owner text references users);insert into ownership values('existing','stable')`);
    if (shape === "email")
      await pool.query(
        "create table users(id serial primary key,email text unique,name text,password_hash text,terms_accepted boolean,first_name text,last_name text,about text,phone_number text,created_at timestamptz default now(),updated_at timestamptz default now())",
      );
    if (shape === "pair") {
      await pool.query(
        "insert into users values('returning-seller','+61400000025','Test seller','seller',null,'none',now())",
      );
      const { campaignTx, LIVE } = await import("../src/lib/campaigns/storage");
      const { emptyBook } = await import("../src/lib/campaigns/model");
      const { bridgeExample } = await import("../src/lib/campaigns/example");
      const { communicate } = await import("../src/lib/campaigns/engine");
      await campaignTx(LIVE, (w) => {
        const book = (w.campaigns = emptyBook());
        bridgeExample(book);
        const sale = book.sales[0];
        sale.sellerId = "returning-seller";
        sale.journey.propertyAddress = "25 Synthetic Place";
        sale.relayDisabled = true;
        delete sale.bridgeExample;
        communicate(
          sale,
          new Date().toISOString(),
          "agent",
          "Photographer options",
          "Here are two photographers. Which do you prefer?\nA. Northlight Studio\nB. Coast Photography",
          false,
          undefined,
          { mode: "auto" },
        );
        assert.equal(sale.bridge?.photo?.step, "choice");
        console.log("Pre-migration seller and photography sale", sale.id);
      });
    }
    await pool.query(sql);
    const u = await upsertUserByPhone({ phone: "+61400000000" });
    const email = "seller@example.invalid",
      password = crypto.randomUUID();
    await signup({ name: "Test", email, password, termsAccepted: true });
    assert.equal((await login(email, password)).user.id, 1);
    if (shape === "pair")
      await pool.query("update email_users set phone_number='+61400000000'");
    await pool.query(sql);
    const snapshot = async () =>
      (await pool.query("select * from buying.accounts order by id")).rows;
    const before = await snapshot();
    assert.equal(before.length, shape === "pair" ? 3 : 2);
    await pool.query(sql);
    assert.deepEqual(await snapshot(), before);
    assert.equal(
      (await pool.query("select * from buying.review")).rowCount,
      shape === "pair" ? 1 : 0,
    );
    const table = await loginTable(pool, "phone");
    if (table === "users") {
      assert.equal(u.role, "admin");
      assert.equal(u.organisationId, "old");
      assert.equal(u.id, "stable");
      assert.equal(
        (await pool.query("select owner from ownership")).rows[0].owner,
        u.id,
      );
    }
    const user = {
      ...u,
      entitlement: "partner" as const,
      organisationName: null,
    };
    await assert.rejects(
      transact(
        user,
        "POST hosts",
        {
          host: "other",
          name: "Test",
          revision: 0,
          state: "active",
          agreement: {
            approval: "test",
            categories: ["test"],
            brand: "test",
            from: new Date().toISOString(),
            until: new Date(Date.now() + 86400000).toISOString(),
            areas: ["4000"],
            owner: "test",
            audience: "test",
            copy: "test",
            limit: 0,
            stop: "test",
            providerReview: "test",
          },
          reason: "test",
        },
        "test-key",
        handle,
      ),
      { status: 404 },
    );
    await pool.query("alter schema buying rename to buying_disabled");
    assert.equal((await upsertUserByPhone({ phone: u.phone })).id, u.id);
    await pool.query("alter schema buying_disabled rename to buying");
    assert.deepEqual(await snapshot(), before);
    console.log("T01", shape, "ok");
  }
}
test().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
