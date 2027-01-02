import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
const root = "http://127.0.0.1:3429";
export async function journey(
  codes: Record<string, string>,
  proofs: string[],
  staff: (p: string, b: any) => Promise<any>,
  people: any[],
  rows?: (...args: any[]) => Promise<any>,
) {
  const next = spawn(
    process.execPath,
    [
      "-r",
      "./scripts/buying-sms-fixture.cjs",
      "node_modules/next/dist/bin/next",
      "start",
      "-H",
      "127.0.0.1",
      "-p",
      "3429",
    ],
    {
      stdio: "inherit",
      env: {
        ...process.env,
        BUYING_IDENTITY: "true",
        TWILIO_ACCOUNT_SID: "fixture",
        TWILIO_VERIFY_SERVICE_SID: "fixture",
        TWILIO_AUTH_TOKEN: "fixture",
        DEMO_MODE: "false",
      },
    },
  );
  try {
    for (let i = 0; i < 60; i++) {
      if (await fetch(root + "/api/auth/session").catch(() => null)) break;
      await new Promise((r) => setTimeout(r, 400));
    }
    if (process.env.GTM_LOCAL) {
      const { channels } = await import("./gtm/ui");
      await channels(people, staff, rows);
    }
    for (const [n, role] of ["renter", "seller", "multi"].entries()) {
      const browser = await chromium.launch({
        executablePath: process.env.CHROME_BIN,
        args: JSON.parse(process.env.CHROME_ARGS || "[]"),
      });
      const p = await browser.newPage({
        viewport: { width: n === 1 ? 1200 : 365, height: 820 },
      });
      p.setDefaultTimeout(45000);
      p.on("pageerror", (e) => console.error(e.message.slice(0, 100)));
      p.on("response", (r) => {
        if (!r.ok() && r.url().includes("/api/"))
          console.log(
            "HTTP",
            r.status(),
            r.url().split("/").slice(3, 6).join("/"),
          );
      });
      await p.route("**/*", (r) =>
        r.request().url().startsWith(root) ? r.continue() : r.abort(),
      );
      const btn = (name: string) =>
        p.getByRole("button", { name, exact: true });
      try {
        await p.goto(root + "/join/" + codes.north);
        await p.getByLabel("Check my area").fill("4870");
        await p.reload();
        await p.getByLabel("Check my area").fill("4870");
        await p.getByText("Verify my number").click();
        await p.getByLabel("Mobile number").fill(people[[23, 25, 1][n]].phone);
        const [challenge] = await Promise.all([
          p.waitForResponse(root + "/api/auth/phone/start"),
          btn("Text me a code").click(),
        ]);
        assert.equal(challenge.status(), 200);
        await p.getByLabel("Verification code").fill("123456");
        await btn("Verify & sign in").click();
        await p.getByLabel("Membership code").fill(proofs[n]);
        await btn("Confirm membership").click();
        await p.waitForURL(root + "/buy/clean");
        await p.getByText("Available times").waitFor();
        if (n === 2)
          assert.equal(
            await p
              .getByLabel("Sponsoring organisation")
              .locator("option")
              .count(),
            2,
          );
        if (n === 0) {
          await p.getByText("Register interest", { exact: true }).click();
          await p.getByLabel("Preferred dates").fill("weekdays");
          await btn("Save interest").click();
          await p.getByText("Interest saved.").waitFor();
        }
        const book = async () => {
          await p
            .getByRole("checkbox", { name: /I agree/ })
            .first()
            .check();
          const button = btn("Confirm $110.00 booking").first();
          await button.focus();
          if (n === 2) await button.dblclick();
          else await p.keyboard.press("Enter");
          await p.waitForURL(/\/orders\//);
          await btn("Print receipt").waitFor();
          const order = p.url().split("/").pop();
          await p.reload();
          await btn("Print receipt").waitFor();
          await p.addStyleTag({ content: "html{font-size:125% !important}" });
          assert.ok(
            await p.evaluate(
              () =>
                document.documentElement.scrollWidth <= window.innerWidth + 2,
            ),
          );
          return order;
        };
        const order = await book();
        if (process.env.GTM_LOCAL && n === 0) {
          const path = process.env.GTM_LOCAL + "/logs/receipt";
          await p.screenshot({ path: path + ".png", fullPage: true });
          await p.emulateMedia({ media: "print" });
          assert.match(await p.locator("body").innerText(), /110.00/);
          const print = await p.pdf({ path: path + ".pdf" });
          assert.equal(print.subarray(0, 5).toString(), "%PDF-");
          await p.emulateMedia({ media: "screen" });
          console.log("UI05 printable agreed price");
        }
        if (n === 2) {
          await p.goBack();
          await p.waitForURL(root + "/buy/clean");
          await p.goForward();
          await btn("Print receipt").waitFor();
          const mine = await p.request
            .get(root + "/api/buying/me")
            .then((r) => r.json());
          assert.equal(
            mine.orders.filter((x: any) => x.slot.startsWith("next-")).length,
            1,
          );
        }
        await p.getByLabel("Tell us what happened").fill("Test receipt");
        await btn("Open case").click();
        await p.getByText(/Support reference/).waitFor();
        if (n === 0) {
          for (const kind of ["completion", "payment", "refund"]) {
            const event = randomUUID();
            await staff("orders/" + order + "/events", {
              event,
              kind,
              proof: event,
              occurred: new Date().toISOString(),
              units: 1,
              amount: 11000,
            });
            await p.reload();
            await btn("Print receipt").waitFor();
            if (kind === "payment")
              await p.getByText(/Verified saving.*25.00/).waitFor();
          }
          await p.getByText(/Refund adjustment/).waitFor();
          const noSale = await p.request
            .get(root + "/api/campaigns?view=seller")
            .then((r) => r.json());
          assert.equal(noSale.sales.length, 0);
          const member = await p.request
            .get(root + "/api/buying/me")
            .then((r) => r.json());
          assert.equal(member.savings, 0);
          await p.goto(root + "/buy/clean");
          assert.notEqual(await book(), order);
        }
        if (n === 1) {
          await p.getByText("Property dashboard").click();
          await p.waitForURL(/dashboard/);
          await p
            .getByText(/Synthetic Place/)
            .first()
            .waitFor();
          const portfolio = await p.request
            .get(root + "/api/campaigns?view=seller")
            .then((r) => r.json());
          assert.equal(portfolio.sales.length, 1);
          assert.equal(portfolio.relay, false);
          assert.equal(portfolio.sales[0].bridge.photo.step, "choice");
          await p
            .getByText("25 Synthetic Place", { exact: true })
            .first()
            .click();
          await btn("Email").click();
          await btn("Reply to options").waitFor();
          await p
            .getByText(/Northlight Studio/)
            .first()
            .waitFor();
          console.log(
            "Migrated seller, authorised photographer choices, forwarding off",
            portfolio.sales[0].id,
          );
          assert.equal(
            portfolio.sales[0].journey.propertyAddress,
            "25 Synthetic Place",
          );
          assert.ok(
            (
              await p.request
                .get(root + "/api/auth/session")
                .then((r) => r.json())
            ).user.id === people[25].id,
          );
        }
        console.log("BROWSER PASS", role, order);
      } catch (e) {
        console.log((await p.locator("body").innerText()).slice(0, 750));
        throw e;
      } finally {
        await browser.close();
      }
    }
  } finally {
    next.kill();
  }
}
