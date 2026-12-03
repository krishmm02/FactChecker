// Research-grade evaluation report for TruthRadar.
// Re-scores saved pipeline runs (eval/run.js output) under several methods/ablations and reports
// accuracy, macro-F1, ROC AUC, Brier, ECE, AURC with 95% bootstrap CIs, paired tests, and breakdowns.
//   node eval/research.js --set "Held-out test=results-test:test-claims.json" --set "Dev (tuning)=results-debate:claims.json" [--out REPORT.md]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { judgeUnit, scoreVerdict, ratingApplies, ratingValue, TUNE } from "../src/verdict.js";
import { debate, DEBATE } from "../src/debate.js";

const dir = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const sets = [];
for (let i = 0; i < args.length; i++) if (args[i] === "--set") {
  const [name, spec] = args[++i].split("=");
  const [res, claims] = spec.split(":");
  sets.push({ name, res, claims });
}
const outFile = args.includes("--out") ? args[args.indexOf("--out") + 1] : "REPORT.md";
const B = 2000; // bootstrap resamples

// ---------- methods ----------
const TUNE0 = { ...TUNE }, DEBATE0 = { ...DEBATE };
const METHODS = [
  { key: "orig", name: "Original: news-only source sum", score: "sum", tune: { reportedW: 1 } },
  { key: "new", name: "New: both-sides debate (full)", score: "debate" },
  { key: "-people", name: "  − people's comments/posts", score: "debate", debate: { peopleW: 0 } },
  { key: "-cluster", name: "  − argument clustering", score: "debate", debate: { clusterSim: 2 } },
  { key: "-rebut", name: "  − head-to-head rebuttal", score: "debate", debate: { rebutLoss: 1 } },
  { key: "-reported", name: "  − reported-belief filter", score: "debate", tune: { reportedW: 1 } },
  { key: "-cap", name: "  − crowd cap", score: "debate", debate: { peopleCap: Infinity } },
  { key: "sum+rep", name: "Source sum + reported-belief filter", score: "sum" },
];

// ---------- stats helpers ----------
let seed = 12345;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const mean = (a) => a.reduce((s, x) => s + x, 0) / (a.length || 1);
const quant = (a, q) => {
  const s = [...a].sort((x, y) => x - y);
  const i = (s.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i);
  return s[lo] + (s[hi] - s[lo]) * (i - lo);
};
const f1 = (p, r) => (p + r ? (2 * p * r) / (p + r) : 0);

function metrics(rows) {
  // rows: { label, pred: true|false|null, p (0..1 prob true), conf (0..100) }
  const n = rows.length;
  const dec = rows.filter((r) => r.pred !== null);
  const correct = dec.filter((r) => r.pred === r.label).length;
  const cls = {};
  for (const c of [true, false]) {
    const tp = rows.filter((r) => r.pred === c && r.label === c).length;
    const fp = rows.filter((r) => r.pred === c && r.label !== c).length;
    const fn = rows.filter((r) => r.label === c && r.pred !== c).length;
    cls[c] = f1(tp / (tp + fp) || 0, tp / (tp + fn) || 0);
  }
  const pos = rows.filter((r) => r.label), neg = rows.filter((r) => !r.label);
  let auc = 0;
  for (const a of pos) for (const b of neg) auc += a.p > b.p ? 1 : a.p === b.p ? 0.5 : 0;
  auc /= pos.length * neg.length || 1;
  const brier = mean(rows.map((r) => (r.p - (r.label ? 1 : 0)) ** 2));
  // expected calibration error, 10 equal-width bins on P(true)
  let ece = 0;
  for (let b = 0; b < 10; b++) {
    const bin = rows.filter((r) => Math.min(9, Math.floor(r.p * 10)) === b);
    if (bin.length) ece += (bin.length / n) * Math.abs(mean(bin.map((r) => +r.label)) - mean(bin.map((r) => r.p)));
  }
  // risk–coverage: forced call by P(true) ≥ .5, ranked by confidence; AURC = mean risk over coverages
  const ranked = [...rows].sort((a, b) => b.conf - a.conf);
  let err = 0, aurc = 0;
  ranked.forEach((r, i) => {
    err += (r.p >= 0.5) !== r.label ? 1 : 0;
    aurc += err / (i + 1);
  });
  aurc /= n;
  const forced = mean(rows.map((r) => +((r.p >= 0.5) === r.label)));
  return {
    n, coverage: dec.length / n, accuracy: correct / n, selective: dec.length ? correct / dec.length : NaN,
    wrongWay: dec.length - correct, macroF1: (cls[true] + cls[false]) / 2, auc, brier, ece, aurc, forced,
  };
}

function bootstrap(rows, fn) {
  const out = [];
  for (let b = 0; b < B; b++) out.push(fn(rows.map(() => rows[Math.floor(rnd() * rows.length)])));
  return [quant(out, 0.025), quant(out, 0.975)];
}
function pairedBoot(a, b, fn) {
  // a, b aligned rows for two methods; returns CI of fn(b) - fn(a) and one-sided p(b <= a)
  const d = [];
  for (let k = 0; k < B; k++) {
    const idx = a.map(() => Math.floor(rnd() * a.length));
    d.push(fn(idx.map((i) => b[i])) - fn(idx.map((i) => a[i])));
  }
  return { lo: quant(d, 0.025), hi: quant(d, 0.975), p: d.filter((x) => x <= 0).length / B };
}
function mcnemar(a, b) {
  // exact two-sided binomial test on discordant pairs (correct = committed and right)
  const ok = (r) => r.pred === r.label;
  let n01 = 0, n10 = 0;
  a.forEach((r, i) => (ok(r) && !ok(b[i]) ? n10++ : !ok(r) && ok(b[i]) ? n01++ : 0));
  const n = n01 + n10, k = Math.min(n01, n10);
  let p = 0;
  const C = (n, k) => { let c = 1; for (let i = 1; i <= k; i++) c = (c * (n - k + i)) / i; return c; };
  for (let i = 0; i <= k; i++) p += C(n, i) * 0.5 ** n;
  return { better: n01, worse: n10, p: Math.min(1, 2 * p) };
}

// ---------- scoring ----------
const vecCache = new Map();
async function scoreSet(set) {
  const claims = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(dir, set.claims), "utf8")).map((c) => [c.id, c]));
  const resDir = path.join(dir, set.res);
  const runs = fs.readdirSync(resDir).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(fs.readFileSync(path.join(resDir, f), "utf8"))).filter((r) => claims[r.id]);
  runs.sort((a, b) => a.id.localeCompare(b.id));
  const byMethod = {};
  for (const m of METHODS) {
    Object.assign(TUNE, TUNE0, m.tune || {});
    Object.assign(DEBATE, DEBATE0, m.debate || {});
    const rows = [];
    for (const run of runs) {
      const units = run.units.map((u) => {
        if (u.fcLink) u = { ...u, fcValue: ratingValue(u.rating), fcDirection: ratingApplies(ratingValue(u.rating), u.fcLink) };
        return u.allSents ? { ...u, ...judgeUnit(u.allSents) } : u;
      });
      const v = m.score === "sum" ? scoreVerdict(units) : await debate(units, { vecCache });
      const pred = v.verdict === "TRUE" || v.verdict === "MOSTLY_TRUE" ? true : v.verdict === "FALSE" || v.verdict === "MOSTLY_FALSE" ? false : null;
      const c = claims[run.id];
      rows.push({ id: run.id, claim: c.claim, label: c.label, cat: c.cat || "-", type: c.type || "-", region: c.region || "US", pred, p: v.truth_score / 100, conf: v.confidence, verdict: v.verdict, score: v.truth_score, ms: run.ms });
    }
    byMethod[m.key] = rows;
  }
  Object.assign(TUNE, TUNE0);
  Object.assign(DEBATE, DEBATE0);
  return { ...set, runs: runs.length, missing: Object.keys(claims).filter((id) => !runs.some((r) => r.id === id)), byMethod };
}

// ---------- report ----------
const pct = (x, d = 1) => (isNaN(x) ? "n/a" : `${(100 * x).toFixed(d)}%`);
const ci = ([lo, hi], f = pct) => `[${f(lo)}, ${f(hi)}]`;
const num = (x, d = 3) => (isNaN(x) ? "n/a" : x.toFixed(d));
const L = [];
const P = (s = "") => L.push(s);

P(`# TruthRadar evaluation report`);
P();
P(`Generated ${new Date().toISOString().slice(0, 10)}. Binary claims (true/false). A verdict of TRUE/MOSTLY_TRUE counts as "true", FALSE/MOSTLY_FALSE as "false", MIXED/UNVERIFIED as abstain.`);
P(`Confidence intervals are 95% percentile bootstrap over claims (${B} resamples). P(true) = truth score / 100.`);
P();
P(`**Metrics.** *Accuracy* counts abstentions as errors. *Selective accuracy* is accuracy on committed verdicts only. *Wrong-way* = committed verdicts that point the wrong direction (the costly error for a fact-checker). *Macro-F1* treats abstentions as misses. *AUC* = probability a random true claim scores higher than a random false one. *Brier* and *ECE* measure calibration of P(true) (lower is better). *AURC* = area under the risk–coverage curve when claims are ranked by the system's confidence (lower is better). *Forced acc.* = accuracy if the system had to call every claim (score ≥ 50 → true).`);

// Platt scaling: P(true) = sigmoid(a * (score/100 - .5) + b), fit on the calibration set (dev) only.
const scored = [];
for (const set of sets) scored.push(await scoreSet(set));
const calName = args.includes("--calibrate-on") ? args[args.indexOf("--calibrate-on") + 1] : null;
// The symmetric fit (b = 0) keeps "no evidence" (score 50) at P = 0.5; the free offset can learn the benchmark's
// base rate instead, which would not transfer to real rumours.
function fitPlatt(cal, fixB) {
  let a = 1, b = 0;
  for (let it = 0; it < 20000; it++) {
    let ga = 0, gb = 0;
    for (const r of cal) {
      const x = r.p - 0.5, q = 1 / (1 + Math.exp(-(a * x + b)));
      ga += (q - r.label) * x;
      gb += q - r.label;
    }
    a -= (0.5 * ga) / cal.length + 1e-3 * a * 0.01; // tiny L2 keeps a finite on separable data
    if (!fixB) b -= (0.5 * gb) / cal.length;
  }
  return { a, b };
}
let platt = null, plattSym = null;
if (calName) {
  const cal = scored.find((s) => s.name === calName).byMethod.new;
  platt = fitPlatt(cal, false);
  plattSym = fitPlatt(cal, true);
  fs.writeFileSync(path.join(dir, "calibration.json"), JSON.stringify({ fittedOn: calName, n: cal.length, free: platt, symmetric: plattSym }, null, 2));
}

for (const s of scored) {
  const R = s.byMethod;
  P();
  P(`## ${s.name}  (n = ${s.runs}${s.missing.length ? `; missing: ${s.missing.join(", ")}` : ""})`);
  P();
  P(`| Method | Accuracy [95% CI] | Coverage | Selective acc. | Wrong-way | Macro-F1 [95% CI] | AUC [95% CI] | Brier ↓ | ECE ↓ | AURC ↓ | Forced acc. |`);
  P(`|---|---|---|---|---|---|---|---|---|---|---|`);
  for (const m of METHODS) {
    const rows = R[m.key], x = metrics(rows);
    const accCI = bootstrap(rows, (r) => metrics(r).accuracy), f1CI = bootstrap(rows, (r) => metrics(r).macroF1), aucCI = bootstrap(rows, (r) => metrics(r).auc);
    P(`| ${m.key === "new" ? `**${m.name}**` : m.name} | ${pct(x.accuracy)} ${ci(accCI)} | ${pct(x.coverage)} | ${pct(x.selective)} | ${x.wrongWay} | ${pct(x.macroF1)} ${ci(f1CI)} | ${pct(x.auc)} ${ci(aucCI)} | ${num(x.brier)} | ${num(x.ece)} | ${num(x.aurc)} | ${pct(x.forced)} |`);
  }

  // significance: new vs original
  const a = R.orig, b = R.new;
  const mc = mcnemar(a, b);
  const dAcc = pairedBoot(a, b, (r) => metrics(r).accuracy), dAuc = pairedBoot(a, b, (r) => metrics(r).auc), dBrier = pairedBoot(a, b, (r) => -metrics(r).brier);
  P();
  P(`**New vs original (paired).** Accuracy Δ = ${pct(metrics(b).accuracy - metrics(a).accuracy)} [${pct(dAcc.lo)}, ${pct(dAcc.hi)}]; AUC Δ = ${pct(metrics(b).auc - metrics(a).auc)} [${pct(dAuc.lo)}, ${pct(dAuc.hi)}]; Brier improvement = ${num(metrics(a).brier - metrics(b).brier)} [${num(dBrier.lo)}, ${num(dBrier.hi)}]. McNemar exact test on per-claim correctness: new right/original wrong = ${mc.better}, original right/new wrong = ${mc.worse}, p = ${num(mc.p, 3)}.`);

  // breakdowns
  for (const key of ["cat", "type", "region"]) {
    const groups = [...new Set(b.map((r) => r[key]))].sort();
    if (groups.length < 2) continue;
    P();
    P(`**By ${key === "cat" ? "topic" : key === "type" ? "claim type" : "region"}**`);
    P();
    P(`| ${key === "cat" ? "Topic" : key === "type" ? "Type" : "Region"} | n | Original acc. | New acc. | New wrong-way | New abstain |`);
    P(`|---|---|---|---|---|---|`);
    for (const g of groups) {
      const ia = a.filter((r) => r[key] === g), ib = b.filter((r) => r[key] === g);
      const mb = metrics(ib);
      P(`| ${g} | ${ib.length} | ${pct(metrics(ia).accuracy, 0)} | ${pct(mb.accuracy, 0)} | ${mb.wrongWay} | ${ib.filter((r) => r.pred === null).length} |`);
    }
  }

  if (platt) {
    const apply = (pl) => b.map((r) => ({ ...r, p: 1 / (1 + Math.exp(-(pl.a * (r.p - 0.5) + pl.b))) }));
    const m0 = metrics(b), m1 = metrics(apply(platt)), m2 = metrics(apply(plattSym));
    P();
    P(`**Post-hoc calibration** (Platt scaling fit on "${calName}" only; ranking metrics are unchanged by construction): free offset (a = ${platt.a.toFixed(2)}, b = ${platt.b.toFixed(2)}): Brier ${num(m0.brier)} → ${num(m1.brier)}, ECE ${num(m0.ece)} → ${num(m1.ece)}. Symmetric (a = ${plattSym.a.toFixed(2)}, b = 0, so score 50 stays at 50%): Brier → ${num(m2.brier)}, ECE → ${num(m2.ece)}.`);
  }

  // reliability table
  P();
  P(`**Calibration of the new method** (P(true) bins)`);
  P();
  P(`| P(true) bin | n | mean P(true) | observed fraction true |`);
  P(`|---|---|---|---|`);
  for (let k = 0; k < 10; k++) {
    const bin = b.filter((r) => Math.min(9, Math.floor(r.p * 10)) === k);
    if (bin.length) P(`| ${k / 10}–${(k + 1) / 10} | ${bin.length} | ${num(mean(bin.map((r) => r.p)), 2)} | ${num(mean(bin.map((r) => +r.label)), 2)} |`);
  }

  // risk-coverage points
  P();
  P(`**Selective prediction (new method):** accuracy of forced calls on the most-confident fraction of claims`);
  P();
  P(`| Coverage | 25% | 50% | 75% | 90% | 100% |`);
  P(`|---|---|---|---|---|---|`);
  const ranked = [...b].sort((x, y) => y.conf - x.conf);
  P(`| Accuracy | ${[0.25, 0.5, 0.75, 0.9, 1].map((c) => pct(mean(ranked.slice(0, Math.max(1, Math.round(c * ranked.length))).map((r) => +((r.p >= 0.5) === r.label))), 0)).join(" | ")} |`);

  const ms = b.map((r) => r.ms).filter(Boolean);
  P();
  P(`Latency per check: mean ${(mean(ms) / 1000).toFixed(0)} s, median ${(quant(ms, 0.5) / 1000).toFixed(0)} s, p90 ${(quant(ms, 0.9) / 1000).toFixed(0)} s.`);

  // errors
  const errs = b.filter((r) => r.pred !== r.label);
  P();
  P(`**Every miss of the new method** (${errs.length})`);
  P();
  P(`| ID | Label | Verdict | Score | Conf | Original verdict | Claim |`);
  P(`|---|---|---|---|---|---|---|`);
  for (const r of errs) P(`| ${r.id} | ${r.label ? "T" : "F"} | ${r.verdict} | ${r.score} | ${r.conf} | ${a.find((x) => x.id === r.id).verdict} | ${r.claim} |`);
}

P();
P(`## Protocol and caveats`);
P();
P(`- The debate method's knobs were tuned on the dev set only (32 claims). The held-out test set (100 claims: 50 true, 50 false; 8 topics; event, near-miss and myth types; US/GB/IN/AU/CA regions) was written and the code frozen (eval/frozen-config.md5) before any test claim was run; nothing was changed after seeing test results.`);
P(`- Labels are established facts as of the run date. Claims are well-documented events and widely debunked myths, so this measures accuracy on verifiable claims, not on breaking rumours where evidence is still emerging.`);
P(`- Each claim was crawled once, live; sources change over time, so a re-run will differ somewhat. All methods are compared on the same crawl, so comparisons are paired.`);
P(`- Optional Gemini judge was not used (no key); results are for the fully local pipeline.`);

fs.writeFileSync(path.join(dir, outFile), L.join("\n") + "\n");
console.log(L.join("\n"));
process.exit(0);
