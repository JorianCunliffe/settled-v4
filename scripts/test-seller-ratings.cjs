// Browser verification only in a fresh, isolated, signed-in copy of the demo.
const { chromium } = require("playwright-core"),
  assert = require("node:assert/strict");
const fs = require("node:fs");
const local = process.env.GTM_LOCAL;
const root = local ? "http://127.0.0.1:3187" : "https://www.settled360.com";
assert.equal(process.argv[2], local ? "--local" : "--private-demo");
const folder = "outputs/Seller-ratings/";
fs.mkdirSync(folder, { recursive: true });
(async () => {
  const browser = await require("./gtm/launch.cjs").launch({ channel: "chrome" });
  const p = await browser.newPage({
    viewport: { width: 1440, height: 960 },
    timezoneId: "Australia/Brisbane",
  });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  const btn = (name) => p.getByRole("button", { name, exact: true });
  const read = async (view, scope = "") => {
    const res = await p.request.get(
      root + "/api/campaigns?" + new URLSearchParams({ view, scope }),
    );
    assert(res.ok());
    const d = await res.json();
    assert(d.demo && !d.relay && !d.ai);
    return d;
  };
  const ready = async () => {
    await p.locator("fieldset[aria-busy=false]").waitFor();
    assert.equal(await p.locator('main [role="alert"]').count(), 0);
  };
  const act = async (fn) => {
    const seen = p.waitForResponse((r) => r.url().includes("/api/campaigns?"));
    await fn();
    const r = await seen;
    const result = await r.json();
    assert(r.ok(), result.message);
    await p
      .locator('fieldset[data-version="' + result.version + '"]')
      .waitFor();
    await ready();
  };
  const go = async (view) => {
    await p.goto(root + "/dashboard?view=" + view, {
      waitUntil: "domcontentloaded",
    });
    await ready();
  };
  const shot = async (el, name) => {
    await p.evaluate(() => document.fonts.ready);
    assert(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    );
    await el.screenshot({
      path: folder + name + ".png",
      animations: "disabled",
    });
  };
  try {
    assert.equal((await p.request.get(root + "/api/campaigns")).status(), 401);
    assert.equal(
      (
        await p.request.get(root + "/api/seller-journey/feedback?actor=seller")
      ).status(),
      401,
    );
    if (local) await p.context().addCookies(require(local + "/ratings.json").cookies);
    await p.goto(root + "/dashboard?view=photography", {
      waitUntil: "domcontentloaded",
    });
    if (!local) await btn("Get me in").click();
    await ready();
    const before = await read("photography");
    const s = before.sales[0];
    assert.equal(s.journey.currentState, "prep_in_progress");
    assert(s.journey.appointedAgentId);
    const privateText =
      "Please call me about the photography quote before the next booking.";
    const publicText =
      "The agent explained the photography options clearly and arranged a twilight shoot.";
    const editor = p.locator("#seller-review");
    await btn("Rate & comment ↓").click();
    await p.locator("textarea[name=text]").fill(privateText);
    assert(await btn("Save rating").isDisabled());
    await act(() => btn("Send private note").click());
    await p.getByText("✓ Private note sent to Settled").waitFor();
    assert.equal(
      (await read("seller", s.id)).sellerFeedback[s.id].ratings.length,
      0,
    );
    await p.getByRole("radio", { name: "3 stars" }).check();
    await act(() => btn("Save rating").click());
    await p.getByRole("radio", { name: "4 stars" }).check();
    await p.locator("textarea[name=comment]").fill(publicText);
    await act(() => btn("Update rating").click());
    await p.reload({ waitUntil: "domcontentloaded" });
    await ready();
    assert(await p.getByRole("radio", { name: "4 stars" }).isChecked());
    assert.equal(
      await p.locator("textarea[name=comment]").inputValue(),
      publicText,
    );
    await shot(editor, "01-Seller");
    await p.setViewportSize({ width: 390, height: 844 });
    await shot(editor, "02-Mobile");
    await p.setViewportSize({ width: 1440, height: 960 });
    const admin = await read("admin");
    assert.equal(admin.sellerFeedback[s.id].notes[0].text, privateText);
    assert.equal(admin.sellerFeedback[s.id].ratings.length, 1);
    assert(!JSON.stringify(admin.sales).includes(privateText));
    assert.equal(admin.summary.net, 48625);
    const others = admin.sales.find((x) => x.id !== s.id);
    const a = admin.agents.find((x) => x.id === s.agent);
    for (const [role, scope] of [
      ["agent", a.id],
      ["agent", admin.agents.find((x) => x.id !== a.id).id],
      ["coordinator", ""],
      ["owner", s.org],
      ["seller", others.id],
    ]) {
      const d = await read(role, scope);
      assert(!JSON.stringify(d).includes(privateText), role);
      assert.equal(
        d.publicRatings.some((r) => r.comment === publicText),
        role === "seller" || role === "coordinator" || scope === a.id,
      );
    }
    const publicRows = (await read("seller", others.id)).publicRatings;
    assert.deepEqual(
      publicRows.find((r) => r.comment === publicText),
      {
        stage: "prep_in_progress",
        stars: 4,
        comment: publicText,
        agentId: s.agent,
      },
    );
    await go("seller");
    await act(() =>
      p.getByLabel("Participant", { exact: true }).selectOption(others.id),
    );
    const directory = p
      .locator("details")
      .filter({
        has: p.locator("summary").filter({ hasText: "Compare seller ratings" }),
      })
      .first();
    await directory
      .locator("summary")
      .filter({ hasText: "Sale Preparation" })
      .first()
      .click();
    assert((await directory.innerText()).includes(publicText));
    assert(!(await p.locator("main").innerText()).includes(privateText));
    await shot(directory, "03-Agent-selection");
    await go("agent");
    if (
      (await p.getByLabel("Participant", { exact: true }).inputValue()) !== a.id
    )
      await act(() =>
        p.getByLabel("Participant", { exact: true }).selectOption(a.id),
      );
    await p
      .locator("summary")
      .filter({ hasText: "Sale Preparation" })
      .first()
      .click();
    const result = p
      .locator("section")
      .filter({ hasText: "My performance" })
      .first();
    assert((await result.innerText()).includes(publicText));
    assert(!(await result.innerText()).includes(privateText));
    await shot(result, "04-Agent");
    await go("admin");
    const inbox = p
      .locator("section")
      .filter({ hasText: "Private seller notes" })
      .first();
    await inbox.locator("summary").click();
    assert((await inbox.innerText()).includes(privateText));
    await shot(inbox, "05-Settled-inbox");
    assert.deepEqual(errors, []);
    console.log(
      "PASS private note without rating, optional stage stars, edit, reload, public agent selection, mobile and access boundaries",
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
