const { chromium } = require("playwright-core"),
  assert = require("node:assert/strict"),
  fs = require("node:fs");
const root = "https://www.settled360.com",
  out = __dirname + "/../outputs/Brisbane-campaigns/";
assert.equal(process.argv[2], "--private-demo");
fs.mkdirSync(out, { recursive: true });
(async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const signin = async (view) => {
      const page = await browser.newPage({
        viewport: { width: 1440, height: 980 },
        timezoneId: "Australia/Brisbane",
      });
      await page.goto(root + "/dashboard" + (view ? "?view=" + view : ""), {
        waitUntil: "domcontentloaded",
      });
      await page.getByRole("button", { name: "Get me in" }).click();
      await page.locator("fieldset[aria-busy=false]").waitFor();
      await page.getByText("Private demo", { exact: true }).waitFor();
      console.log(view || "admin", await page.locator("h1").innerText());
      return page;
    };
    const save = async (p, name) => {
      await p.keyboard.press("Control+Home");
      await require("./capture-financials.cjs")(p, out + name);
    };
    const anon = await browser.newPage();
    assert.equal(
      (await anon.request.get(root + "/api/campaigns")).status(),
      401,
    );
    const admin = await signin("");
    const read = async (p, query = "") => {
      const r = await p.request.get(root + "/api/campaigns" + query);
      assert(r.ok());
      const d = await r.json();
      assert(d.demo && !d.ai && !d.relay && !d.canFreeze);
      return d;
    };
    const d = await read(admin);
    assert.equal(d.version, 252);
    assert.equal(d.agents.length, 3);
    assert.equal(d.sales.length, 7);
    const expected = [1605000, 1065000, 1870000, 1330000, 1910000];
    const sold = d.sales.filter((s) => s.sold);
    assert.deepEqual(
      sold.map((s) => s.sold.price),
      expected,
    );
    assert.deepEqual(
      sold.map((s) => s.sold.date),
      ["2026-12-14", "2026-12-16", "2026-12-07", "2026-12-01", "2026-12-14"],
    );
    assert.equal(
      new Set(d.sales.flatMap((s) => Object.values(s.aliases))).size,
      14,
    );
    for (const s of d.sales) {
      assert(s.verified);
      assert(
        s.mail.every(
          (m) => m.delivery === "Delivered in app" && m.facts.summary,
        ),
      );
      for (const from of ["seller", "agent"])
        assert(
          s.mail.some(
            (m) => m.from === from && Object.keys(m.facts.fields).length > 0,
          ),
        );
      const j = s.journey;
      assert.deepEqual(
        [
          ...new Set(
            s.mail.filter((m) => m.from !== "system").map((m) => m.stage),
          ),
        ].sort(),
        j.timeline.map((t) => t.to).sort(),
      );
      assert(
        j.timeline.every((e, i) => i === 0 || e.at > j.timeline[i - 1].at),
      );
      if (s.sold) {
        assert.equal(j.timeline.length, 8);
        assert.equal(j.checklist.length, 23);
        assert(j.checklist.every((t) => t.done));
        assert(s.sold.closed && s.sold.source);
        assert.equal(s.offers[0].decision, "Accepted");
      }
      if (s.id !== d.sales[5].id) {
        assert.equal(s.opens.length, 2);
        assert(s.opens.every((o) => o.reported && o.parties > 0 && o.feedback));
        assert.equal(s.stats.length, 2);
        const launch = Date.parse(j.timeline[5].at),
          until = Date.parse(j.timeline[6]?.at || d.asOf);
        const weeks = Math.floor((until - launch) / (7 * 86400000));
        const requests = s.mail.filter(
          (m) => m.subject === "Campaign performance check",
        );
        assert.equal(requests.length, weeks + 1);
        assert.deepEqual(
          requests.map((m) => Date.parse(m.at)),
          Array.from(
            { length: weeks + 1 },
            (_, k) => launch + 7 * 86400000 * k,
          ),
        );
        assert.equal(
          s.mail.filter((m) => m.subject === "Weekly campaign summary").length,
          2 * weeks,
        );
      }
    }
    assert.equal(d.sales[5].journey.currentState, "prep_in_progress");
    assert(
      d.sales[5].journey.checklist.some(
        (t) => !t.done && t.title.includes("photography"),
      ),
    );
    assert.equal(d.sales[6].offers[0].counter, 1760000);
    assert.equal(d.sales[6].offers[0].decision, "Countered");
    for (const [k, v] of Object.entries({
      active: 2,
      closed: 5,
      volume: 7780000,
      emails: 121,
      views: 39992,
      clicks: 3006,
      alerts: 1,
      opens: 12,
      lateReports: 2,
      visits: 116,
      offers: 6,
      commissions: 194500,
      agentShare: 126425,
      fees: 68075,
      net: 48625,
      benefit: 19450,
    }))
      assert.equal(d.summary[k], v, k);
    for (const a of d.agents) {
      const v = await read(admin, "?view=agent&scope=" + a.id);
      assert(v.sales.length && v.sales.every((s) => s.agent === a.id));
    }
    for (const s of d.sales) {
      const v = await read(admin, "?view=seller&scope=" + s.id);
      assert.deepEqual(
        v.sales.map((x) => x.id),
        [s.id],
      );
      assert(
        !v.sales[0].mail.some((m) => m.to !== "seller" && m.from !== "seller"),
      );
    }
    for (const [i, g] of d.groups.entries()) {
      const v = await read(admin, "?view=owner&scope=" + g.id);
      assert.equal(v.summary.members, [5, 2][i]);
      assert.equal(v.summary.benefit, [10000, 9450][i]);
      assert.equal(v.summary.fees, 0);
      assert.equal(v.summary.volume, [4000000, 3780000][i]);
      assert(
        !v.sales.length && !v.agents.length && !JSON.stringify(v).includes("@"),
      );
    }
    console.log(
      "PASS server-persisted stages, tasks, prices, dates, inspection timing, email directions, gateway mode and access filters",
    );
    const owner = await signin("owner");
    assert.equal(await owner.locator("h1").innerText(), d.groups[0].name);
    const photo = await signin("photography");
    assert.equal(await photo.locator("h1").innerText(), "12 Sample Grove");
    await save(photo, "16-Seller-booking");
    const neg = await signin("negotiation");
    assert.equal(await neg.locator("h1").innerText(), "8 Example Terrace");
    assert((await neg.locator("main").innerText()).includes("$1,760,000"));
    await save(neg, "17-Seller-counteroffer");
    await neg.getByRole("button", { name: "Email", exact: true }).click();
    await neg.getByText("AI prompt · Live On Portals", { exact: true }).click();
    await neg.locator("article").first().locator("summary").click();
    await neg.locator("article").nth(1).locator("summary").click();
    await save(neg, "18-Extraction");
    const agent = await signin("agent");
    await agent
      .getByLabel("Participant", { exact: true })
      .selectOption({ label: d.agents[1].name });
    await agent.getByRole("heading", { name: d.agents[1].name }).waitFor();
    await save(agent, "19-Agent-portfolio");
    const edit = await signin("photography");
    assert.equal((await read(edit)).version, 252);
    await edit.getByRole("button", { name: "Email", exact: true }).click();
    await edit.locator("[name=subject]").fill("Private copy check");
    await edit
      .locator("[name=body]")
      .fill("Booking: Please confirm availability");
    await edit.getByRole("button", { name: "Send to agent" }).click();
    await edit.getByRole("heading", { name: "Private copy check" }).waitFor();
    await edit.getByLabel("View as", { exact: true }).selectOption("agent");
    await edit.getByRole("button", { name: "Send to seller" }).waitFor();
    await edit.getByRole("heading", { name: "Private copy check" }).waitFor();
    await edit.locator("[name=subject]").fill("Private reply");
    await edit
      .locator("[name=body]")
      .fill("Booking: Checking the photographer’s schedule");
    await edit.getByRole("button", { name: "Send to seller" }).click();
    await edit.getByRole("heading", { name: "Private reply" }).waitFor();
    await edit.getByLabel("View as", { exact: true }).selectOption("seller");
    await edit.getByRole("button", { name: "Send to agent" }).waitFor();
    await edit.getByRole("heading", { name: "Private reply" }).waitFor();
    assert.equal((await read(edit)).version, 254);
    assert.equal((await read(admin)).version, 252);
    const fresh = await signin("");
    assert.equal((await read(fresh)).version, 252);
    console.log(
      "PASS fresh demo, direct entry points and isolated two-way reply",
    );
    fs.writeFileSync(
      out + "portfolio-summary.json",
      JSON.stringify(
        {
          site: root,
          checkedAt: new Date().toISOString(),
          asOf: d.asOf,
          portfolio: d.summary,
          organisations: d.partners.map(({ name, summary }) => ({
            name,
            summary,
          })),
          sales: d.sales.map((s) => ({
            address: s.journey.propertyAddress,
            stage: s.journey.currentState,
            price: s.sold?.price,
            soldOn: s.sold?.date,
            source: s.sold?.source,
            emails: s.mail.length,
            tasks: s.journey.checklist.filter((t) => t.done).length,
            stages: s.journey.timeline.length,
          })),
        },
        null,
        2,
      ),
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
