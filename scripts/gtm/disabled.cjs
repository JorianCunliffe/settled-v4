const assert = require("node:assert/strict");
(async () => {
  const off = await fetch("http://127.0.0.1:3187/api/ops/v1/health");
  assert.equal(off.status, 503);
  assert.equal((await off.json()).code, "operations_disabled");
  for (const [path, method] of [
    ["me", "GET"],
    ["orders", "POST"],
    ["public", "GET"],
    ["claims", "POST"],
  ]) {
    const r = await fetch("http://127.0.0.1:3187/api/buying/" + path, {
      method,
      headers: { "Content-Type": "application/json" },
      body: method === "POST" ? "{}" : undefined,
    });
    assert.equal(r.status, 503);
    assert.match(r.headers.get("cache-control"), /no-store/);
    assert.equal((await r.json()).code, "membership_unavailable");
    console.log(method, path, 503);
  }
})();
