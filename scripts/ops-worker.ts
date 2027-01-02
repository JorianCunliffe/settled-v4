// Local one-shot worker. No command strings, child processes or provider imports.
import { Pool } from "pg";
import {
  enabled,
  environment,
  authorise,
  permit,
} from "../src/lib/operations/security";
import { runSuite } from "../src/lib/operations/fixtures";
export async function drainOne() {
  if (
    !enabled() ||
    process.env.OPS_MODE !== "synthetic" ||
    process.env.OPS_COMMANDS !== "true"
  )
    throw Error("isolation_required");
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const db = await pool.connect();
  try {
    await db.query("begin");
    await environment(db);
    const {
      rows: [job],
    } =
      await db.query(`select j.id,j.suite,k.digest,j.created>now()-interval '10 minutes' as fresh from ops.jobs j join ops.keys k on j.credential=k.id
 where j.state='queued' order by j.created limit 1 for update of j skip locked`);
    if (!job) {
      await db.query("commit");
      return "idle";
    }
    let state = "expired",
      result = null;
    if (job.fresh) {
      try {
        const k = await authorise(db, job.digest);
        permit(k, "enqueue");
        if (k.kind === "lab" && ["fees", "contracts"].includes(job.suite)) {
          state = "failed";
          result = runSuite(job.suite);
          state = "passed";
        }
      } catch {
        result = null;
      }
    }
    await db.query("update ops.jobs set state=$2,result=$3 where id=$1", [
      job.id,
      state,
      result,
    ]);
    await db.query("commit");
    return state;
  } catch (e) {
    await db.query("rollback");
    throw e;
  } finally {
    db.release();
    await pool.end();
  }
}
if (process.argv[1]?.endsWith("/ops-worker.ts"))
  drainOne()
    .then(console.log)
    .catch(() => {
      console.error("Worker unavailable");
      process.exitCode = 1;
    });
