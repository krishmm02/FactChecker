// Which claims does a scoring change fix or break? Re-scores saved runs twice (no crawling) and lists the flips.
//   node eval/compare.js '<TUNE json, before>' '<TUNE json, after>' results-test results-dev ...
//   e.g. node eval/compare.js '{"pubDate":false}' '{}' results-test-both results-dev-both
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [a, b, ...dirs] = process.argv.slice(2);
const here = path.dirname(fileURLToPath(import.meta.url));
const score = (tune, dir) => {
  const out = execFileSync(process.execPath, [path.join(here, "metrics.js"), "--debate", "--json", "--dir", dir], { env: { ...process.env, TUNE: tune }, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1 << 28 });
  return JSON.parse(out.slice(out.indexOf("{")));
};
for (const dir of dirs) {
  const A = score(a, dir), B = score(b, dir);
  const before = new Map(A.claims.map((r) => [r.id, r]));
  const ok = (r) => r.pred === r.label;
  const fixed = [], broken = [];
  for (const r of B.claims) {
    const p = before.get(r.id);
    const line = `${r.id} ${p.verdict} ${p.score} -> ${r.verdict} ${r.score}  ${r.claim}`;
    if (!ok(p) && ok(r)) fixed.push(line);
    if (ok(p) && !ok(r)) broken.push(line);
    else if (p.pred === null && r.pred !== null && !ok(r)) broken.push(line + "   (was undecided, now wrong-way)");
    else if (!ok(p) && p.pred !== null && r.pred === null) fixed.push(line + "   (was wrong-way, now undecided)");
  }
  const acc = (m) => `${(100 * m.verdict.accuracy).toFixed(1)}% acc, ${(100 * m.verdict.selectiveAccuracy).toFixed(1)}% committed, AUC ${(100 * m.verdict.auc).toFixed(1)}%`;
  console.log(`\n${dir}: ${acc(A)}  ->  ${acc(B)}`);
  fixed.forEach((l) => console.log("  fixed  ", l));
  broken.forEach((l) => console.log("  BROKEN ", l));
}
