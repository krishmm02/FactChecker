// Optional: a written explanation from Google Gemini's free tier (key from https://aistudio.google.com/apikey).
// Without a key everything runs locally. With one, Gemini also judges the final debate (half the score).

export const hasGemini = () => Boolean(process.env.GEMINI_API_KEY);

// Google retires model names and the free tier gets busy, so try a short list: GEMINI_MODEL first (if set), then
// current Flash models. A busy (503), rate-limited (429) or retired (404) model moves on to the next one.
const MODELS = () => [...new Set([process.env.GEMINI_MODEL, "gemini-3.8-flash", "gemini-flash-latest", "gemini-3.5-flash", "gemini-3.1-flash-lite"].filter(Boolean))];

async function callGemini(prompt, generationConfig) {
  const errors = [];
  for (const model of MODELS()) {
    let res;
    try {
      res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig }),
        signal: AbortSignal.timeout(+process.env.GEMINI_TIMEOUT_MS || 60000),
      });
    } catch (e) {
      errors.push(`${model}: ${e.name === "TimeoutError" ? "timed out" : e.message}`);
      continue; // slow or unreachable: try the next model
    }
    const j = await res.json().catch(() => ({}));
    if (res.ok) return j.candidates?.[0]?.content?.parts?.map((p) => p.text).join("").trim() || "";
    errors.push(`${model}: ${(j?.error?.message || `HTTP ${res.status}`).split("\n")[0].slice(0, 120)}`);
    if (![404, 429, 500, 503].includes(res.status)) break; // bad key or bad request: other models won't help
  }
  throw new Error(`Gemini unavailable (${errors.join(" | ")})`);
}

export async function explainWithGemini(claim, verdict, evidence) {
  const lines = evidence
    .slice(0, 40)
    .map((e, i) => `[${i + 1}] ${e.stance.toUpperCase()} · ${e.outlet} (${e.kind}, ${e.credibility}) · ${e.date || "n.d."}\n"${e.quote}"`)
    .join("\n");
  const prompt = `You are a neutral fact-checker. A local model read the articles below and scored the claim ${verdict.truth_score}/100 (${verdict.verdict}).
Write a clear 3-5 sentence explanation for a general reader of what the evidence shows, mentioning the most credible sources by name. If the evidence is thin or one-sided only because of who covered it, say so. Do not invent facts beyond the quotes.

CLAIM: ${claim}

EVIDENCE (quotes the model found most relevant):
${lines}`;
  return callGemini(prompt, { temperature: 0.2, maxOutputTokens: 1500 });
}

/**
 * Debate judge: given the strongest arguments on each side (from news, fact-checkers and people), decide which
 * side's evidence actually holds up — reading what the quotes imply, not just what they say.
 * Returns { side: "true"|"false"|"undecided", confidence: 0..1, reason }.
 */
export async function judgeDebateWithGemini(claim, args) {
  const fmt = (a, i, tag) =>
    `${tag}${i + 1}. "${a.text}"\n    voices: ${a.voices.media} news, ${a.voices.factcheck} fact-checkers, ${a.voices.people} people; e.g. ${a.sources.slice(0, 3).map((s) => `${s.outlet} (${s.voice}${s.date ? ", " + String(s.date).slice(0, 10) : ""})`).join("; ")}`;
  const prompt = `You are judging a debate about whether a claim is TRUE. Each argument below was extracted automatically from news articles, fact-checks, and public comments; some extractions are noisy (a sentence that only mentions the claim, a joke, a quote of someone else's belief). Read between the lines:
- Ignore arguments that merely restate, report, joke about, or ask about the claim without asserting it.
- Prefer specific, checkable evidence (dates, official statements, primary sources) over volume or emotion.
- A later correction beats an earlier report. Many voices repeating one point is still one point.
- Public comments matter when they add evidence the news left out (e.g. "that photo is from 2019"), not as a vote.
Decide which side's best evidence survives. Reply with ONLY a JSON object: {"side":"true"|"false"|"undecided","confidence":0.0-1.0,"reason":"<two sentences>"}

CLAIM: ${claim}

ARGUMENTS THAT IT IS TRUE:
${args.true.map((a, i) => fmt(a, i, "T")).join("\n") || "(none)"}

ARGUMENTS THAT IT IS FALSE:
${args.false.map((a, i) => fmt(a, i, "F")).join("\n") || "(none)"}`;
  const text = await callGemini(prompt, { temperature: 0, maxOutputTokens: 1500, responseMimeType: "application/json" });
  const out = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
  const side = ["true", "false", "undecided"].includes(out.side) ? out.side : "undecided";
  return { side, confidence: Math.max(0, Math.min(1, +out.confidence || 0)), reason: String(out.reason || "").slice(0, 600) };
}
