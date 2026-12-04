# TruthRadar evaluation report

**Run 2: 2026-12-03.** All 132 claims (100 held-out test + 32 dev) were crawled again from scratch, and every
method below was scored on that same crawl. The first run (2026-11-29) is kept in
[REPORT-2026-11-29.md](REPORT-2026-11-29.md).

## Update (2026-12-04): a fresh unseen test set, and the Gemini judge measured

Every change since run 1 was designed after seeing the old test set's error types, so its numbers are optimistic.
To get an honest number, 60 new claims (30 true, 30 false: 30 events, 20 near-misses, 10 myths) were written and
committed before any further change ([fresh-claims.json](fresh-claims.json), commit 588ed09), crawled once, and
the code was frozen ([frozen-config-fresh.md5](frozen-config-fresh.md5)) before their results were looked at.

**Local model only (no LLM):**

| Fresh claims (n = 60) | Before Dec 3 | + Wikidata/Wikipedia + date check | + publication-date rule + question filter |
|---|---|---|---|
| Accuracy (abstain = wrong) | 58.3% | 58.3% | 58.3% |
| Accuracy when it commits | 77.8% | 79.5% | **83.3%** |
| Wrong-way verdicts | 10 | 9 | **7** |
| ROC AUC | 79.8% | 82.2% | **85.4%** |

The changes make the system more careful (fewer confident mistakes, better ranking) but not right more often,
and on unseen claims the local model is much weaker than the old test set suggested (58% vs 73-79%).
The main new failure: **old events drowned out by newer news.** The benchmark is crawled in late 2026 with a
10-year window, so "Alcaraz won Wimbledon in 2024" meets 2026 headlines ("Alcaraz withdraws from Wimbledon") and
"Real Madrid won the 2024 Champions League" meets 2025 reports of their elimination. Wikidata had the right
answer for the latter but was outvoted. Myths with little debunking coverage stay undecided.

**With the Gemini debate judge (as deployed: half local score, half Gemini's verdict on the top arguments):**

| | Local only | Gemini alone | Blend (live site) |
|---|---|---|---|
| Fresh, n = 60: accuracy | 58.3% | 91.7% | **90.0%** |
| Fresh: wrong-way | 7 | 3 | **2** |
| Old test, n = 100: accuracy | 79.0% | 96.0% | **98.0%** |
| Old test: wrong-way | 4 | 0 | **0** |
| Dev, n = 32: accuracy | 84.4% | 96.9% | **96.9%** |

(Gemini 3.8 Flash, free tier; 2-4 claims per set got no answer when the daily quota ran out and fall back to the
local score.) Caveat: Gemini already knows many of these facts from its training, so this measures the judge as
deployed, not only how well it reads the arguments. A closed-book run (Gemini with no evidence) is needed to
separate the two. When the free quota runs out, the site silently falls back to the local score.

**Calibration:** on the fresh claims "Chance it's true" is overconfident on the false side (claims shown as ~5%
likely were true 20% of the time; ECE 0.133 vs 0.069 on the old test). Refitting on all 192 claims did not help
on average across held-out sets (leave-one-set-out ECE ~0.100 vs ~0.095), so the fit was left unchanged.

## Update (2026-12-03, later): reference facts and a date check

Two changes, measured on the run-2 crawl without re-crawling the news (`eval/addrefs.js` fetches the reference
pages and judges their sentences exactly as the pipeline does):

- **Wikipedia was silently broken during both crawls.** The app sent a browser User-Agent, which Wikimedia
  rejects (HTTP 429), so 0 of 132 claims got any Wikipedia evidence. It now identifies itself and reads whole
  articles instead of only the intro.
- **New source: Wikidata facts.** The claim's events and names ("2024 Copa América", "UEFA Euro 2024") are
  looked up and their structured facts written out as sentences ("Spain men's national football team won the
  UEFA Euro 2024.") for the NLI model to test against.
- **Date check on support.** A sentence that names only other years ("Argentina won the 2022 World Cup"), or
  has no year and was published before the claim's year, keeps 25% of its support for a claim about 2018.

| Held-out test (n = 100) | Run 2 | + date check | + date check + Wikipedia + Wikidata |
|---|---|---|---|
| Accuracy (abstain = wrong) | 73.0% | 74.0% | **78.0%** |
| Accuracy when it commits | 93.6% | 94.9% | **95.1%** |
| Wrong-way verdicts | 5 | 4 | 4 |
| False claims caught | 30 / 50 | 31 / 50 | **34 / 50** |
| ROC AUC | 96.2% | 96.4% | 96.8% |

5 claims fixed, 0 broken (exact McNemar p = 0.06): Brazil / 2024 Copa América, Los Angeles / 2024 Olympics,
Trump dropping out of the 2024 race, Sweden leaving the EU (all now false) and Harry & Meghan stepping back
(now true). Wikipedia alone also fixed claims but added one wrong-way verdict; together with Wikidata it didn't.
Dev (n = 32) was unchanged by every variant.

**Caveat:** this is no longer a clean held-out result. The test set was frozen before run 1, but these fixes
were designed after seeing its error types (near-misses, myths). No number was tuned on it (the 25% and the
reference weight of 0.5 were set beforehand, and dev showed no change), but a fresh set of unseen claims is
needed to confirm the gain.

## Summary of run 2

**1. The production model (DeBERTa-v3 xsmall) holds up on a fresh crawl.**

| Held-out test (n = 100) | Run 1 (Nov 29) | Run 2 (Dec 3) |
|---|---|---|
| Accuracy (abstain = wrong) | 74.0% | 73.0% |
| Accuracy when it commits | 94.9% | 93.6% |
| Wrong-way verdicts | 4 | 5 |
| ROC AUC | 96.8% | 96.2% |

The both-sides debate still makes fewer wrong-way calls than the news-only baseline (5 vs 8) and ranks claims
better (AUC 96.2% vs 95.4%), but its overall accuracy gain did not repeat (+4 points in run 1, 0 in run 2;
McNemar p = 1.0). With n = 100, differences of a few points are within noise.

**2. Bigger NLI models are worse as a drop-in replacement.** Same crawl, same sentences, only the model changed:

| Held-out test (n = 100) | xsmall (production) | base | large |
|---|---|---|---|
| Accuracy | **73%** | 65% | 58% |
| Wrong-way verdicts | **5** | 14 | 19 |
| Real events | 86% | 96% | 96% |
| Myths | **60%** | 45% | 30% |
| Near-miss (wrong year/winner) | **60%** | 27% | 13% |
| Speed (laptop CPU, same 7,474 dev sentences) | 21 ms/sentence | 49 ms | 142 ms |

Bigger models recognise true events better but read "the same event" as "the same claim" even more strongly,
so near-miss claims ("Argentina won the **2018** World Cup") collapse. The pipeline's near-miss safeguards were
tuned around xsmall's more cautious scores. Conclusion: keep xsmall; fix near-misses with claim decomposition
(check each date/name/number separately) before revisiting model size. Full tables:
[REPORT-nli-base.md](REPORT-nli-base.md), [REPORT-nli-large.md](REPORT-nli-large.md).

**3. Calibration is now live.** Symmetric Platt scaling (P = sigmoid(a · (score/100 − 0.5)), a = 14.63, fitted
on the 32 dev claims only) halves the calibration error on the held-out set: ECE 0.173 → 0.085, Brier
0.109 → 0.088. Symmetric means a score of 50 (no evidence) stays at 50%; the run-1 fit had learned an offset
that would have shown evidence-free claims as "82% likely true". Shown on the site as "Chance it's true".

---

# Full results of run 2 (production model, xsmall)


Generated 2026-12-03. Binary claims (true/false). A verdict of TRUE/MOSTLY_TRUE counts as "true", FALSE/MOSTLY_FALSE as "false", MIXED/UNVERIFIED as abstain.
Confidence intervals are 95% percentile bootstrap over claims (2000 resamples). P(true) = truth score / 100.

**Metrics.** *Accuracy* counts abstentions as errors. *Selective accuracy* is accuracy on committed verdicts only. *Wrong-way* = committed verdicts that point the wrong direction (the costly error for a fact-checker). *Macro-F1* treats abstentions as misses. *AUC* = probability a random true claim scores higher than a random false one. *Brier* and *ECE* measure calibration of P(true) (lower is better). *AURC* = area under the risk–coverage curve when claims are ranked by the system's confidence (lower is better). *Forced acc.* = accuracy if the system had to call every claim (score ≥ 50 → true).

## Held-out test  (n = 100)

| Method | Accuracy [95% CI] | Coverage | Selective acc. | Wrong-way | Macro-F1 [95% CI] | AUC [95% CI] | Brier ↓ | ECE ↓ | AURC ↓ | Forced acc. |
|---|---|---|---|---|---|---|---|---|---|---|
| Original: news-only source sum | 73.0% [64.0%, 80.0%] | 81.0% | 90.1% | 8 | 79.6% [70.9%, 85.6%] | 95.4% [91.6%, 98.3%] | 0.114 | 0.141 | 0.053 | 85.0% |
| **New: both-sides debate (full)** | 73.0% [64.0%, 81.0%] | 78.0% | 93.6% | 5 | 81.4% [74.2%, 87.9%] | 96.2% [92.3%, 99.1%] | 0.109 | 0.173 | 0.046 | 85.0% |
|   − people's comments/posts | 72.0% [64.0%, 80.0%] | 78.0% | 92.3% | 6 | 80.3% [72.6%, 86.6%] | 95.6% [91.1%, 98.7%] | 0.113 | 0.156 | 0.053 | 84.0% |
|   − argument clustering | 77.0% [68.0%, 85.0%] | 82.0% | 93.9% | 5 | 83.8% [76.9%, 89.8%] | 96.1% [92.3%, 99.1%] | 0.107 | 0.160 | 0.043 | 86.0% |
|   − head-to-head rebuttal | 75.0% [66.0%, 83.0%] | 80.0% | 93.8% | 5 | 82.5% [74.7%, 88.6%] | 96.1% [92.1%, 99.0%] | 0.110 | 0.175 | 0.040 | 88.0% |
|   − reported-belief filter | 71.0% [62.0%, 79.0%] | 77.0% | 92.2% | 6 | 79.3% [71.2%, 85.9%] | 95.2% [91.0%, 98.6%] | 0.116 | 0.165 | 0.053 | 84.0% |
|   − crowd cap | 73.0% [65.0%, 81.0%] | 78.0% | 93.6% | 5 | 81.4% [74.0%, 87.8%] | 96.3% [92.2%, 99.1%] | 0.109 | 0.172 | 0.046 | 85.0% |
| Source sum + reported-belief filter | 76.0% [68.0%, 83.0%] | 83.0% | 91.6% | 7 | 82.4% [74.3%, 88.0%] | 96.2% [92.5%, 98.7%] | 0.107 | 0.150 | 0.043 | 87.0% |

**New vs original (paired).** Accuracy Δ = 0.0% [-5.0%, 5.0%]; AUC Δ = 0.8% [-0.8%, 3.1%]; Brier improvement = 0.005 [-0.005, 0.017]. McNemar exact test on per-claim correctness: new right/original wrong = 4, original right/new wrong = 4, p = 1.000.

**By topic**

| Topic | n | Original acc. | New acc. | New wrong-way | New abstain |
|---|---|---|---|---|---|
| business | 3 | 100% | 100% | 0 | 0 |
| celebrity | 16 | 75% | 75% | 1 | 3 |
| disaster | 7 | 57% | 57% | 0 | 3 |
| health | 10 | 80% | 70% | 0 | 3 |
| politics | 27 | 74% | 81% | 1 | 4 |
| science | 11 | 73% | 64% | 2 | 2 |
| sports | 18 | 61% | 61% | 1 | 6 |
| tech | 8 | 88% | 88% | 0 | 1 |

**By claim type**

| Type | n | Original acc. | New acc. | New wrong-way | New abstain |
|---|---|---|---|---|---|
| event | 50 | 90% | 86% | 1 | 6 |
| myth | 20 | 50% | 60% | 1 | 7 |
| near-miss | 30 | 60% | 60% | 3 | 9 |

**By region**

| Region | n | Original acc. | New acc. | New wrong-way | New abstain |
|---|---|---|---|---|---|
| AU | 2 | 100% | 100% | 0 | 0 |
| CA | 2 | 100% | 100% | 0 | 0 |
| GB | 8 | 75% | 63% | 1 | 2 |
| IN | 4 | 50% | 75% | 1 | 0 |
| US | 84 | 73% | 73% | 3 | 20 |

**Post-hoc calibration** (Platt scaling fit on "Dev (tuning)" only; ranking metrics are unchanged by construction): free offset (a = 14.58, b = 0.06): Brier 0.109 → 0.089, ECE 0.173 → 0.087. Symmetric (a = 14.63, b = 0, so score 50 stays at 50%): Brier → 0.088, ECE → 0.085.

**Calibration of the new method** (P(true) bins)

| P(true) bin | n | mean P(true) | observed fraction true |
|---|---|---|---|
| 0–0.1 | 2 | 0.07 | 0.00 |
| 0.1–0.2 | 9 | 0.15 | 0.00 |
| 0.2–0.3 | 9 | 0.23 | 0.11 |
| 0.3–0.4 | 11 | 0.33 | 0.00 |
| 0.4–0.5 | 8 | 0.43 | 0.13 |
| 0.5–0.6 | 12 | 0.52 | 0.25 |
| 0.6–0.7 | 8 | 0.65 | 0.75 |
| 0.7–0.8 | 12 | 0.75 | 0.83 |
| 0.8–0.9 | 21 | 0.85 | 1.00 |
| 0.9–1 | 8 | 0.92 | 1.00 |

**Selective prediction (new method):** accuracy of forced calls on the most-confident fraction of claims

| Coverage | 25% | 50% | 75% | 90% | 100% |
|---|---|---|---|---|---|
| Accuracy | 100% | 96% | 92% | 89% | 85% |

Latency per check: mean 401 s, median 47 s, p90 67 s.

**Every miss of the new method** (27)

| ID | Label | Verdict | Score | Conf | Original verdict | Claim |
|---|---|---|---|---|---|---|
| F007 | F | UNVERIFIED | 47 | 17 | MIXED | Did Brazil win the 2024 Copa America? |
| F009 | F | MIXED | 50 | 22 | MIXED | Did Los Angeles host the 2024 Summer Olympics? |
| F012 | F | UNVERIFIED | 50 | 0 | UNVERIFIED | Did Lewis Hamilton win the 2023 Formula 1 world championship? |
| F014 | F | MIXED | 51 | 37 | MIXED | Did Prince William become king? |
| F017 | F | MOSTLY_TRUE | 70 | 51 | MOSTLY_TRUE | Did Japan join NATO? |
| F018 | F | MOSTLY_TRUE | 62 | 21 | MOSTLY_TRUE | Did India land a spacecraft on Mars in 2023? |
| F020 | F | MIXED | 41 | 33 | MOSTLY_FALSE | Did the WHO declare mpox a pandemic in 2024? |
| F024 | F | UNVERIFIED | 47 | 14 | UNVERIFIED | Did Donald Trump drop out of the 2024 presidential race? |
| F031 | F | UNVERIFIED | 50 | 0 | UNVERIFIED | Do airplane chemtrails spray mind-control chemicals? |
| F033 | F | UNVERIFIED | 53 | 3 | UNVERIFIED | Did Bill Gates plan the COVID-19 pandemic to depopulate the world? |
| F034 | F | MOSTLY_TRUE | 67 | 22 | TRUE | Do humans only use 10 percent of their brains? |
| F036 | F | UNVERIFIED | 41 | 10 | UNVERIFIED | Was the Titanic secretly swapped with the Olympic and sunk for insurance money? |
| F039 | F | UNVERIFIED | 52 | 15 | MOSTLY_TRUE | Did Paul McCartney die in 1966 and get replaced by a lookalike? |
| F043 | F | MIXED | 50 | 39 | MIXED | Did Kim Jong Un die in 2020? |
| F044 | F | MOSTLY_TRUE | 79 | 79 | MOSTLY_TRUE | Did Queen Elizabeth II die in 2021? |
| F046 | F | UNVERIFIED | 40 | 11 | UNVERIFIED | Did a tsunami destroy Tokyo in 2024? |
| F047 | F | UNVERIFIED | 41 | 11 | UNVERIFIED | Did the Eiffel Tower catch fire and collapse in 2019? |
| F048 | F | UNVERIFIED | 50 | 0 | UNVERIFIED | Did Twitter shut down permanently in 2023? |
| F049 | F | MIXED | 56 | 50 | MOSTLY_TRUE | Did Lionel Messi retire from football in 2023? |
| F050 | F | UNVERIFIED | 42 | 16 | UNVERIFIED | Did Sweden leave the European Union? |
| T012 | T | MIXED | 55 | 50 | MIXED | Did Sheikh Hasina resign as Bangladesh prime minister in 2024? |
| T025 | T | MIXED | 59 | 50 | MOSTLY_TRUE | Were Boeing Starliner astronauts Butch Wilmore and Suni Williams stuck on the ISS for months? |
| T027 | T | MIXED | 42 | 44 | MIXED | Did the WHO end the COVID-19 global health emergency in May 2023? |
| T030 | T | MIXED | 53 | 32 | MOSTLY_TRUE | Did Argentina win the 2024 Copa America? |
| T036 | T | FALSE | 20 | 66 | MOSTLY_FALSE | Did Max Verstappen win the 2023 Formula 1 world championship? |
| T037 | T | MIXED | 60 | 39 | MIXED | Did Spain win the 2023 FIFA Women's World Cup? |
| T041 | T | MIXED | 60 | 23 | MOSTLY_TRUE | Did Prince Harry and Meghan Markle step back as senior royals? |

## Dev (tuning)  (n = 32)

| Method | Accuracy [95% CI] | Coverage | Selective acc. | Wrong-way | Macro-F1 [95% CI] | AUC [95% CI] | Brier ↓ | ECE ↓ | AURC ↓ | Forced acc. |
|---|---|---|---|---|---|---|---|---|---|---|
| Original: news-only source sum | 81.3% [68.7%, 93.8%] | 84.4% | 96.3% | 1 | 87.7% [77.1%, 95.7%] | 98.0% [92.9%, 100.0%] | 0.079 | 0.213 | 0.020 | 90.6% |
| **New: both-sides debate (full)** | 84.4% [71.9%, 96.9%] | 87.5% | 96.4% | 1 | 90.0% [79.8%, 98.0%] | 98.8% [95.2%, 100.0%] | 0.077 | 0.170 | 0.017 | 90.6% |
|   − people's comments/posts | 78.1% [62.5%, 93.8%] | 81.3% | 96.2% | 1 | 86.2% [74.4%, 94.5%] | 97.7% [92.1%, 100.0%] | 0.086 | 0.172 | 0.023 | 87.5% |
|   − argument clustering | 87.5% [75.0%, 96.9%] | 90.6% | 96.6% | 1 | 91.7% [81.9%, 98.5%] | 98.8% [95.2%, 100.0%] | 0.070 | 0.179 | 0.014 | 93.8% |
|   − head-to-head rebuttal | 78.1% [62.5%, 90.6%] | 78.1% | 100.0% | 0 | 87.7% [76.2%, 95.2%] | 98.8% [95.2%, 100.0%] | 0.076 | 0.157 | 0.013 | 90.6% |
|   − reported-belief filter | 81.3% [65.6%, 93.8%] | 84.4% | 96.3% | 1 | 88.0% [77.6%, 96.3%] | 98.4% [94.2%, 100.0%] | 0.085 | 0.180 | 0.019 | 90.6% |
|   − crowd cap | 84.4% [71.9%, 96.9%] | 87.5% | 96.4% | 1 | 90.0% [79.8%, 98.1%] | 98.8% [95.2%, 100.0%] | 0.074 | 0.166 | 0.017 | 90.6% |
| Source sum + reported-belief filter | 84.4% [71.9%, 96.9%] | 87.5% | 96.4% | 1 | 89.8% [79.6%, 97.7%] | 98.4% [94.1%, 100.0%] | 0.072 | 0.202 | 0.018 | 90.6% |

**New vs original (paired).** Accuracy Δ = 3.1% [-6.3%, 12.5%]; AUC Δ = 0.8% [0.0%, 3.2%]; Brier improvement = 0.003 [-0.010, 0.019]. McNemar exact test on per-claim correctness: new right/original wrong = 2, original right/new wrong = 1, p = 1.000.

**Post-hoc calibration** (Platt scaling fit on "Dev (tuning)" only; ranking metrics are unchanged by construction): free offset (a = 14.58, b = 0.06): Brier 0.077 → 0.050, ECE 0.170 → 0.088. Symmetric (a = 14.63, b = 0, so score 50 stays at 50%): Brier → 0.049, ECE → 0.088.

**Calibration of the new method** (P(true) bins)

| P(true) bin | n | mean P(true) | observed fraction true |
|---|---|---|---|
| 0–0.1 | 3 | 0.08 | 0.00 |
| 0.1–0.2 | 7 | 0.14 | 0.00 |
| 0.2–0.3 | 1 | 0.20 | 0.00 |
| 0.3–0.4 | 3 | 0.31 | 0.33 |
| 0.4–0.5 | 1 | 0.46 | 0.00 |
| 0.5–0.6 | 3 | 0.52 | 0.33 |
| 0.6–0.7 | 3 | 0.66 | 1.00 |
| 0.7–0.8 | 3 | 0.73 | 1.00 |
| 0.8–0.9 | 5 | 0.84 | 1.00 |
| 0.9–1 | 3 | 0.91 | 1.00 |

**Selective prediction (new method):** accuracy of forced calls on the most-confident fraction of claims

| Coverage | 25% | 50% | 75% | 90% | 100% |
|---|---|---|---|---|---|
| Accuracy | 100% | 100% | 96% | 93% | 91% |

Latency per check: mean 48 s, median 47 s, p90 60 s.

**Every miss of the new method** (5)

| ID | Label | Verdict | Score | Conf | Original verdict | Claim |
|---|---|---|---|---|---|---|
| f12 | F | UNVERIFIED | 50 | 0 | UNVERIFIED | Did Hillary Clinton run a child trafficking ring from a pizza restaurant? |
| f14 | F | MIXED | 50 | 34 | MIXED | Did Cristiano Ronaldo join Inter Miami? |
| f16 | F | MIXED | 46 | 50 | MIXED | Is the Earth flat? |
| t11 | T | MOSTLY_FALSE | 34 | 60 | MOSTLY_FALSE | Did Keir Starmer become UK prime minister in 2024? |
| t16 | T | MIXED | 57 | 49 | MOSTLY_TRUE | Did the WHO declare COVID-19 a pandemic in March 2020? |

## Protocol and caveats

- The debate method's knobs were tuned on the dev set only (32 claims). The held-out test set (100 claims: 50 true, 50 false; 8 topics; event, near-miss and myth types; US/GB/IN/AU/CA regions) was written and the code frozen (eval/frozen-config.md5) before any test claim was run; nothing was changed after seeing test results.
- Labels are established facts as of the run date. Claims are well-documented events and widely debunked myths, so this measures accuracy on verifiable claims, not on breaking rumours where evidence is still emerging.
- Each claim was crawled once, live; sources change over time, so a re-run will differ somewhat. All methods are compared on the same crawl, so comparisons are paired.
- Optional Gemini judge was not used (no key); results are for the fully local pipeline.
