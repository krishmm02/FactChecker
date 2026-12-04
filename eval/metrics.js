// Scores the saved results: verdict accuracy/F1, article-stance accuracy/F1, and per-outlet agreement.
// Re-runs judgeUnit + scoreVerdict from the saved sentence scores, so changes to src/verdict.js
// can be measured without crawling again.   node eval/metrics.js [--json]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { toStatement } from "../src/claim.js";
import { judgeUnit, checkDetails, scoreVerdict, ratingApplies, ratingValue, TUNE } from "../src/verdict.js";
import { debate, DEBATE } from "../src/debate.js";
if (process.env.TUNE) Object.assign(TUNE, JSON.parse(process.env.TUNE));
if (process.env.DEBATE) Object.assign(DEBATE, JSON.parse(process.env.DEBATE));
// --debate: score with the argument-level method (src/debate.js) instead of the source-sum (scoreVerdict)
const useDebate = process.argv.includes("--debate");
const vecCache = new Map();

const dir = path.dirname(fileURLToPath(import.meta.url));
const di = process.argv.indexOf("--dir");
const resDir = path.join(dir, di > -1 ? process.argv[di + 1] : "results-final");
const runs = fs.readdirSync(resDir).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(fs.readFileSync(path.join(resDir, f), "utf8")));
if (!runs.length) throw new Error("No results yet - run `node eval/run.js` first.");

const pct = (x) => (isNaN(x) ? "  n/a" : `${(100 * x).toFixed(1)}%`.padStart(6));
const f1 = (p, r) => (p + r ? (2 * p * r) / (p + r) : 0);

/** Binary metrics where the model may abstain. Abstentions count as misses (hurt recall), not as false alarms. */
function binary(rows) {
  // rows: [{ label: bool, pred: true|false|null }]
  const out = {};
  for (const cls of [true, false]) {
    const tp = rows.filter((r) => r.pred === cls && r.label === cls).length;
    const fp = rows.filter((r) => r.pred === cls && r.label !== cls).length;
    const fn = rows.filter((r) => r.label === cls && r.pred !== cls).length;
    const p = tp / (tp + fp), r = tp / (tp + fn);
    out[cls ? "TRUE" : "FALSE"] = { precision: p, recall: r, f1: f1(p || 0, r || 0), support: tp + fn };
  }
  const decided = rows.filter((r) => r.pred !== null);
  const correct = decided.filter((r) => r.pred === r.label).length;
  return {
    n: rows.length,
    coverage: decided.length / rows.length,
    accuracy: correct / rows.length, // abstain = wrong
    selectiveAccuracy: correct / decided.length, // accuracy when it does commit
    macroF1: (out.TRUE.f1 + out.FALSE.f1) / 2,
    perClass: out,
  };
}

/** Area under ROC: probability a random true claim scores higher than a random false one. */
function auc(rows) {
  const pos = rows.filter((r) => r.label).map((r) => r.score), neg = rows.filter((r) => !r.label).map((r) => r.score);
  let s = 0;
  for (const p of pos) for (const n of neg) s += p > n ? 1 : p === n ? 0.5 : 0;
  return s / (pos.length * neg.length);
}

// ---- re-score every run from its saved sentence scores ----
const claimRows = [], unitRows = [], outlets = {}, tiers = {};
const errors = [];
for (const run of runs) {
  const units = run.units.map((u) => {
    if (u.fcLink) u = { ...u, fcValue: ratingValue(u.rating), fcDirection: ratingApplies(ratingValue(u.rating), u.fcLink) };
    return u.allSents ? { ...u, ...judgeUnit(checkDetails(u.allSents, toStatement(run.claim), u.date)) } : u;
  });
  const v = useDebate ? await debate(units, { vecCache }) : scoreVerdict(units);
  const pred = v.verdict === "TRUE" || v.verdict === "MOSTLY_TRUE" ? true : v.verdict === "FALSE" || v.verdict === "MOSTLY_FALSE" ? false : null;
  claimRows.push({ id: run.id, claim: run.claim, label: run.label, pred, score: v.truth_score, verdict: v.verdict, conf: v.confidence });

  for (const u of units) {
    if (u.kind === "forum" || u.kind === "social") continue;
    let stance;
    if (u.fcDirection && u.fcValue) stance = u.fcValue * u.fcDirection > 0;
    else stance = u.stance === "supports" ? true : u.stance === "refutes" ? false : null;
    unitRows.push({ label: run.label, pred: stance, kind: u.kind, read: u.read });
    if (stance === null) continue;
    const ok = stance === run.label;
    const o = (outlets[u.outlet] ||= { right: 0, wrong: 0, cred: u.credibility });
    ok ? o.right++ : o.wrong++;
    const t = (tiers[u.kind === "factcheck" ? "fact-checker" : u.credibility] ||= { right: 0, wrong: 0 });
    ok ? t.right++ : t.wrong++;
    if (!ok) errors.push({ id: run.id, outlet: u.outlet, cred: u.credibility, said: stance ? "supports" : "refutes", truth: run.label, quote: u.quote, url: u.url });
  }
}

const verdictM = binary(claimRows);
const verdictAuc = auc(claimRows);
const stanceM = binary(unitRows);
const readM = binary(unitRows.filter((r) => r.read));

if (process.argv.includes("--json")) {
  console.log(JSON.stringify({ verdict: { ...verdictM, auc: verdictAuc }, stance: stanceM, stanceRead: readM, claims: claimRows, outlets, tiers }, null, 1));
  process.exit(0);
}

const show = (title, m) => {
  console.log(`\n## ${title}  (n=${m.n})`);
  console.log(`  coverage (committed to true/false)  ${pct(m.coverage)}`);
  console.log(`  accuracy (abstain counts as wrong)  ${pct(m.accuracy)}`);
  console.log(`  accuracy when committed             ${pct(m.selectiveAccuracy)}`);
  console.log(`  macro F1                            ${pct(m.macroF1)}`);
  console.log(`  class    precision  recall     F1   support`);
  for (const [k, c] of Object.entries(m.perClass)) console.log(`  ${k.padEnd(6)}   ${pct(c.precision)}   ${pct(c.recall)}  ${pct(c.f1)}   ${c.support}`);
};

console.log(`TruthRadar evaluation: ${runs.length} labelled claims`);
show("Claim verdicts", verdictM);
console.log(`  ROC AUC of truth score              ${pct(verdictAuc)}`);
const cm = { tt: 0, tf: 0, tu: 0, ft: 0, ff: 0, fu: 0 };
for (const r of claimRows) cm[(r.label ? "t" : "f") + (r.pred === true ? "t" : r.pred === false ? "f" : "u")]++;
console.log(`  confusion       → TRUE  FALSE  undecided`);
console.log(`  actually TRUE    ${String(cm.tt).padStart(4)}  ${String(cm.tf).padStart(5)}  ${String(cm.tu).padStart(9)}`);
console.log(`  actually FALSE   ${String(cm.ft).padStart(4)}  ${String(cm.ff).padStart(5)}  ${String(cm.fu).padStart(9)}`);

show("Source stances (each article / fact-check vs. ground truth)", stanceM);
show("Source stances, full-text articles only", readM);

console.log(`\n## Agreement with ground truth by credibility tier`);
for (const [k, t] of Object.entries(tiers)) console.log(`  ${k.padEnd(13)} ${pct(t.right / (t.right + t.wrong))}  (${t.right}/${t.right + t.wrong})`);

console.log(`\n## Outlets that most often pointed the wrong way (≥2 decided stances)`);
Object.entries(outlets)
  .filter(([, o]) => o.right + o.wrong >= 2)
  .sort((a, b) => b[1].wrong / (b[1].right + b[1].wrong) - a[1].wrong / (a[1].right + a[1].wrong) || b[1].wrong - a[1].wrong)
  .slice(0, 15)
  .forEach(([name, o]) => console.log(`  ${name.slice(0, 32).padEnd(32)} ${o.cred.padEnd(7)} wrong ${o.wrong}/${o.right + o.wrong}`));

console.log(`\n## Per-claim`);
for (const r of claimRows) {
  const mark = r.pred === null ? "·" : r.pred === r.label ? "✓" : "✗";
  console.log(`  ${mark} ${r.id} ${(r.label ? "T" : "F")} → ${r.verdict.padEnd(12)} ${String(r.score).padStart(3)} conf ${String(r.conf).padStart(2)}  ${r.claim}`);
}
fs.writeFileSync(path.join(dir, "wrong-stances.json"), JSON.stringify(errors, null, 1));
console.log(`\n(${errors.length} wrong-way source stances written to eval/wrong-stances.json)`);
