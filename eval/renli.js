// Re-judges the saved sentences with a different NLI model (no re-crawling) and writes eval/results-<tag>/.
//   node eval/renli.js <hf-model-id> <tag> [source-results-dir, default results-baseline]   -> eval/results-<tag>/
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { nliClaim, claimLinks } from "../src/nli.js";
import { toStatement } from "../src/claim.js";
import { ratingValue, ratingApplies } from "../src/verdict.js";

const [modelId, tag, srcDir = "results-baseline"] = process.argv.slice(2);
const dir = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(dir, srcDir), out = path.join(dir, `results-${tag}`);
fs.mkdirSync(out, { recursive: true });
const t0 = Date.now();
let n = 0;
for (const f of fs.readdirSync(src).filter((f) => f.endsWith(".json"))) {
  const run = JSON.parse(fs.readFileSync(path.join(src, f), "utf8"));
  const sents = run.units.flatMap((u) => u.allSents || []);
  run.statement = toStatement(run.claim);
  const scores = await nliClaim(sents.map((s) => s.text), run.statement, null, modelId);
  sents.forEach((s, i) => Object.assign(s, scores[i]));
  n += sents.length;
  const fcs = run.units.filter((u) => u.rating && u.claimText && u.fcSim != null);
  const links = await claimLinks(run.statement, fcs.map((u) => u.claimText), modelId);
  fcs.forEach((u, i) => {
    u.fcLink = links[i];
    u.fcValue = ratingValue(u.rating);
    u.fcDirection = ratingApplies(u.fcValue, links[i]);
  });
  fs.writeFileSync(path.join(out, f), JSON.stringify(run));
  process.stdout.write(".");
}
console.log(`\n${n} sentences re-judged with ${modelId} in ${((Date.now() - t0) / 1000).toFixed(0)}s (${((Date.now() - t0) / n).toFixed(1)} ms/sentence)`);
process.exit(0);
