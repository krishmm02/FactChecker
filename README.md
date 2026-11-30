---
title: TruthRadar
emoji: 📡
colorFrom: indigo
colorTo: blue
sdk: gradio
sdk_version: 6.32.0
python_version: "3.12"
app_file: app.py
pinned: false
short_description: Free AI fact-checker that reads the news for you
---

# TruthRadar: free rumour & claim fact-checker

Type a rumour or current-affairs claim. TruthRadar crawls news (global plus your country), fact-checkers,
live Reddit, Mastodon/Bluesky and X posts quoted in news coverage. It **reads every relevant article in full**
and checks each relevant sentence against the claim with AI models that run on your own computer.
No paid APIs.

```bash
npm install
npm start            # http://localhost:3000  (first start downloads ~100 MB of models, then cached)
```

## How the verdict is made
1. **Understand**: the question is turned into a statement to test ("Did NASA confirm…?" → "NASA confirmed…").
   Search queries come from the names and keywords, and semantic similarity picks a topic.
2. **Crawl** (time window: 24h / 7d / 30d / 1y / any). Items older than the window are dropped.
3. **Read**: the top ~60 relevant articles are opened and their text extracted with Mozilla Readability.
   Google News, MSN and Yahoo links are matched to the publisher's own page through Bing News. Tweets embedded in articles are collected.
4. **Find evidence**: MiniLM sentence embeddings pick the sentences that actually address the claim.
5. **Judge**: an NLI model (DeBERTa-v3, trained on MNLI/SNLI) scores each sentence as
   *supports / contradicts / neutral*. Articles get a stance, and stances are weighted by credibility
   (fact-checkers > established outlets > others). Fact-check ratings for a matching claim count extra.
   Reddit and social posts show public opinion but don't move the score.

## Sources
| Source | Key? |
|---|---|
| Google News + Bing News (US, UK, India + your country) | none |
| GDELT global news index | none (rate-limited per IP) |
| Fact-checker sites (Snopes, PolitiFact, AFP, Reuters, AP, Full Fact, Alt News, BOOM…) | none |
| Google Fact Check Tools (ClaimReview ratings) | free key: `GOOGLE_FACTCHECK_API_KEY` |
| Reddit, newest posts & comments, through the [Arctic Shift](https://arctic-shift.photon-reddit.com) archive | none |
| X: tweets embedded in the news articles read | none |
| Hacker News, Lemmy, Mastodon hashtags, Wikipedia | none |
| Bluesky search | free account + app password: `BSKY_HANDLE`, `BSKY_APP_PASSWORD` |
| Gemini written explanation (optional, the verdict doesn't depend on it) | free key from aistudio.google.com: `GEMINI_API_KEY` |

## Accuracy benchmark
`eval/claims.json` holds 32 claims with known answers: 16 true and 16 false (debunked myths, plus "wrong winner" style variants of true events).
- `npm run eval` crawls and judges every claim with the real pipeline, saving every scored sentence to `eval/results-final/`. It takes about 40 minutes.
- `npm run eval:score` computes the metrics. Scoring is recomputed from the saved sentence scores, so you can measure a change to `src/verdict.js` in seconds without crawling again.
- `node eval/renli.js <model> <tag>` re-judges the saved sentences with a different NLI model.

TRUE/MOSTLY_TRUE count as "true"; FALSE/MOSTLY_FALSE count as "false"; MIXED/UNVERIFIED count as abstaining. An abstention counts as a miss in recall and overall accuracy.

| Claim verdicts | before fixes | after |
|---|---|---|
| Accuracy (abstain = wrong) | 62.5% | **75.0%** |
| Accuracy when it commits | 87.0% | **92.3%** |
| Macro F1 | 72.7% | **82.8%** |
| F1, TRUE / FALSE class | 72.0% / 73.3% | **89.7% / 75.9%** |
| ROC AUC of truth score | 0.893 | **0.947** |
| Precision of a stance from a full-text article | 69.4% | **81.1%** |

What the evaluation found and fixed:
- **Dates and unmentioned details were read as contradictions.** "Queen Elizabeth II died on Thursday" was scored as contradicting "…died in 2022". "Prevost was elected pope" was scored as contradicting "…as Leo XIV". Now each sentence is also tested against the claim minus any qualifiers it doesn't address (`nliClaim` in `src/nli.js`).
- **Other years of the same event were read as contradictions.** A story about the 2026 final was scored against "Argentina won the 2022 World Cup". Contradictions from sentences that only mention other years are now down-weighted.
- **Fact-check ratings were transferred to claims that were merely similar.** "Elon Musk bought Google" rated False was counted against "Elon Musk bought Twitter". A rating now applies only by logic: *False* applies if our claim implies the rated claim, and *True* applies if the rated claim implies ours. A debunked, more specific variant counts at half weight.
- **Old debunks were never retired.** "The Queen is not dead" was correct in Feb 2022. A debunk is now dropped once credible news published later confirms the claim.
- **Questions and fact-check articles quoting a hoax were read as support.** Question sentences are now ignored. A fact-check article's own sentences can only weigh against a claim, never for it, unless its rating matches.
- **Question-to-statement conversion was broken** for verbs it didn't know ("the Titan submersible implode"). Unknown verbs are now detected.
- **Bigger NLI models were tried** (DeBERTa-v3-base, and a FEVER/ANLI fact-verification model). Both were about 2× slower and did not score better, so the small model stays.

Remaining errors are in `eval/wrong-stances.json`.
- **"Story moved on" cases.** "Starmer resigns" (2026) is still read as contradicting "Starmer became PM in 2024".
- **Retrieval bias towards recent news.** Searching "UK left the EU in 2020" mostly returns 2026 Brexit-anniversary coverage.
- **Old myths are mostly undecided rather than wrong.** These include the moon landing, bleach and Pizzagate; news rarely re-reports them.

32 claims is a small test: one claim moves accuracy by about 3 points, and live news changes between runs. Treat the numbers as a guide, not a guarantee.

## Hosting
**Instant temporary link (no account):** while `npm start` is running, run `cloudflared tunnel --url http://localhost:3000`. It prints a public `https://….trycloudflare.com` link that works while your PC and that command stay on.

**Vercel (free Hobby plan):** `vercel.json` sets everything up: the Express app runs as one function with a 300 s limit, and only the Linux AI runtime is bundled.
1. Run `npx vercel login`, then `npx vercel deploy --prod`. Vercel builds on Linux.
2. In Project → Settings → Environment Variables, add `GOOGLE_FACTCHECK_API_KEY` and redeploy.

What's different on Vercel:
- The free plan has 1 vCPU, so a check works to a 210 s budget. It reads fewer articles if time runs short and judges the 450 most relevant sentences. You can change these with `CHECK_BUDGET_MS` and `MAX_SENTENCES`.
- The AI models (~110 MB) download into `/tmp` on each cold start, which adds a few seconds to the first check.
- `vercel deploy --temporary` (no login) does **not** work. It caps requests at 60 s and builds on your own machine, so it bundles the wrong native binaries.

**Permanent and free: Hugging Face Spaces (Gradio SDK)** (free CPU tier: 2 vCPU, 16 GB RAM; the app needs about 1 GB):
1. Sign up at huggingface.co, then go to **New Space**, choose the **Gradio** SDK and the **Blank** template, and set it to Public.
2. Push this repo to the Space: `git remote add space https://huggingface.co/spaces/<you>/truthradar && git push space main`. Use an access token with write rights as the password.
3. In Space **Settings → Variables and secrets**, add `GOOGLE_FACTCHECK_API_KEY` (and optionally `GEMINI_API_KEY`) as **secrets**. `.env` is never uploaded.
4. The Space runs `app.py`, which downloads a checksum-verified Node.js 24 runtime, installs the npm packages, starts the app and proxies port 7860 to it. The first boot takes a few minutes; then it's live at `https://<you>-truthradar.hf.space`.

The same Dockerfile also runs on Render, Railway, Fly.io or any VPS: `docker build -t truthradar . && docker run -p 7860:7860 -e GOOGLE_FACTCHECK_API_KEY=… truthradar`.
Note that the 512 MB free tiers are too small for the local AI models.

Public-traffic limits can be set with environment variables: `MAX_CONCURRENT` (default 2 checks at once; others wait in a queue), `MAX_QUEUE` (20), and `PER_IP_HOUR` (15 checks per visitor per hour).

## Limits
- Paywalled and JavaScript-only pages can't be read. Their headline and snippet still count, at lower weight.
- NLI judges sentence meaning, not facts. Credibility weighting and the evidence links are there so you can check it.
- Direct X/Twitter search has no free route (the API is paid and public Nitter mirrors are down).
