// Runs every claim in eval/claims.json through the real pipeline and saves the raw judgements.
// Resumable: claims that already have a result file are skipped (pass --fresh to redo all).
//   node eval/run.js [--claims test-claims.json] [--only t01,f03] [--fresh] [--days 3650] [--region US]
// A claim may carry its own "region" (e.g. "IN"), which overrides --region.
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runCheck } from "../src/pipeline.js";

const dir = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(dir, process.argv.includes("--out") ? process.argv[process.argv.indexOf("--out") + 1] : "results-final");
fs.mkdirSync(outDir, { recursive: true });

const arg = (k, d) => {
  const i = process.argv.indexOf(k);
  return i > -1 ? process.argv[i + 1] : d;
};
const fresh = process.argv.includes("--fresh");
const only = arg("--only")?.split(",");
const days = +arg("--days", 3650);
const region = arg("--region", "US");

const claims = JSON.parse(fs.readFileSync(path.join(dir, arg("--claims", "claims.json")), "utf8")).filter((c) => !only || only.includes(c.id));

for (const c of claims) {
  const file = path.join(outDir, `${c.id}.json`);
  if (!fresh && fs.existsSync(file)) continue;
  console.log(`\n=== ${c.id} (${c.label ? "TRUE" : "FALSE"}) ${c.claim}`);
  const t0 = Date.now();
  let result = null, error = null;
  try {
    await runCheck(c.claim, c.region || region, days, (ev) => {
      if (ev.type === "result") result = ev.result;
      if (ev.type === "error") error = ev.message;
    }, { includeUnits: true, noCache: true }); // measure the method, not the cache
  } catch (e) {
    error = e.message;
  }
  if (!result) {
    console.log(`   ERROR: ${error}`);
    continue;
  }
  const { units, plan, verdict, truth_score, confidence, counts } = result;
  fs.writeFileSync(file, JSON.stringify({ ...c, ms: Date.now() - t0, verdict, truth_score, confidence, counts, statement: plan.claim, units }, null, 1));
  console.log(`   → ${verdict} (${truth_score}, conf ${confidence}) in ${((Date.now() - t0) / 1000).toFixed(0)}s, ${units.length} units`);
}
process.exit(0);
