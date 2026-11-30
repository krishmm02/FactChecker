// Argument-level verdict: hear both sides (news, fact-checkers AND people), then decide which side's best
// evidence survives.
//
//  1. Every source that takes a side contributes an evidence point: the sentence that carries its stance.
//     Comments and social posts count too, weighted by upvotes and by how specific they are.
//  2. Points that say the same thing are merged into one ARGUMENT (sentence embeddings). Fifty outlets
//     re-running one wire story, or forty people posting "that photo is from 2019", is one argument with
//     many voices, not fifty independent proofs.
//  3. Arguments for and against that are about the same point face off: the stronger one wins the exchange
//     and the loser is discounted. A later, credible correction beats an earlier report.
//  4. Each side's arguments are added with diminishing returns, so one strong argument can beat a pile of
//     weak ones, and the side whose evidence survives wins.
import { embed, cosine, tokenize } from "./semantic.js";
import { CRED_W } from "./verdict.js";

// Tunable knobs (measured with eval/metrics.js --debate).
export const DEBATE = {
  peopleW: 0.8, // weight of one comment/post relative to a high-credibility outlet (1.0)
  upvoteBoost: 0.3, // up to this much extra weight for a heavily upvoted comment
  peopleCap: 5, // most a side can gain from comments/posts in total
  clusterSim: 0.72, // cosine above which two evidence sentences make the same argument
  echo: 0.35, // the k-th extra independent voice in an argument adds 1/(1+echo*k) of its weight
  rebutSim: 0.55, // cosine above which a "for" and an "against" argument are about the same point
  rebutLoss: 0.6, // fraction of value the losing side of a direct exchange keeps
  breadth: 0, // the i-th argument of a side counts 1/(1+breadth*i)
  k: 1.2, // smoothing in the truth formula
  confScale: 2.5,
};

const DAY = 86400000;
const t = (d) => (d ? new Date(d).getTime() || 0 : 0);
const isPeople = (u) => u.kind === "forum" || u.kind === "social";
const SPECIFIC = /\d|https?:\/\/|\b(source|according to|confirmed|official|report(ed)?|statement|video|photo|image|footage|article|study|data|record|archive|years? ago|old|edited|photoshop\w*|deepfake|satire|parody|context)\b/i;

/** How much a comment/post counts: base weight, upvotes, and specificity (a checkable detail beats "lol fake"). */
function peopleWeight(u, text) {
  const up = Math.max(0, u.score || 0);
  let w = DEBATE.peopleW * (1 + DEBATE.upvoteBoost * Math.min(1, Math.log10(1 + up) / 3));
  const words = text.split(/\s+/).length;
  if (words < 6) w *= 0.5;
  else if (SPECIFIC.test(text)) w *= 1.25;
  return w;
}

/** Turn judged units into evidence points: { side: +1|-1, text, s (strength), w (source weight), voice, ... }. */
export function evidencePoints(units) {
  const points = [];
  const outletSeen = {};
  const lastConfirm = Math.max(0, ...units.filter((u) => u.kind === "news" && u.read && u.stance === "supports" && u.credibility !== "low").map((u) => t(u.date)));
  for (const u of units) {
    const people = isPeople(u);
    const base = { voice: people ? "people" : u.kind === "factcheck" ? "factcheck" : "media", outlet: u.outlet, url: u.url, title: u.title, date: u.date, kind: u.kind, credibility: u.credibility, score: u.score, read: u.read, isComment: u.isComment };
    const push = (side, s, text, w) => text && s > 0 && w > 0 && points.push({ ...base, side, s, text, w });

    if (people) {
      // a person's stance counts like a low-weight source, scaled by upvotes and specificity
      if (u.stance === "supports" || u.stance === "mixed") push(1, u.support * (u.stance === "mixed" ? 0.4 : 1), u.supQuote || u.quote, peopleWeight(u, u.supQuote || u.quote || ""));
      if (u.stance === "refutes" || u.stance === "mixed") push(-1, u.refute * (u.stance === "mixed" ? 0.4 : 1), u.refQuote || u.quote, peopleWeight(u, u.refQuote || u.quote || ""));
      continue;
    }
    let w = u.kind === "factcheck" ? (u.fcDirection ? 1.6 : CRED_W.high) : CRED_W[u.credibility] ?? 0.5;
    if (u.kind === "reference") w = 0.5;
    if (!u.read && u.kind !== "factcheck") w *= 0.5;
    const n = (outletSeen[u.outlet] = (outletSeen[u.outlet] || 0) + 1);
    w /= 1 + (n - 1) * 0.6;
    if (u.fcValue != null && u.fcDirection) {
      const v = u.fcValue * u.fcDirection;
      if (v < 0 && t(u.date) && lastConfirm > t(u.date) + DAY) continue; // superseded by later reporting
      push(Math.sign(v), Math.abs(v) * 1.5, `Rated “${u.rating}”: ${u.claimText}`, w);
      continue;
    }
    if (u.kind === "factcheck" && !u.fcDirection) {
      if (u.stance === "refutes") push(-1, 0.5 * u.refute, u.refQuote || u.quote, w);
      continue;
    }
    if (u.stance === "supports") push(1, u.support, u.supQuote || u.quote, w);
    else if (u.stance === "refutes") push(-1, u.refute, u.refQuote || u.quote, w);
    else if (u.stance === "mixed") push(1, u.support * 0.4, u.supQuote, w), push(-1, u.refute * 0.4, u.refQuote, w);
  }
  return points;
}

/** Greedy clustering of one side's points into arguments. vecs: embedding per point (or null → word overlap). */
function cluster(points, vecs) {
  const sim = (a, b) => {
    if (vecs) return cosine(vecs.get(a), vecs.get(b));
    const A = new Set(tokenize(a.text)), B = new Set(tokenize(b.text));
    const inter = [...A].filter((x) => B.has(x)).length;
    return inter / (A.size + B.size - inter || 1);
  };
  const order = [...points].sort((a, b) => b.w * b.s - a.w * a.s);
  const args = [];
  for (const p of order) {
    const home = args.find((a) => sim(a.lead, p) >= (vecs ? DEBATE.clusterSim : 0.5));
    if (home) home.points.push(p);
    else args.push({ lead: p, points: [p] });
  }
  return args;
}

/** Value of an argument: its strongest point plus diminishing credit for each further independent voice.
 *  Returns the part owed to people (comments/posts) separately so the crowd's total pull can be capped. */
function argValue(arg) {
  const seen = new Set();
  let media = 0, people = 0, k = 0;
  for (const p of arg.points) {
    const who = p.voice === "people" ? p.url : p.outlet; // same outlet twice is one voice
    if (seen.has(who)) continue;
    seen.add(who);
    const v = (p.w * p.s) / (1 + DEBATE.echo * k++);
    p.voice === "people" ? (people += v) : (media += v);
  }
  return { media, people };
}

const centroid = (arg, vecs) => {
  const d = vecs.get(arg.points[0]).length, c = new Float32Array(d);
  for (const p of arg.points) {
    const v = vecs.get(p);
    for (let i = 0; i < d; i++) c[i] += v[i];
  }
  const n = Math.hypot(...c) || 1;
  return c.map((x) => x / n);
};

function score(S, R) {
  const total = S + R;
  const truth = Math.round(50 + (50 * (S - R)) / (total + DEBATE.k));
  const agreement = total ? Math.abs(S - R) / total : 0;
  const confidence = Math.round(100 * (1 - Math.exp(-total / DEBATE.confScale)) * (0.45 + 0.55 * agreement));
  let verdict;
  if (total < 0.6 || confidence < 20) verdict = "UNVERIFIED";
  else if (truth >= 80) verdict = "TRUE";
  else if (truth >= 62) verdict = "MOSTLY_TRUE";
  else if (truth > 38) verdict = "MIXED";
  else if (truth > 20) verdict = "MOSTLY_FALSE";
  else verdict = "FALSE";
  return { truth_score: Math.max(0, Math.min(100, truth)), confidence: Math.min(97, confidence), verdict };
}

/** Simple lean of one voice (media or people): linear sum of its points, no clustering. */
function lean(points) {
  let S = 0, R = 0;
  for (const p of points) p.side > 0 ? (S += p.w * p.s) : (R += p.w * p.s);
  const n = points.length;
  return { n, supports: points.filter((p) => p.side > 0).length, refutes: points.filter((p) => p.side < 0).length, truth_score: n ? Math.round(50 + (50 * (S - R)) / (S + R + 0.5)) : null };
}

/**
 * units: judged units (see pipeline.js) incl. supQuote/refQuote.
 * opts.vecCache: Map text -> embedding, reused across calls (eval).
 */
export async function debate(units, opts = {}) {
  const points = evidencePoints(units);
  let vecs = null;
  if (points.length && opts.embeddings !== false) {
    const cache = opts.vecCache || new Map();
    const missing = [...new Set(points.map((p) => p.text))].filter((x) => !cache.has(x));
    try {
      const out = missing.length ? await embed(missing) : [];
      if (out) missing.forEach((x, i) => cache.set(x, out[i]));
      if (points.every((p) => cache.has(p.text))) vecs = new Map(points.map((p) => [p, cache.get(p.text)]));
    } catch {}
  }
  const mk = (side) => (a) => {
    const { media, people } = argValue(a);
    return { ...a, side, media, people, value: media + people };
  };
  const pro = cluster(points.filter((p) => p.side > 0), vecs).map(mk(1));
  const con = cluster(points.filter((p) => p.side < 0), vecs).map(mk(-1));

  // direct exchanges: a "for" and an "against" argument about the same point
  const exchanges = [];
  if (vecs) {
    for (const a of [...pro, ...con]) a.c = centroid(a, vecs);
    for (const a of pro)
      for (const b of con) {
        if (cosine(a.c, b.c) < DEBATE.rebutSim) continue;
        // the later credible statement is the correction; otherwise the stronger argument wins
        const latest = (x) => Math.max(0, ...x.points.filter((p) => p.voice !== "people" && p.credibility !== "low").map((p) => t(p.date)));
        const la = latest(a), lb = latest(b);
        let winner = a.value >= b.value ? a : b;
        if (la && lb && Math.abs(la - lb) > 7 * DAY) winner = la > lb ? a : b;
        const loser = winner === a ? b : a;
        if (!loser.beatenBy) loser.beatenBy = winner;
        exchanges.push({ forArg: a, againstArg: b, winner: winner.side });
      }
    for (const x of [...pro, ...con]) if (x.beatenBy) (x.media *= DEBATE.rebutLoss), (x.people *= DEBATE.rebutLoss), (x.value *= DEBATE.rebutLoss);
  }

  // Arguments add up with diminishing returns. People's share of a side is capped: a crowd can outweigh a
  // couple of outlets, but a flood of near-identical comments (brigading, bots) can't buy the verdict alone.
  const sideTotal = (args) => {
    const sorted = [...args].sort((x, y) => y.value - x.value);
    let media = 0, people = 0;
    sorted.forEach((a, i) => ((media += a.media / (1 + DEBATE.breadth * i)), (people += a.people / (1 + DEBATE.breadth * i))));
    return media + Math.min(people, DEBATE.peopleCap);
  };
  const S = sideTotal(pro), R = sideTotal(con);
  const v = score(S, R);

  const fmt = (a) => {
    const voices = { media: 0, factcheck: 0, people: 0 };
    for (const p of a.points) voices[p.voice]++;
    return {
      side: a.side > 0 ? "true" : "false",
      text: a.lead.text,
      value: +a.value.toFixed(3),
      voices,
      rebutted: !!a.beatenBy,
      rebuttedBy: a.beatenBy ? a.beatenBy.lead.text : null,
      sources: a.points.slice(0, 6).map((p) => ({ outlet: p.outlet, url: p.url, title: p.title, voice: p.voice, credibility: p.credibility, date: p.date, score: p.score, text: p.text })),
      more: Math.max(0, a.points.length - 6),
    };
  };
  const top = (args) => [...args].sort((x, y) => y.value - x.value).slice(0, 6).map(fmt);
  const media = lean(points.filter((p) => p.voice !== "people"));
  const people = lean(points.filter((p) => p.voice === "people"));
  const split = media.truth_score != null && people.truth_score != null && people.n >= 3 && (media.truth_score - 50) * (people.truth_score - 50) < 0 && Math.abs(media.truth_score - people.truth_score) >= 25;

  return {
    ...v,
    S,
    R,
    arguments: { true: top(pro), false: top(con) },
    nArguments: { true: pro.length, false: con.length },
    exchanges: exchanges.length,
    voices: { media, people, split },
  };
}
