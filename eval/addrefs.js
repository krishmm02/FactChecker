// Adds reference evidence (Wikidata facts and/or Wikipedia articles) to saved benchmark runs, without re-crawling
// the news: fetches the reference pages now, picks and judges sentences exactly as the pipeline does, and writes
// copies with the extra units to eval/results-<tag>/. Then compare with metrics.js.
//   node eval/addrefs.js <wikidata|wikipedia|both> <tag> [source-results-dir, default results-test]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildPlan } from "../src/claim.js";
import { buildSources } from "../src/sources.js";
import { relevance, tokenize } from "../src/semantic.js";
import { nliClaim } from "../src/nli.js";
import { sentences } from "../src/util.js";

const [which, tag, srcDir = "results-test"] = process.argv.slice(2);
const ids = which === "both" ? ["wiki", "wikidata"] : [which === "wikipedia" ? "wiki" : "wikidata"];
const dir = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(dir, srcDir), out = path.join(dir, `results-${tag}`);
fs.mkdirSync(out, { recursive: true });
let added = 0, empty = 0;
for (const f of fs.readdirSync(src).filter((f) => f.endsWith(".json"))) {
  const run = JSON.parse(fs.readFileSync(path.join(src, f), "utf8"));
  const plan = await buildPlan(run.claim);
  run.units = run.units.filter((u) => !["Wikipedia", "Wikidata"].includes(u.outlet)); // replace, never double up
  const jobs = buildSources(plan, "US", 0).filter((j) => ids.includes(j.id));
  const items = (await Promise.all(jobs.map((j) => j.run({ log() {} }).catch(() => [])))).flat();
  const rel = await relevance(plan.claim, items.map((i) => `${i.title}. ${i.snippet || ""}`), plan.queries);
  const claimToks = new Set(tokenize(plan.claim + " " + plan.queries.join(" ")));
  let n = 0;
  for (const [k, it] of items.entries()) {
    if (rel[k] < 0.3) continue;
    const ss = [it.title, ...sentences(it.body || it.snippet).filter((s) => tokenize(s).some((t) => claimToks.has(t))).slice(0, 80)];
    const sims = await relevance(plan.claim, ss, plan.queries);
    const picked = ss.map((text, i) => ({ text, sim: sims[i] })).filter((s) => s.sim >= 0.33).sort((a, b) => b.sim - a.sim).slice(0, 7);
    if (!picked.length) continue;
    const scores = await nliClaim(picked.map((s) => s.text), plan.claim);
    picked.forEach((s, i) => Object.assign(s, scores[i]));
    run.units.push({ kind: "reference", read: true, credibility: "high", outlet: it.outlet, title: it.title, url: it.url, date: "", allSents: picked });
    n++;
  }
  n ? (added += n) : empty++;
  fs.writeFileSync(path.join(out, f), JSON.stringify(run));
  process.stdout.write(n ? "+" : ".");
}
console.log(`\n${added} reference sources added; ${empty} claims got none`);
process.exit(0);
