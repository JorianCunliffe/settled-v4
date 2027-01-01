// Synthetic admin, Twilio, Resend and PostgreSQL. No external traffic or real credentials.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { NextRequest } from "next/server";
import { GET, POST } from "../src/app/api/campaigns/resend/setup/route";
import { GET as callback } from "../src/app/api/campaigns/resend/callback/route";
import {
  mailOrigin,
  mailHost,
  eventTarget,
  setupCookie,
  signingSecret,
} from "../src/lib/campaigns/resend-setup";
import { resendConnected } from "../src/lib/campaigns/resend-oauth";

async function main() {
  const db = new PGlite();
  await db.waitReady;
  const query = db.query.bind(db);
  globalThis.sellerJourneyPool = {
    query,
    async connect() {
      return { query, release() {} };
    },
  } as any;
  const phone = "+61400000000",
    sid = "VE" + "1".repeat(32),
    whsec = "whsec_" + Buffer.from(randomUUID()).toString("base64");
  Object.assign(process.env, {
    DATABASE_URL: "postgres://example.invalid/test",
    SETTLED_MAIL_SECRET: randomUUID(),
    TWILIO_ACCOUNT_SID: "test",
    TWILIO_AUTH_TOKEN: "test",
    TWILIO_VERIFY_SERVICE_SID: "test",
    VERCEL_ENV: "production",
    ADMIN_PHONES: phone,
  });
  const setup = mailOrigin + "/api/campaigns/resend/setup";
  let cookie = "";
  const get = () => GET(new NextRequest(setup, { headers: { cookie } }));
  const post = (action: string, more = {}, origin = mailOrigin) =>
    POST(
      new NextRequest(setup, {
        method: "POST",
        headers: { cookie, origin, "content-type": "application/json" },
        body: JSON.stringify({ action, ...more }),
      }),
    );
  let verified = false,
    disconnect = false,
    calls = 0;
  let hook: any = null;
  const original = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    calls++;
    const u = new URL(String(url));
    if (u.origin === "https://verify.twilio.com") {
      if (u.pathname.endsWith("/Verifications"))
        return Response.json({ sid, to: phone, status: "pending" });
      const p = new URLSearchParams(String(opts?.body));
      assert.equal(p.get("VerificationSid"), sid);
      return Response.json({
        sid,
        to: phone,
        status: p.get("Code") === "222222" ? "approved" : "pending",
      });
    }
    assert.equal(u.origin, "https://api.resend.com");
    const body = opts?.body
      ? JSON.parse(u.pathname.startsWith("/oauth") ? "{}" : String(opts?.body))
      : {};
    switch (u.pathname) {
      case "/oauth/token":
        return Response.json({
          access_token: "synthetic-access",
          refresh_token: "synthetic-refresh",
          scope: "full_access",
          expires_in: 900,
          token_type: "Bearer",
        });
      case "/domains":
        if (opts?.method === "GET") return Response.json({ data: [] });
        assert.equal(body.name, mailHost);
        assert.equal(body.capabilities.receiving, "enabled");
        return Response.json({ ...body, id: "domain-12345" });
      case "/domains/domain-12345":
        if (opts?.method === "PATCH") {
          assert.deepEqual(body, {
            open_tracking: false,
            click_tracking: false,
          });
          return Response.json({ id: "domain-12345" });
        }
        return Response.json({
          id: "domain-12345",
          name: mailHost,
          status: verified ? "verified" : "pending",
          capabilities: { sending: "enabled", receiving: "enabled" },
          records: [
            {
              type: "MX",
              name: "mail",
              value: "inbound.example.invalid",
              priority: 10,
              status: verified ? "verified" : "pending",
            },
            {
              type: "CNAME",
              record: "SPF",
              name: "mail",
              value: "send.forge.example.invalid",
              status: "verified",
            },
            {
              type: "TXT",
              name: "resend._domainkey.mail",
              value: "synthetic",
              status: "verified",
            },
          ],
        });
      case "/domains/domain-12345/verify":
        verified = true;
        return Response.json({});
      case "/webhooks":
        assert.equal(body.endpoint, eventTarget);
        assert(body.events.includes("email.received"));
        hook = { ...body, signing_secret: whsec };
        return Response.json({ id: "hook-1111", signing_secret: whsec });
      case "/webhooks/hook-1111":
        if (opts?.method === "DELETE") disconnect = true;
        return Response.json({ ...hook, status: "enabled" });
      case "/oauth/revoke":
        return Response.json({});
      default:
        throw Error("Unexpected provider request");
    }
  };
  try {
    assert.equal((await (await get()).json()).step, "signin");
    assert.equal((await post("connect")).status, 403);
    assert.equal(
      (await post("code", { phone }, "https://invalid.invalid")).status,
      403,
    );
    await post("code", { phone: "+61411111111" });
    assert.equal(calls, 0);
    await post("code", { phone });
    await post("code", { phone });
    assert.equal(calls, 1);
    assert.equal((await post("verify", { phone, code: "111111" })).status, 403);
    const logged = await post("verify", { phone, code: "222222" });
    assert.equal(logged.status, 200);
    cookie = logged.headers.get("set-cookie")!.split(";")[0];
    assert(cookie.startsWith(setupCookie + "="));
    assert.equal((await post("verify", { phone, code: "222222" })).status, 403);
    assert.equal((await (await get()).json()).step, "connect");
    console.log(
      "PASS admin-only phone, cross-site refusal, rate limiting, one-time approval and scoped cookie",
    );
    const url = new URL((await (await post("connect")).json()).url);
    assert.equal(url.origin, "https://api.resend.com");
    const ret = new URL(url.searchParams.get("redirect_uri")!);
    ret.searchParams.set("state", url.searchParams.get("state")!);
    ret.searchParams.set("code", "synthetic-code");
    assert.match(
      (await callback(new NextRequest(ret))).headers.get("location")!,
      /error=1/,
    );
    assert.equal(
      (
        await callback(new NextRequest(ret, { headers: { cookie } }))
      ).headers.get("location"),
      mailOrigin + "/mail-setup",
    );
    assert.equal((await (await get()).json()).step, "domain");
    assert.equal((await post("domain")).status, 200);
    assert.equal((await post("webhook")).status, 409);
    const dns = await (await get()).json();
    assert.equal(dns.step, "dns");
    assert.deepEqual(
      dns.records.map((x: any) => x.name),
      [mailHost, "mail." + mailHost, "resend._domainkey." + mailHost],
    );
    assert.equal((await post("check")).status, 200);
    assert.equal((await (await get()).json()).step, "webhook");
    assert.equal((await post("webhook")).status, 200);
    assert.equal(await signingSecret(), whsec);
    const ready = await (await get()).json();
    assert.deepEqual(ready, { step: "ready", domain: mailHost });
    assert(
      !JSON.stringify(
        (await query("SELECT * FROM settled_mail_route")).rows,
      ).includes(whsec),
    );
    hook.signing_secret = "whsec_other";
    assert.equal((await (await get()).json()).step, "repair");
    assert.equal((await post("disconnect")).status, 200);
    assert(disconnect);
    assert.equal(await resendConnected(), false);
    assert.equal(await signingSecret(), null);
    console.log(
      "PASS session-bound OAuth, subdomain verification, webhook protection, encrypted storage and disconnect",
    );
  } finally {
    globalThis.fetch = original;
    await db.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
