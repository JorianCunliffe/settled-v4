const { chromium } = require("playwright-core");
exports.launch = async function (options = {}) {
  if (!process.env.GTM_LOCAL) return chromium.launch(options);
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN,
    args: JSON.parse(process.env.CHROME_ARGS),
  });
  const newPage = browser.newPage.bind(browser);
  browser.newPage = async (opts) => {
    const p = await newPage(opts);
    await p.route("**/*", (r) =>
      new URL(r.request().url()).origin === "http://127.0.0.1:3187"
        ? r.continue()
        : r.abort(),
    );
    p.setDefaultTimeout(60000);
    return p;
  };
  return browser;
};
