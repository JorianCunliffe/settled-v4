import { randomUUID as uid, randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, existsSync, unlinkSync } from "node:fs";
import { Pool } from "pg";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { hash } from "../src/lib/buying/core";
import { campaignTx, LIVE } from "../src/lib/campaigns/storage";
import { emptyBook } from "../src/lib/campaigns/model";
import { bridgeExample } from "../src/lib/campaigns/example";
import { buildDemoJourney } from "../src/lib/seller-journey";
import { drainOne } from "./ops-worker";
import { enabled } from "../src/lib/operations/security";
import { runSuite } from "../src/lib/operations/fixtures";

const origin = "http://127.0.0.1:3436/api/ops/v1/";
async function test() {
  Object.assign(process.env, {
    OPS_ENABLED: "true",
    OPS_MODE: "synthetic",
    OPS_COMMANDS: "true",
    DEMO_MODE: "false",
  });
  assert(enabled());
  process.env.VERCEL_ENV = "preview";
  assert(!enabled());
  delete process.env.VERCEL_ENV;
  process.env.BUYING_OUTBOUND = "true";
  assert(!enabled());
  delete process.env.BUYING_OUTBOUND;
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const rows = async (sql: string, ...args: unknown[]) =>
    (await pool.query(sql, args)).rows;
  assert.equal(
    (await rows("show data_directory"))[0].data_directory,
    process.env.GTM_LOCAL + "/db",
  );
  await pool.query(readFileSync("db/operations/001.sql", "utf8"));
  await pool.query(readFileSync("db/operations/001.sql", "utf8"));
  await rows("insert into ops.environment(mode) values('synthetic')");
  const approver = uid(),
    admin = uid(),
    coord = uid(),
    scope = uid();
  await rows(
    "insert into users(id,role,phone) values($1,'admin','ops-admin'),($2,'coordinator','ops-coordinator')",
    admin,
    coord,
  );
  await rows(
    "insert into users(id,role,phone) values($1,'admin','ops-reviewer')",
    approver,
  );
  const [{ id: actor }] = await rows(
    "insert into buying.accounts(kind,legacy) values('phone',$1) returning id",
    admin,
  );
  await rows(
    "insert into buying.grants values($1,'coordinator',$2,now()+interval '1 hour'),($1,'delivery','member',now()+interval '1 hour')",
    actor,
    scope,
  );
  await rows(
    "insert into buying.hosts(id,name,agreement) values('ops-a','fixture','{}')",
  );
  await rows("insert into buying.pools(id) values($1)", scope);
  await rows(
    "insert into buying.sponsors(pool,host) values($1,'ops-a')",
    scope,
  );
  await rows("insert into buying.offers(pool,revision) values($1,1)", scope);
  const [{ id: order }, { id: other }] = await rows(
    "insert into buying.orders(actor,pool,revision,host,deadline,address) values($1,$2,1,'ops-a',now()-interval '1 hour','PRIVATE_SENTINEL'),($1,$2,1,'ops-b',now(),'PRIVATE_SENTINEL') returning id",
    actor,
    scope,
  );
  const [{ id: message }] = await rows(
    "insert into buying.outbox(actor,purpose,booking,status) values($1,'confirmation',$2,'failed') returning id",
    actor,
    order,
  );
  const saleId = await campaignTx(LIVE, (w) => {
    const b = (w.campaigns ??= emptyBook());
    const example = emptyBook(),
      id = bridgeExample(example),
      s = example.sales[0];
    delete s.bridgeExample;
    delete s.bridge;
    s.journey = buildDemoJourney("intake");
    s.journey.id = id;
    s.journey.appointedAgentId = null;
    s.journey.checklist.forEach((t) => (t.done = t.state === "intake"));
    s.journey.sellerName = "PRIVATE_SENTINEL";
    s.org = "ops-a";
    s.relayDisabled = true;
    s.last = s.journey.timeline[0].at;
    b.sales.push(s);
    b.version++;
    return id;
  });
  async function issue(
    kind: string,
    scopes: string[],
    user = admin,
    tenant = "ops-a",
  ) {
    const token = "ops_" + randomBytes(32).toString("base64url");
    await rows(
      "insert into ops.keys(digest,principal,role,kind,tenant,pool,delegate,scopes,expires) values($1,$2,$3,$4,$5,$6,$7,$8,now()+interval '1 hour')",
      hash(token),
      user,
      user === admin ? "admin" : "coordinator",
      kind,
      tenant,
      kind === "order" ? scope : "",
      coord,
      ["read", ...scopes],
    );
    return token;
  }
  const sales = await issue("sale", ["assign", "audit"]),
    staff = await issue("sale", ["advance", "reopen", "audit"], coord),
    viewer = await issue("sale", []),
    wrong = await issue("sale", [], admin, "ops-b"),
    buying = await issue("order", [
      "escalate",
      "acknowledge",
      "release",
      "audit",
      "retry",
    ]),
    lab = await issue("lab", ["enqueue", "fixture", "audit"]);
  const api = async (
    token: string,
    url: string,
    data?: unknown,
    key = uid(),
    expected = 200,
  ) => {
    const res = await fetch(origin + url, {
      headers: {
        "content-type": "application/json",
        "idempotency-key": key,
        ...(token ? { Authorization: "Bearer " + token } : {}),
      },
      method: data ? "POST" : "GET",
      body: JSON.stringify(data),
    });
    const raw = await res.text();
    assert(
      !raw.includes("PRIVATE_SENTINEL") &&
        !raw.includes(admin) &&
        !raw.includes(coord) &&
        !raw.includes("ops_"),
    );
    assert.equal(
      res.status,
      expected,
      url +
        " " +
        res.status +
        " " +
        (res.ok ? "unexpected success" : raw.slice(0, 120)),
    );
    assert.match(res.headers.get("cache-control") || "", /no-store/);
    const obj = JSON.parse(raw);
    if (expected === 200) {
      assert.equal(obj.mode, "synthetic");
      assert.equal(obj.source, "fixture");
    }
    return obj.result || obj.code;
  };
  const get = (token: string, id: string) => api(token, "workflows/" + id);
  const make = (w: any, action: string, extra = {}) => ({
    resource: w.id,
    stage: w.stage,
    revision: w.revision,
    reason: "approved_review",
    action,
    ...extra,
  });
  const plan = async (token: string, c: object, key = uid()) => {
    const { plan, independentApproval } = await api(token, "plans", c, key);
    if (independentApproval) {
      const call = () =>
        api(token, "commits", { plan, approve: true }, key, 403);
      assert.equal(await call(), "independent_approval_required");
      if (token === sales) {
        await rows(
          "update ops.plans set approved_by=$2 where id=$1",
          plan,
          admin,
        );
        assert.equal(await call(), "independent_approval_required");
      }
      await rows(
        "update ops.plans set approved_by=$2 where id=$1",
        plan,
        approver,
      );
    }
    return (expected = 200) =>
      api(token, "commits", { plan, approve: true }, key, expected);
  };
  async function start(commands: string) {
    const child = spawn(
      process.execPath,
      [
        "node_modules/next/dist/bin/next",
        "start",
        "-H",
        "127.0.0.1",
        "-p",
        "3436",
      ],
      { env: { ...process.env, OPS_COMMANDS: commands }, stdio: "inherit" },
    );
    for (let i = 0; i < 80; i++) {
      await sleep(125);
      assert.equal(child.exitCode, null);
      if (
        await fetch(origin + "health")
          .then((r) => r.status === 401)
          .catch(() => false)
      )
        return child;
    }
    child.kill();
    throw Error("unavailable");
  }
  const off = await start("false");
  try {
    assert.equal((await api(sales, "health")).commands, false);
    await api(
      sales,
      "plans",
      make(await get(sales, saleId), "assign"),
      uid(),
      403,
    );
  } finally {
    off.kill();
    await new Promise((done) => off.once("exit", done));
  }
  const server = await start("true");
  try {
    await api("", "health", undefined, uid(), 401);
    await api(
      lab.slice(0, -1) + (lab.endsWith("A") ? "B" : "A"),
      "health",
      undefined,
      uid(),
      401,
    );
    const initial = await get(sales, saleId);
    await api(wrong, "workflows/" + saleId, undefined, uid(), 404);
    await api(staff, "workflows/" + saleId, undefined, uid(), 404);
    await api(viewer, "plans", make(initial, "assign"), uid(), 403);
    await api(
      sales,
      "plans",
      make(initial, "assign", { to: "settled" }),
      uid(),
      422,
    );
    await api(sales, "plans", make(initial, "pay"), uid(), 422);
    await api(sales, "workflows?limit=0", undefined, uid(), 422);
    await api(sales, "workflows?limit=1&limit=2", undefined, uid(), 422);
    await api(sales, "commits", { plan: uid(), approve: true }, uid(), 409);
    await api(sales, "commits", { plan: uid(), approve: false }, uid(), 422);
    const expired = await plan(sales, make(initial, "assign"));
    await rows("update ops.plans set expires=now()-interval '1 minute'");
    assert.equal(await expired(409), "plan_expired");
    const key = uid(),
      assign = await plan(sales, make(initial, "assign"), key);
    assert.equal((await get(sales, saleId)).assigned, false);
    await api(
      sales,
      "plans",
      make(initial, "assign", { reason: "overdue" }),
      key,
      409,
    );
    const pair = await Promise.all([assign(), assign()]);
    assert.equal(pair.filter((r) => r.replayed).length, 1);
    // Cover split storage as well as the original JSON workspace.
    await rows(
      "create table if not exists campaign_sale_records(workspace text,id text,record jsonb,primary key(workspace,id))",
    );
    await rows(
      "insert into campaign_sale_records select owner_hash,s->>'id',s from integration_pilots_v1 w cross join lateral jsonb_array_elements(payload->'campaigns'->'sales') s where owner_hash=$1",
      LIVE,
    );
    await rows(
      "update integration_pilots_v1 set payload=jsonb_set(jsonb_set(payload,'{campaignIndex}',(select jsonb_agg(id) from campaign_sale_records where workspace=$1)),'{campaigns,sales}','[]') where owner_hash=$1",
      LIVE,
    );
    const fresh = await get(staff, saleId);
    const a = await plan(staff, make(fresh, "advance")),
      b = await plan(staff, make(fresh, "advance"));
    await a();
    assert.equal(await b(409), "revision_changed");
    const moved = await get(staff, saleId);
    assert.equal(moved.stage, "agent_matching");
    await (
      await plan(staff, make(moved, "reopen"))
    )();
    const reopened = await get(staff, saleId);
    assert.equal(reopened.stage, "intake");
    assert.equal(
      await api(staff, "plans", make(reopened, "advance"), uid(), 409),
      "tasks_incomplete",
    );
    assert.equal(
      (await api(staff, "audit?resource=" + saleId)).items.filter(
        (a: any) => a.phase === "committed",
      ).length,
      2,
    );
    console.log(
      "OPS01 auth, tenant, dry run, assignment, concurrency, stale advance, reopen, tasks, audit",
    );
    await api(buying, "workflows/" + other, undefined, uid(), 404);
    assert.equal((await api(buying, "pool")).state, "interest");
    const [stuck] = (
      await api(buying, "workflows?stuck=true&stage=booked&limit=1")
    ).items;
    assert.equal(stuck.id, order);
    const ack = await plan(buying, make(stuck, "acknowledge"));
    await ack();
    const seen = await get(buying, order);
    assert(!seen.confirmed && seen.acknowledgement === "mine");
    await (
      await plan(buying, make(seen, "release"))
    )();
    await (
      await plan(buying, make(await get(buying, order), "escalate"))
    )();
    const opened = await get(buying, order);
    assert.equal(opened.tasks[0].kind, "unconfirmed");
    await (
      await plan(buying, make(opened, "retry", { message }))
    )();
    const fixed = await get(buying, order);
    assert.equal(fixed.deliveries[0].status, "waiting");
    assert.equal(fixed.confirmed, false);
    await api(buying, "plans", make(fixed, "retry", { message }), uid(), 409);
    await rows(
      "delete from buying.grants where actor=$1 and role='coordinator'",
      actor,
    );
    await api(buying, "health", undefined, uid(), 403);
    console.log(
      "OPS02 overdue detection, triage, internal case, synthetic retry, no invented receipt, grant revoked",
    );
    const [sandbox] = (await api(lab, "workflows")).items;
    assert.equal((await api(lab, "providers")).providers.length, 19);
    for (const scenario of [
      "timeout",
      "success",
      "duplicate",
      "malformed",
      "rate_limit",
    ]) {
      const r = await (
        await plan(
          lab,
          make(sandbox, "fixture", { provider: "resend", scenario }),
        )
      )();
      assert.equal(r.effect.sample.scenario, scenario);
      assert.equal(r.effect.sample.source, "fixture");
    }
    await api(
      lab,
      "plans",
      make(sandbox, "enqueue", { suite: "shell" }),
      uid(),
      422,
    );
    await api(
      lab,
      "plans",
      make(sandbox, "fixture", {
        provider: "resend",
        scenario: "success",
        url: "https://example.invalid",
      }),
      uid(),
      422,
    );
    const job = await (
      await plan(lab, make(sandbox, "enqueue", { suite: "contracts" }))
    )();
    const path = "jobs/" + job.effect.job;
    assert.equal((await api(lab, path)).state, "queued");
    assert.deepEqual((await Promise.all([drainOne(), drainOne()])).sort(), [
      "idle",
      "passed",
    ]);
    const done = await api(lab, path);
    assert.equal(done.state, "passed");
    assert.equal(done.result.assertions, 152);
    assert.equal(runSuite("fees").assertions, 3);
    await rows(
      "update ops.quota set hits=90,minute=date_trunc('minute',now()) where credential=(select id from ops.keys where digest=$1)",
      hash(lab),
    );
    await api(lab, "health", undefined, uid(), 429);
    await rows(
      "update ops.keys set revoked=now() where digest=$1",
      hash(sales),
    );
    await api(sales, "health", undefined, uid(), 401);
    await rows(
      "update ops.keys set issued=now()-interval '1 hour',expires=now()-interval '1 minute' where digest=$1",
      hash(viewer),
    );
    await api(viewer, "health", undefined, uid(), 401);
    await rows("update ops.environment set mode='live'");
    await api(staff, "health", undefined, uid(), 503);
    await rows("update ops.environment set mode='synthetic'");
    console.log(
      "OPS03 19 provider contracts, local worker race, rate, expiry, revocation and wrong mode",
    );
    if (process.env.GTM_LAB === "local") {
      // Hold the isolated server only on explicit request. Never emit a token.
      const dir = process.env.GTM_LOCAL!;
      await rows(
        "insert into buying.grants values($1,'coordinator',$2,now()+interval '11 minutes')",
        actor,
        scope,
      );
      await rows(
        "insert into buying.orders(actor,pool,revision,host,deadline) values($1,$2,1,'ops-a',now()-interval '1 hour')",
        actor,
        scope,
      );
      const keys = {
        lab: await issue("lab", ["enqueue", "fixture", "audit"]),
        order: await issue("order", [
          "acknowledge",
          "release",
          "escalate",
          "audit",
        ]),
      };
      await rows(
        "update ops.keys set expires=now()+interval '10 minutes' where digest=any($1)",
        Object.values(keys).map(hash),
      );
      const files: string[] = [];
      try {
        for (const [name, key] of Object.entries(keys)) {
          const path = dir + "/" + name + ".header";
          writeFileSync(path, "Authorization: Bearer " + key + "\n", {
            mode: 0o600,
            flag: "wx",
          });
          files.push(path);
        }
        console.log("Local operations lab ready for 10 minutes");
        const deadline = Date.now() + 600000;
        while (Date.now() < deadline && !existsSync(dir + "/finish-lab")) {
          assert.equal(server.exitCode, null);
          await drainOne();
          await sleep(1500);
        }
      } finally {
        for (const file of files) unlinkSync(file);
        await rows(
          "update ops.keys set revoked=now() where digest=any($1)",
          Object.values(keys).map(hash),
        );
      }
    }
  } finally {
    server.kill();
    await pool.end();
  }
}
test()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
