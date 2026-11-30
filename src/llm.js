// Optional: a written explanation from Google Gemini's free tier (key from https://aistudio.google.com/apikey).
// Without a key everything runs locally. With one, Gemini also judges the final debate (half the score).

export const hasGemini = () => Boolean(process.env.GEMINI_API_KEY);

export async function explainWithGemini(claim, verdict, evidence) {
  const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
  const lines = evidence
    .slice(0, 40)
    .map((e, i) => `[${i + 1}] ${e.stance.toUpperCase()} · ${e.outlet} (${e.kind}, ${e.credibility}) · ${e.date || "n.d."}\n"${e.quote}"`)
    .join("\n");
  const prompt = `You are a neutral fact-checker. A local model read the articles below and scored the claim ${verdict.truth_score}/100 (${verdict.verdict}).
Write a clear 3-5 sentence explanation for a general reader of what the evidence shows, mentioning the most credible sources by name. If the evidence is thin or one-sided only because of who covered it, say so. Do not invent facts beyond the quotes.

CLAIM: ${claim}

EVIDENCE (quotes the model found most relevant):
${lines}`;
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.2, maxOutputTokens: 600 } }),
    signal: AbortSignal.timeout(30000),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(j?.error?.message || `Gemini HTTP ${res.status}`);
  return j.candidates?.[0]?.content?.parts?.map((p) => p.text).join("").trim() || "";
}

/**
 * Debate judge: given the strongest arguments on each side (from news, fact-checkers and people), decide which
 * side's evidence actually holds up — reading what the quotes imply, not just what they say.
 * Returns { side: "true"|"false"|"undecided", confidence: 0..1, reason }.
 */
export async function judgeDebateWithGemini(claim, args) {
  const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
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
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0, maxOutputTokens: 400, responseMimeType: "application/json" } }),
    signal: AbortSignal.timeout(30000),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(j?.error?.message || `Gemini HTTP ${res.status}`);
  const text = j.candidates?.[0]?.content?.parts?.map((p) => p.text).join("") || "";
  const out = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
  const side = ["true", "false", "undecided"].includes(out.side) ? out.side : "undecided";
  return { side, confidence: Math.max(0, Math.min(1, +out.confidence || 0)), reason: String(out.reason || "").slice(0, 600) };
}
