/**
 * The shares of a chain's stages (owner, 25/12/2026): a stage is given a share of
 * the time, the others give it up in proportion, and each part of the work always
 * totals 100. One rule for the server and for the screen that shows it live.
 */
"use strict";

const partOf = (stage) => stage.chain_segment || "MAIN";

/**
 * Whole shares that total exactly `points`, in the proportions of `weights`.
 *
 * What a stage added to a file needs, the others give up in proportion, and the
 * total stays 100. Rounded one by one they made 99 or 101, so what the rounding
 * leaves goes to the largest remainders. A stage that had a share keeps at least
 * one point: at none it would be due the minute the stage before it was done.
 *
 * `points` is never less than the number of stages that have a share.
 */
function shareOut(weights, points) {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!sum) return weights.slice();
  const exact = weights.map((w) => (w * points) / sum);
  const out = exact.map((x, i) => (weights[i] > 0 ? Math.max(1, Math.floor(x)) : 0));
  const held = out.map((_, i) => i).filter((i) => weights[i] > 0);
  for (let left = points - out.reduce((a, b) => a + b, 0); left !== 0; left -= Math.sign(left)) {
    const step = Math.sign(left);
    const pick = held
      .filter((i) => step > 0 || out[i] > 1)
      .reduce((best, i) => ((exact[i] - out[i]) * step > (exact[best] - out[best]) * step ? i : best));
    out[pick] += step;
  }
  return out;
}

/** The most a stage can take: every other one that has a share keeps one point. */
const mostFor = (stages, stage) =>
  100 - stages.filter((s) => s !== stage && partOf(s) === partOf(stage) && Number(s.weight) > 0).length;

/**
 * The same stages with every part of the work at 100. `kept` is the one whose share
 * somebody just typed: it has what they gave it and the others share the rest. Work
 * that repeats (STEADY) has no share of the time.
 */
function balance(stages, kept = null) {
  const share = new Map();
  for (const part of new Set(stages.map(partOf))) {
    const own = stages.filter((s) => partOf(s) === part);
    if (part === "STEADY") {
      own.forEach((s) => share.set(s, 0));
      continue;
    }
    const held = own.includes(kept) ? kept : null;
    const others = own.filter((s) => s !== held);
    // Nobody has a share yet: an even one each.
    let weights = others.map((s) => Math.max(0, Number(s.weight) || 0));
    if (!held && !weights.some(Boolean)) weights = others.map(() => 1);
    const sharing = weights.filter(Boolean).length;
    const mine = held ? (sharing ? Math.min(Math.max(0, Number(held.weight) || 0), 100 - sharing) : 100) : 0;
    if (held) share.set(held, mine);
    shareOut(weights, 100 - mine).forEach((w, i) => share.set(others[i], w));
  }
  return stages.map((s) => ({ ...s, weight: share.get(s) }));
}

module.exports = { shareOut, balance, mostFor };
