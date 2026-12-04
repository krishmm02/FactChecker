// Aggregates sentence-level NLI judgements into article stances and a final truth score.
import { claimParts } from "./nli.js";

export const CRED_W = { high: 1.0, medium: 0.6, low: 0.3, crowd: 0 };
const relW = (sim) => Math.max(0, Math.min(1, (sim - 0.3) / 0.35)); // relevance gate for support
const relWc = (sim) => Math.max(0, Math.min(1, (sim - 0.42) / 0.3)); // stricter gate for contradiction

/**
 * sents: [{ text, sim, entail, contradict }]
 * -> { support, refute, stance, quote, quoteProb }
 */
// Tunable knobs (measured with eval/metrics.js).
export const TUNE = { denyless: 1, skipQuestions: true, fcRule: "weak", weakW: 0.5, fcArticleRule: true, supersede: true, reportedW: 0.6, details: true, otherYearKeep: 0.25, pubDate: true, questions2: true };
// Reported belief is not assertion: "my father believes the Earth is flat", "conspiracy theorists claim X"
// mention the claim without endorsing it, but a small NLI model reads them as support.
const REPORTED = /\b(believes?|believed|believing|believers?|convinced|insists?|insisted|conspirac\w*|theorists?|myths?|hoax\w*|rumou?r\w*|allegedly|so-called|baseless|debunk\w*|misinformation|disinformation|false(ly)? claim\w*|why (do )?(people|some|they)|how to (help|talk|deal|respond)|bans? me)\b/i;
// Real rebuttals nearly always carry denial language or a competing fact; a bare "X became PM" sentence
// "contradicting" "X resigned" is usually just an earlier/later stage of the same story.
const DENY = /\b(not|no|never|none|false|fake|hoax|myth|debunk\w*|den(y|ies|ied)|rumou?rs?|baseless|misleading|conspirac\w*|untrue|ruled? out|refut\w*|wrong|incorrect|fabricat\w*|satire|doctored|altered|n't|instead|rather|actually|contrary)\b/i;

/**
 * Detail check on dates. A small NLI model treats "Argentina won the 2022 World Cup" as support for "Argentina won
 * the 2018 World Cup": same event type, different event. Support only counts if the sentence is about the claim's
 * year: one that names only other years, or (with no year) was published before the claim's year, keeps
 * TUNE.otherYearKeep of its support.
 * Most news sentences name no year, so the article's date stands in where it is safe to:
 *  - breaking-news wording ("died Thursday", "dies at 96", "today") is about the day it was published, so in an
 *    article from 2022 it can't support "died in 2021";
 *  - for a named edition ("the 2023 F1 championship"), a year-less contradiction in an article from a later year
 *    is about some other season ("Antonelli became world champion"), so it keeps TUNE.otherYearKeep.
 * (Contradictions that name another year are already discounted in nliClaim.)
 */
const BREAKING = /\b(today|tonight|yesterday|this (morning|afternoon|evening|week)|(on )?(monday|tuesday|wednesday|thursday|friday|saturday|sunday)|has died|dies|dead at|passed away at)\b/i;
export function checkDetails(sents, claim, date) {
  if (!TUNE.details || !claim) return sents;
  const { quals, eventYears } = claimParts(claim);
  const years = new Set([...eventYears, ...quals.flatMap((q) => q.years)]);
  if (!years.size) return sents;
  const first = Math.min(...[...years].map(Number));
  const lastEdition = eventYears.length ? Math.max(...eventYears.map(Number)) : 0;
  const published = +(String(date || "").match(/\b(19|20)\d{2}\b/) || [])[0] || 0;
  const k = TUNE.otherYearKeep;
  return sents.map((s) => {
    const sy = [...s.text.matchAll(/\b(19|20)\d{2}\b/g)].map((m) => m[0]);
    if (sy.length) return sy.some((y) => years.has(y)) ? s : { ...s, entail: s.entail * k, yearMismatch: true };
    if (!published) return s;
    let { entail, contradict } = s;
    if (published < first || (TUNE.pubDate && BREAKING.test(s.text) && !years.has(String(published)))) entail *= k;
    if (TUNE.pubDate && lastEdition && published > lastEdition) contradict *= k;
    return entail === s.entail && contradict === s.contradict ? s : { ...s, entail, contradict, yearMismatch: true };
  });
}

// Questions assert nothing, including headlines like "Why Do We Only Use 10 Percent of the Brain?." and "Fact or
// Fiction: ...".
const QUESTION = /\?["”’)]?\.?\s*$|^(fact or fiction|myth or (fact|truth|reality)|true or false|is it true|fact check)\b/i;

export function judgeUnit(sents) {
  let sup = [], ref = [];
  for (const s of sents) {
    if (TUNE.skipQuestions && (TUNE.questions2 ? QUESTION : /\?["”’)]?\s*$/).test(s.text)) continue;
    sup.push({ v: s.entail * relW(s.sim) * (REPORTED.test(s.text) ? TUNE.reportedW : 1), s });
    ref.push({ v: s.contradict * relWc(s.sim) * (DENY.test(s.text) ? 1 : TUNE.denyless), s });
  }
  sup.sort((a, b) => b.v - a.v);
  ref.sort((a, b) => b.v - a.v);
  const agg = (l) => (l.length ? 0.75 * l[0].v + 0.25 * (l[1]?.v || 0) : 0);
  const support = agg(sup), refute = agg(ref);
  let stance = "neutral";
  if (support >= 0.45 && support > refute * 1.4) stance = "supports";
  else if (refute >= 0.45 && refute > support * 1.4) stance = "refutes";
  else if (support >= 0.45 && refute >= 0.45) stance = "mixed";
  const pick = stance === "refutes" ? ref[0] : stance === "supports" ? sup[0] : sup[0]?.v >= ref[0]?.v ? sup[0] : ref[0];
  return { support, refute, stance, quote: pick?.s.text || "", quoteProb: pick?.v || 0, supQuote: sup[0]?.s.text || "", refQuote: ref[0]?.s.text || "" };
}

/** Map a fact-checker's textual rating to a strength in [-1, 1] (negative = claim is false). */
export function ratingValue(r = "") {
  const t = r.toLowerCase();
  if (/mostly true|largely (true|accurate)|mostly correct/.test(t)) return 0.6;
  if (/half.?true|mixed|partly|partially|half/.test(t)) return 0;
  if (/mostly false|largely false/.test(t)) return -0.7;
  if (/misleading|missing context|out of context|exaggerat|lacks context|needs context|unproven|unsupported|no evidence|unverified/.test(t)) return -0.6;
  if (/false|fake|incorrect|pants on fire|wrong|baseless|hoax|fabricated|altered|doctored|scam|satire|not true|debunk|four pinocchios/.test(t)) return -1;
  if (/true|correct|accurate|confirmed|real/.test(t)) return 1;
  return 0;
}

/**
 * Does a fact-checker's rating transfer to our claim? Plain logic, with NLI as the "implies" test:
 *  - rated FALSE and our claim implies the rated claim  -> ours is false too
 *  - rated TRUE  and the rated claim implies ours       -> ours is true too
 * Anything else (e.g. "Elon Musk bought Google" rated False vs "Elon Musk bought Twitter") doesn't apply.
 * Returns 1 when it applies, else 0 (kept as fcDirection for compatibility).
 */
export function ratingApplies(value, link) {
  if (!link || !value) return 0;
  if (TUNE.fcRule === "either") return Math.max(link.back, link.fwd) > 0.5 ? 1 : 0;
  if ((value < 0 ? link.back : link.fwd) > 0.5) return 1;
  // a debunked, more specific version of the claim ("vaccines contain *magnetic* microchips") is weaker evidence
  if (TUNE.fcRule === "weak" && value < 0 && link.fwd > 0.5) return TUNE.weakW;
  return 0;
}

export function scoreVerdict(units) {
  // units: [{ kind, credibility, outlet, stance, support, refute, read, fcDirection?, fcValue? }]
  let S = 0, R = 0;
  const outletSeen = {};
  // A debunk is a statement about the world at the time it was written ("the Queen is not dead", Feb 2022).
  // If credible news published later confirms the claim, the older debunk is superseded.
  const t = (d) => (d ? new Date(d).getTime() || 0 : 0);
  const lastConfirm = Math.max(0, ...units.filter((u) => u.kind === "news" && u.read && u.stance === "supports" && u.credibility !== "low").map((u) => t(u.date)));
  for (const u of units) {
    if (u.kind === "forum" || u.kind === "social") continue;
    // a fact-checker earns extra weight only when its rating is about this exact claim
    let w = u.kind === "factcheck" ? (u.fcDirection ? 1.6 : CRED_W.high) : CRED_W[u.credibility] ?? 0.5;
    if (u.kind === "reference") w = 0.5;
    if (!u.read && u.kind !== "factcheck") w *= 0.5; // headline/snippet only
    const n = (outletSeen[u.outlet] = (outletSeen[u.outlet] || 0) + 1);
    w /= 1 + (n - 1) * 0.6; // diminishing weight for repeat coverage from one outlet
    if (u.fcValue != null && u.fcDirection) {
      const v = u.fcValue * u.fcDirection;
      if (TUNE.supersede && v < 0 && t(u.date) && lastConfirm > t(u.date) + 86400000) continue; // superseded by later reporting
      if (v > 0) S += w * v * 1.5;
      else R += w * -v * 1.5;
      continue;
    }
    // Fact-check articles restate the rumour they examine, so their "supporting" sentences are usually the
    // claim being quoted, not endorsed; and an unrated debunk is often about a neighbouring rumour.
    if (TUNE.fcArticleRule && u.kind === "factcheck" && !u.fcDirection) {
      if (u.stance === "refutes") R += w * 0.5 * u.refute;
      continue;
    }
    if (u.stance === "supports") S += w * u.support;
    else if (u.stance === "refutes") R += w * u.refute;
    else if (u.stance === "mixed") (S += w * u.support * 0.4), (R += w * u.refute * 0.4);
  }
  const total = S + R;
  const truth = Math.round(50 + (50 * (S - R)) / (total + 1.2));
  const agreement = total ? Math.abs(S - R) / total : 0;
  const confidence = Math.round(100 * (1 - Math.exp(-total / 2.5)) * (0.45 + 0.55 * agreement));
  let verdict;
  if (total < 0.6 || confidence < 20) verdict = "UNVERIFIED";
  else if (truth >= 80) verdict = "TRUE";
  else if (truth >= 62) verdict = "MOSTLY_TRUE";
  else if (truth > 38) verdict = "MIXED";
  else if (truth > 20) verdict = "MOSTLY_FALSE";
  else verdict = "FALSE";
  return { truth_score: Math.max(0, Math.min(100, truth)), confidence: Math.min(97, confidence), verdict, S, R };
}
