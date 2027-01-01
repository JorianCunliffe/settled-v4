// Local-only. Uses an ephemeral PostgreSQL database and an in-process provider.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import {
  clientMetadata,
  startResend,
  completeResend,
  resendToken,
  resendConnected,
  disconnectResend,
  encryptedSecret,
  decryptedSecret,
} from "../src/lib/campaigns/resend-oauth";

async function test() {
  const db = new PGlite();
  await db.waitReady;
  const query = db.query.bind(db);
  let mutex = Promise.resolve();
  globalThis.sellerJourneyPool = {
    query,
    async connect() {
      const prev = mutex;
      let release!: () => void;
      mutex = new Promise<void>((r) => (release = r));
      await prev;
      return { query, release };
    },
  } as any;
  process.env.DATABASE_URL = "postgres://example.invalid/isolated";
  delete process.env.SETTLED_MAIL_SECRET;
  process.env.AUTH_SECRET = randomUUID();
  const session = randomUUID();
  const callback = "https://www.settled360.com/api/campaigns/resend/callback";
  const client = "https://www.settled360.com/api/campaigns/resend/client.json";
  assert.equal(clientMetadata.client_id, client);
  assert.deepEqual(clientMetadata.redirect_uris, [callback]);
  assert.equal(clientMetadata.token_endpoint_auth_method, "none");
  assert.equal(clientMetadata.scope, "full_access");
  assert(!("client_secret" in clientMetadata));
  const hook = "whsec_" + randomUUID(),
    wrapped = encryptedSecret(hook);
  assert.equal(decryptedSecret(wrapped), hook);
  assert.notEqual(encryptedSecret(hook), wrapped);
  assert.throws(() => decryptedSecret(wrapped.slice(0, -2) + "..!"));
  process.env.SETTLED_MAIL_SECRET = randomUUID();
  assert.throws(() => decryptedSecret(wrapped));
  process.env.SETTLED_MAIL_SECRET = "short";
  await assert.rejects(startResend(session), /secret/);
  delete process.env.SETTLED_MAIL_SECRET;
  assert.equal(await resendConnected(), false);
  await assert.rejects(resendToken(), /Connect Resend/);
  await assert.rejects(startResend(""), /invalid/);

  const started = async () => {
    const u = new URL(await startResend(session));
    assert.equal(
      u.origin + u.pathname,
      "https://api.resend.com/oauth/authorize",
    );
    const q = u.searchParams;
    assert.equal(q.get("client_id"), client);
    assert.equal(q.get("redirect_uri"), callback);
    assert.equal(q.get("scope"), "full_access");
    assert.equal(q.get("code_challenge_method"), "S256");
    assert.equal(q.get("response_type"), "code");
    assert(!u.href.includes(session));
    assert(!q.has("code_verifier"));
    const state = q.get("state")!;
    const stored = (
      await query<{ verifier: string }>("SELECT * FROM settled_resend_state")
    ).rows[0];
    assert(!JSON.stringify(stored).includes(session));
    assert(!JSON.stringify(stored).includes(state));
    assert.throws(() => decryptedSecret(stored.verifier));
    return { state, challenge: q.get("code_challenge")! };
  };
  const code = randomUUID();
  const checks: { url: string; data: URLSearchParams; init: RequestInit }[] =
    [];
  let mode = "success",
    lifetime = 900,
    n = 0;
  globalThis.fetch = async (url, init = {}) => {
    checks.push({
      url: String(url),
      data: new URLSearchParams(String(init.body)),
      init,
    });
    if (mode === "network") throw Error(code);
    if (mode === "failed")
      return Response.json(
        { error: "invalid_grant", error_description: code },
        { status: 400 },
      );
    if (mode === "limited") return Response.json({}, { status: 429 });
    if (String(url).endsWith("/revoke"))
      return new Response(null, { status: 200 });
    ++n;
    return Response.json({
      access_token: "access-token-" + n,
      refresh_token: "refresh-token-" + n,
      expires_in: lifetime,
      scope: mode === "insufficient" ? "emails:send" : "full_access",
      token_type: "Bearer",
    });
  };
  const replaced = await started();
  const expired = await started();
  await assert.rejects(completeResend(session, code, replaced.state));
  await query(
    "UPDATE settled_resend_state SET expires=clock_timestamp()-interval '1 second'",
  );
  await assert.rejects(completeResend(session, code, expired.state));
  const wrong = await started();
  await assert.rejects(completeResend(session, code, ""));
  await assert.rejects(completeResend(session, "", wrong.state));
  await assert.rejects(completeResend(randomUUID(), code, wrong.state));
  assert.equal(checks.length, 0);
  mode = "failed";
  await assert.rejects(
    completeResend(session, code, wrong.state),
    (e) => !String(e).includes(code),
  );
  await assert.rejects(completeResend(session, code, wrong.state), /invalid/);
  assert.equal(checks.length, 1);
  mode = "insufficient";
  await assert.rejects(
    completeResend(session, code, (await started()).state),
    /could not confirm/,
  );
  assert.equal(await resendConnected(), false);
  const abandoned = await started();
  await disconnectResend();
  await assert.rejects(completeResend(session, code, abandoned.state));
  console.log(
    "PASS metadata, session binding, expiry, replacement, one-time use on failure, scope, key separation",
  );

  mode = "success";
  lifetime = 30;
  const accept = await started();
  const attempts = await Promise.allSettled([
    completeResend(session, code, accept.state),
    completeResend(session, code, accept.state),
  ]);
  assert.equal(attempts.filter((x) => x.status === "fulfilled").length, 1);
  const request = checks.at(-1)!;
  assert.equal(request.url, "https://api.resend.com/oauth/token");
  assert.equal(request.data.get("grant_type"), "authorization_code");
  assert.equal(request.data.get("redirect_uri"), callback);
  assert.equal(request.data.get("code"), code);
  const verifier = request.data.get("code_verifier")!;
  assert.match(verifier, /^[A-Za-z0-9_-]{43,128}$/);
  assert.equal(
    createHash("sha256").update(verifier).digest("base64url"),
    accept.challenge,
  );
  const persisted = async () => {
    const stored = (
      await query<{ credentials: string }>("SELECT * FROM settled_resend_grant")
    ).rows[0];
    assert(!JSON.stringify(stored).includes("access-token-"));
    assert(!JSON.stringify(stored).includes("refresh-token-"));
    assert(!JSON.stringify(stored).includes(verifier));
    assert.throws(() => decryptedSecret(stored.credentials));
    return stored.credentials;
  };
  const old = await persisted();
  assert(await resendConnected());
  await assert.rejects(startResend(session), /Disconnect/);
  mode = "limited";
  await assert.rejects(resendToken(), /temporarily unavailable/);
  assert.equal(await persisted(), old);
  mode = "success";
  lifetime = 900;
  const before = checks.length,
    initial = n;
  const values = await Promise.all(
    Array.from({ length: 5 }, () => resendToken()),
  );
  assert.equal(checks.length, before + 1);
  assert.equal(n, initial + 1);
  assert(values.every((v) => v === "access-token-" + n));
  assert.notEqual(await persisted(), old);
  assert.equal(
    checks.at(-1)!.data.get("refresh_token"),
    "refresh-token-" + initial,
  );
  await disconnectResend();
  const revocation = checks.at(-1)!;
  assert.equal(revocation.url, "https://api.resend.com/oauth/revoke");
  assert.equal(revocation.data.get("token"), "refresh-token-" + n);
  assert.equal(revocation.data.get("token_type_hint"), "refresh_token");
  assert(!(await resendConnected()));
  assert.equal(
    (
      await query(
        "SELECT * FROM settled_resend_grant WHERE credentials IS NOT NULL",
      )
    ).rows.length,
    0,
  );
  for (const { init, data } of checks) {
    assert.equal(init.method, "POST");
    assert.equal(init.redirect, "error");
    assert.equal(init.cache, "no-store");
    assert.equal(
      new Headers(init.headers).get("Content-Type"),
      "application/x-www-form-urlencoded",
    );
    assert.equal(data.get("client_id"), client);
    assert(!data.has("client_secret"));
  }
  console.log(
    "PASS PKCE, encrypted grant, concurrent callbacks, rate limiting, serialised refresh and revocation",
  );
  lifetime = 30;
  await completeResend(session, code, (await started()).state);
  mode = "network";
  await assert.rejects(resendToken(), /Connect Resend/);
  const count = checks.length;
  await assert.rejects(resendToken(), /Connect Resend/);
  assert.equal(checks.length, count);
  assert(!(await resendConnected()));
  mode = "success";
  await completeResend(session, code, (await started()).state);
  mode = "network";
  await assert.rejects(disconnectResend(), /disconnected locally/);
  assert(!(await resendConnected()));
  console.log(
    "PASS uncertain refresh is never replayed and failed remote revocation still disables local access",
  );
  await db.close();
}
test().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
