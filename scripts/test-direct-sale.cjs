const { chromium } = require("playwright-core"),
  assert = require("node:assert/strict");
const origin = process.argv[2];
assert(
  ["http://127.0.0.1:3187", "https://www.settled360.com"].includes(origin),
);
const live = origin.startsWith("https");
if (live) assert.equal(process.argv[3], "--private-demo");
(async () => {
  const browser = await require("./gtm/launch.cjs").launch({ channel: "chrome", headless: !live });
  const p = await browser.newPage({
    viewport: { width: 1440, height: 980 },
    timezoneId: "Australia/Brisbane",
  });
  p.setDefaultTimeout(process.env.GTM_LOCAL ? 60000 : live ? 18000 : 5000);
  const btn = (name) => p.getByRole("button", { name, exact: true });
  async function ready() {
    await p.locator("fieldset[aria-busy=false]").waitFor();
    const alert = p.locator("main [role=alert]");
    if (await alert.count()) throw Error(await alert.innerText());
  }
  const read = async (query = "") =>
    (await p.request.get(origin + "/api/campaigns" + query)).json();
  const act = async (fn) => {
    const response = p.waitForResponse((r) =>
      r.url().includes("/api/campaigns?"),
    );
    await fn();
    const r = await response;
    await r.finished();
    if (!r.ok()) throw Error(await r.text());
    const d = await r.json();
    await p.locator("fieldset[data-version='" + d.version + "']").waitFor();
    await ready();
  };
  let current = "admin";
  const as = async (role) => {
    if (current === role) return;
    await act(() =>
      p.getByLabel("View as", { exact: true }).selectOption(role),
    );
    current = role;
  };
  async function submit(name, fields = {}) {
    const f = p.getByRole("form", { name, exact: true });
    for (const [k, v] of Object.entries(fields)) {
      const field = f.locator('[name="' + k + '"]');
      if (["org", "agent", "decision"].includes(k)) await field.selectOption(v);
      else await field.fill(String(v));
    }
    await act(() => f.getByRole("button", { name, exact: true }).click());
  }
  async function complete(role) {
    await as(role);
    await btn("Journey").click();
    const all = btn("Complete my tasks");
    await act(async () => ((await all.count()) ? all : btn("Done")).click());
  }
  async function advance(name, fields) {
    await as("coordinator");
    await btn("Journey").click();
    await submit("Confirm · " + name, fields);
  }
  try {
    await p.goto(origin + "/dashboard", { waitUntil: "domcontentloaded" });
    await btn("Get me in").click();
    await ready();
    const initial = await read();
    assert(initial.demo && !initial.relay && !initial.ai);
    if (!initial.groups.length) {
      await btn("Directory").click();
      await submit("Save organisation", { name: "Example network" });
      await btn("Sales").click();
    }
    const before = await read();
    const org = before.groups[0].id;
    await p.getByLabel("Event time", { exact: true }).fill("2026-12-23T15:00");
    await as("seller");
    await submit("Open sale", {
      name: "Sample seller",
      email: "direct@example.invalid",
      address: "1 Sample Street, Brisbane",
      description: "Direct sale simulation",
      target: 1000000,
      agent: "direct",
      org,
      member: "TEST-DIRECT",
    });
    await complete("seller");
    await as("coordinator");
    await submit("Confirm membership", { reports: 1 });
    await advance("Kick off preparation");
    await complete("coordinator");
    await complete("seller");
    await advance("Mark ready");
    await complete("coordinator");
    await complete("seller");
    await advance("Push live");
    await btn("Campaign").click();
    await act(() => btn("Record open home").click());
    await submit("Send inspection update", {
      parties: 2,
      offers: 0,
      feedback: "Interested",
      next: "Await offer",
    });
    await submit("Present offer", {
      amount: 1000000,
      conditions: "Unconditional",
    });
    await as("seller");
    await submit("Send decision", { decision: "Accepted" });
    await complete("coordinator");
    await advance("Record offer");
    await complete("seller");
    await complete("coordinator");
    await advance("Complete settlement", { date: "2026-12-23", saving: 0 });
    await as("seller");
    assert(await btn("Complete my tasks").isDisabled());
    const draft = await read(),
      saleId = draft.sales.at(-1).id;
    const missing = await p.request.post(
      origin + "/api/campaigns?view=seller&scope=" + saleId,
      {
        data: {
          id: saleId,
          kind: "task",
          title: "all",
          at: "2026-12-23T15:00",
          version: String(draft.version),
        },
      },
    );
    assert.equal(missing.status(), 409);
    assert.match((await missing.json()).message, /public comment/);
    await p.getByRole("radio", { name: "4 stars" }).check();
    assert(await btn("Save rating").isDisabled());
    await p
      .locator("textarea[name=comment]")
      .fill("The platform kept our direct sale on schedule.");
    await act(() => btn("Save rating").click());
    await complete("seller");
    await as("admin");
    await p.locator("[data-finance=commissions]").click();
    const dialog = p.getByRole("dialog");
    assert.match(await dialog.innerText(), /\$7,500/);
    if (live)
      await dialog.screenshot({ path: "outputs/Direct-sale-commission.png" });
    await btn("Close ×").click();
    const after = await read(),
      sale = after.sales.at(-1);
    assert(
      !after.publicRatings.some((r) => r.comment.includes("our direct sale")),
    );
    assert(sale.direct && !sale.agent && !sale.journey.appointedAgentId);
    assert(
      sale.mail.every(
        (m) =>
          m.from !== "agent" &&
          m.to !== "agent" &&
          m.delivery === "Delivered in app",
      ),
    );
    for (const [k, amount] of Object.entries({
      commissions: 10000,
      net: 7500,
      benefit: 2500,
      fees: 10000,
      agentShare: 0,
    }))
      assert.equal(after.summary[k] - before.summary[k], amount, k);
    const group = await read("?view=owner&scope=" + org);
    assert(
      !group.sales.length &&
        group.statement.at(-1).benefit === 2500 &&
        !JSON.stringify(group).includes("Sample Street"),
    );
    for (const a of after.agents)
      assert(
        !(await read("?view=agent&scope=" + a.id)).sales.some((s) => s.direct),
      );
    console.log(
      "PASS direct sale, inspection, offer, settlement, $10,000 split $7,500 / $2,500, no agent or relay",
    );
    if (live) {
      await btn("← All sales").click();
      await p.getByText("63 Lindsay Street", { exact: true }).first().click();
      await p.getByText("Edit example commission").click();
      await submit("Update commission", { commissionRate: "2.75" });
      await p.reload({ waitUntil: "domcontentloaded" });
      await ready();
      const changed = await read();
      assert.equal(changed.sales[0].sold.commission.percent, 2.75);
      assert.equal(
        changed.summary.commissions - after.summary.commissions,
        4012.5,
      );
      assert.equal(changed.sales[1].sold.commission.percent, 2.5);
      console.log("PASS per-sale commission edit saved, other sale unaffected");
    }
  } catch (e) {
    console.error((await p.locator("main").innerText()).slice(0, 1400));
    throw e;
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
