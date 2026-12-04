"use strict";
/**
 * AI Governance (AI control surface) — event keys. Governs the per-tenant EMV
 * toggle (ai_feature_flag), the monthly spend cap (ai_budget_period /
 * ai_usage_ledger) and vendor credentials (ai_vendor_credential, keys encrypted).
 */
module.exports = {
  MODULE: "MOD-70",
  FEATURE_CHANGED: "ai.feature.changed",
  BUDGET_SET: "ai.budget.set",
  // Notifications to MOD-70 holders, once per month each (14880 ai_budget_alert).
  BUDGET_WARNED: "ai.budget.warned",
  BUDGET_REACHED: "ai.budget.reached",
  VENDOR_SET: "ai.vendor.set",
  VENDOR_ROTATED: "ai.vendor.rotated",
  USAGE_RECORDED: "ai.usage.recorded",
};
