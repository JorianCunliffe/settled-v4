// Require a fresh, isolated signed demo before any write. Start locally with DEMO_SIGN_IN=true,
// DEMO_MODE=false, AUTH_SECRET set and database, blob and external integrations unset.
// With Chrome and playwright-core available, run node scripts/test-sale.cjs http://localhost:3000
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");

const origin = process.argv[2];
const live = origin === "https://www.settled360.com" && process.argv[3] === "--isolated-live";
if (!live) assert.match(origin || "", /^http:\/\/(localhost|127\.0\.0\.1):\d+$/);
const roles = ["Seller", "Agent", "Concierge"];
const stages = [
  "Seller Intake",
  "Agent Matching",
  "Agent Appointed",
  "Sale Preparation",
  "Ready To List",
  "Live On Portals",
  "Under Offer",
  "Settled",
];
const moves = [
  "Start matching",
  "Appoint ",
  "Kick off preparation",
  "Mark ready",
  "Push live",
  "Record offer",
  "Complete settlement",
];
const owners = [2, 0, 1, 1, 2, 1, 2];
(async () => {
  const browser = await require("./gtm/launch.cjs").launch({ channel: "chrome" });
  const p = await browser.newPage({ viewport: { width: 1440, height: 950 } });
  p.setDefaultTimeout(process.env.GTM_LOCAL ? 60000 : live ? 30000 : 8000);
  const btn = (name) =>
    p.getByRole("button", { name, exact: typeof name === "string" });
  const current = async () =>
    (await (await p.request.get(origin + "/api/seller-journey")).json())
      .journey;
  const title = async (i) =>
    p
      .getByRole("heading", { name: stages[i], exact: true })
      .waitFor();
  const links = new Set();
  p.on("pageerror", (e) => console.log("page error", e.message.slice(0, 180)));
  p.on("response", (r) => {
    if (r.status() >= 400)
      console.log("HTTP", r.status(), new URL(r.url()).pathname);
  });
  async function move(label, i) {
    const pending = p.waitForResponse(
      (r) =>
        r.url().endsWith("/api/seller-journey") &&
        r.request().method() === "POST",
    );
    await btn(new RegExp("^" + label)).click();
    const r = await pending;
    const result = await r.json();
    assert.ok(r.ok(), result.message);
    await title(i);
    const j = await current();
    assert.equal(j.currentState, result.journey.currentState);
    assert.equal(j.timeline.length, result.journey.timeline.length);
    console.log(
      label,
      "=>",
      j.currentState,
      j.timeline.length,
      j.appointedAgentId,
    );
  }
  try {
    await p.goto(origin + "/signin");
    await btn("Get me in").click();
    await p.waitForURL(origin + "/sell");
    await btn("Reset journey to Step 1").waitFor();
    let j = await current();
    assert.equal(j.sellerName, "Jordan Lee");
    assert.equal(j.id, "journey-pad-001");
    console.log(
      "initial",
      j.currentState,
      j.timeline.length,
      j.documents.length,
    );
    const initial = await (await p.request.get(origin + "/api/seller-journey")).json();
    assert.equal(initial.isolatedDemo, true);
    assert.equal(initial.persistence, live ? "database" : "memory");
    const observer = await browser.newPage();
    await observer.request.post(origin+"/api/auth/demo",{maxRedirects:0});
    const readOther = async () => (await observer.request.get(origin+"/api/seller-journey")).json();
    const original = await readOther();
    assert.equal(original.isolatedDemo,true);

    for (const role of roles) {
      await btn(role).click();
      await Promise.all([
        p.waitForEvent("load"),
        btn("Reset journey to Step 1").click(),
      ]);
      await title(0);
      console.log(
        role,
        "reset to",
        (await current()).currentState,
        await p.locator("button[aria-pressed=true]").allTextContents(),
      );
      await btn("Seller").click();
      const box = p.getByRole("checkbox").first();
      const save = p.waitForResponse((r) => r.request().method() === "PATCH");
      await box.click();
      const r = await save;
      const data = r.request().postDataJSON();
      assert.ok(r.ok());
      const patch = async (payload) =>
        (
          await p.request.patch(origin + "/api/seller-journey", {
            data: payload,
          })
        ).status();
      assert.equal(await patch({ ...data, actor: "agent" }), 403);
      await p.reload();
      await title(0);
      await btn("Seller").click();
      assert.ok(await box.isChecked());
      await btn("Concierge").click();
      await move("Start matching", 1);
      assert.equal(await patch(data), 409);
    }
    {
      await btn("Reset journey to Step 1").click();
      await title(0);
      j = await current();
    }
    const stageKeys = [
      "intake",
      "agent_matching",
      "agent_appointed",
      "prep_in_progress",
      "ready_for_listing",
      "live_on_portals",
      "under_offer",
      "settled",
    ];
    const start = stageKeys.indexOf(j.currentState);
    assert.ok(start >= 0);
    await title(start);
    await btn("Need help? Chat").click();
    await p.getByPlaceholder("Ask a question...").fill("What happens next?");
    await btn("Send").click();
    await p.getByText(/Live AI answers/).waitFor();
    await btn("Close chat").first().click();
    for (let i = start; i < 8; i++) {
      await title(i);
      for (let role of roles) {
        await btn(role).click();
        await p
          .getByText("Viewing as", { exact: false })
          .filter({ hasText: role })
          .waitFor();
        await p
          .locator("button[aria-pressed=true]")
          .filter({ hasText: role })
          .waitFor();
        if (role === "Concierge")
          assert.equal(
            await p.getByText("For agents:", { exact: true }).count(),
            0,
          );
        if(role==="Seller"){
          await p.getByRole("form",{name:"Seller rating"}).waitFor();
          if(i===0){
            const secret="Please help with our document checklist privately.";
            await p.locator('textarea[name=text]').fill(secret);
            await btn("Send private note").click();
            await p.getByText("✓ Private note sent to Settled").waitFor();
            const admin=await (await p.request.get(origin+"/api/campaigns?view=admin")).json();
            assert(admin.portalNotes.some(row=>row.note.text===secret));
            for(const path of ["/api/seller-journey","/api/seller-journey/feedback?actor=agent","/api/campaigns?view=agent","/api/campaigns?view=owner"]){
               const r=await p.request.get(origin+path);assert(r.ok());assert(!(await r.text()).includes(secret));
            }
          }
          if(i===7){
            const submit=btn("Save rating");
            assert(await p.getByRole("checkbox").first().isDisabled());
            await p.getByRole("radio",{name:"5 stars"}).check();
            assert(await submit.isDisabled());
            await p.locator('textarea[name=comment]').fill("We had all the details we needed for handover.");
            await submit.click();
            await p.getByText(/Rating saved for Settled/).waitFor();
          }
        }
        const checks = p.getByRole("checkbox");
        for (const box of await checks.all()) {
          if (await box.isChecked()) continue;
          await box.scrollIntoViewIfNeeded();
          const saved = p.waitForResponse(
            (r) => r.request().method() === "PATCH",
          );
          await box.click();
          const res = await saved;
          assert.ok(res.ok(), (await res.json()).message);
          await p.waitForFunction(
            () => !document.querySelector("input[type=checkbox]:disabled"),
          );
          assert.ok(await box.isChecked());
        }
        const rec = p.locator("[data-recommended=true]");
        const label = await rec.allTextContents();
        if (
          i < 7 &&
          !(
            label.length === 1 &&
            label[0].startsWith(
              role === roles[owners[i]]
                ? moves[i]
                : "Switch to " + roles[owners[i]],
            )
          )
        )
          assert.fail(`Unexpected recommendation ${i} ${role} ${label}`);
        if (i === 7) await p.getByText("This sale is complete").waitFor();
        await p.setViewportSize({ width: 390, height: 844 });
        const overflow = await p.evaluate(
          () => document.documentElement.scrollWidth - innerWidth,
        );
        assert.ok(overflow <= 0, `Overflow ${i} ${role}`);
        await p.setViewportSize({ width: 1440, height: 950 });
      }
      console.log(
        "checked",
        stages[i],
        await p.locator("[class*=panelMeta]").first().innerText(),
      );
      await p.locator("summary").filter({ hasText: "Open step guide" }).click();
      assert.ok(await p.locator("details[open] li").count());
      const player = p.locator("video[src]");
      const film = "/videos/seller/" + stageKeys[i];
      assert.equal(await player.getAttribute("src"), film + ".mp4");
      assert.equal(await player.getAttribute("poster"), film + ".jpg");
      const captions = player.locator('track[kind="captions"]');
      assert.equal(await captions.getAttribute("src"), film + ".vtt");
      const seconds = await player.evaluate(async (video) => {
        video.textTracks[0].mode = "showing";
        await video.play();
        video.pause();
        return Math.round(video.duration);
      });
      await p.getByText(seconds + " sec", { exact: true }).waitFor();
      await p.waitForFunction(
        () => document.querySelector("video[src]").textTracks[0].cues?.length > 0,
      );
      if (i === 0) {
        for (const name of ["sample.pdf", "replacement.pdf"]) {
          const upload = p.waitForResponse((r) =>
            r.url().endsWith("seller-journey/documents"),
          );
          await p
            .locator("input[type=file]")
            .first()
            .setInputFiles({
              name,
              mimeType: "application/pdf",
              buffer: require("fs").readFileSync(
                "public/guides/help-guide-placeholder.pdf",
              ),
            });
          const response = await upload;
          const uploaded = await response.json();
          assert.ok(response.ok(), uploaded.message);
          assert.equal(uploaded.isolatedDemo,true);
          assert.equal(uploaded.documentStorage,"inline");
          await p.getByRole("link", { name }).waitFor();
        }
        const downloaded = p.waitForEvent("download");
        await p.getByRole("link", { name: "replacement.pdf" }).click();
        assert.equal((await downloaded).suggestedFilename(), "replacement.pdf");
        console.log("Upload, replace, download passed");
      }
      if (i === 3) {
        await p.locator('a[href*="/vendors/"]').first().click();
        await p.getByLabel("Your name").fill("Example Seller");
        await p.getByLabel("Phone or email").fill("example@example.com");
        await btn("Preview draft").click();
        await btn("Edit draft").click();
        await p.getByText("Back to your sale", { exact: false }).click();
        await title(i);
        await p
          .locator("button[aria-pressed=true]")
          .filter({ hasText: "Concierge" })
          .waitFor();
        console.log("vendor draft and role return passed");
      }
      if (i === 4) {
        await btn(/^Create private listing preview/).click();
        const listing = p.getByRole("link", { name: /View created listing/ });
        await listing.waitFor();
        const path = await listing.getAttribute("href");
        const detail = await p.request.get(origin + path);
        assert.equal(detail.status(), 200);
        assert.ok((await detail.text()).includes("Cavendish"));
        assert.equal(path,"/listing/-1");
        assert.equal((await observer.request.get(origin + path)).status(),404);
        console.log("private listing verified", path);
      }
      for (const path of await p
        .locator('a[href*="/vendors/"],a[href*=".pdf"],video[src]')
        .evaluateAll((xs) =>
          xs.map((el) => el.getAttribute("href") || el.getAttribute("src")),
        ))
        links.add(path.split("?")[0]);
      for (const name of [
        /^Full journey map/,
        /^Activity history/,
        /^All tasks by step/,
        /^(Recommended agents|Agent shortlist)/,
      ]) {
        const b = btn(name);
        if (await b.count()) {
          await b.click();
          await b.click();
        }
      }
      {
        await btn(i === 0 ? /View next step/ : /View previous step/).click();
        await btn("Return to current step").waitFor();
        if (i === 1)
          await p.getByRole("link", { name: "replacement.pdf" }).waitFor();
        assert.equal(await p.locator("input[type=file]").count(), 0);
        await btn("Return to current step").click();
        await title(i);
      }
      if (i === 7) break;
      if (i === 1 && start === 0) {
        await move("Re-open intake", 0);
        await move("Start matching", 1);
      }
      if (i === 6 && start === 0) {
        await btn("Agent").click();
        await move("Return to market", 5);
        await move("Record offer", 6);
      }
      const sw = btn(/^Switch to /);
      if (await sw.count()) await sw.click();
      if (i === 1) {
        await btn(/^Appoint /)
          .last()
          .click();
        await btn("Cancel").click();
        await p.locator("[data-recommended=true]").click();
        await move("Confirm ", 2);
      } else await move(moves[i], i + 1);
      await p.reload({ waitUntil: "domcontentloaded" });
      await title(i + 1);
    }
    console.log("resources", links.size);
    await p.reload();
    await title(7);
    await btn("Seller").click();
    await p.getByText("2 of 2 done", { exact: true }).waitFor();
    console.log("settlement tasks persisted");
    for (const href of links) {
      if (!href.startsWith("/")) continue;
      const response = await p.request.get(origin + href);
      assert.equal(response.status(), 200, href);
    }
    assert.deepEqual((await readOther()).journey,original.journey);
    console.log("Second demo session unchanged");
    await btn("Sign out").click();
    await btn("Get me in").waitFor();
    assert.equal(
      (await (await p.request.get(origin + "/api/auth/session")).json()).user,
      null,
    );
    console.log("PASS");
  } catch (e) {
    console.error(e.message.slice(0, 500));
    console.log((await p.locator("main").innerText()).slice(0, 820));
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();
