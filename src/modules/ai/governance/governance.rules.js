/**
 * AI Governance (AII control) — pure rules, DB-free (KB / AI_ARCHITECTURE §6).
 *   estimateCostNative tokens/audio × vendor rate → the VENDOR's own currency
 *   capState           this month's spend vs the monthly cap → OK | WARN | BLOCK
 *   warnAt             the 80% line of a cap
 *   canUse             tenant switch on + budget not used up
 *
 * ONE CAP, AND THE WARNING IS DERIVED FROM IT (owner decision, 3 Dec 2026).
 * The organisation sets one monthly AI budget in CFA. Administrators are told
 * at 80% of it and the assistant stops at 100%, until next month or until the
 * budget is raised. There used to be a separately typed "soft cap", which in
 * practice was either forgotten or set above the hard one; a stored
 * `soft_cap_xaf` is now ignored. There is no per-person limit and no
 * per-person grant: who may use the assistant is the Praxis AI line (MOD-78)
 * in role permissions, checked by the routes before this gate ever runs.
 *
 * WHY THERE IS NO XAF ESTIMATOR HERE, AND WHY THE LEDGER READ 0.00.
 * Vendor token prices are quoted in the vendor's own currency (USD for every
 * provider seeded here) and they are tiny: DeepSeek chat is $0.00027 per 1k
 * input tokens. Rounding that to 2dp BEFORE the FX conversion — which is what
 * the old XAF-only estimator did, with its one caller passing no rate at all —
 * floors every ordinary call to zero: a 10k-token turn costs $0.0027, and
 * round2($0.0027) is 0.00. The same call in XAF is ~1.7, which survives 2dp.
 *
 * So this file computes native cost only, at 6dp (the precision of
 * ai_usage_ledger.cost_native). Conversion to the tenant's base currency
 * happens once, afterwards, in governance.service with a real rate resolved
 * from MOD-08 — the module that owns FX. Rounding at the end of the chain
 * instead of the middle is the whole fix.
 */
"use strict";
const round6 = (n) => Math.round(n * 1e6) / 1e6;

/** Cost of one call in the vendor's own currency (`vendor.cost_native_currency`). */
function estimateCostNative({ inputTokens = 0, outputTokens = 0, audioSeconds = 0, vendor = {} }) {
  const inK = Number(inputTokens) / 1000;
  const outK = Number(outputTokens) / 1000;
  const mins = Number(audioSeconds) / 60;
  return round6(
    inK * Number(vendor.cost_per_1k_input_tokens || 0) +
      outK * Number(vendor.cost_per_1k_output_tokens || 0) +
      mins * Number(vendor.cost_per_audio_minute || 0),
  );
}

/** Administrators are warned at this share of the monthly cap. */
const WARN_RATIO = 0.8;

/** A cap in CFA, or null when none is set (0 is a real cap: no AI at all). */
function capOf(caps = {}) {
  const v = caps.hard_cap_xaf;
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** The 80% line of a cap, or null with no cap. */
const warnAt = (cap) => (cap === null || cap === undefined ? null : Math.round(Number(cap) * WARN_RATIO * 100) / 100);

/**
 * capState(spentXaf, { hard_cap_xaf }) → OK | WARN | BLOCK.
 * BLOCK at or over the cap, WARN from 80% of it. No cap set means OK however
 * much is spent: the platform's plan limit is a separate gate.
 */
function capState(spentXaf, caps = {}) {
  const spent = Number(spentXaf || 0);
  const cap = capOf(caps);
  if (cap === null) return "OK";
  if (spent >= cap) return "BLOCK";
  if (spent >= warnAt(cap)) return "WARN";
  return "OK";
}

/** canUse({ flag, budgetState }) → { allowed, reason }. */
function canUse({ flag, budgetState }) {
  if (!flag || !flag.is_enabled) return { allowed: false, reason: "it is switched off for your company" };
  if (budgetState === "BLOCK") return { allowed: false, reason: "this month's AI budget is used up" };
  return { allowed: true, reason: budgetState === "WARN" ? "over 80% of this month's AI budget" : "ok" };
}

module.exports = { estimateCostNative, capState, canUse, warnAt, capOf, WARN_RATIO };
