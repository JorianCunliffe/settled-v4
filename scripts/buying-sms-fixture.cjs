// Load only from the loopback browser test, never imported by the app.
const assert = require("node:assert/strict");
assert.equal(new URL(process.env.DATABASE_URL).hostname, "127.0.0.1");
assert.equal(process.env.TWILIO_ACCOUNT_SID, "fixture");
const original = global.fetch;
global.fetch = async (url, opts) => {
  if (
    String(url).startsWith("https://verify.twilio.com/v2/Services/fixture/")
  ) {
    const input = new URLSearchParams(String(opts.body));
    return Response.json({
      status: input.get("Code") === "123456" ? "approved" : "pending",
    });
  }
  return original(url, opts);
};
