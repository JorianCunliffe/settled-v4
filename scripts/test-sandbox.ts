// Run with tsx. All provider HTTP is intercepted before invoking any request handler.
import assert from "node:assert/strict";
import { randomUUID, createHmac } from "node:crypto";
import { NextRequest } from "next/server";
import { createSessionToken } from "../src/lib/session";
import { GET, POST } from "../src/app/api/integrations/v1/[...path]/route";

for (const key of ["DATABASE_URL", "POSTGRES_URL", "POSTGRES_PRISMA_URL"])
  delete process.env[key];
Object.assign(process.env, {
  AUTH_SECRET: randomUUID(),
  DEMO_MODE: "false",
  VERCEL_ENV: "development",
  SETTLED_TEST_ACCOUNT: "test_user",
  SETTLED_TEST_CONNECTION: "test_connection",
  DOCUSIGN_DEMO_TOKEN: "offline-token",
  DOCUSIGN_DEMO_ACCOUNT: "offline",
  DOCUSIGN_DEMO_HMAC: "test-only",
  DOCUSIGN_DEMO_RECIPIENT: "test@example.invalid",
  BRONID_TEST_UID: "offline",
  BRONID_TEST_KEY: "offline",
  BRONID_TEST_WEBHOOK_KEY: "test-only",
  ARCHISTAR_TEST_KEY: "sample",
});
let sends = 0;
let timeout = false;
const requests: string[] = [];
globalThis.fetch = async (resource, init) => {
  const u = new URL(String(resource));
  requests.push(u.hostname + u.pathname);
  assert.equal(init?.redirect, "error");
  if (u.hostname === "api.archistar.ai") {
    if (u.pathname.endsWith("suggest")) {
      assert.equal(
        JSON.parse(String(init?.body)).streetAddress,
        "38 Cintra Road",
      );
      return Response.json({
        result: {
          propertyID: "matched",
          matchedAddress: "38 Cintra Road, Bowen Hills QLD 4006",
        },
      });
    }
    return Response.json({
      result: {
        Property: {
          propertyID: "matched",
          property_planning_details: { zoning: { label: "TEST ZONE" } },
        },
      },
    });
  }
  if (u.hostname === "dev.bronid.com") {
    if (u.pathname === "/v5/forms")
      return Response.json({
        trace: "test_trace",
        data: {
          formUrl: "https://forms-preview.bronid.com/ekyc-start/test_trace",
        },
      });
    assert.equal(u.pathname, "/v5/verifications/test_trace");
    return Response.json({ data: { verificationStatus: "verified" } });
  }
  assert.equal(u.hostname, "demo.docusign.net");
  if (init?.method === "POST") {
    sends++;
    if (timeout) throw new Error("Unknown outcome");
    const payload = JSON.parse(String(init.body));
    assert.equal(payload.recipients.signers[0].email, "test@example.invalid");
    return Response.json({ envelopeId: "env_test" });
  }
  if (u.pathname.includes("/documents/")) return new Response("%PDF-1.4 test");
  return Response.json({ envelopeId: "env_test", status: "completed" });
};
const base = "https://settled.example";
const j = "/journeys/journey-pad-001";
let token = "";
async function request(
  path: string,
  status: number,
  body?: object,
  headers?: Record<string, string>,
) {
  const req = new NextRequest(base + "/api/integrations/v1" + path, {
    method: body ? "POST" : "GET",
    headers: headers ?? {
      origin: base,
      cookie: "settled_session=" + token,
      "idempotency-key": randomUUID(),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const res = await (body ? POST : GET)(req, {
    params: { path: path.slice(1).split("/") },
  });
  assert.equal(res.status, status, path + " received " + res.status);
  return res.json();
}
async function signIn(
  account: string,
  role: "seller" | "agent" | "admin" | "coordinator",
  entitlement: "payment_required" | "subscribed" | "partner",
) {
  token = await createSessionToken({
    id: account,
    name: "Test",
    role,
    entitlement,
    phone: "",
    organisationId: null,
    organisationName: null,
  });
}
async function main() {
  const addr = {
    streetAddress: "38 Cintra Road",
    suburb: "Bowen Hills",
    state: "QLD",
    postcode: "4006",
  };
  for (const role of ["seller", "agent", "coordinator", "admin"] as const) {
    for (const entitlement of [
      "payment_required",
      "subscribed",
      "partner",
    ] as const) {
      await signIn(role + entitlement, role, entitlement);
      const {
        matches: [match],
      } = await request("/properties/resolve", 200, addr);
      const r = await request("/reports/cma", 202, {
        propertyId: match.propertyId,
      });
      assert.equal(
        (await request("/reports/" + r.id, 200)).provider,
        "archistar",
      );
      assert.equal((await request("/reports", 200)).reports.length, 1);
    }
  }
  assert.equal(requests.length, 0);
  console.log(
    "PASS all 12 signed-in role and entitlement combinations, no provider calls",
  );
  await signIn("test_user", "seller", "payment_required");
  await request("/properties/resolve", 403, addr, {
    origin: "https://elsewhere.invalid",
    cookie: "settled_session=" + token,
  });
  const {
    matches: [match],
  } = await request("/properties/resolve", 200, addr);
  const r = await request("/reports/property", 202, {
    product: "planning",
    propertyId: match.propertyId,
  });
  assert.equal(
    (await request("/reports/" + r.id, 200)).facts[0].detail,
    "TEST ZONE",
  );
  const kit = await request(j + "/test-kit", 200);
  const sig = await request(j + "/signatures", 202, kit.orders[0]);
  const check = await request(j + "/aml-checks", 202, kit.checkOrder);
  const status = await request(j + "/services", 200);
  assert.equal(status.signatures[0].status, "sent");
  assert.equal(status.checks[0].status, "action_required");
  await request(j + "/simulate/sign", 404, { id: sig.id, expectedVersion: 2 });
  await request(j + "/simulate/submit", 404, {
    id: check.id,
    expectedVersion: 2,
  });
  const events = [
    [
      "docusign",
      {
        event: "envelope-completed",
        generatedDateTime: new Date().toISOString(),
        data: { accountId: "offline", envelopeId: "env_test" },
      },
    ],
    [
      "bronid",
      {
        trace: "test_trace",
        deliveryId: "test",
        timestamp: Date.now(),
        verificationStatus: "verified",
      },
    ],
  ] as const;
  for (const [provider, event] of events) {
    const path = "/hooks/" + provider + "/test_connection";
    const signer = createHmac("sha256", "test-only").update(
      JSON.stringify(event),
    );
    const headers: Record<string, string> =
      provider === "bronid"
        ? {
            "x-bronid-signature-version": "2",
            "x-bronid-signature": "sha256=" + signer.digest("hex"),
          }
        : { "x-docusign-signature-1": signer.digest("base64") };
    await request(path, 401, event, {});
    await request(path, 200, event, headers);
    await request(path, 200, event, headers);
  }
  await request(j + "/services", 200);
  const result = await request(j + "/services", 200);
  assert.equal(result.signatures[0].status, "completed");
  assert.ok(result.signatures[0].certificate);
  assert.equal(result.checks[0].status, "in_review");
  assert.equal(
    requests.filter((url) => url.includes("/verifications/")).length,
    1,
  );
  assert.equal(
    requests.filter((url) => url.includes("/documents/certificate")).length,
    1,
  );
  timeout = true;
  await request(j + "/signatures", 202, kit.orders[1]);
  assert.equal(
    (await request(j + "/services", 200)).signatures[0].status,
    "reconciling",
  );
  await request(j + "/signatures", 409, kit.orders[1]);
  assert.equal(sends, 2);
  console.log(
    "PASS offline Archistar, bronID and Docusign transports, webhook verification, deduplication, reconciliation",
  );
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
