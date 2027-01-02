import { chromium, type Browser } from "playwright-core";
import { createSessionToken, sessionCookieName } from "../../src/lib/session";
import { hash } from "../../src/lib/buying/core";
import assert from "node:assert/strict";
import jsQR from "jsqr";
import { PNG } from "pngjs";
const root = "http://127.0.0.1:3429";
const log = process.env.GTM_LOCAL + "/logs/";
async function page(browser: Browser, user?: any) {
  const p = await browser.newPage({
    viewport: { width: 375, height: 840 },
    timezoneId: "Australia/Brisbane",
  });
  p.setDefaultTimeout(45000);
  await p.route("**/*", (r) =>
    new URL(r.request().url()).origin === root ? r.continue() : r.abort(),
  );
  if (user)
    await p
      .context()
      .addCookies([
        {
          name: sessionCookieName,
          value: await createSessionToken(user),
          url: root,
          httpOnly: true,
        },
      ]);
  return p;
}
export async function channels(people: any[], staff: any, rows: any) {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN,
    args: JSON.parse(process.env.CHROME_ARGS!),
  });
  try {
    const operator = await page(browser, people[0]);
    await operator.goto(root + "/admin/buying");
    await operator.getByLabel("Host ID").fill("north");
    await operator.getByLabel("Group ID").fill("clean");
    await operator.getByRole("button", { name: "Load group" }).click();
    await operator.getByText(/Outdoor service · 4870/).waitFor();
    await operator.locator('input[name="channel"]').fill("card");
    const until = new Date(Date.now() + 3 * 86400000).toISOString();
    await operator.locator('input[name="until"]').fill(until.slice(0, 16));
    await operator.getByRole("button", { name: "Issue link" }).click();
    const img = operator.getByRole("img", { name: "Invitation QR" });
    await img.waitFor();
    const png = PNG.sync.read(
      Buffer.from((await img.getAttribute("src"))!.split(",")[1], "base64"),
    );
    const decoded = jsQR(
      new Uint8ClampedArray(png.data),
      png.width,
      png.height,
    );
    assert.ok(decoded);
    assert.equal(decoded.data, await operator.getByRole("status").innerText());
    assert.ok(decoded.data.startsWith(root + "/join/"));
    await operator.screenshot({ path: log + "operator.png", fullPage: true });
    console.log("UI01 operator issued decodable QR");
    const visitor = await page(browser);
    const links = [["card", decoded.data]];
    for (const channel of ["digital", "email", "portal", "shortlink"]) {
      const code = "synthetic-gtm-channel-" + channel;
      await staff("placements", {
        host: "north",
        pool: "clean",
        code,
        channel,
        until,
      });
      links.push([channel, root + "/join/" + code]);
    }
    for (const [channel, url] of links) {
      await visitor.goto(url);
      const field = visitor.getByLabel("Check my area");
      await field.fill("4000");
      await visitor
        .getByRole("link", { name: "Request a local alert" })
        .waitFor();
      assert.equal(await visitor.getByText("Verify my number").count(), 0);
      await field.fill("4870");
      await visitor.getByText("Verify my number").waitFor();
      await visitor.reload();
      await field.fill("4870");
      await field.focus();
      await visitor.keyboard.press("Tab");
      assert.equal(
        await visitor.locator(":focus").innerText(),
        "Verify my number",
      );
      const code = await visitor.evaluate(() =>
        sessionStorage.getItem("placement"),
      );
      assert.equal(code, url.split("/").pop());
      const found = await rows(
        "select p.channel,p.trial,p.claimant,count(e.id)::int visits from buying.placements p join buying.events e on e.placement=p.id and e.kind='visit' where digest=$1 group by p.id",
        hash(code!),
      );
      assert.deepEqual(found, [
        { channel, trial: null, claimant: null, visits: 1 },
      ]);
      if (channel === "card")
        await visitor.screenshot({ path: log + "card.png", fullPage: true });
      console.log("UI02", channel, "retained; no trial claim");
    }
    const organic = await page(browser, people[24]);
    await organic.goto(root + "/members");
    await organic
      .getByRole("heading", { name: "What do you need next?" })
      .waitFor();
    assert.equal(await organic.getByText("View group").count(), 0);
    assert.equal(await organic.getByText(/Receipt and support/).count(), 0);
    assert.equal(
      await organic.getByLabel("Property contact").isChecked(),
      false,
    );
    assert.equal(await organic.getByLabel("Future deals").isChecked(), false);
    await organic.goto(root + "/admin/buying");
    assert.notEqual(new URL(organic.url()).pathname, "/admin/buying");
    console.log(
      "UI03 unaffiliated account, optional choices off, operations denied",
    );
    const seller = await page(browser, people[3]);
    await seller.goto(root + "/members/compare");
    await seller
      .getByRole("heading", { name: "Compare two agent quotes" })
      .waitFor();
    for (const side of ["A", "B"]) {
      const data = {
        price: 1000000,
        rate: side === "A" ? 1.8 : 2,
        marketing: side === "A" ? 3000 : 0,
        other: 0,
        withdrawal: 100,
        inclusions: "Same service",
      };
      for (const [field, value] of Object.entries(data))
        await seller
          .locator('input[name="' + side + field + '"]')
          .fill(String(value));
    }
    await seller
      .getByRole("button", { name: "Save privately and compare" })
      .click();
    await seller.getByText(/Difference.*1,000.00/).waitFor();
    await seller
      .getByRole("button", { name: /Revise/ })
      .first()
      .click();
    await seller.locator('input[name="Bprice"]').fill("980000");
    await seller.locator('input[name="Brate"]').fill("1");
    await seller
      .getByRole("button", { name: "Save privately and compare" })
      .click();
    await seller.getByText(/970,200.00/).waitFor();
    assert.equal(
      (await rows("select count(*)::int n from buying.authorities"))[0].n,
      0,
    );
    await seller.screenshot({ path: log + "comparison.png", fullPage: true });
    console.log("UI04 revised private comparison without authority");
  } finally {
    await browser.close();
  }
}
