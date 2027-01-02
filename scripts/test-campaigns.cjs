// Screen-driven acceptance and demo entry. No API writes, fixtures in the database or browser interception.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const origin = process.argv[2],
  live = origin === "https://www.settled360.com";
if (live) assert.equal(process.argv[3], "--private-demo");
else assert.equal(origin, "http://127.0.0.1:3187");
const out = path.resolve(
  "outputs",
  live ? "Brisbane-campaigns" : "campaign-dry-run",
);
fs.mkdirSync(out, { recursive: true });
const orgs = ["Queensland Professionals Network", "Brisbane Allied Members"];
const agents = [
  [
    "Lena Brooks",
    "River & Fig Property",
    "Ashgrove and Paddington",
    "Family homes and private treaty",
  ],
  [
    "Arun West",
    "Westbank Residential",
    "Coorparoo and Camp Hill",
    "Auction campaigns and negotiation",
  ],
  [
    "Mia Rowan",
    "Bellbird Realty",
    "Tarragindi and Holland Park",
    "Renovated Queenslanders",
  ],
];
const records = [
  [
    "63 Lindsay Street, Ashgrove QLD 4060",
    1605000,
    "2026-12-14",
    "4 bed · 2 bath · 2 car · 471 m²",
    0,
    "Alex Quinn",
    0,
    "property-house-in-ashgrove",
    1560000,
    2.5,
    2100,
  ],
  [
    "48 Eighth Avenue, Coorparoo QLD 4151",
    1065000,
    "2026-12-16",
    "4 bed · 1 bath · 1 car · 405 m²",
    1,
    "Tess Marin",
    0,
    "property-house-in-4151",
    1050000,
    2.5,
    1550,
  ],
  [
    "271 Ekibin Road East, Tarragindi QLD 4121",
    1870000,
    "2026-12-07",
    "4 bed · 2 bath · 2 car · 810 m²",
    2,
    "Jamie Moss",
    1,
    "in-tarragindi%2C%2Bqld%2B4121",
    1820000,
    2.5,
    2400,
  ],
  [
    "133 Cracknell Road, Tarragindi QLD 4121",
    1330000,
    "2026-12-01",
    "3 bed · 1 bath · 2 car · 607 m²",
    2,
    "Lee North",
    0,
    "in-tarragindi%2C%2Bqld%2B4121",
    1350000,
    2.5,
    1850,
  ],
  [
    "35 Esmonde Place, Coorparoo QLD 4151",
    1910000,
    "2026-12-14",
    "5 bed · 3 bath · 2 car",
    1,
    "Jo Lane",
    1,
    "property-house-in-4151",
    1900000,
    2.5,
    2700,
  ],
  [
    "12 Sample Grove, Paddington QLD 4064",
    0,
    "2026-12-22",
    "Fictional home · 3 bed · 2 bath · 1 car",
    0,
    "Nina Bell",
    0,
    "",
    1450000,
  ],
  [
    "8 Example Terrace, Camp Hill QLD 4152",
    0,
    "2026-12-22",
    "Fictional home · 4 bed · 2 bath · 2 car",
    1,
    "Kai Reed",
    0,
    "",
    1780000,
  ],
];
const money = (n) => "$" + n.toLocaleString("en-AU");
const feedback = [
  "Buyers liked the garden and asked to see the floor plan.",
  "Strong first-home buyer turnout. Two families requested contracts.",
  "Buyers valued the block size and requested a second visit.",
  "Questions focused on road noise and parking.",
  "The extra bedrooms drew interest from larger households.",
  "",
  "Two buyers requested contracts. One is confirming finance.",
];
const delays = [
  "Photo retouching took three extra days",
  "No delay. Styling and media delivered together",
  "Weather pushed the exterior shoot back four days",
  "Floor plan approved on schedule",
  "Contract pack delivered on time",
  "Waiting on the photographer to confirm the twilight slot",
  "Copy approved after a final price check",
];
const headless = !live || process.argv.includes("--headless");
(async () => {
  const browser = await require("./gtm/launch.cjs").launch({
    channel: "chrome",
    headless,
    args: ["--window-size=1500,1040"],
  });
  const p = await browser.newPage({
    viewport: { width: 1440, height: 980 },
    timezoneId: "Australia/Brisbane",
  });
  p.setDefaultTimeout(process.env.GTM_LOCAL ? 60000 : live ? 30000 : 7000);
  let role = "admin",
    tab = "",
    errors = [];
  const button = (name) => p.getByRole("button", { name, exact: true });
  const select = (name) => p.getByLabel(name, { exact: true });
  const controls = p.locator("fieldset[data-version]");
  const ready = async () => {
    await p.locator('fieldset[aria-busy="false"]').waitFor();
    const err = p.locator("main").getByRole("alert");
    if (await err.count()) throw Error(await err.innerText());
  };
  const save = async (name) => {
    await ready();
    await p.keyboard.press("Escape");
    await p.keyboard.press("Control+Home");
    await require("./capture-financials.cjs")(p, path.join(out, name));
    console.log("Saved", name, await controls.getAttribute("data-version"));
  };
  const click = async (name) => {
    await button(name).click();
  };
  async function act(fn, post = true) {
    const prev = await controls.getAttribute("data-version");
    const response = p.waitForResponse(
      (r) =>
        r.url().includes("/api/campaigns?") &&
        r.request().method() === (post ? "POST" : "GET"),
    );
    await fn();
    const r = await response;
    await r.finished();
    if (post && r.ok())
      await p
        .locator('fieldset[data-version="' + (Number(prev) + 1) + '"]')
        .waitFor();
    if (!post && r.ok()) {
      const data = await r.json();
      assert.equal(data.demo, true);
      assert.equal(data.relay, false);
      if (data.role === "owner") {
        assert.deepEqual(data.sales, []);
        assert.deepEqual(data.agents, []);
        assert.equal(data.summary.fees, 0);
        assert(!JSON.stringify(data).includes("@"));
      }
    }
    await ready();
    if (!r.ok()) throw Error(r.status() + " " + (await r.text()));
    if (post)
      assert.equal(
        Number(await controls.getAttribute("data-version")),
        Number(prev) + 1,
      );
  }
  async function as(next) {
    if (role === next) return;
    await act(() => select("View as").selectOption(next), false);
    role = next;
    assert.equal(await select("View as").inputValue(), role);
  }
  async function form(name, fields) {
    const f = p.getByRole("form", { name, exact: true });
    for (const [key, value] of Object.entries(fields)) {
      const input = f.locator('[name="' + key + '"]');
      if (["agent", "org", "channel", "decision"].includes(key))
        await input.selectOption({ label: value });
      else await input.fill(String(value));
    }
    await act(() => f.getByRole("button", { name, exact: true }).click());
  }
  const record = async (name) => act(() => click(name));
  const setTime = async (value) => {
    await select("Event time").fill(value);
    assert.equal(await select("Event time").inputValue(), value);
  };
  const section = async (name) => {
    if (tab !== name) {
      await click(name);
      tab = name;
    }
  };
  async function mail(sender, subject, body) {
    await as(sender);
    await section("Email");
    await form(sender === "agent" ? "Send to seller" : "Send to agent", {
      subject,
      body,
    });
    await p
      .getByRole("heading", { name: subject, exact: true })
      .first()
      .waitFor();
  }
  async function tasks(actor, count = 2) {
    await as(actor);
    await section("Journey");
    await record(count === 1 ? "Done" : "Complete my tasks");
  }
  async function move(actor, title, reason, fields = {}) {
    await as(actor);
    await section("Journey");
    await form("Confirm · " + title, { reason, ...fields });
  }
  async function overview(label) {
    if (await button("← All sales").count()) await click("← All sales");
    await as("admin");
    await save(label + "-Settled");
    await as("owner");
    await save(label + "-Owner");
    assert.equal(await p.locator("article").count(), 0);
    for (const rec of records)
      assert(!(await p.locator("main").innerText()).includes(rec[5]));
  }
  p.on("pageerror", (e) => errors.push(e.message));
  try {
    await p.goto(origin + "/dashboard", { waitUntil: "domcontentloaded" });
    await click("Get me in");
    await ready();
    await p.getByText("Private demo", { exact: true }).waitFor();
    await p
      .getByText("Mock activity · No external emails", { exact: true })
      .waitFor();
    if (!process.argv.includes("--verify")) {
      assert.equal(
        await controls.getAttribute("data-version"),
        "0",
        "Expected an empty isolated demonstration",
      );
      await click("Directory");
      for (const [i, name] of orgs.entries()) {
        if (i) await p.getByText("Add organisation", { exact: true }).click();
        await form("Save organisation", { name });
      }
      for (const [i, [name, agency, suburb, specialty]] of agents.entries()) {
        if (i) await p.getByText("Add agent", { exact: true }).click();
        await form("Save agent", {
          name,
          agency,
          suburb,
          specialty,
          phone: "0491 570 00" + [6, 7, 8][i],
          email: "agent" + (i + 1) + "@example.invalid",
        });
      }
      await save("01-Directory");
      await click("Sales");
      await overview("02-Starting");
      for (const [
        i,
        [
          address,
          price,
          date,
          description,
          agentIndex,
          name,
          org,
          source,
          target,
          commissionRate,
          saving,
        ],
      ] of records.entries()) {
        console.log("Starting", address);
        const time = async (day, h = 10) => {
          const t = new Date(date + "T00:00:00Z");
          t.setUTCHours(day * 24 + h);
          await setTime(t.toISOString().slice(0, 16));
        };
        const offset = i === 5 ? 0 : [12, 11, 13, 10, 14, 0, 12][i],
          prep = [10, 5, 11, 6, 5, 10, 6][i],
          base = -offset - prep - 1;
        await as("seller");
        await time(base - 5);
        await form("Open sale", {
          name,
          email: "seller" + i + "@example.invalid",
          address,
          description,
          target,
          agent: agents[agentIndex].slice(0, 2).join(" · "),
          org: orgs[org],
          member: "QLD-26-00" + (i + 1),
        });
        tab = "Journey";
        await tasks("seller");
        await mail(
          "seller",
          "My sale brief",
          "I would like to sell this summer.\nProperty: " +
            address +
            "\nTarget price: " +
            money(target) +
            "\nTimeframe: Six to eight weeks\nNext: Confirm an appraisal",
        );
        await as("coordinator");
        await section("Journey");
        await time(base - 4);
        await form("Confirm membership", { reports: 1 + (i % 3) });
        await move(
          "coordinator",
          "Start matching",
          "Ownership and selling brief reviewed",
        );
        await time(base - 3);
        await mail(
          "agent",
          "Appraisal availability",
          "I can meet at the property tomorrow.\nInterview: 10 am\nCommission: Fixed quote sent\nNext: Seller to confirm the interview",
        );
        await tasks("coordinator", 1);
        await tasks("seller");
        await time(base - 2);
        await move(
          "seller",
          "Appoint agent",
          "Selected " + agents[agentIndex][0] + " after two interviews",
        );
        await mail(
          "seller",
          "Marketing authority",
          "The marketing plan is approved.\nAgreement: Signed in the demonstration\nBudget: $" +
            (2400 + i * 100) +
            "\nNext: Arrange photography",
        );
        await tasks("seller");
        await tasks("agent", 1);
        await time(base);
        await move(
          "agent",
          "Kick off preparation",
          "Budget confirmed and media brief issued",
        );
        await mail(
          "agent",
          "Photographer options",
          "The photographer can offer a twilight shoot.\nPhotographer: Northlight Studio\nQuote: $" +
            (420 + i * 20) +
            "\nBooking: Provisional only\nNext: Seller to confirm access",
        );
        await time(base + 1);
        await mail(
          "seller",
          "Photography access",
          "Please reserve the twilight slot.\nAccess: I can meet the photographer after 4 pm\nNext: Agent to confirm the booking",
        );
        if (i === 5) {
          await as("agent");
          await section("Journey");
          await time(-2);
          await act(() => button("Done").first().click());
          await form("Record update", { note: delays[i] });
          await as("seller");
          await save("08-Photography-Journey");
          await section("Email");
          await save("08-Photography-Email");
          await overview("09-Photography");
          continue;
        }
        await time(-offset - 2);
        await tasks("agent");
        await tasks("seller", 1);
        await time(-offset - 1);
        await move("agent", "Mark ready", delays[i]);
        await mail(
          "agent",
          "Listing proof ready",
          "Copy and photography are ready for review.\nPrice guide: " +
            money(target) +
            "\nPortals: Domain and realestate.com.au\nNext: Final seller approval",
        );
        await tasks("agent", 1);
        await tasks("seller", 1);
        await time(-offset);
        await move(
          "coordinator",
          "Push live",
          "Both portal listings confirmed",
        );
        await as("agent");
        await section("Campaign");
        for (const [j, channel] of ["realestate.com.au", "Domain"].entries()) {
          await time(-offset + 2, 9 + j);
          await p.getByText("Add portal figures", { exact: true }).click();
          await form("Save figures", {
            channel,
            views: 2840 + i * 421 - j * 1260,
            clicks: 201 + i * 33 - j * 77,
            saves: 74 + i * 5 - j * 31,
            enquiries: 26 + i * 2 - j * 10,
            bookings: 10 + i - j * 4,
            floorplans: 250 + i * 30 - j * 97,
          });
        }
        await time(-offset + 3, 11);
        await record("Record open home");
        await time(-offset + (i === 1 || i === 6 ? 4 : 3), 15);
        await form("Email inspection update", {
          parties: 9 + i,
          offers: 0,
          feedback: feedback[i],
          next: "Call registered buyers and arrange a second open home",
        });
        await time(-offset + 7, 12);
        await mail(
          "seller",
          "Campaign progress",
          "Please follow up the returning buyers.\nNext: Confirm any written offers after the second inspection",
        );
        await as("agent");
        await section("Campaign");
        await time(-2, 10);
        await record("Record open home");
        await time(-2, 13);
        await form("Email inspection update", {
          parties: 5 + i,
          offers: 1,
          feedback:
            "One buyer is ready to negotiate and requested the contract.",
          next: "Present the written terms this afternoon",
        });
        await time(-2, 16);
        await form("Present offer", {
          amount: price || 1690000,
          conditions:
            "14 days finance · building and pest · expires in 72 hours",
        });
        await tasks("agent");
        await time(-1, 12);
        await as("seller");
        await section("Campaign");
        await form(
          "Send decision",
          price
            ? { decision: "Accepted" }
            : { decision: "Countered", counter: 1760000 },
        );
        if (i === 6) {
          await time(0, 9);
          await mail(
            "agent",
            "Negotiation update",
            "I have put your counteroffer to the buyer and am awaiting their response.\nCounter: $1,760,000\nNext: Agent to call the buyer by 4 pm",
          );
          await section("Journey");
          await form("Record update", {
            note: "Buyer reviewing the $1,760,000 counteroffer. Follow up by 4 pm.",
          });
          await as("seller");
          await section("Campaign");
          await save("10-Negotiation-Seller");
          await section("Email");
          await save("10-Negotiation-Emails");
          await as("agent");
          await section("Campaign");
          await save("10-Negotiation-Agent");
          await section("History");
          await save("10-Negotiation-History");
          await click("← All sales");
          await as("admin");
          await time(0, 13);
          await record("Advance clock");
          break;
        }
        await time(0);
        await move(
          "agent",
          "Record offer",
          "Seller accepted the written offer",
        );
        await mail(
          "agent",
          "Conditions and settlement",
          "The conveyancer has the signed contract.\nFinance: Confirmed for this scenario\nSolicitor: Sample Legal\nNext: Arrange the final inspection",
        );
        await time(1);
        await tasks("agent", 1);
        await tasks("seller");
        await time([6, 5, 12, 14, 7][i]);
        await move(
          "coordinator",
          "Complete settlement",
          "Practitioner confirmation recorded for the simulation",
          {
            date,
            source: "https://www.realestate.com.au/sold/" + source + "/list-1",
            commissionRate,
            saving,
          },
        );
        await time([6, 5, 12, 14, 7][i], 12);
        await mail(
          "seller",
          "Handover finished",
          "The handover is complete.\nFunds: Receipt confirmed in the simulation\nKeys: Collected\nOutstanding: None",
        );
        await section("Journey");
        assert(await button("Complete my tasks").isDisabled());
        await p
          .getByRole("radio", { name: i === 1 ? "4 stars" : "5 stars" })
          .check();
        await p
          .locator("textarea[name=comment]")
          .fill(
            [
              "The handover was straightforward. We knew what to bring and when to collect the keys.",
              "The offer advice was helpful. Earlier inspection updates would have helped us plan.",
              "We had clear answers on finance and the final inspection.",
              "The agent explained each offer and kept our solicitor informed.",
              "We always knew what was happening next.",
            ][i],
          );
        await record("Save rating");
        await tasks("seller");
        if (i === 0) {
          await save("03-First-sale");
          await section("History");
          await save("03-First-history");
          await section("Email");
          await save("03-First-mail");
        }
        await overview("0" + (i + 3) + "-After-" + (i + 1));
      }
    }
    await overview("11-Final");
    await act(
      () => select("Participant").selectOption({ label: orgs[1] }),
      false,
    );
    await ready();
    await p.getByRole("heading", { name: orgs[1] }).waitFor();
    await save("12-Second-owner");
    await as("admin");
    await p.reload({ waitUntil: "domcontentloaded" });
    await ready();
    for (const rec of records)
      await p
        .getByText(rec[0].split(",")[0], { exact: true })
        .first()
        .waitFor();
    const total = records.reduce((sum, r) => sum + r[1], 0);
    assert((await p.locator("main").innerText()).includes(money(total)));
    await save("13-Settled-Reloaded");
    await p.setViewportSize({ width: 390, height: 844 });
    for (const view of ["admin", "owner", "agent", "seller"]) {
      await as(view);
      await save("14-Mobile-" + view);
      assert(
        await p
          .locator("main")
          .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        "Overflow " + view,
      );
    }
    await p.setViewportSize({ width: 1440, height: 980 });
    await as("admin");
    await click("Directory");
    for (const a of agents)
      await p.getByText(a.slice(0, 2).join(" · "), { exact: true }).click();
    await save("15-Agents");
    if (process.env.GTM_LOCAL) await p.context().storageState({path:process.env.GTM_LOCAL + "/ratings.json"});
    assert.deepEqual(errors, []);
    if (!process.argv.includes("--verify")) {
      await p.getByText("Save private example", { exact: true }).click();
      await click("Save snapshot");
      await p.locator("output").waitFor();
      console.log("Example", await p.locator("output").innerText());
    }
    console.log(
      "PASS seven campaigns, three agents, two owners, mobile and persistence",
      money(total),
    );
  } catch (e) {
    console.error(e.message);
    await p.screenshot({ path: path.join(out, "issue.png"), fullPage: true });
    console.log((await p.locator("main").innerText()).slice(0, 1500));
    throw e;
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
