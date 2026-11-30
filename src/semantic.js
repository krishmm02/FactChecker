import { transformers } from "./hf.js";
// Local, free semantic search: sentence embeddings (all-MiniLM-L6-v2) on CPU.
// Falls back to keyword overlap if the model can't load.

let extractorPromise = null;
let available = true;

function getExtractor() {
  if (!available) return Promise.resolve(null);
  extractorPromise ??= transformers()
    .then((m) => m.pipeline("feature-extraction", "Xenova/all-MiniLM-L6-v2"))
    .catch((e) => {
      console.warn("[semantic] embedding model unavailable, using keyword ranking:", e.message);
      available = false;
      return null;
    });
  return extractorPromise;
}
export const warmupEmbeddings = () => getExtractor();

/** Embed texts -> array of Float32Array (normalized), or null if unavailable. */
export async function embed(texts) {
  const ex = await getExtractor();
  if (!ex) return null;
  const vecs = [];
  for (let i = 0; i < texts.length; i += 32) {
    const out = await ex(texts.slice(i, i + 32).map((t) => String(t).slice(0, 1000)), { pooling: "mean", normalize: true });
    const dim = out.dims[1];
    for (let j = 0; j < out.dims[0]; j++) vecs.push(out.data.slice(j * dim, (j + 1) * dim));
  }
  return vecs;
}

export const cosine = (a, b) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};

const STOP = new Set(
  "a an the is are was were be been being of to in on for with and or but if then that this these those it its as at by from about into over after before did does do really true false rumor rumour rumours rumors claim claims claimed said says say not no yes has have had will would can could should what who whom which when where why how actually just news report reportedly confirm confirmed".split(" ")
);
export const tokenize = (s) =>
  (s || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOP.has(w));

export function lexical(queryToks, text) {
  if (!queryToks.length) return 0;
  const toks = new Set(tokenize(text));
  let hit = 0;
  for (const q of queryToks) if (toks.has(q)) hit++;
  return hit / queryToks.length;
}

/**
 * Score texts against the claim: 0.75 * cosine + 0.25 * keyword overlap.
 * Returns array of scores aligned with texts.
 */
export async function relevance(claim, texts, extraTerms = []) {
  const qToks = [...new Set(tokenize([claim, ...extraTerms].join(" ")))];
  let vecs = null;
  try {
    vecs = await embed([claim, ...texts]);
  } catch (e) {
    console.warn("[semantic] embed failed:", e.message);
  }
  return texts.map((t, i) => {
    const lex = lexical(qToks, t);
    return vecs ? 0.75 * Math.max(0, cosine(vecs[0], vecs[i + 1])) + 0.25 * lex : lex;
  });
}
export const semanticMode = () => (available ? "semantic" : "keyword");

// Topic prototypes used to pick subreddits without any API.
const TOPICS = {
  politics: "government election politician party minister parliament president policy vote law congress",
  celebrity: "celebrity actor actress singer dating affair engaged married divorce pregnant hollywood bollywood",
  health: "health vaccine disease virus doctor hospital medicine cancer covid drug",
  science: "science space nasa asteroid planet climate research scientists study",
  tech: "technology ai company apple google microsoft elon musk software phone",
  business: "business economy market stocks company ceo merger acquisition prices inflation",
  sports: "sports football cricket nba soccer player team match tournament transfer",
  world: "war country international military attack border un treaty conflict",
};
let topicVecs = null;
export async function classifyTopic(claim) {
  const names = Object.keys(TOPICS);
  const v = await embed([claim]).catch(() => null);
  if (!v) return "world";
  topicVecs ??= await embed(names.map((n) => TOPICS[n]));
  let best = "world", bs = -1;
  names.forEach((n, i) => {
    const s = cosine(v[0], topicVecs[i]);
    if (s > bs) (bs = s), (best = n);
  });
  return best;
}
