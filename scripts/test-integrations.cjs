// Isolated demo sessions only. No remote provider credentials or real data.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const origin = process.argv[2];
const live = origin === "https://www.settled360.com" && process.argv[3] === "--isolated-live";
if (!live) assert.match(origin || "", /^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/);
const root = origin + "/api/integrations/v1";
const journey = "/journeys/journey-pad-001";
async function call(user, path, status = 200, data, token = randomUUID()) {
  const response = await user.request.fetch(root + path, {
    method: data === undefined ? "GET" : "POST",
    headers: { Origin: origin, "Idempotency-Key": token },
    data,
  });
  assert.equal(
    response.status(),
    status,
    path +
      " " +
      (response.status() === status
        ? ""
        : (await response.text()).slice(0, 280)),
  );
  assert.match(response.headers()["cache-control"], /no-store/);
  if (response.headers()["content-type"].includes("application/pdf")) {
    assert.equal((await response.body()).subarray(0, 5).toString(), "%PDF-");
    return;
  }
  return response.json();
}
(async () => {
  const browser = await require("./gtm/launch.cjs").launch({ channel: "chrome" });
  const a = await browser.newPage({ viewport: { width: 1300, height: 900 } }),
    b = await browser.newPage();
  try {
    for (const p of [a, b]) {
      p.setDefaultTimeout(process.env.GTM_LOCAL ? 60000 : live ? 30000 : 7000);
      p.on("pageerror", (e) => console.error("Page error", e.message));
      await p.route("https://**", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    }
    await call(a, "/reports", 401);
    await a.goto(origin + "/reports");
    const button = (name) => a.getByRole("button", { name, exact: true });
    await button("Get me in").click();
    await a.waitForURL(origin + "/reports");
    await b.request.post(origin + "/api/auth/demo", { maxRedirects: 0 });
    assert.equal((await (await a.request.get(origin+"/api/seller-journey")).json()).isolatedDemo,true);
    const modes = (await call(a,journey+"/test-kit")).modes;
    assert.deepEqual(modes,{archistar:false,docusign:false,bronid:false});
    console.log("Mock-only delivery confirmed",modes);
    await a.getByRole("button", { name: /Find property/ }).click();
    await button("Generate CMA").click();
    await a.getByText("Comparable sales", { exact: true }).waitFor();
    if (process.env.SCREEN_DIR)
      await a.screenshot({ path: process.env.SCREEN_DIR + "/reports.png" });
    const reports = await call(a, "/reports");
    const one = reports.reports[0];
    assert.equal(one.provider, "archistar");
    assert.equal(one.cma.sales.length, 10);
    await call(a, "/reports/" + one.id + "/pdf");
    for (const p of ["", "/pdf"]) await call(b, "/reports/" + one.id + p, 404);
    assert.deepEqual((await call(b, "/reports")).reports, []);
    await button("Planning & zoning").click();
    await a.getByText("Zoning", { exact: true }).waitFor();
    await button("Property hazards").click();
    await a.getByText("Flooding", { exact: true }).waitFor();
    await button("Development potential").click();
    await a.getByText("Subdivision", { exact: true }).waitFor();
    await a.setViewportSize({ width: 375, height: 812 });
    assert(await a.evaluate(() => document.documentElement.scrollWidth <= 375));
    if (process.env.SCREEN_DIR)
      await a.screenshot({
        path: process.env.SCREEN_DIR + "/mobile.png",
        fullPage: true,
      });
    await a.setViewportSize({ width: 1300, height: 900 });
    const match = await call(a, "/properties/resolve", 200, {
      streetAddress: "1 Sample Street",
      suburb: "Bowen Hills",
      state: "QLD",
      postcode: "4006",
    });
    const order = { propertyId: match.matches[0].propertyId };
    await call(b, "/reports/cma", 404, order);
    await call(a, "/reports/cma", 400, { ...order, provider: "other" });
    const token = randomUUID();
    const [x, y] = await Promise.all(
      [1, 2].map(() => call(a, "/reports/cma", 202, order, token)),
    );
    assert.equal(x.id, y.id);
    await call(a, "/reports/cma", 409, { propertyId: "other" }, token);
    console.log(
      "PASS reports, PDF, mobile width, isolation, replay, strict input",
    );
    await a.goto(origin + "/services");
    const card = a
      .locator("article")
      .filter({ hasText: "Photography & floor plan" });
    await card.getByText("Request signature").click();
    await card.getByText("Simulate signing").click();
    await card.getByText("Signed copy").waitFor();
    const sig = (await call(a, journey + "/services")).signatures[0];
    for (const file of ["signed", "certificate"]) {
      const path = journey + "/signatures/" + sig.id + "/files/" + file;
      await call(a, path);
      await call(b, path, 404);
    }
    assert.equal((await call(a, journey + "/test-kit")).approved, true);
    await card.getByText("Revise quote (+$25)").click();
    await a.getByText(/Revised quote created/).waitFor();
    assert.equal((await call(a, journey + "/test-kit")).approved, false);
    await call(a, journey + "/signatures", 422, sig.order);
    await card.getByText("Request signature").click();
    await card.getByText("Decline", { exact: true }).click();
    await card.getByText(/declined/i).waitFor();
    await call(a, "/journeys/other/services", 404);
    console.log(
      "PASS document evidence, changed quotation, decline, journey isolation",
    );
    await a.getByRole("button", { name: /Identity checks/ }).click();
    await button("Start individual check").click();
    await button("Open verification").click();
    await button("Submit sample identity").click();
    await button("Complete test review").click();
    await a.getByText(/Test review recorded/).waitFor();
    assert.equal(
      (await call(a, journey + "/services")).checks[0].status,
      "closed",
    );
    await button("Simulate trust check").click();
    await button("Open verification").click();
    await button("Submit sample identity").click();
    await button("Verify sample beneficial owner").waitFor();
    assert(await button("Complete test review").isDisabled());
    const trust = (await call(a, journey + "/services")).checks[0];
    await call(a, journey + "/aml-checks/" + trust.id + "/reviews", 409, {
      expectedVersion: trust.version,
      decision: "satisfied",
      evidenceId: trust.id,
      policyVersionId: "policy_3",
    });
    await button("Verify sample beneficial owner").click();
    await button("Complete test review").click();
    await a.getByText(/Test review recorded/).waitFor();
    console.log("PASS hosted identity simulation and review");
    await a.getByRole("button", { name: /Settlement/ }).click();
    await button("Simulate PEXA link").click();
    await button("Simulate one-day delay").click();
    await a.getByText(/rescheduled ·/).waitFor();
    const tracker = (await call(a, journey + "/services")).trackers[0];
    await call(b, journey + "/settlement-trackers/" + tracker.id, 404);
    await button("Simulate settlement").click();
    await a.getByText(/completed ·/).waitFor();
    if (process.env.SCREEN_DIR)
      await a.screenshot({ path: process.env.SCREEN_DIR + "/settlement.png" });
    await button("Revoke access").click();
    await a.getByText(/Access revoked/).waitFor();
    await call(
      a,
      journey + "/settlement-trackers/" + tracker.id + "/events",
      410,
    );
    await button("Use practitioner updates").click();
    await a.locator("input[type=datetime-local]").fill("2028-03-01T10:00");
    await button("Confirm test date").click();
    await button("Confirm sample settlement").click();
    await a.getByText(/completed · Test practitioner/).waitFor();
    console.log(
      "PASS settlement events, revocation and practitioner confirmation",
    );
    await a.goto(origin + "/sell");
    await a.getByText("Test activity", { exact: true }).waitFor();
    await a.getByRole("link", { name: /Settlement · completed/ }).waitFor();
    console.log("PASS service activity on sale plan");
  } catch (e) {
    console.error(a.url(), (await a.locator("body").innerText()).slice(0, 750));
    throw e;
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
