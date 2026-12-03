// Turns the debate's truth score (0-100) into a calibrated probability that the claim is true.
// Platt scaling, P = sigmoid(a * (score/100 - 0.5)), fitted on the 32-claim dev set only and checked on the
// 100-claim held-out set (calibration error 0.173 -> 0.085). Symmetric on purpose: a score of 50 (no evidence
// either way) stays at 50%, instead of learning the benchmark's mix of true and false claims.
// Refit with: node eval/research.js ... --calibrate-on "Dev (tuning)"   (writes eval/calibration.json)
export const CALIBRATION = { a: 14.63, fittedOn: "32 dev claims, checked on 100 held-out claims", date: "2026-12-03" };

/** Probability (0..1) that the claim is true, kept inside [0.03, 0.97]: 32 claims can't justify more certainty. */
export function pTrue(score) {
  const p = 1 / (1 + Math.exp(-CALIBRATION.a * (score / 100 - 0.5)));
  return Math.min(0.97, Math.max(0.03, p));
}
