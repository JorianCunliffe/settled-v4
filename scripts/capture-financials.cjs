const fs = require("node:fs");
const assert = require("node:assert/strict");

// Capture the actual hit regions and rendered statements for the offline walkthrough.
module.exports = async function capture(page, stem) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  });
  const triggers = page.locator("button[data-finance]:visible");
  const regions = await triggers.evaluateAll((buttons) =>
    buttons.map((b) => {
      const { x, y, width, height } = b.getBoundingClientRect();
      return {
        label: b.innerText.trim(),
        metric: b.dataset.finance,
        x: x + window.scrollX,
        y: y + window.scrollY,
        width,
        height,
      };
    }),
  );
  for (const [i, item] of regions.entries()) {
    await triggers.nth(i).click();
    const modal = page.getByRole("dialog");
    await modal.waitFor({ timeout: 3500 });
    assert(
      await modal.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      "Modal overflow " + item.label,
    );
    item.html = await modal
      .locator("[data-ledger]")
      .evaluate((el) => el.outerHTML);
    assert(item.html.includes("settlement"));
    await modal.getByRole("button", { name: "Close ×" }).click();
    await modal.waitFor({ state: "detached" });
  }
  if (regions.length)
    fs.writeFileSync(stem + ".finance.json", JSON.stringify(regions));
  await page.evaluate(() => {
    document.activeElement.blur();
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  });
  await page.mouse.move(0, 0);
  await page.screenshot({
    path: stem + ".png",
    fullPage: true,
    animations: "disabled",
  });
};
