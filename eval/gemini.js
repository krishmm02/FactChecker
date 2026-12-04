// Does the Gemini debate judge help? The live site blends it 50/50 with the local evidence score; this measures
// local alone, Gemini alone and the blend on saved runs (no crawling). Needs GEMINI_API_KEY. Answers are saved
// to eval/gemini-<dir>.json so a rerun only asks for the missing ones (the free tier allows ~5 requests a minute).
//   GEMINI_API_KEY=... node eval/gemini.js results-test-both
// Note: Gemini also knows many of these facts itself, so this measures the judge as deployed, not only how well
// it reads the arguments.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { toStatement } from "../src/claim.js";
import { judgeUnit, checkDetails, ratingApplies, ratingValue } from "../src/verdict.js";
import { debate } from "../src/debate.js";
import { judgeDebateWithGemini } from "../src/llm.js";

const dirName = process.argv[2] || "results-test-both";
const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.join(here, dirName);
const cacheFile = path.join(here, `gemini-${dirName}.json`);
const saved = fs.existsSync(cacheFile) ? JSON.parse(fs.readFileSync(cacheFile, "utf8")) : {};
const gap = +process.env.GEMINI_GAP_MS || 13000;
const verdictOf = (t) => (t >= 62 ? true : t <= 38 ? false : null);

const rows = [];
for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort()) {
  const run = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
  const st = toStatement(run.claim);
  const units = run.units.map((u) => {
    if (u.fcLink) u = { ...u, fcValue: ratingValue(u.rating), fcDirection: ratingApplies(ratingValue(u.rating), u.fcLink) };
    return u.allSents ? { ...u, ...judgeUnit(checkDetails(u.allSents, st, u.date)) } : u;
  });
  const d = await debate(units);
  let j = saved[run.id];
  if (!j && d.arguments.true.length + d.arguments.false.length) {
    try {
      j = await judgeDebateWithGemini(st, d.arguments);
      saved[run.id] = j;
      fs.writeFileSync(cacheFile, JSON.stringify(saved, null, 1));
    } catch (e) {
      console.log(`${run.id}: ${e.message.slice(0, 120)}`);
    }
    await new Promise((r) => setTimeout(r, gap));
  }
  // same blend as src/pipeline.js
  const jt = !j ? null : j.side === "true" ? 50 + 50 * j.confidence : j.side === "false" ? 50 - 50 * j.confidence : 50;
  const blend = jt == null ? d.truth_score : Math.round((d.truth_score + jt) / 2);
  const localPred = d.verdict === "UNVERIFIED" ? null : verdictOf(d.truth_score);
  const blendPred = d.verdict === "UNVERIFIED" && j?.side === "undecided" ? null : verdictOf(blend);
  rows.push({ id: run.id, label: run.label, local: localPred, gemini: jt == null ? null : verdictOf(jt), blend: blendPred, asked: Boolean(j) });
  process.stdout.write(j ? "+" : ".");
}
const report = (k) => {
  const decided = rows.filter((r) => r[k] !== null), right = decided.filter((r) => r[k] === r.label).length;
  const wrong = decided.length - right;
  return `${k.padEnd(7)} accuracy ${((100 * right) / rows.length).toFixed(1)}%  committed ${decided.length}  wrong-way ${wrong}  (${decided.length ? ((100 * right) / decided.length).toFixed(1) : "-"}% when committed)`;
};
console.log(`\n${dirName}: ${rows.length} claims, Gemini answered ${rows.filter((r) => r.asked).length}`);
for (const k of ["local", "gemini", "blend"]) console.log("  " + report(k));
process.exit(0);
