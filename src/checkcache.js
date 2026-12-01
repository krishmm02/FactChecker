// Verdict cache: a claim that was checked recently (same words, or a close paraphrase) is answered from the
// cache instead of crawling again. Guards keep "near-miss" claims apart: a different number/year, a negation or
// a different named entity always means a fresh check.
import { cacheGet, cacheSet, listPush, listAll } from "./cache.js";
import { tokenize, embed, cosine } from "./semantic.js";

const PARAPHRASE_SIM = +process.env.CACHE_PARAPHRASE_SIM || 0.93;
const RECENT_MAX = 300; // paraphrase candidates remembered per region + window

/** How long a verdict stays fresh: short for breaking news, long for settled questions. CACHE_TTL_SCALE stretches it. */
export function verdictTtl(days) {
  const base = days === 1 ? 20 * 60 : days <= 7 ? 60 * 60 : days <= 30 ? 3 * 3600 : 12 * 3600;
  return base * (+process.env.CACHE_TTL_SCALE || 1);
}

const NEG = /\b(not|no|never|none|nobody|neither|nor|without|isn'?t|aren'?t|wasn'?t|weren'?t|didn'?t|doesn'?t|don'?t|hasn'?t|haven'?t|won'?t|can'?t|cannot|fake|hoax|false)\b/gi;
const stem = (w) => (w.length > 4 && w.endsWith("ies") ? w.slice(0, -3) + "y" : w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w);

/** What must match for two claims to share a verdict. */
export function claimFingerprint(plan) {
  const text = plan.claim;
  const neg = (text.match(NEG) || []).length % 2; // "not fake" = positive
  const nums = [...new Set(text.match(/\d+(?:[.,]\d+)?/g) || [])].sort();
  const ents = [...new Set(plan.entities.map((e) => e.toLowerCase()))].sort();
  const words = [...new Set(tokenize(text).map(stem))].sort();
  return { sig: `${neg}|${nums.join(",")}|${words.join(" ")}`, neg, nums: nums.join(","), ents: ents.join("|") };
}

const scope = (region, days) => `${region}:${days}`;
const toB64 = (vec) => Buffer.from(new Float32Array(vec).buffer).toString("base64");
const fromB64 = (s) => {
  const b = Buffer.from(s, "base64");
  return new Float32Array(b.buffer, b.byteOffset, b.length / 4);
};

/** Returns { entry, how: "same keywords"|"paraphrase", sim? } or null. */
export async function findCachedVerdict(plan, region, days) {
  const fp = claimFingerprint(plan);
  const exact = await cacheGet("verdict", scope(region, days) + ":" + fp.sig);
  if (exact) return { entry: exact, how: "same keywords" };

  const recent = await listAll("recent", scope(region, days));
  if (!recent.length) return null;
  const candidates = recent.filter((r) => r.neg === fp.neg && r.nums === fp.nums && r.ents === fp.ents && r.sig !== fp.sig);
  if (!candidates.length) return null;
  const [vec] = (await embed([plan.claim]).catch(() => null)) || [];
  if (!vec) return null;
  let best = null;
  for (const c of candidates) {
    const sim = cosine(vec, fromB64(c.vec));
    if (sim >= PARAPHRASE_SIM && (!best || sim > best.sim)) best = { c, sim };
  }
  if (!best) return null;
  const entry = await cacheGet("verdict", scope(region, days) + ":" + best.c.sig);
  return entry ? { entry, how: "paraphrase", sim: best.sim } : null;
}

/** Save a finished check (all of its progress events, so it can be replayed exactly). */
export async function saveVerdict(plan, region, days, events) {
  const fp = claimFingerprint(plan);
  const ttl = verdictTtl(days);
  const entry = { at: Date.now(), claim: plan.claim, input: plan.input, events };
  await cacheSet("verdict", scope(region, days) + ":" + fp.sig, entry, ttl);
  const [vec] = (await embed([plan.claim]).catch(() => null)) || [];
  if (vec) await listPush("recent", scope(region, days), { sig: fp.sig, neg: fp.neg, nums: fp.nums, ents: fp.ents, vec: toB64(vec) }, RECENT_MAX, ttl);
}
