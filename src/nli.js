import { transformers } from "./hf.js";
// Natural Language Inference: does a sentence ENTAIL or CONTRADICT the claim?
// DeBERTa-v3 cross-encoder trained on SNLI + MultiNLI, running locally on CPU (free, no API).

export const DEFAULT_NLI = "Xenova/nli-deberta-v3-xsmall";
const models = new Map();

function load(MODEL_ID = process.env.NLI_MODEL || DEFAULT_NLI) {
  let loading = models.get(MODEL_ID);
  loading ??= (async () => {
    const { AutoTokenizer, AutoModelForSequenceClassification } = await transformers();
    const tokenizer = await AutoTokenizer.from_pretrained(MODEL_ID);
    const model = await AutoModelForSequenceClassification.from_pretrained(MODEL_ID, { dtype: "q8" });
    const labels = model.config.id2label; // {0:'contradiction',1:'entailment',2:'neutral'}
    const idx = Object.fromEntries(Object.entries(labels).map(([k, v]) => [v.toLowerCase(), Number(k)]));
    return { tokenizer, model, idx };
  })().catch((e) => {
    console.warn("[nli] model failed to load:", e.message);
    models.delete(MODEL_ID);
    throw e;
  });
  models.set(MODEL_ID, loading);
  return loading;
}
export const warmupNLI = () => load().catch(() => null);

/**
 * premises: string[]; hypothesis: the claim.
 * Returns [{ entail, contradict, neutral }] aligned with premises.
 */
export async function nli(premises, hypothesis, onProgress, modelId) {
  if (!premises.length) return [];
  const { tokenizer, model, idx } = await load(modelId);
  const out = [];
  const B = 16;
  for (let i = 0; i < premises.length; i += B) {
    const batch = premises.slice(i, i + B);
    const inputs = await tokenizer(batch, {
      text_pair: Array(batch.length).fill(hypothesis),
      padding: true,
      truncation: true,
      max_length: 256,
    });
    const { logits } = await model(inputs);
    for (const row of logits.tolist()) {
      const m = Math.max(...row);
      const e = row.map((x) => Math.exp(x - m));
      const s = e.reduce((a, b) => a + b, 0);
      out.push({ entail: e[idx.entailment] / s, contradict: e[idx.contradiction] / s, neutral: e[idx.neutral] / s });
    }
    onProgress?.(Math.min(premises.length, i + B), premises.length);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Qualifier-aware judging. Small NLI models read any detail the sentence doesn't repeat as a contradiction:
// "died on Thursday" vs "died in 2022", "Prevost was elected pope" vs "...elected pope as Leo XIV".
// So we split off the claim's qualifiers (time phrases and a trailing prepositional phrase). For each
// sentence, qualifiers it doesn't address are dropped from the hypothesis, so a contradiction only counts
// when it is about something the sentence actually talks about.
const MONTHS = "January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec";
const TIME_RE = new RegExp(String.raw
  `\s*\b(?:in|on|during|since|by|from|until|before|after|as of)\s+(?:(?:early|late|mid|the end of|the start of)[\s-]+)?(?:(?:${MONTHS})\.?\s+)?(?:\d{1,2}(?:st|nd|rd|th)?,?\s+)?(?:(?:${MONTHS})\.?\s+)?(?:19|20)\d{2}\b|\s*\b(?:after|within|in)\s+\d+\s+(?:days|weeks|months|years)\b|\s*\b(?:last|this|next)\s+(?:week|month|year)\b|\s*\b(?:yesterday|today)\b`,
  "gi"
);
const yearsIn = (t) => [...t.matchAll(/\b(19|20)\d{2}\b/g)].map((m) => m[0]);
const STOP = new Set("the a an of to in on at for with as by from during after before near is was were be been and or his her their its".split(" "));
const words = (t) => t.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
const PHRASE_RE = /\s+((?:as|during|with|at|near|for|after|before|from|on|in|into|to)\s+[^,]{3,})$/i;

export function claimParts(claim) {
  const quals = (claim.match(TIME_RE) || []).map((t) => ({ text: t.trim(), years: yearsIn(t), toks: words(t).filter((w) => !STOP.has(w)) }));
  let rest = claim.replace(TIME_RE, "").replace(/\s+/g, " ").trim();
  const m = PHRASE_RE.exec(rest);
  if (m && rest.slice(0, m.index).split(" ").length >= 3) {
    quals.push({ text: m[1], years: [], toks: words(m[1]).filter((w) => !STOP.has(w) && w.length > 2) });
    rest = rest.slice(0, m.index);
  }
  // years left in the core name WHICH event ("the 2022 World Cup"); a sentence about other years is about a different event
  return { quals, core: rest, eventYears: yearsIn(rest) };
}
export const splitTime = (claim) => claimParts(claim); // kept for older callers

export async function nliClaim(premises, claim, onProgress, modelId) {
  const { quals, eventYears } = claimParts(claim);
  const qYears = quals.flatMap((q) => q.years);
  // which qualifiers does each sentence address?
  const plans = premises.map((p) => {
    const sy = yearsIn(p), pw = new Set(words(p));
    const keep = quals.filter((q) => (q.years.length ? sy.length > 0 : q.toks.some((t) => pw.has(t))));
    let hyp = claim;
    for (const q of quals) if (!keep.includes(q)) hyp = hyp.replace(q.text, "");
    hyp = hyp.replace(/\s+/g, " ").trim();
    const otherEvent = eventYears.length && sy.length && !sy.some((y) => eventYears.includes(y) || qYears.includes(y));
    return { hyp: hyp.split(" ").length >= 3 ? hyp : claim, dropped: keep.length < quals.length, otherEvent };
  });
  const hyps = [...new Set([claim, ...plans.map((p) => p.hyp)])];
  const scored = new Map();
  let done = 0;
  for (const h of hyps) {
    const idx = plans.map((p, i) => (h === claim || p.hyp === h ? i : -1)).filter((i) => i >= 0);
    const res = await nli(idx.map((i) => premises[i]), h, null, modelId);
    idx.forEach((i, k) => scored.set(`${h}\u0000${i}`, res[k]));
    done += idx.length;
    onProgress?.(Math.min(premises.length, Math.round((done * premises.length) / (premises.length + plans.filter((p) => p.hyp !== claim).length))), premises.length);
  }
  return plans.map((p, i) => {
    const f = scored.get(`${claim}\u0000${i}`);
    let r = f;
    if (p.hyp !== claim) {
      const c = scored.get(`${p.hyp}\u0000${i}`);
      r = { entail: Math.max(f.entail, c.entail * 0.85), contradict: Math.min(f.contradict, c.contradict), neutral: f.neutral };
    }
    if (p.otherEvent) r = { ...r, contradict: r.contradict * 0.3 };
    return r;
  });
}

/**
 * Entailment between our claim and each fact-checker's rated claim, in both directions.
 * fwd: rated claim => ours;  back: ours => rated claim. See ratingApplies() in verdict.js for how they're used.
 */
export async function claimLinks(claim, ratedClaims, modelId) {
  if (!ratedClaims.length) return [];
  const fwd = await nli(ratedClaims, claim, null, modelId);
  const out = [];
  for (let i = 0; i < ratedClaims.length; i++) {
    const back = (await nli([claim], ratedClaims[i], null, modelId))[0];
    out.push({ fwd: fwd[i].entail, back: back.entail });
  }
  return out;
}
