# TruthRadar evaluation: NLI model base (run 2, 2026-12-03)

Generated 2026-12-03. Binary claims (true/false). A verdict of TRUE/MOSTLY_TRUE counts as "true", FALSE/MOSTLY_FALSE as "false", MIXED/UNVERIFIED as abstain.
Confidence intervals are 95% percentile bootstrap over claims (2000 resamples). P(true) = truth score / 100.

**Metrics.** *Accuracy* counts abstentions as errors. *Selective accuracy* is accuracy on committed verdicts only. *Wrong-way* = committed verdicts that point the wrong direction (the costly error for a fact-checker). *Macro-F1* treats abstentions as misses. *AUC* = probability a random true claim scores higher than a random false one. *Brier* and *ECE* measure calibration of P(true) (lower is better). *AURC* = area under the risk–coverage curve when claims are ranked by the system's confidence (lower is better). *Forced acc.* = accuracy if the system had to call every claim (score ≥ 50 → true).

## Held-out test  (n = 100)

| Method | Accuracy [95% CI] | Coverage | Selective acc. | Wrong-way | Macro-F1 [95% CI] | AUC [95% CI] | Brier ↓ | ECE ↓ | AURC ↓ | Forced acc. |
|---|---|---|---|---|---|---|---|---|---|---|
| Original: news-only source sum | 62.0% [52.0%, 70.0%] | 75.0% | 82.7% | 13 | 65.1% [56.4%, 74.4%] | 96.2% [93.3%, 98.5%] | 0.153 | 0.222 | 0.089 | 75.0% |
| **New: both-sides debate (full)** | 65.0% [55.0%, 73.0%] | 79.0% | 82.3% | 14 | 68.2% [59.3%, 77.1%] | 96.8% [94.0%, 99.3%] | 0.149 | 0.236 | 0.085 | 75.0% |
|   − people's comments/posts | 64.0% [54.0%, 71.0%] | 75.0% | 85.3% | 11 | 68.3% [60.1%, 76.3%] | 96.4% [93.3%, 98.7%] | 0.143 | 0.211 | 0.082 | 75.0% |
|   − argument clustering | 64.0% [54.0%, 72.0%] | 78.0% | 82.1% | 14 | 67.1% [58.6%, 75.7%] | 97.4% [94.8%, 99.4%] | 0.148 | 0.238 | 0.082 | 76.0% |
|   − head-to-head rebuttal | 62.0% [52.0%, 70.0%] | 75.0% | 82.7% | 13 | 65.1% [56.4%, 74.5%] | 97.4% [95.0%, 99.4%] | 0.150 | 0.224 | 0.084 | 76.0% |
|   − reported-belief filter | 65.0% [55.0%, 73.0%] | 81.0% | 80.2% | 16 | 67.5% [58.7%, 76.2%] | 96.1% [92.7%, 98.8%] | 0.158 | 0.226 | 0.096 | 73.0% |
|   − crowd cap | 65.0% [55.0%, 73.0%] | 79.0% | 82.3% | 14 | 68.2% [59.3%, 77.1%] | 96.8% [93.9%, 99.3%] | 0.150 | 0.236 | 0.086 | 75.0% |
| Source sum + reported-belief filter | 63.0% [53.0%, 71.0%] | 74.0% | 85.1% | 11 | 67.1% [58.2%, 75.4%] | 97.1% [94.9%, 98.9%] | 0.144 | 0.215 | 0.077 | 77.0% |

**New vs original (paired).** Accuracy Δ = 3.0% [-1.0%, 8.0%]; AUC Δ = 0.6% [-1.6%, 2.8%]; Brier improvement = 0.004 [-0.019, 0.023]. McNemar exact test on per-claim correctness: new right/original wrong = 4, original right/new wrong = 1, p = 0.375.

**By topic**

| Topic | n | Original acc. | New acc. | New wrong-way | New abstain |
|---|---|---|---|---|---|
| business | 3 | 33% | 67% | 1 | 0 |
| celebrity | 16 | 69% | 69% | 2 | 3 |
| disaster | 7 | 57% | 57% | 0 | 3 |
| health | 10 | 70% | 60% | 2 | 2 |
| politics | 27 | 70% | 78% | 2 | 4 |
| science | 11 | 64% | 64% | 2 | 2 |
| sports | 18 | 44% | 50% | 4 | 5 |
| tech | 8 | 63% | 63% | 1 | 2 |

**By claim type**

| Type | n | Original acc. | New acc. | New wrong-way | New abstain |
|---|---|---|---|---|---|
| event | 50 | 96% | 96% | 0 | 2 |
| myth | 20 | 50% | 45% | 3 | 8 |
| near-miss | 30 | 13% | 27% | 11 | 11 |

**By region**

| Region | n | Original acc. | New acc. | New wrong-way | New abstain |
|---|---|---|---|---|---|
| AU | 2 | 50% | 50% | 1 | 0 |
| CA | 2 | 50% | 50% | 0 | 1 |
| GB | 8 | 75% | 75% | 2 | 0 |
| IN | 4 | 75% | 75% | 1 | 0 |
| US | 84 | 61% | 64% | 10 | 20 |

**Post-hoc calibration** (Platt scaling fit on "Dev (tuning)" only; ranking metrics are unchanged by construction): free offset (a = 15.01, b = -3.00): Brier 0.149 → 0.086, ECE 0.236 → 0.079. Symmetric (a = 6.36, b = 0, so score 50 stays at 50%): Brier → 0.153, ECE → 0.223.

**Calibration of the new method** (P(true) bins)

| P(true) bin | n | mean P(true) | observed fraction true |
|---|---|---|---|
| 0.1–0.2 | 4 | 0.16 | 0.00 |
| 0.2–0.3 | 3 | 0.28 | 0.00 |
| 0.3–0.4 | 12 | 0.34 | 0.00 |
| 0.4–0.5 | 8 | 0.45 | 0.13 |
| 0.5–0.6 | 11 | 0.52 | 0.09 |
| 0.6–0.7 | 4 | 0.63 | 0.25 |
| 0.7–0.8 | 12 | 0.75 | 0.25 |
| 0.8–0.9 | 20 | 0.85 | 0.90 |
| 0.9–1 | 26 | 0.92 | 1.00 |

**Selective prediction (new method):** accuracy of forced calls on the most-confident fraction of claims

| Coverage | 25% | 50% | 75% | 90% | 100% |
|---|---|---|---|---|---|
| Accuracy | 100% | 92% | 85% | 81% | 75% |

Latency per check: mean 401 s, median 47 s, p90 67 s.

**Every miss of the new method** (35)

| ID | Label | Verdict | Score | Conf | Original verdict | Claim |
|---|---|---|---|---|---|---|
| F003 | F | MIXED | 52 | 36 | MIXED | Did Joe Biden win the 2024 US presidential election? |
| F004 | F | MOSTLY_TRUE | 63 | 59 | MOSTLY_TRUE | Did Elon Musk buy TikTok? |
| F006 | F | MIXED | 39 | 37 | MIXED | Did France win Euro 2024? |
| F007 | F | UNVERIFIED | 51 | 18 | UNVERIFIED | Did Brazil win the 2024 Copa America? |
| F008 | F | MOSTLY_TRUE | 71 | 55 | MIXED | Did Australia win the 2024 T20 Cricket World Cup? |
| F009 | F | MOSTLY_TRUE | 78 | 68 | MOSTLY_TRUE | Did Los Angeles host the 2024 Summer Olympics? |
| F010 | F | MIXED | 45 | 47 | MIXED | Did Kylian Mbappe join Liverpool? |
| F012 | F | MOSTLY_TRUE | 64 | 39 | MIXED | Did Lewis Hamilton win the 2023 Formula 1 world championship? |
| F013 | F | MIXED | 43 | 30 | MIXED | Did Barbie win the Oscar for best picture? |
| F014 | F | TRUE | 87 | 82 | TRUE | Did Prince William become king? |
| F017 | F | MOSTLY_TRUE | 76 | 62 | MOSTLY_TRUE | Did Japan join NATO? |
| F018 | F | MOSTLY_TRUE | 63 | 27 | MOSTLY_TRUE | Did India land a spacecraft on Mars in 2023? |
| F019 | F | MIXED | 41 | 43 | MIXED | Did NASA astronauts land on the Moon in 2024? |
| F020 | F | MOSTLY_TRUE | 77 | 66 | TRUE | Did the WHO declare mpox a pandemic in 2024? |
| F022 | F | MIXED | 40 | 32 | MIXED | Did Mark Zuckerberg step down as Meta CEO? |
| F023 | F | MOSTLY_TRUE | 77 | 72 | TRUE | Did Elon Musk step down as Tesla CEO in 2024? |
| F024 | F | UNVERIFIED | 57 | 13 | UNVERIFIED | Did Donald Trump drop out of the 2024 presidential race? |
| F027 | F | MIXED | 44 | 42 | MIXED | Was Justin Trudeau re-elected as Canada's prime minister in 2025? |
| F031 | F | UNVERIFIED | 50 | 0 | UNVERIFIED | Do airplane chemtrails spray mind-control chemicals? |
| F032 | F | MOSTLY_TRUE | 71 | 68 | MOSTLY_FALSE | Does ivermectin cure COVID-19? |
| F033 | F | UNVERIFIED | 39 | 18 | UNVERIFIED | Did Bill Gates plan the COVID-19 pandemic to depopulate the world? |
| F034 | F | TRUE | 81 | 55 | TRUE | Do humans only use 10 percent of their brains? |
| F036 | F | UNVERIFIED | 58 | 15 | UNVERIFIED | Was the Titanic secretly swapped with the Olympic and sunk for insurance money? |
| F038 | F | MOSTLY_TRUE | 73 | 33 | UNVERIFIED | Was 9/11 an inside job by the US government? |
| F039 | F | MIXED | 56 | 20 | MOSTLY_TRUE | Did Paul McCartney die in 1966 and get replaced by a lookalike? |
| F042 | F | UNVERIFIED | 48 | 7 | TRUE | Did Avril Lavigne die and get replaced by a lookalike? |
| F043 | F | MIXED | 49 | 39 | MIXED | Did Kim Jong Un die in 2020? |
| F044 | F | MOSTLY_TRUE | 74 | 73 | MOSTLY_TRUE | Did Queen Elizabeth II die in 2021? |
| F045 | F | UNVERIFIED | 50 | 0 | UNVERIFIED | Did Argentina win the 2018 FIFA World Cup? |
| F046 | F | UNVERIFIED | 50 | 0 | UNVERIFIED | Did a tsunami destroy Tokyo in 2024? |
| F047 | F | UNVERIFIED | 50 | 0 | UNVERIFIED | Did the Eiffel Tower catch fire and collapse in 2019? |
| F048 | F | UNVERIFIED | 50 | 0 | UNVERIFIED | Did Twitter shut down permanently in 2023? |
| F049 | F | MOSTLY_TRUE | 73 | 68 | TRUE | Did Lionel Messi retire from football in 2023? |
| T027 | T | MIXED | 51 | 38 | MIXED | Did the WHO end the COVID-19 global health emergency in May 2023? |
| T036 | T | MIXED | 49 | 28 | MIXED | Did Max Verstappen win the 2023 Formula 1 world championship? |

## Dev (tuning)  (n = 32)

| Method | Accuracy [95% CI] | Coverage | Selective acc. | Wrong-way | Macro-F1 [95% CI] | AUC [95% CI] | Brier ↓ | ECE ↓ | AURC ↓ | Forced acc. |
|---|---|---|---|---|---|---|---|---|---|---|
| Original: news-only source sum | 75.0% [59.4%, 87.5%] | 84.4% | 88.9% | 3 | 79.0% [64.4%, 90.9%] | 97.3% [91.1%, 100.0%] | 0.114 | 0.156 | 0.039 | 81.3% |
| **New: both-sides debate (full)** | 68.8% [53.0%, 81.3%] | 84.4% | 81.5% | 5 | 72.1% [54.9%, 85.4%] | 95.5% [88.1%, 100.0%] | 0.130 | 0.160 | 0.049 | 81.3% |
|   − people's comments/posts | 71.9% [56.3%, 84.4%] | 81.3% | 88.5% | 3 | 77.5% [60.5%, 88.6%] | 96.5% [88.8%, 100.0%] | 0.117 | 0.169 | 0.041 | 81.3% |
|   − argument clustering | 71.9% [56.3%, 87.5%] | 81.3% | 88.5% | 3 | 76.1% [60.1%, 88.8%] | 96.7% [90.2%, 100.0%] | 0.121 | 0.151 | 0.041 | 81.3% |
|   − head-to-head rebuttal | 71.9% [56.3%, 87.5%] | 84.4% | 85.2% | 4 | 74.9% [60.0%, 88.5%] | 96.5% [89.4%, 100.0%] | 0.128 | 0.134 | 0.047 | 81.3% |
|   − reported-belief filter | 65.6% [50.0%, 81.3%] | 81.3% | 80.8% | 5 | 68.9% [52.4%, 83.1%] | 95.3% [86.7%, 100.0%] | 0.136 | 0.163 | 0.057 | 81.3% |
|   − crowd cap | 68.8% [53.1%, 84.4%] | 84.4% | 81.5% | 5 | 72.1% [54.4%, 85.5%] | 96.3% [89.5%, 100.0%] | 0.128 | 0.167 | 0.049 | 81.3% |
| Source sum + reported-belief filter | 75.0% [59.4%, 87.5%] | 84.4% | 88.9% | 3 | 79.0% [64.4%, 90.9%] | 97.5% [91.2%, 100.0%] | 0.113 | 0.150 | 0.039 | 81.3% |

**New vs original (paired).** Accuracy Δ = -6.3% [-15.6%, 0.0%]; AUC Δ = -1.8% [-6.0%, 0.6%]; Brier improvement = -0.016 [-0.033, -0.003]. McNemar exact test on per-claim correctness: new right/original wrong = 0, original right/new wrong = 2, p = 0.500.

**Post-hoc calibration** (Platt scaling fit on "Dev (tuning)" only; ranking metrics are unchanged by construction): free offset (a = 15.01, b = -3.00): Brier 0.130 → 0.087, ECE 0.160 → 0.149. Symmetric (a = 6.36, b = 0, so score 50 stays at 50%): Brier → 0.133, ECE → 0.211.

**Calibration of the new method** (P(true) bins)

| P(true) bin | n | mean P(true) | observed fraction true |
|---|---|---|---|
| 0–0.1 | 2 | 0.08 | 0.00 |
| 0.1–0.2 | 3 | 0.14 | 0.00 |
| 0.2–0.3 | 1 | 0.25 | 0.00 |
| 0.3–0.4 | 3 | 0.39 | 0.00 |
| 0.4–0.5 | 1 | 0.47 | 0.00 |
| 0.5–0.6 | 2 | 0.54 | 0.50 |
| 0.6–0.7 | 3 | 0.66 | 0.00 |
| 0.7–0.8 | 4 | 0.74 | 0.75 |
| 0.8–0.9 | 8 | 0.85 | 0.88 |
| 0.9–1 | 5 | 0.93 | 1.00 |

**Selective prediction (new method):** accuracy of forced calls on the most-confident fraction of claims

| Coverage | 25% | 50% | 75% | 90% | 100% |
|---|---|---|---|---|---|
| Accuracy | 100% | 100% | 88% | 83% | 81% |

Latency per check: mean 48 s, median 47 s, p90 60 s.

**Every miss of the new method** (10)

| ID | Label | Verdict | Score | Conf | Original verdict | Claim |
|---|---|---|---|---|---|---|
| f01 | F | MOSTLY_TRUE | 67 | 65 | MIXED | Did NASA confirm an asteroid will hit Earth in 2032? |
| f04 | F | TRUE | 81 | 54 | TRUE | Was the 1969 Apollo Moon landing faked? |
| f06 | F | MIXED | 47 | 36 | MIXED | Did Pope Francis endorse Donald Trump for president? |
| f09 | F | MOSTLY_TRUE | 68 | 40 | UNVERIFIED | Does drinking bleach cure COVID-19? |
| f10 | F | MIXED | 39 | 52 | MIXED | Is the Great Wall of China visible from space with the naked eye? |
| f12 | F | UNVERIFIED | 50 | 0 | UNVERIFIED | Did Hillary Clinton run a child trafficking ring from a pizza restaurant? |
| f13 | F | MIXED | 39 | 35 | MOSTLY_FALSE | Did Brazil win the 2022 FIFA World Cup? |
| f14 | F | MOSTLY_TRUE | 75 | 62 | MOSTLY_TRUE | Did Cristiano Ronaldo join Inter Miami? |
| f16 | F | MOSTLY_TRUE | 64 | 61 | MOSTLY_TRUE | Is the Earth flat? |
| t11 | T | MIXED | 59 | 50 | MOSTLY_TRUE | Did Keir Starmer become UK prime minister in 2024? |

## Protocol and caveats

- The debate method's knobs were tuned on the dev set only (32 claims). The held-out test set (100 claims: 50 true, 50 false; 8 topics; event, near-miss and myth types; US/GB/IN/AU/CA regions) was written and the code frozen (eval/frozen-config.md5) before any test claim was run; nothing was changed after seeing test results.
- Labels are established facts as of the run date. Claims are well-documented events and widely debunked myths, so this measures accuracy on verifiable claims, not on breaking rumours where evidence is still emerging.
- Each claim was crawled once, live; sources change over time, so a re-run will differ somewhat. All methods are compared on the same crawl, so comparisons are paired.
- Optional Gemini judge was not used (no key); results are for the fully local pipeline.
