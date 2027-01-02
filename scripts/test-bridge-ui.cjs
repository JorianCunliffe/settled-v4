// Run against a local demo or the explicit live private demo only. The fresh
// browser must start logged out. Only the synthetic bridge sale can be changed.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const origin = process.argv[2] || "http://127.0.0.1:3199";
const live = origin === "https://www.settled360.com";
assert(
  /^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/.test(origin) ||
    (live && process.argv.includes("--private-demo")),
  "Use localhost or pass --private-demo for the live demo",
);

(async () => {
  const chrome =
    process.env.CHROME_BIN ||
    (fs.existsSync("/usr/lib/chromium/chromium") ? "/usr/bin/chromium" : undefined);
  const browser = await require("./gtm/launch.cjs").launch(
    chrome
      ? { executablePath: chrome }
      : fs.existsSync(chromium.executablePath())
        ? {}
        : { channel: "chrome" },
  );
  try {
    const p = await browser.newPage({
      viewport: { width: 1440, height: 940 },
      timezoneId: "Australia/Brisbane",
    });
    p.setDefaultTimeout(process.env.GTM_LOCAL ? 60000 : live ? 45000 : 90000);
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    const button = (name) => p.getByRole("button", { name, exact: true });
    const run = async (name, method = "POST") => {
      const [response] = await Promise.all([
        p.waitForResponse(
          (r) => r.url().startsWith(origin + "/api/campaigns?") && r.request().method() === method,
        ),
        button(name).click(),
      ]);
      assert(response.ok(), name + " returned HTTP " + response.status());
      const data = await response.json();
      assert.equal(data.demo, true);
      assert.equal(data.relay, false);
      assert.equal(data.ai, false);
      const sale = data.sales.find((s) => s.bridgeExample);
      assert(sale && sale.id && sale.journey.currentState === "prep_in_progress");
      if (name !== "Get me in") assert.equal(sale.id, fixtureId);
      assert(sale.aliases.seller.endsWith("@demo.settled360.invalid"));
      assert(sale.aliases.agent.endsWith("@demo.settled360.invalid"));
      assert(sale.mail.every((m) => m.delivery === "Delivered in app" && !m.transport));
      await p.locator('fieldset[aria-busy="false"][data-version="' + data.version + '"]').waitFor();
      await p.getByText("Private demo", { exact: true }).waitFor();
      await p
        .getByRole("heading", { name: sale.journey.propertyAddress.split(",")[0], exact: true })
        .waitFor();
      assert.equal(await p.locator("main").getByRole("alert").count(), 0);
      assert(
        await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
        "Horizontal overflow at " + name,
      );
      console.log(name, sale.mail.length, sale.bridge?.photo?.step || "options");
      return sale;
    };
    let fixtureId;
    await p.goto(origin + "/dashboard?view=bridge", { waitUntil: "domcontentloaded" });
    const signin = p.locator("form").filter({ has: button("Get me in") });
    await signin.waitFor();
    const action = new URL(await signin.getAttribute("action"), origin);
    assert.equal(action.origin, origin);
    assert.equal(action.pathname, "/api/auth/demo");
    assert.equal(action.searchParams.get("from"), "/dashboard?view=bridge");
    const initial = await run("Get me in", "GET");
    fixtureId = initial.id;
    assert.equal(initial.mail.length, 0);
    await p.getByRole("heading", { name: "Property mailbox" }).waitFor();
    if (await button("Continue as agent").count()) await run("Continue as agent", "GET");
    await button("Draft photographer options").click();
    const list = await run("Send to seller");
    assert.equal(list.bridge.photo.step, "choice");
    assert.deepEqual(
      list.bridge.photo.options.map((x) => x.name),
      ["Northlight Studio", "Coast Photography"],
    );
    await p.setViewportSize({ width: 375, height: 840 });
    await run("Continue as seller", "GET");
    if (!live) {
      await p.waitForFunction(
        () => {
          const step = document.querySelector('li[aria-current="step"]');
          const bounds = step?.getBoundingClientRect();
          return bounds && bounds.top >= 0 && bounds.bottom < window.innerHeight;
        },
        undefined,
        { timeout: 5000 },
      );
      const nextAction = await button("Draft reply for A").boundingBox();
      assert(nextAction && nextAction.y >= 0 && nextAction.y + nextAction.height < 840);
    }
    await button("Draft reply for A").click();
    const decision = await run("Send to agent");
    assert.equal(decision.bridge.photo.step, "booking");
    assert.equal(decision.bridge.photo.selected, "A");
    assert.equal(decision.mail[1].parentId, list.mail[0].id);
    assert.equal(decision.mail.length, 2);
    assert(!decision.bridge.photo.booking);
    await run("Continue as agent", "GET");
    await button("Draft a promise").click();
    const promise = await run("Send to seller");
    assert.equal(promise.bridge.photo.step, "booking");
    assert(promise.bridge.photo.due);
    await button("Draft booking confirmation").click();
    const booked = await run("Send to seller");
    assert.equal(booked.bridge.photo.step, "delivery");
    assert(!booked.bridge.photo.due);
    await button("Draft photo delivery").click();
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    );
    await p
      .locator('input[type="file"]')
      .setInputFiles({ name: "sample.png", mimeType: "image/png", buffer: png });
    const media = await run("Send to seller");
    assert.equal(media.bridge.photo.step, "approval");
    await run("Continue as seller", "GET");
    const link = p.getByRole("link", { name: /sample\.png/ }).first();
    const file = new URL(await link.getAttribute("href"), origin);
    assert.equal(file.origin, origin);
    assert.equal(file.pathname, "/api/campaigns/files");
    assert.equal(file.searchParams.get("sale"), fixtureId);
    // Exercise the same browser and secure cookie as the person using the link.
    const [download] = await Promise.all([p.waitForEvent("download"), link.click()]);
    assert.equal(await download.failure(), null);
    assert.equal(download.suggestedFilename(), "sample.png");
    assert(fs.readFileSync(await download.path()).equals(png), "Attachment differs from input");
    const approved = await run("Approve these photos");
    assert.equal(approved.bridge.photo.step, "done");
    assert.equal(approved.mail.length, 5);
    assert.equal(
      approved.journey.checklist.find((x) => x.title === "Approve marketing copy and photos").done,
      false,
    );
    await p.reload();
    await p.getByRole("heading", { name: "Photos approved", exact: true }).waitFor();
    if (!live) {
      // Exercise reset in a disposable local session only. A fresh demo
      // cannot retrieve the previous demo’s private attachment.
      await p.getByText("Start the example again", { exact: true }).click();
      p.once("dialog", (dialog) => dialog.accept());
      const [response] = await Promise.all([
        p.waitForResponse(
          (r) => r.url().startsWith(origin + "/api/campaigns?") && r.request().method() === "GET",
        ),
        button("Start a fresh private demo").click(),
      ]);
      assert(response.ok());
      const fresh = await response.json();
      assert(fresh.demo && !fresh.relay && !fresh.ai);
      const freshSale = fresh.sales.find((s) => s.bridgeExample);
      assert(freshSale && freshSale.id !== fixtureId && freshSale.mail.length === 0);
      const status = await p.evaluate(
        async (url) => (await fetch(url, { redirect: "error", cache: "no-store" })).status,
        file.href,
      );
      assert.equal(status, 404);
      console.log("Fresh demo could not retrieve the previous session’s private file.");
    }
    assert.deepEqual(errors, []);
    console.log("Private desktop and mobile demo passed. No external email.");
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
