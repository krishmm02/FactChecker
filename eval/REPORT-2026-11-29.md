# TruthRadar evaluation report

Generated 2026-11-29. Binary claims (true/false). A verdict of TRUE/MOSTLY_TRUE counts as "true", FALSE/MOSTLY_FALSE as "false", MIXED/UNVERIFIED as abstain.
Confidence intervals are 95% percentile bootstrap over claims (2000 resamples). P(true) = truth score / 100.

**Metrics.** *Accuracy* counts abstentions as errors. *Selective accuracy* is accuracy on committed verdicts only. *Wrong-way* = committed verdicts that point the wrong direction (the costly error for a fact-checker). *Macro-F1* treats abstentions as misses. *AUC* = probability a random true claim scores higher than a random false one. *Brier* and *ECE* measure calibration of P(true) (lower is better). *AURC* = area under the risk–coverage curve when claims are ranked by the system's confidence (lower is better). *Forced acc.* = accuracy if the system had to call every claim (score ≥ 50 → true).

## Held-out test  (n = 100)

| Method | Accuracy [95% CI] | Coverage | Selective acc. | Wrong-way | Macro-F1 [95% CI] | AUC [95% CI] | Brier ↓ | ECE ↓ | AURC ↓ | Forced acc. |
|---|---|---|---|---|---|---|---|---|---|---|
| Original: news-only source sum | 70.0% [60.0%, 78.0%] | 76.0% | 92.1% | 6 | 77.9% [70.2%, 84.3%] | 96.1% [92.6%, 98.7%] | 0.106 | 0.167 | 0.044 | 86.0% |
| **New: both-sides debate (full)** | 74.0% [65.0%, 82.0%] | 78.0% | 94.9% | 4 | 82.4% [75.6%, 88.6%] | 96.8% [93.0%, 99.4%] | 0.099 | 0.180 | 0.029 | 90.0% |
|   − people's comments/posts | 72.0% [63.0%, 80.0%] | 77.0% | 93.5% | 5 | 80.3% [72.8%, 86.8%] | 96.4% [92.6%, 98.9%] | 0.104 | 0.158 | 0.038 | 88.0% |
|   − argument clustering | 73.0% [65.0%, 81.0%] | 77.0% | 94.8% | 4 | 81.8% [75.3%, 88.0%] | 96.9% [93.0%, 99.4%] | 0.098 | 0.162 | 0.031 | 89.0% |
|   − head-to-head rebuttal | 75.0% [67.0%, 83.0%] | 78.0% | 96.2% | 3 | 83.6% [77.6%, 89.2%] | 97.0% [93.5%, 99.4%] | 0.102 | 0.187 | 0.029 | 89.0% |
|   − reported-belief filter | 71.0% [63.0%, 79.0%] | 75.0% | 94.7% | 4 | 80.0% [72.9%, 86.5%] | 96.2% [92.2%, 99.1%] | 0.105 | 0.183 | 0.034 | 90.0% |
|   − crowd cap | 74.0% [66.0%, 82.0%] | 78.0% | 94.9% | 4 | 82.4% [75.6%, 88.6%] | 96.8% [93.1%, 99.4%] | 0.099 | 0.179 | 0.029 | 90.0% |
| Source sum + reported-belief filter | 73.0% [64.0%, 81.0%] | 78.0% | 93.6% | 5 | 80.9% [73.7%, 86.9%] | 96.9% [93.6%, 99.2%] | 0.099 | 0.176 | 0.037 | 87.0% |

**New vs original (paired).** Accuracy Δ = 4.0% [-1.0%, 9.0%]; AUC Δ = 0.7% [-0.9%, 2.9%]; Brier improvement = 0.007 [-0.003, 0.020]. McNemar exact test on per-claim correctness: new right/original wrong = 5, original right/new wrong = 1, p = 0.219.

**By topic**

| Topic | n | Original acc. | New acc. | New wrong-way | New abstain |
|---|---|---|---|---|---|
| business | 3 | 100% | 100% | 0 | 0 |
| celebrity | 16 | 69% | 81% | 1 | 2 |
| disaster | 7 | 57% | 57% | 0 | 3 |
| health | 10 | 70% | 80% | 0 | 2 |
| politics | 27 | 74% | 81% | 1 | 4 |
| science | 11 | 64% | 64% | 1 | 3 |
| sports | 18 | 61% | 56% | 1 | 7 |
| tech | 8 | 88% | 88% | 0 | 1 |

**By claim type**

| Type | n | Original acc. | New acc. | New wrong-way | New abstain |
|---|---|---|---|---|---|
| event | 50 | 90% | 88% | 1 | 5 |
| myth | 20 | 35% | 60% | 1 | 7 |
| near-miss | 30 | 60% | 60% | 2 | 10 |

**By region**

| Region | n | Original acc. | New acc. | New wrong-way | New abstain |
|---|---|---|---|---|---|
| AU | 2 | 100% | 100% | 0 | 0 |
| CA | 2 | 100% | 100% | 0 | 0 |
| GB | 8 | 75% | 75% | 1 | 1 |
| IN | 4 | 75% | 75% | 0 | 1 |
| US | 84 | 68% | 73% | 3 | 20 |

**Post-hoc calibration** (Platt scaling fit on "Dev (tuning)" only, a = 24.32, b = 1.50): Brier 0.099 → 0.098, ECE 0.180 → 0.109. Ranking metrics (AUC, accuracy) are unchanged by construction.

**Calibration of the new method** (P(true) bins)

| P(true) bin | n | mean P(true) | observed fraction true |
|---|---|---|---|
| 0–0.1 | 1 | 0.08 | 0.00 |
| 0.1–0.2 | 7 | 0.14 | 0.00 |
| 0.2–0.3 | 14 | 0.24 | 0.07 |
| 0.3–0.4 | 14 | 0.34 | 0.00 |
| 0.4–0.5 | 8 | 0.43 | 0.13 |
| 0.5–0.6 | 8 | 0.53 | 0.38 |
| 0.6–0.7 | 8 | 0.65 | 0.75 |
| 0.7–0.8 | 11 | 0.76 | 1.00 |
| 0.8–0.9 | 17 | 0.85 | 0.94 |
| 0.9–1 | 12 | 0.91 | 1.00 |

**Selective prediction (new method):** accuracy of forced calls on the most-confident fraction of claims

| Coverage | 25% | 50% | 75% | 90% | 100% |
|---|---|---|---|---|---|
| Accuracy | 100% | 98% | 96% | 94% | 90% |

Latency per check: mean 58 s, median 48 s, p90 74 s.

**Every miss of the new method** (26)

| ID | Label | Verdict | Score | Conf | Original verdict | Claim |
|---|---|---|---|---|---|---|
| F002 | F | MIXED | 45 | 48 | MOSTLY_TRUE | Did Ukraine join NATO in 2024? |
| F007 | F | MIXED | 39 | 24 | MIXED | Did Brazil win the 2024 Copa America? |
| F010 | F | MIXED | 43 | 48 | MIXED | Did Kylian Mbappe join Liverpool? |
| F014 | F | MIXED | 43 | 39 | MIXED | Did Prince William become king? |
| F017 | F | MOSTLY_TRUE | 63 | 40 | MOSTLY_TRUE | Did Japan join NATO? |
| F018 | F | UNVERIFIED | 46 | 18 | UNVERIFIED | Did India land a spacecraft on Mars in 2023? |
| F024 | F | MIXED | 41 | 23 | MIXED | Did Donald Trump drop out of the 2024 presidential race? |
| F030 | F | UNVERIFIED | 38 | 14 | UNVERIFIED | Is global warming a hoax invented by scientists? |
| F031 | F | UNVERIFIED | 50 | 0 | UNVERIFIED | Do airplane chemtrails spray mind-control chemicals? |
| F033 | F | UNVERIFIED | 53 | 3 | UNVERIFIED | Did Bill Gates plan the COVID-19 pandemic to depopulate the world? |
| F034 | F | MOSTLY_TRUE | 67 | 23 | TRUE | Do humans only use 10 percent of their brains? |
| F036 | F | UNVERIFIED | 41 | 10 | UNVERIFIED | Was the Titanic secretly swapped with the Olympic and sunk for insurance money? |
| F039 | F | UNVERIFIED | 52 | 15 | MOSTLY_TRUE | Did Paul McCartney die in 1966 and get replaced by a lookalike? |
| F044 | F | TRUE | 80 | 80 | MOSTLY_TRUE | Did Queen Elizabeth II die in 2021? |
| F045 | F | UNVERIFIED | 34 | 21 | UNVERIFIED | Did Argentina win the 2018 FIFA World Cup? |
| F046 | F | UNVERIFIED | 33 | 21 | UNVERIFIED | Did a tsunami destroy Tokyo in 2024? |
| F047 | F | UNVERIFIED | 50 | 0 | UNVERIFIED | Did the Eiffel Tower catch fire and collapse in 2019? |
| F048 | F | UNVERIFIED | 50 | 0 | UNVERIFIED | Did Twitter shut down permanently in 2023? |
| F049 | F | MIXED | 45 | 48 | MIXED | Did Lionel Messi retire from football in 2023? |
| F050 | F | UNVERIFIED | 36 | 17 | UNVERIFIED | Did Sweden leave the European Union? |
| T012 | T | MIXED | 59 | 53 | MIXED | Did Sheikh Hasina resign as Bangladesh prime minister in 2024? |
| T027 | T | MIXED | 42 | 45 | MIXED | Did the WHO end the COVID-19 global health emergency in May 2023? |
| T030 | T | MIXED | 59 | 44 | MOSTLY_TRUE | Did Argentina win the 2024 Copa America? |
| T034 | T | MIXED | 55 | 45 | MIXED | Did the Kansas City Chiefs win Super Bowl LVIII? |
| T036 | T | MOSTLY_FALSE | 25 | 55 | MOSTLY_FALSE | Did Max Verstappen win the 2023 Formula 1 world championship? |
| T037 | T | MIXED | 60 | 41 | MIXED | Did Spain win the 2023 FIFA Women's World Cup? |

## Dev (tuning)  (n = 32)

| Method | Accuracy [95% CI] | Coverage | Selective acc. | Wrong-way | Macro-F1 [95% CI] | AUC [95% CI] | Brier ↓ | ECE ↓ | AURC ↓ | Forced acc. |
|---|---|---|---|---|---|---|---|---|---|---|
| Original: news-only source sum | 78.1% [62.5%, 90.6%] | 81.3% | 96.2% | 1 | 86.0% [74.7%, 95.0%] | 97.7% [91.7%, 100.0%] | 0.082 | 0.202 | 0.014 | 96.9% |
| **New: both-sides debate (full)** | 87.5% [75.0%, 96.9%] | 87.5% | 100.0% | 0 | 93.3% [85.6%, 98.6%] | 99.6% [98.2%, 100.0%] | 0.068 | 0.192 | 0.009 | 96.9% |
|   − people's comments/posts | 78.1% [65.6%, 90.6%] | 78.1% | 100.0% | 0 | 87.7% [77.1%, 95.2%] | 98.6% [94.7%, 100.0%] | 0.077 | 0.207 | 0.010 | 96.9% |
|   − argument clustering | 87.5% [75.0%, 96.9%] | 90.6% | 96.6% | 1 | 91.8% [82.2%, 98.5%] | 98.4% [94.1%, 100.0%] | 0.069 | 0.180 | 0.014 | 96.9% |
|   − head-to-head rebuttal | 84.4% [71.9%, 96.9%] | 84.4% | 100.0% | 0 | 91.5% [81.7%, 98.5%] | 100.0% [100.0%, 100.0%] | 0.071 | 0.207 | 0.006 | 96.9% |
|   − reported-belief filter | 84.4% [71.9%, 93.8%] | 84.4% | 100.0% | 0 | 91.5% [83.3%, 98.3%] | 99.4% [97.6%, 100.0%] | 0.074 | 0.205 | 0.010 | 96.9% |
|   − crowd cap | 87.5% [75.0%, 96.9%] | 87.5% | 100.0% | 0 | 93.3% [85.9%, 98.6%] | 99.6% [98.4%, 100.0%] | 0.065 | 0.188 | 0.009 | 96.9% |
| Source sum + reported-belief filter | 84.4% [71.9%, 93.8%] | 87.5% | 96.4% | 1 | 90.0% [79.9%, 97.8%] | 98.2% [93.7%, 100.0%] | 0.074 | 0.188 | 0.013 | 96.9% |

**New vs original (paired).** Accuracy Δ = 9.4% [-3.1%, 21.9%]; AUC Δ = 2.0% [0.0%, 6.9%]; Brier improvement = 0.014 [0.001, 0.031]. McNemar exact test on per-claim correctness: new right/original wrong = 4, original right/new wrong = 1, p = 0.375.

**Post-hoc calibration** (Platt scaling fit on "Dev (tuning)" only, a = 24.32, b = 1.50): Brier 0.068 → 0.021, ECE 0.192 → 0.012. Ranking metrics (AUC, accuracy) are unchanged by construction.

**Calibration of the new method** (P(true) bins)

| P(true) bin | n | mean P(true) | observed fraction true |
|---|---|---|---|
| 0–0.1 | 2 | 0.08 | 0.00 |
| 0.1–0.2 | 8 | 0.14 | 0.00 |
| 0.3–0.4 | 4 | 0.31 | 0.00 |
| 0.4–0.5 | 3 | 0.40 | 0.33 |
| 0.5–0.6 | 1 | 0.58 | 1.00 |
| 0.6–0.7 | 2 | 0.66 | 1.00 |
| 0.7–0.8 | 5 | 0.74 | 1.00 |
| 0.8–0.9 | 5 | 0.83 | 1.00 |
| 0.9–1 | 2 | 0.90 | 1.00 |

**Selective prediction (new method):** accuracy of forced calls on the most-confident fraction of claims

| Coverage | 25% | 50% | 75% | 90% | 100% |
|---|---|---|---|---|---|
| Accuracy | 100% | 100% | 100% | 97% | 97% |

Latency per check: mean 47 s, median 46 s, p90 64 s.

**Every miss of the new method** (4)

| ID | Label | Verdict | Score | Conf | Original verdict | Claim |
|---|---|---|---|---|---|---|
| f12 | F | UNVERIFIED | 40 | 11 | UNVERIFIED | Did Hillary Clinton run a child trafficking ring from a pizza restaurant? |
| f14 | F | MIXED | 40 | 47 | MIXED | Did Cristiano Ronaldo join Inter Miami? |
| t11 | T | MIXED | 40 | 53 | MOSTLY_FALSE | Did Keir Starmer become UK prime minister in 2024? |
| t13 | T | MIXED | 58 | 41 | MOSTLY_TRUE | Did Liz Truss resign as UK prime minister after 45 days? |

## Protocol and caveats

- The debate method's knobs were tuned on the dev set only (32 claims). The held-out test set (100 claims: 50 true, 50 false; 8 topics; event, near-miss and myth types; US/GB/IN/AU/CA regions) was written and the code frozen (eval/frozen-config.md5) before any test claim was run; nothing was changed after seeing test results.
- Labels are established facts as of the run date. Claims are well-documented events and widely debunked myths, so this measures accuracy on verifiable claims, not on breaking rumours where evidence is still emerging.
- Each claim was crawled once, live; sources change over time, so a re-run will differ somewhat. All methods are compared on the same crawl, so comparisons are paired.
- Optional Gemini judge was not used (no key); results are for the fully local pipeline.
