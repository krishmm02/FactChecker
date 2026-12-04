# TruthRadar: free rumour & claim fact-checker

Type a rumour or current-affairs claim. TruthRadar crawls news (global plus your country), fact-checkers,
live Reddit, forums, Mastodon/Bluesky and X posts quoted in news coverage. It **reads every relevant article in
full**, tests each relevant sentence against the claim with AI models that run on the server itself, then
**hears both sides** (news *and* what people are saying) before picking a verdict. No paid APIs.

```bash
npm install
npm start            # http://localhost:3000  (first start downloads ~110 MB of AI models, then cached)
```

Requires Node.js 22.22 or newer. To put it online, see **[DEPLOY.md](DEPLOY.md)** (Oracle Cloud Always Free, about 30 minutes).

## How the verdict is made
1. **Understand.** The question becomes a statement to test ("Did NASA confirm…?" → "NASA confirmed…"). Search queries come from its names and keywords.
2. **Crawl** the sources below within the chosen time window (24h / 7d / 30d / 1y / any).
3. **Read** the ~60 most relevant articles in full (Mozilla Readability). Google News links are decoded to the publisher's page.
4. **Find evidence.** MiniLM sentence embeddings pick the sentences that actually address the claim.
5. **Judge each sentence.** A DeBERTa-v3 natural-language-inference model scores it as *supports / contradicts / neutral*. Reported beliefs ("conspiracy theorists claim…", "my dad believes…") don't count as support.
6. **Hear both sides** (`src/debate.js`):
   - Every source that takes a side, including Reddit comments and social posts, contributes its key sentence as evidence. News is weighted by outlet credibility; comments by upvotes and how specific they are.
   - Evidence that says the same thing is merged into one **argument**, so 50 outlets running one wire story count as one argument with many voices, not 50 proofs.
   - Arguments for and against the same point face off; a later, credible correction beats an earlier report.
   - People's total influence is capped, so a flood of comments can't decide the verdict alone.
   - The page shows the strongest arguments on each side and flags when news and public discussion disagree.
7. **Cache.** With Redis (`REDIS_URL`), a claim asked again, in the same words or reworded, is answered from the earlier check in about 2 seconds (verdicts are kept 20 minutes for 24-hour checks up to 12 hours for "any time"). A different number, year, name or a negation always triggers a fresh check, and **Re-check live** forces one. Search results, article text and sentence scores are cached too, so even fresh checks on overlapping topics run faster.
8. **Optional:** with a free `GEMINI_API_KEY`, Gemini also judges the final debate and counts for half the score.

## Sources
| Source | Key? |
|---|---|
| Google News + Bing News (US, UK, India + your country) | none |
| GDELT global news index | none |
| Fact-checker sites (Snopes, PolitiFact, AFP, Reuters, AP, Full Fact, Alt News, BOOM…) | none |
| Google Fact Check Tools (ClaimReview ratings) | free key: `GOOGLE_FACTCHECK_API_KEY` |
| Reddit posts & comments via the [Arctic Shift](https://arctic-shift.photon-reddit.com) archive | none |
| X: tweets embedded in the news articles read | none |
| Hacker News, Lemmy, Mastodon hashtags, Wikipedia, Wikidata facts | none |
| Bluesky search | free account + app password: `BSKY_HANDLE`, `BSKY_APP_PASSWORD` |
| Gemini debate judge and written explanation (optional) | free key from aistudio.google.com: `GEMINI_API_KEY` |

Put keys in a `.env` file locally (see `.env.example`), or in `/etc/truthradar.env` on the server.

## Accuracy
Measured on a **held-out set of 100 claims** (50 true, 50 false; 8 topics; real events, "near-miss" variants
with the wrong year/person/winner, and popular myths). The method was tuned on a separate 32-claim dev set and
frozen before the test set was run. The whole benchmark was crawled twice, independently. Full report with 95%
confidence intervals, significance tests, calibration, ablations and a model-size comparison:
**[eval/REPORT.md](eval/REPORT.md)**.

| Held-out test (n = 100) | News-only baseline (run 1 / run 2) | Both-sides debate (run 1 / run 2) |
|---|---|---|
| Accuracy (abstain counts as wrong) | 70% / 73% | **74% / 73%** |
| Accuracy when it commits to a verdict | 92.1% / 90.1% | **94.9% / 93.6%** |
| Wrong-way verdicts | 6 / 8 | **4 / 5** |
| ROC AUC of truth score | 96.1% / 95.4% | **96.8% / 96.2%** |
| Myths | 35% / 50% | **60% / 60%** |

Across both runs the debate makes fewer wrong-way calls and ranks claims better, but its overall accuracy is
not reliably higher than the baseline at n = 100. The main weakness is near-miss claims (60%): the model treats
"the same event" as "the same claim". Bigger NLI models (DeBERTa-v3 base/large) make this worse (27% and 13%),
so the small model stays. The "Chance it's true" figure on the site is calibrated on the dev set (calibration
error on the test set 0.173 → 0.085).

**Since run 2:** Wikipedia had been silently blocked (it contributed nothing to either crawl); it is fixed, and
Wikidata facts and date checks were added. Because those fixes were designed after seeing the test set, 60 fresh
claims were written first and scored once with the code frozen:

| Fresh unseen claims (n = 60) | Local model only | With the Gemini judge (live site) |
|---|---|---|
| Accuracy | 58.3% | **90.0%** |
| Wrong-way verdicts | 7 | **2** |

The local model alone is much weaker on unseen claims than the old test set suggested, mainly because old events
get drowned out by newer news. The Gemini blend is strong, but Gemini also knows many facts from training; see
the report for details and caveats.

To re-measure (each crawl takes about a minute per claim; the saved runs are not kept in the repo):
```bash
node eval/run.js --claims test-claims.json --out results-test    # crawl the 100 held-out claims
node eval/run.js --claims claims.json --out results-dev           # crawl the 32 dev claims
node eval/research.js --set "Held-out test=results-test:test-claims.json" --set "Dev (tuning)=results-dev:claims.json" --calibrate-on "Dev (tuning)"
```
`node eval/metrics.js --dir <results> [--debate]` gives a quick summary, and `node eval/renli.js <model> <tag>`
re-judges saved sentences with a different NLI model (`node eval/renli.js Xenova/nli-deberta-v3-base test-base results-test`).

## Limits
- Paywalled and JavaScript-only pages can't be read. Their headline and snippet still count, at lower weight.
- NLI judges sentence meaning, not facts. The evidence links and arguments are shown so you can check the reasoning.
- Labels in the benchmark are settled facts; breaking rumours, where evidence is still emerging, are harder.
- Direct X/Twitter search has no free route (the API is paid and public Nitter mirrors are down).
