const fs = require("node:fs"),
  assert = require("node:assert/strict");
const dir = process.env.GTM_LOCAL;
const read = (p) => fs.readFileSync(dir + "/" + p, "utf8");
const status = read("status").trim().split("\n");
const cases = fs
  .readFileSync(__dirname + "/cases.txt", "utf8")
  .trim()
  .split("\n")
  .map((line) => {
    const [id, key, title, tickets, marker] = line.split("|");
    const evidence = key === "-" ? "Pilot checklist" : "logs/" + key + ".log";
    const outcome =
      key === "-"
        ? "BLOCKED"
        : status.includes("FAIL " + key)
          ? "FAIL"
          : !status.includes("PASS " + key)
            ? "BLOCKED"
            : marker && !read(evidence).includes(marker)
              ? "FAIL"
              : "PASS";
    return {
      id: "GTM-" + id,
      title,
      tickets,
      outcome,
      evidence,
      marker: marker || "",
    };
  });
assert.equal(new Set(cases.map((x) => x.id)).size, cases.length);
assert.equal(new Set(cases.flatMap((c) => c.tickets.split(" "))).size, 32);
const result = { sha: read("commit").trim(), cases };
fs.writeFileSync(dir + "/results.json", JSON.stringify(result, null, 2));
const fields = ["id", "title", "tickets", "outcome", "evidence", "marker"];
fs.writeFileSync(
  dir + "/results.csv",
  [fields, ...cases.map((c) => fields.map((f) => c[f]))]
    .map((line) =>
      line.map((s) => '"' + s.replaceAll('"', '""') + '"').join(","),
    )
    .join("\n") + "\n",
);
console.log(dir + "/results.csv");
for (const s of ["PASS", "FAIL", "BLOCKED"])
  console.log(s, cases.filter((c) => c.outcome === s).length);
if (
  cases.some((c) => c.evidence !== "Pilot checklist" && c.outcome !== "PASS") ||
  status.some((s) => s.startsWith("FAIL"))
)
  process.exitCode = 1;
