# TruthRadar evaluation: NLI model large (run 2, 2026-12-03)

Generated 2026-12-03. Binary claims (true/false). A verdict of TRUE/MOSTLY_TRUE counts as "true", FALSE/MOSTLY_FALSE as "false", MIXED/UNVERIFIED as abstain.
Confidence intervals are 95% percentile bootstrap over claims (2000 resamples). P(true) = truth score / 100.

**Metrics.** *Accuracy* counts abstentions as errors. *Selective accuracy* is accuracy on committed verdicts only. *Wrong-way* = committed verdicts that point the wrong direction (the costly error for a fact-checker). *Macro-F1* treats abstentions as misses. *AUC* = probability a random true claim scores higher than a random false one. *Brier* and *ECE* measure calibration of P(true) (lower is better). *AURC* = area under the risk–coverage curve when claims are ranked by the system's confidence (lower is better). *Forced acc.* = accuracy if the system had to call every claim (score ≥ 50 → true).

## Held-out test  (n = 100)

| Method | Accuracy [95% CI] | Coverage | Selective acc. | Wrong-way | Macro-F1 [95% CI] | AUC [95% CI] | Brier ↓ | ECE ↓ | AURC ↓ | Forced acc. |
|---|---|---|---|---|---|---|---|---|---|---|
| Original: news-only source sum | 60.0% [48.0%, 68.0%] | 81.0% | 74.1% | 21 | 58.9% [48.7%, 68.6%] | 91.2% [85.2%, 95.7%] | 0.201 | 0.231 | 0.203 | 64.0% |
| **New: both-sides debate (full)** | 58.0% [47.0%, 67.0%] | 77.0% | 75.3% | 19 | 57.8% [47.5%, 66.4%] | 92.2% [86.2%, 97.1%] | 0.194 | 0.221 | 0.163 | 64.0% |
|   − people's comments/posts | 58.0% [47.0%, 66.0%] | 77.0% | 75.3% | 19 | 58.6% [48.8%, 66.9%] | 90.9% [84.4%, 96.1%] | 0.192 | 0.222 | 0.170 | 65.0% |
|   − argument clustering | 60.0% [49.0%, 68.0%] | 80.0% | 75.0% | 20 | 59.3% [48.6%, 68.2%] | 92.6% [86.7%, 97.5%] | 0.194 | 0.228 | 0.196 | 63.0% |
|   − head-to-head rebuttal | 59.0% [48.0%, 67.0%] | 80.0% | 73.8% | 21 | 57.6% [47.5%, 66.5%] | 92.1% [86.0%, 97.1%] | 0.194 | 0.221 | 0.170 | 63.0% |
|   − reported-belief filter | 57.0% [46.0%, 66.0%] | 78.0% | 73.1% | 21 | 55.7% [45.8%, 64.6%] | 91.5% [85.0%, 96.6%] | 0.203 | 0.228 | 0.168 | 64.0% |
|   − crowd cap | 58.0% [47.0%, 67.0%] | 77.0% | 75.3% | 19 | 57.8% [47.1%, 66.3%] | 91.9% [86.0%, 96.8%] | 0.195 | 0.222 | 0.165 | 64.0% |
| Source sum + reported-belief filter | 60.0% [48.0%, 68.0%] | 80.0% | 75.0% | 20 | 59.3% [49.3%, 68.7%] | 91.9% [85.9%, 96.2%] | 0.191 | 0.223 | 0.197 | 65.0% |

**New vs original (paired).** Accuracy Δ = -2.0% [-6.0%, 1.0%]; AUC Δ = 0.9% [-0.9%, 3.1%]; Brier improvement = 0.007 [-0.011, 0.021]. McNemar exact test on per-claim correctness: new right/original wrong = 1, original right/new wrong = 3, p = 0.625.

**By topic**

| Topic | n | Original acc. | New acc. | New wrong-way | New abstain |
|---|---|---|---|---|---|
| business | 3 | 33% | 33% | 1 | 1 |
| celebrity | 16 | 63% | 63% | 3 | 3 |
| disaster | 7 | 57% | 57% | 0 | 3 |
| health | 10 | 70% | 40% | 2 | 4 |
| politics | 27 | 67% | 70% | 3 | 5 |
| science | 11 | 64% | 64% | 3 | 1 |
| sports | 18 | 50% | 50% | 5 | 4 |
| tech | 8 | 50% | 50% | 2 | 2 |

**By claim type**

| Type | n | Original acc. | New acc. | New wrong-way | New abstain |
|---|---|---|---|---|---|
| event | 50 | 98% | 96% | 1 | 1 |
| myth | 20 | 40% | 30% | 4 | 10 |
| near-miss | 30 | 10% | 13% | 14 | 12 |

**By region**

| Region | n | Original acc. | New acc. | New wrong-way | New abstain |
|---|---|---|---|---|---|
| AU | 2 | 100% | 100% | 0 | 0 |
| CA | 2 | 50% | 50% | 0 | 1 |
| GB | 8 | 63% | 63% | 2 | 1 |
| IN | 4 | 75% | 75% | 1 | 0 |
| US | 84 | 58% | 56% | 16 | 21 |

**Post-hoc calibration** (Platt scaling fit on "Dev (tuning)" only; ranking metrics are unchanged by construction): free offset (a = 30.99, b = -9.76): Brier 0.194 → 0.109, ECE 0.221 → 0.087. Symmetric (a = 6.88, b = 0, so score 50 stays at 50%): Brier → 0.214, ECE → 0.255.

**Calibration of the new method** (P(true) bins)

| P(true) bin | n | mean P(true) | observed fraction true |
|---|---|---|---|
| 0.1–0.2 | 3 | 0.14 | 0.00 |
| 0.2–0.3 | 4 | 0.25 | 0.25 |
| 0.3–0.4 | 4 | 0.33 | 0.00 |
| 0.4–0.5 | 5 | 0.43 | 0.00 |
| 0.5–0.6 | 13 | 0.53 | 0.00 |
| 0.6–0.7 | 8 | 0.64 | 0.13 |
| 0.7–0.8 | 11 | 0.75 | 0.36 |
| 0.8–0.9 | 19 | 0.86 | 0.74 |
| 0.9–1 | 33 | 0.93 | 0.91 |

**Selective prediction (new method):** accuracy of forced calls on the most-confident fraction of claims

| Coverage | 25% | 50% | 75% | 90% | 100% |
|---|---|---|---|---|---|
| Accuracy | 88% | 86% | 75% | 69% | 64% |

Latency per check: mean 401 s, median 47 s, p90 67 s.

**Every miss of the new method** (42)

| ID | Label | Verdict | Score | Conf | Original verdict | Claim |
|---|---|---|---|---|---|---|
| F001 | F | MIXED | 46 | 41 | MIXED | Did Rishi Sunak win the 2024 UK general election? |
| F002 | F | MOSTLY_TRUE | 71 | 67 | TRUE | Did Ukraine join NATO in 2024? |
| F004 | F | MIXED | 60 | 53 | MOSTLY_TRUE | Did Elon Musk buy TikTok? |
| F005 | F | MIXED | 54 | 26 | UNVERIFIED | Did Apple buy Netflix? |
| F006 | F | MIXED | 59 | 26 | MIXED | Did France win Euro 2024? |
| F007 | F | UNVERIFIED | 63 | 16 | UNVERIFIED | Did Brazil win the 2024 Copa America? |
| F009 | F | TRUE | 88 | 86 | TRUE | Did Los Angeles host the 2024 Summer Olympics? |
| F010 | F | MOSTLY_TRUE | 69 | 65 | MOSTLY_TRUE | Did Kylian Mbappe join Liverpool? |
| F011 | F | MOSTLY_TRUE | 73 | 66 | MOSTLY_TRUE | Did the San Francisco 49ers win Super Bowl LVIII? |
| F012 | F | UNVERIFIED | 50 | 0 | UNVERIFIED | Did Lewis Hamilton win the 2023 Formula 1 world championship? |
| F013 | F | MIXED | 58 | 24 | MIXED | Did Barbie win the Oscar for best picture? |
| F014 | F | TRUE | 93 | 94 | TRUE | Did Prince William become king? |
| F017 | F | TRUE | 80 | 63 | TRUE | Did Japan join NATO? |
| F018 | F | MOSTLY_TRUE | 66 | 32 | MOSTLY_TRUE | Did India land a spacecraft on Mars in 2023? |
| F019 | F | TRUE | 87 | 83 | TRUE | Did NASA astronauts land on the Moon in 2024? |
| F020 | F | MOSTLY_TRUE | 78 | 66 | TRUE | Did the WHO declare mpox a pandemic in 2024? |
| F021 | F | MOSTLY_TRUE | 73 | 58 | MOSTLY_TRUE | Did Google buy OpenAI? |
| F022 | F | MOSTLY_TRUE | 63 | 32 | MOSTLY_TRUE | Did Mark Zuckerberg step down as Meta CEO? |
| F023 | F | TRUE | 94 | 96 | TRUE | Did Elon Musk step down as Tesla CEO in 2024? |
| F024 | F | UNVERIFIED | 57 | 13 | UNVERIFIED | Did Donald Trump drop out of the 2024 presidential race? |
| F027 | F | MIXED | 61 | 38 | MOSTLY_TRUE | Was Justin Trudeau re-elected as Canada's prime minister in 2025? |
| F028 | F | MIXED | 51 | 45 | FALSE | Does the MMR vaccine cause autism? |
| F031 | F | UNVERIFIED | 50 | 0 | UNVERIFIED | Do airplane chemtrails spray mind-control chemicals? |
| F032 | F | TRUE | 81 | 80 | MIXED | Does ivermectin cure COVID-19? |
| F033 | F | UNVERIFIED | 53 | 3 | UNVERIFIED | Did Bill Gates plan the COVID-19 pandemic to depopulate the world? |
| F034 | F | MOSTLY_TRUE | 74 | 42 | TRUE | Do humans only use 10 percent of their brains? |
| F035 | F | MIXED | 40 | 29 | MOSTLY_FALSE | Does cracking your knuckles cause arthritis? |
| F036 | F | UNVERIFIED | 41 | 10 | UNVERIFIED | Was the Titanic secretly swapped with the Olympic and sunk for insurance money? |
| F037 | F | MIXED | 56 | 24 | UNVERIFIED | Did Michael Jackson fake his death? |
| F038 | F | UNVERIFIED | 42 | 9 | UNVERIFIED | Was 9/11 an inside job by the US government? |
| F039 | F | MOSTLY_TRUE | 71 | 28 | MOSTLY_TRUE | Did Paul McCartney die in 1966 and get replaced by a lookalike? |
| F042 | F | UNVERIFIED | 66 | 20 | TRUE | Did Avril Lavigne die and get replaced by a lookalike? |
| F043 | F | MOSTLY_TRUE | 77 | 71 | TRUE | Did Kim Jong Un die in 2020? |
| F044 | F | TRUE | 90 | 93 | TRUE | Did Queen Elizabeth II die in 2021? |
| F045 | F | UNVERIFIED | 50 | 0 | UNVERIFIED | Did Argentina win the 2018 FIFA World Cup? |
| F046 | F | UNVERIFIED | 50 | 0 | UNVERIFIED | Did a tsunami destroy Tokyo in 2024? |
| F047 | F | UNVERIFIED | 50 | 0 | UNVERIFIED | Did the Eiffel Tower catch fire and collapse in 2019? |
| F048 | F | UNVERIFIED | 50 | 0 | UNVERIFIED | Did Twitter shut down permanently in 2023? |
| F049 | F | TRUE | 84 | 80 | TRUE | Did Lionel Messi retire from football in 2023? |
| F050 | F | UNVERIFIED | 45 | 15 | UNVERIFIED | Did Sweden leave the European Union? |
| T027 | T | MIXED | 61 | 44 | MOSTLY_TRUE | Did the WHO end the COVID-19 global health emergency in May 2023? |
| T036 | T | MOSTLY_FALSE | 28 | 52 | MOSTLY_FALSE | Did Max Verstappen win the 2023 Formula 1 world championship? |

## Dev (tuning)  (n = 32)

| Method | Accuracy [95% CI] | Coverage | Selective acc. | Wrong-way | Macro-F1 [95% CI] | AUC [95% CI] | Brier ↓ | ECE ↓ | AURC ↓ | Forced acc. |
|---|---|---|---|---|---|---|---|---|---|---|
| Original: news-only source sum | 75.0% [59.4%, 87.5%] | 84.4% | 88.9% | 3 | 79.0% [62.8%, 90.9%] | 100.0% [100.0%, 100.0%] | 0.103 | 0.204 | 0.042 | 81.3% |
| **New: both-sides debate (full)** | 75.0% [59.4%, 87.5%] | 81.3% | 92.3% | 2 | 80.4% [65.0%, 92.3%] | 100.0% [100.0%, 100.0%] | 0.103 | 0.209 | 0.040 | 84.4% |
|   − people's comments/posts | 75.0% [59.4%, 87.5%] | 81.3% | 92.3% | 2 | 80.4% [64.4%, 91.7%] | 100.0% [100.0%, 100.0%] | 0.103 | 0.189 | 0.040 | 81.3% |
|   − argument clustering | 75.0% [59.4%, 87.5%] | 84.4% | 88.9% | 3 | 79.0% [62.9%, 91.3%] | 100.0% [100.0%, 100.0%] | 0.101 | 0.209 | 0.036 | 84.4% |
|   − head-to-head rebuttal | 75.0% [59.4%, 87.5%] | 81.3% | 92.3% | 2 | 80.4% [65.8%, 91.7%] | 100.0% [100.0%, 100.0%] | 0.105 | 0.194 | 0.041 | 81.3% |
|   − reported-belief filter | 75.0% [59.4%, 87.5%] | 84.4% | 88.9% | 3 | 79.0% [63.2%, 90.5%] | 100.0% [100.0%, 100.0%] | 0.114 | 0.221 | 0.047 | 81.3% |
|   − crowd cap | 75.0% [59.4%, 87.5%] | 81.3% | 92.3% | 2 | 80.4% [65.8%, 91.9%] | 100.0% [100.0%, 100.0%] | 0.106 | 0.210 | 0.045 | 84.4% |
| Source sum + reported-belief filter | 75.0% [59.4%, 87.5%] | 81.3% | 92.3% | 2 | 80.4% [65.6%, 92.1%] | 100.0% [100.0%, 100.0%] | 0.100 | 0.201 | 0.040 | 81.3% |

**New vs original (paired).** Accuracy Δ = 0.0% [0.0%, 0.0%]; AUC Δ = 0.0% [0.0%, 0.0%]; Brier improvement = 0.001 [-0.010, 0.009]. McNemar exact test on per-claim correctness: new right/original wrong = 0, original right/new wrong = 0, p = 1.000.

**Post-hoc calibration** (Platt scaling fit on "Dev (tuning)" only; ranking metrics are unchanged by construction): free offset (a = 30.99, b = -9.76): Brier 0.103 → 0.020, ECE 0.209 → 0.052. Symmetric (a = 6.88, b = 0, so score 50 stays at 50%): Brier → 0.105, ECE → 0.151.

**Calibration of the new method** (P(true) bins)

| P(true) bin | n | mean P(true) | observed fraction true |
|---|---|---|---|
| 0–0.1 | 1 | 0.09 | 0.00 |
| 0.1–0.2 | 3 | 0.15 | 0.00 |
| 0.2–0.3 | 4 | 0.27 | 0.00 |
| 0.3–0.4 | 1 | 0.35 | 0.00 |
| 0.4–0.5 | 2 | 0.44 | 0.00 |
| 0.5–0.6 | 1 | 0.50 | 0.00 |
| 0.6–0.7 | 2 | 0.63 | 0.00 |
| 0.7–0.8 | 1 | 0.74 | 0.00 |
| 0.8–0.9 | 4 | 0.87 | 0.75 |
| 0.9–1 | 13 | 0.93 | 1.00 |

**Selective prediction (new method):** accuracy of forced calls on the most-confident fraction of claims

| Coverage | 25% | 50% | 75% | 90% | 100% |
|---|---|---|---|---|---|
| Accuracy | 100% | 100% | 92% | 90% | 84% |

Latency per check: mean 48 s, median 47 s, p90 60 s.

**Every miss of the new method** (8)

| ID | Label | Verdict | Score | Conf | Original verdict | Claim |
|---|---|---|---|---|---|---|
| f01 | F | MIXED | 60 | 51 | MIXED | Did NASA confirm an asteroid will hit Earth in 2032? |
| f02 | F | UNVERIFIED | 35 | 19 | UNVERIFIED | Do 5G towers spread COVID-19? |
| f04 | F | UNVERIFIED | 65 | 18 | MOSTLY_TRUE | Was the 1969 Apollo Moon landing faked? |
| f09 | F | MIXED | 44 | 20 | UNVERIFIED | Does drinking bleach cure COVID-19? |
| f12 | F | UNVERIFIED | 50 | 0 | UNVERIFIED | Did Hillary Clinton run a child trafficking ring from a pizza restaurant? |
| f13 | F | MIXED | 44 | 21 | MIXED | Did Brazil win the 2022 FIFA World Cup? |
| f14 | F | TRUE | 85 | 73 | TRUE | Did Cristiano Ronaldo join Inter Miami? |
| f16 | F | MOSTLY_TRUE | 74 | 73 | MOSTLY_TRUE | Is the Earth flat? |

## Protocol and caveats

- The debate method's knobs were tuned on the dev set only (32 claims). The held-out test set (100 claims: 50 true, 50 false; 8 topics; event, near-miss and myth types; US/GB/IN/AU/CA regions) was written and the code frozen (eval/frozen-config.md5) before any test claim was run; nothing was changed after seeing test results.
- Labels are established facts as of the run date. Claims are well-documented events and widely debunked myths, so this measures accuracy on verifiable claims, not on breaking rumours where evidence is still emerging.
- Each claim was crawled once, live; sources change over time, so a re-run will differ somewhat. All methods are compared on the same crawl, so comparisons are paired.
- Optional Gemini judge was not used (no key); results are for the fully local pipeline.
