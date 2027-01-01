/**
 * AI Governance service (AI control surface, AI_ARCHITECTURE §6). The per-tenant
 * EMV toggle, the monthly spend cap and vendor credentials that gate the whole
 * AI subsystem:
 *   canUseFeature(user, key)  runtime guard the orchestrator calls before any AI work
 *   recordUsage(...)          append the per-call cost ledger row (budget accounting)
 *   overview(...)             this month's spend against the cap, for AI Control
 *   getVendorConfig(vendor)   decrypted creds for the AI layer (INTERNAL only)
 *
 * WHO MAY USE AI is not decided here any more (owner decision, 3 Dec 2026). It
 * is the Praxis AI line (MOD-78) in role permissions, checked by the assistant
 * routes; the per-person `ai_access_grant` table is no longer read. What is
 * decided here: is AI on for this organisation, and is this month's budget
 * used up. One monthly cap in CFA, a warning to administrators at 80%, a stop
 * at 100% until next month or until somebody raises it.
 * Vendor API keys are AES-256-GCM encrypted at rest (encryption.service); read
 * APIs never return the ciphertext. All SQL is in the repo; rules are pure.
 */
"use strict";

const repo = require("./governance.repo");
const health = require("../../../services/ai/health.service");
const events = require("./governance.events");
const { estimateCostNative, capState, canUse, capOf, warnAt } = require("./governance.rules");
const encryption = require("../../../services/encryption.service");
const currencyService = require("../../master/currency/currency.service");
const currencyRepo = require("../../master/currency/currency.repo");
const { logger } = require("../../../config/logger");
const registry = require("../../../services/tenant/registry.service");
const entitlement = require("../../../services/platform/entitlement.service");
const axios = require("axios");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");
const { SYSTEM, viewerOf } = require("../../../shared/db/viewer");

/** The UTC day, like the month below and the platform's plan meter: one clock for all that is counted against a cap. */
const today = () => new Date().toISOString().slice(0, 10);

/**
 * Run `fn` on the tenant's LIVE connection, whatever environment `client` is in.
 *
 * WHY. AI spend is real money in both environments, and the owner decided
 * (3 Dec 2026) that Test and Live count together: one cap and one spend figure
 * per organisation. The ledger, the budget periods and the cap therefore live
 * in the live schema, and a question asked in TEST is metered there too.
 * Before this, a TEST question landed in the sandbox ledger, which the plan
 * meter (`entitlement.service`, live only) never read and the sandbox wipe
 * erased.
 *
 * A live client is passed straight through. A sandbox client opens a second,
 * short-lived connection to the same tenant's live schema. If the tenant cannot
 * be resolved (a test fixture, a client with no tenant stamp), it falls back to
 * the client it was given and says so in the log: metering in the wrong schema
 * is recoverable, refusing to meter is not.
 *
 * That connection reads as the system, so a budget counts everybody's spend. A
 * list somebody looks at passes `asReader`: it shows them who they may see.
 */
const asReader = (client) => ({ viewer: viewerOf(client) ?? SYSTEM });

async function onLedger(client, fn, { viewer = SYSTEM } = {}) {
  if (!client || client[registry.ENV] !== "sandbox") return fn(client);
  const tenantId = registry.tenantIdOf(client);
  let meta = null;
  try {
    meta = tenantId ? await registry.resolveById(tenantId) : null;
  } catch (err) {
    logger.warn({ err, tenantId }, "ai ledger: live connection unavailable, metering in the sandbox schema");
  }
  if (!meta) return fn(client);
  return registry.withTenantConnection(meta, "live", fn, { viewer });
}

/**
 * The calendar month a date falls in, UTC, as ISO days: `start` (the 1st),
 * `next` (the 1st of the following month, exclusive) and `last` (its last
 * day). UTC because the platform's plan meter buckets the same way
 * (entitlement.currentPeriod), so the two never disagree about which month a
 * call belongs to.
 */
function monthOf(isoDay) {
  const [y, m] = String(isoDay).slice(0, 10).split("-").map(Number);
  const iso = (d) => d.toISOString().slice(0, 10);
  return {
    start: iso(new Date(Date.UTC(y, m - 1, 1))),
    next: iso(new Date(Date.UTC(y, m, 1))),
    last: iso(new Date(Date.UTC(y, m, 0))),
  };
}

/** dd/mm/yyyy, the way every date a person reads is written (CLAUDE.md). */
const dmy = (isoDay) => {
  const [y, m, d] = String(isoDay).slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
};

// ── Feature flags ──
/**
 * Switches for what runs in LIVE whichever mode is on screen: Mail is LIVE only
 * (smartcomm.env.js), so its switch is read and changed there. Changed in TEST's
 * own table it would look switched and do nothing.
 */
const MAIL_AUTO_SUMMARY = "ai.mail_auto_summary";
const LIVE_SWITCHES = new Set([MAIL_AUTO_SUMMARY]);

async function listFeatures(client) {
  const rows = await repo.listFlags(client);
  return onLedger(client, async (c) => {
    if (c === client) return rows;
    const live = new Map((await repo.listFlags(c)).map((f) => [f.feature_key, f]));
    return rows.map((f) => (LIVE_SWITCHES.has(f.feature_key) && live.get(f.feature_key)) || f);
  });
}

/** May a summary be written that nobody pressed for (MLB-06)? On until the company switches it off. */
async function mailAutoSummary(client) {
  const flag = await repo.getFlag(client, MAIL_AUTO_SUMMARY);
  return flag ? flag.is_enabled === true : true;
}

/** Change one switch, where the thing it switches runs. */
const setFeature = (client, change) =>
  (LIVE_SWITCHES.has(change.featureKey) ? onLedger(client, (c) => changeFeature(c, change)) : changeFeature(client, change));

async function changeFeature(client, { featureKey, patch = {}, actor = {} }) {
  const before = await repo.getFlag(client, featureKey);
  if (!before) throw new AppError("NOT_FOUND", "Feature flag " + featureKey + " not found", 404);
  const fields = {};
  for (const k of ["is_enabled", "default_provider", "default_model", "est_cost_per_call_xaf", "description"]) if (patch[k] !== undefined) fields[k] = patch[k];
  fields.last_changed_by = await resolveActorId(client, actor.user_id);
  fields.last_changed_at = new Date().toISOString();
  const row = await repo.setFlag(client, featureKey, fields);
  await emitEvent(client, { eventTypeKey: events.FEATURE_CHANGED, moduleKey: events.MODULE, entityRef: "ai_feature:" + featureKey, actorUserId: actor.user_id || null });
  await audit(client, { actorUserId: actor.user_id || null, action: events.FEATURE_CHANGED, moduleKey: events.MODULE, entityRef: "ai_feature:" + featureKey, before, after: row });
  return row;
}

// ── Budget + the runtime guard ──

/**
 * This month's spend against the organisation's monthly cap.
 *
 *   cap_xaf      the cap in CFA, or null when none is set (no limit)
 *   warn_at_xaf  80% of it: administrators are told once when spend passes it
 *   state        OK | WARN (past 80%) | BLOCK (cap reached, AI stops)
 *
 * `period` is the budget row the cap came from, kept for callers that read it.
 */
async function budgetStatus(client, { onDate = null } = {}) {
  const date = onDate || today();
  const month = monthOf(date);
  return onLedger(client, async (c) => {
    const period = await repo.currentCap(c, date);
    const spent = await repo.spentBetween(c, month.start, month.next);
    const cap = capOf(period || {});
    return {
      period,
      month_start: month.start,
      month_end: month.last,
      spent_xaf: spent,
      cap_xaf: cap,
      warn_at_xaf: warnAt(cap),
      pct_used: cap ? Math.round((spent / cap) * 1000) / 10 : null,
      state: capState(spent, { hard_cap_xaf: cap }),
    };
  });
}

/**
 * Set the organisation's monthly AI budget, in CFA. One number: the 80%
 * warning follows from it. `capXaf` null removes the cap.
 *
 * The previous cap is retired rather than edited, so the audit trail keeps
 * every figure an administrator ever set. The new row starts on the 1st of
 * this month, which is what makes it this month's cap, and runs open-ended:
 * it stays the cap every month until somebody changes it.
 */
async function setMonthlyCap(client, { capXaf = null, actor = {} }) {
  const cap = capXaf === null || capXaf === undefined ? null : Number(capXaf);
  if (cap !== null && (!Number.isFinite(cap) || cap < 0)) {
    throw new AppError("BAD_CAP", "The monthly AI budget must be zero or more", 422);
  }
  const month = monthOf(today());
  return onLedger(client, async (c) => {
    const before = await repo.currentCap(c, today());
    await repo.deactivateBudgets(c);
    const row = await repo.insertBudget(c, {
      period_start: month.start,
      period_end: "9999-12-31",
      soft_cap_xaf: warnAt(cap),
      hard_cap_xaf: cap,
      set_by: await resolveActorId(c, actor.user_id),
    });
    await emitEvent(c, { eventTypeKey: events.BUDGET_SET, moduleKey: events.MODULE, entityRef: "ai_budget:" + row.period_id, actorUserId: actor.user_id || null });
    await audit(c, { actorUserId: actor.user_id || null, action: events.BUDGET_SET, moduleKey: events.MODULE, entityRef: "ai_budget:" + row.period_id, before, after: row });
    return budgetStatus(c);
  });
}

/** 12 500 CFA: grouped by thousands with a plain space, no decimals. */
const fmtCfa = (n) => `${String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, " ")} CFA`;

/**
 * Tell the people who look after the budget, once per level per month.
 *
 * Runs from the gate, so the first AI call after spend passes 80% (or 100%)
 * sends it. `claimBudgetAlert` is the "once": the first process to claim the
 * (month, level) row notifies and every later one finds it taken. Best
 * effort: an alert that cannot be sent must never cost the person their
 * answer, so a failure is logged and the call goes on.
 */
async function alertAdmins(client, budget) {
  if (!budget || (budget.state !== "WARN" && budget.state !== "BLOCK")) return false;
  const level = budget.state === "BLOCK" ? 100 : 80;
  try {
    return await onLedger(client, async (c) => {
      const claimed = await repo.claimBudgetAlert(c, {
        month: budget.month_start, level, spentXaf: budget.spent_xaf, capXaf: budget.cap_xaf,
      });
      if (!claimed) return false;
      const admins = await repo.budgetAdmins(c, { action: "view" });
      const notifications = require("../../notification/notification.service");
      const again = dmy(monthOf(budget.month_start).next);
      const spent = `${fmtCfa(budget.spent_xaf)} spent of ${fmtCfa(budget.cap_xaf)}.`;
      const about = {
        on: monthOf(budget.month_start).next,
        facts: [
          [["Spent this month", "Dépensé ce mois-ci"], { money: budget.spent_xaf, currency: "XAF" }],
          [["Monthly budget", "Budget du mois"], { money: budget.cap_xaf, currency: "XAF" }],
        ],
      };
      await notifications.notifyMany(c, admins.map((a) => a.user_id), level === 100
        ? {
            eventTypeKey: events.BUDGET_REACHED,
            category: "system",
            priority: "HIGH",
            title: "Praxis AI has stopped: this month's AI budget is used up",
            body: `${spent} Praxis AI starts again on ${again}, or raise the budget in AI Control, Settings.`,
            url: "/control/ai?settings=open",
            about,
          }
        : {
            eventTypeKey: events.BUDGET_WARNED,
            category: "system",
            title: "Praxis AI has used 80% of this month's AI budget",
            body: `${spent} At 100% Praxis AI stops until ${again} or until the budget is raised.`,
            url: "/control/ai",
            about,
          });
      return true;
    });
  } catch (err) {
    logger.warn({ err: err && err.message, level }, "ai budget: administrators could not be alerted");
    return false;
  }
}

/**
 * The words a person sees when the budget stops the assistant. They follow
 * "Praxis AI is unavailable: " (orchestrator), so they start lower-case
 * and carry no closing full stop. They say what happened, when it ends and who
 * can end it sooner, by name when there are few enough to name.
 */
async function budgetUsedUpReason(client, budget) {
  const again = dmy(monthOf(budget.month_start).next);
  let who = "an administrator";
  try {
    // Raising the cap is `approve` on MOD-70 since 10/12/2026 (AI-01).
    const admins = await onLedger(client, (c) => repo.budgetAdmins(c, { action: "approve" }));
    const names = admins.map((a) => a.full_name || a.email).filter(Boolean);
    if (names.length > 0 && names.length <= 3) {
      who = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}`;
    }
  } catch (err) {
    logger.warn({ err: err && err.message }, "ai budget: could not name who can raise the cap");
  }
  return `this month's AI budget for your organisation is used up. It starts again on ${again}, or ${who} can raise it in AI Control, Settings`;
}

// The tenant-level feature key the platform console projects into `feature_state`
// (what the login/UI gate resolves). The orchestrator's per-call gate resolves the
// SAME switch, so if the UI shows AI the runtime agrees — previously this gate read
// a never-seeded `ai_feature_flag['assistant']` row, so a console toggle never
// reached the orchestrator and every ask blocked with "feature disabled".
const TENANT_FEATURE_KEY = "ai.assistant.backend";

/**
 * Features that answer to THEIR OWN tenant switch rather than the assistant's
 * (meeting 6, F7). `ai.dictionary_posting` is on for every tenant by the
 * owner's decision and must keep working on a tenant whose assistant is off —
 * and turning it off must not turn the assistant off. Every key not listed
 * here resolves exactly as before: through `ai.assistant.backend`.
 */
const OWN_SWITCH = Object.freeze({
  "ai.dictionary_posting": "ai.dictionary_posting",
});

/** The tenant switch a feature key is gated on. */
const tenantSwitchFor = (featureKey) => OWN_SWITCH[featureKey] || TENANT_FEATURE_KEY;

/** The gate every AI entry point calls: may AI run for this organisation now?
 *  Tenant enablement = the console's `feature_state` ceiling + the tenant's
 *  `ai_feature_flag` preference (default ON when entitled), via `isFeatureEnabled`.
 *  Then the monthly budget: at 100% every AI feature stops, and at 80% and 100%
 *  the administrators are told once (`alertAdmins`).
 *
 *  The caller's `userId` is no longer consulted. There is no per-person AI
 *  grant: whether a person may use the assistant is the MOD-78 line in their
 *  role, which the assistant routes check before this runs, and there is no
 *  per-person limit. */
async function canUseFeature(client, { featureKey, onDate = null }) {
  const enabled = await isFeatureEnabled(client, tenantSwitchFor(featureKey));
  const budget = await budgetStatus(client, { onDate });
  const verdict = canUse({ flag: { is_enabled: enabled }, budgetState: budget.state });
  if (enabled) await alertAdmins(client, budget);
  if (enabled && budget.state === "BLOCK") {
    verdict.reason = await budgetUsedUpReason(client, budget);
    verdict.budget_used_up = true;
  }

  // ── WS-S3: the PLAN's AI spend limit ──────────────────────────────────────
  //
  // `budgetStatus` above is the tenant's OWN cap — what they chose to spend, set
  // by them, in their own database. This is a different question: what their
  // PLAN entitles them to, set by Praxis, in the platform database. A tenant
  // can sit comfortably inside a self-imposed budget they raised last week and
  // still be past what they are paying for. Only the first of those was ever
  // enforced, which made the plan limit a number on a dashboard.
  //
  // Checked here rather than at each call site because this is the gate every
  // AI entry point already goes through — the orchestrator, the vision handler,
  // the transcription handler — and adding a second gate they each had to
  // remember would reintroduce exactly the "enforcement hole by omission"
  // problem this work is closing.
  //
  // `additional: 0` — the cost of the call about to be made is not knowable
  // before it is made, so this asks "are they already past the limit" rather
  // than pretending to price the next request. The overshoot is one call, and
  // it is recorded.
  if (verdict.allowed) {
    const tenantId = registry.tenantIdOf(client);
    try {
      await entitlement.guard(tenantId, "ai_spend_xaf", { action: `ai.${featureKey}` });
    } catch (err) {
      // Both cases are a refusal, and the REASON is surfaced verbatim by the
      // orchestrator ("Praxis AI is unavailable: <reason>"), so the two
      // must read differently to a user: one is "buy more", the other is "not
      // your fault, try again".
      if (err && err.code === "ENTITLEMENT_EXCEEDED") {
        return {
          allowed: false,
          reason: "the plan's AI spend limit for this month has been reached",
          feature_key: featureKey,
          budget_state: budget.state,
          spent_xaf: budget.spent_xaf,
          plan_limited: true,
        };
      }
      if (err && err.code === "ENTITLEMENT_CHECK_UNAVAILABLE") {
        // Fails closed, consistent with every other guard: an unverifiable
        // spend limit must not become an unmetered one. Already paged by
        // `guard`, so this only shapes the message.
        return {
          allowed: false,
          reason: "your plan's limits could not be checked just now. Try again in a minute; if it keeps happening, tell your administrator",
          feature_key: featureKey,
          budget_state: budget.state,
          spent_xaf: budget.spent_xaf,
          plan_limited: true,
        };
      }
      throw err;
    }
  }

  return { ...verdict, feature_key: featureKey, budget_state: budget.state, spent_xaf: budget.spent_xaf };
}

/** Lightweight tenant-level switch: is a feature turned on for this tenant?
 *  Ignores the per-user grant + budget (those are enforced at call time in the
 *  orchestrator). Used by auth to tell the UI whether to show any AI/comms at all.
 *
 *  Two-level model ("console gates, tenant refines"):
 *   - Level 1 (ceiling): the platform console's projected `feature_state`. OFF
 *     here = hard off; the tenant cannot self-enable. This is what makes a
 *     console toggle actually reach the tenant screen.
 *   - Level 2 (preference): the tenant's own `ai_feature_flag.is_enabled`, which
 *     only matters once entitled. Default ON when entitled and the tenant has
 *     set no explicit preference (no flag row), so entitling a feature shows it
 *     immediately without a second tenant-side flip.
 *  Effective = entitled AND tenant-enabled. */
async function isFeatureEnabled(client, featureKey) {
  const entitled = await repo.featureStateOn(client, featureKey);
  if (!entitled) return false;
  const flag = await repo.getFlag(client, featureKey);
  return flag ? Boolean(flag.is_enabled) : true;
}

const round2 = (n) => Math.round(n * 100) / 100;

/**
 * One vendor-currency amount → the tenant's base currency, via MOD-08.
 *
 * Direction matters and the feed only writes one of the two. `fx-sync` stores
 * base→quote rows (XAF→USD = 0.0016…), while a treasurer's manual override may
 * be entered either way round — so the direct pair (USD→XAF) is tried first and
 * the reverse is inverted when only it exists. No rate on file for the pair
 * leaves the base amount at 0 rather than passing the native figure through
 * unconverted: a USD number sitting in an XAF column would understate spend
 * ~600× and quietly corrupt every budget cap that reads it. `cost_native` still
 * carries the true figure, and the Usage screen falls back to showing it.
 */
async function nativeToBase(client, { amount, code, date }) {
  const value = Number(amount || 0);
  if (!value) return 0;
  const base = await currencyRepo.getBaseCode(client);
  const from = String(code || "").trim().toUpperCase();
  if (!base || !from || from === base) return round2(value);
  const at = async (b, q) => {
    try {
      const row = await currencyService.rateFor(client, { base: b, quote: q, date });
      const rate = Number(row && row.rate);
      return Number.isFinite(rate) && rate > 0 ? rate : null;
    } catch (err) {
      /* @silent:expected — an unpriced pair (NO_FX_RATE) is an expected tenant
         state (FX feed not configured yet). Anything else is a fault, recorded
         without failing the AI call being metered (audit 08/12). */
      if (!err || err.code !== "NO_FX_RATE") {
        // Required here, not at the top: the reporter pulls in the log scrubber,
        // which every module that loads this one would then load at import time.
        require("../../../shared/observability/error-reporter").report(err, {
          origin: "server", severity: "error", route: "ai.usage.fx", extra: { from: b, to: q },
        });
      }
      return null;
    }
  };
  const direct = await at(from, base);
  if (direct) return round2(value * direct);
  const reverse = await at(base, from);
  if (reverse) return round2(value / reverse);
  logger.warn({ from, base }, "ai usage: no FX rate — cost recorded in native currency only");
  return 0;
}

/**
 * The ledger's audio_seconds column is an integer, but providers report
 * durations with decimals (Groq: 120.000004096). Postgres refuses those, and
 * the call's usage went unrecorded. Whole seconds here; the price above is
 * still worked out from the exact duration.
 */
function wholeSeconds(seconds) {
  const n = Number(seconds);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

/**
 * Append a usage row against the active budget period (cost accounting).
 *
 * Written to the LIVE ledger in both environments (`onLedger`): spend is the
 * organisation's, and the cap it is counted against is read there too.
 *
 * `cacheReadTokens` / `cacheWriteTokens` say how much of `inputTokens` (the
 * whole prompt) Claude served from, or wrote to, its prompt cache; `turnId`
 * ties every call of one assistant question together so AI Control can show
 * what a question cost. A caller that already priced the call (Claude, whose
 * price depends on the cache split and the prompt size) passes `costNative`;
 * every other vendor is priced from its per-1K rates here.
 */
async function recordUsage(client, { userId = null, featureKey = null, conversationId = null, turnId = null, provider = null, model = null, callType = null, inputTokens = 0, outputTokens = 0, cacheReadTokens = 0, cacheWriteTokens = 0, audioSeconds = 0, costXaf = null, costNative = 0, costNativeCurrency = null, latencyMs = null, wasSuccessful = true, errorCode = null, errorMessage = null, onDate = null }) {
  const date = onDate || today();
  return onLedger(client, async (live) => {
    const period = await repo.activeBudget(live, date);
    const vendor = provider ? await repo.getVendorSafe(live, provider) : null;
    // Price the call in the vendor's own currency first (see governance.rules),
    // unless the caller already priced it.
    let native = Number(costNative || 0);
    let nativeCurrency = costNativeCurrency;
    if (!native && vendor) {
      native = estimateCostNative({ inputTokens, outputTokens, audioSeconds, vendor });
      nativeCurrency = nativeCurrency || vendor.cost_native_currency || null;
    }
    const cost =
      costXaf === null || costXaf === undefined
        ? await nativeToBase(live, { amount: native, code: nativeCurrency, date })
        : costXaf;
    return repo.insertUsage(live, {
      user_id: userId, feature_key: featureKey, conversation_id: conversationId, turn_id: turnId || null,
      period_id: period ? period.period_id : null,
      provider, model: model || (vendor && (vendor.current_model || vendor.default_model)) || null,
      call_type: callType, audio_seconds: wholeSeconds(audioSeconds), input_tokens: inputTokens, output_tokens: outputTokens,
      cache_read_tokens: Math.max(0, Math.round(Number(cacheReadTokens) || 0)),
      cache_write_tokens: Math.max(0, Math.round(Number(cacheWriteTokens) || 0)),
      total_tokens: Number(inputTokens) + Number(outputTokens), cost_native: native, cost_native_currency: nativeCurrency,
      cost_xaf: cost, latency_ms: latencyMs, was_successful: wasSuccessful, error_code: errorCode, error_message: errorMessage,
    });
  });
}

/** The usage ledger, read where it is written: live, in both environments. */
const listUsage = (client, q) => onLedger(client, (live) => repo.listUsage(live, q), asReader(client));

/**
 * AI Control's Overview: this month in plain figures (tracker I-08).
 *
 *   budget         spend against the cap, the 80% line and the state
 *   questions      how many questions this month, and the average cost of one
 *   people         spend per person, highest first
 *   recent         the latest questions with what each cost
 *
 * A "question" is everything one ask cost, summed (repo TURNS_SQL), never one
 * model call: a question that looked three things up is one line at its real
 * price, which is the figure a person can relate to.
 */
async function overview(client, { onDate = null, recent = 20 } = {}) {
  const budget = await budgetStatus(client, { onDate });
  const month = monthOf(budget.month_start);
  return onLedger(client, async (c) => {
    const people = await repo.spendByPerson(c, month.start, month.next);
    const latest = await repo.questionsBetween(c, month.start, month.next, { limit: recent });
    const questions = people.reduce((n, p) => n + Number(p.questions || 0), 0);
    const spent = people.reduce((n, p) => n + Number(p.spent_xaf || 0), 0);
    const person = (r) => ({ user_id: r.user_id || null, name: r.full_name || r.email || null });
    return {
      budget,
      questions,
      avg_cost_per_question_xaf: questions ? Math.round((spent / questions) * 100) / 100 : null,
      people: people.map((p) => ({ ...person(p), questions: Number(p.questions), spent_xaf: Number(p.spent_xaf) })),
      recent: latest.map((r) => ({
        key: r.turn_key,
        asked_at: r.asked_at,
        ...person(r),
        question: r.question || null,
        feature_key: r.feature_key || null,
        cost_xaf: Number(r.cost_xaf),
      })),
    };
  }, asReader(client));
}

/**
 * A daily audio budget (calls audit §4 item 7): may `seconds` more audio of
 * this feature and call type be transcribed today (UTC)? `capMinutes` 0 means
 * no budget. Read from the usage ledger, so it counts what was actually sent
 * to a provider; `ix_aiusage_feature (feature_key, occurred_at)` serves it.
 */
async function audioBudget(client, { featureKey, callType, seconds = 0, capMinutes = 0 }) {
  if (!capMinutes || capMinutes <= 0) return { allowed: true, used_seconds: null, cap_seconds: null };
  // The ledger is live in both environments (`onLedger`), so the day's audio is too.
  const { rows } = await onLedger(client, (live) => live.query(
    `SELECT COALESCE(sum(audio_seconds), 0)::bigint AS used
       FROM ai_usage_ledger
      WHERE feature_key = $1 AND call_type = $2
        AND occurred_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`,
    [featureKey, callType],
  ));
  const used = Number(rows[0] && rows[0].used) || 0;
  const cap = capMinutes * 60;
  return { allowed: used + Math.max(0, seconds) <= cap, used_seconds: used, cap_seconds: cap };
}

/**
 * AI health (audit H2) — the quality signals, as opposed to the cost ones.
 *
 * Read through THIS module rather than letting the panel reach into
 * `services/ai/health.service` directly, for the same reason `listUsage` sits
 * here: AI Control is the admin surface for the AI subsystem, and its reads
 * being one module boundary is what keeps the RBAC gate (MOD-70 view) in one
 * place. The detection logic stays where it fires.
 */
const healthSummary = (client, { days } = {}) => health.summary(client, { days });
const recentHealthEvents = (client, { limit, kind } = {}) => health.recent(client, { limit, kind });

// ── Vendor credentials (keys encrypted) ──
const listVendors = (client) => repo.listVendors(client);
const getVendor = (client, vendor) => repo.getVendorSafe(client, vendor);

async function setVendor(client, { vendor, apiKey = null, patch = {}, actor = {} }) {
  const fields = {};
  for (const k of ["display_name", "endpoint_url", "default_model", "current_model", "cost_per_1k_input_tokens", "cost_per_1k_output_tokens", "cost_per_audio_minute", "cost_native_currency", "per_vendor_monthly_cap_xaf", "is_active"]) if (patch[k] !== undefined) fields[k] = patch[k];
  if (apiKey) { fields.api_key_enc = encryption.encrypt(apiKey); fields.last_rotated_at = new Date().toISOString(); fields.last_rotated_by = actor.user_id || null; }
  const row = await repo.upsertVendor(client, vendor, fields);
  const key = apiKey ? events.VENDOR_ROTATED : events.VENDOR_SET;
  await emitEvent(client, { eventTypeKey: key, moduleKey: events.MODULE, entityRef: "ai_vendor:" + vendor, actorUserId: actor.user_id || null });
  await audit(client, { actorUserId: actor.user_id || null, action: key, moduleKey: events.MODULE, entityRef: "ai_vendor:" + vendor, after: { vendor, rotated: Boolean(apiKey) } });
  return row;
}

/** INTERNAL — decrypted vendor config for the AI runtime. Never exposed via HTTP. */
async function getVendorConfig(client, vendor) {
  const full = await repo.getVendorFull(client, vendor);
  if (!full) return null;
  return { vendor: full.vendor, endpoint_url: full.endpoint_url, model: full.current_model || full.default_model, api_key: full.api_key_enc ? encryption.decrypt(full.api_key_enc) : null, is_active: full.is_active };
}

/** Test a stored vendor key with a minimal live auth call (GET /models). No writes. */
async function testVendor(client, vendor) {
  const cfg = await getVendorConfig(client, vendor);
  if (!cfg || !cfg.api_key) return { ok: false, error: "no API key configured for " + vendor };
  if (!cfg.endpoint_url) return { ok: false, error: "no endpoint_url configured for " + vendor };
  try {
    const base = String(cfg.endpoint_url).replace(/\/$/, "");
    const res = await axios.get(base + "/models", { headers: { Authorization: "Bearer " + cfg.api_key }, timeout: 15000 });
    const count = res.data && Array.isArray(res.data.data) ? res.data.data.length : null;
    return { ok: true, vendor, models: count };
  } catch (err) {
    const r = err.response;
    return { ok: false, vendor, status: r && r.status, error: (r && r.data && (r.data.error && r.data.error.message || r.data.message)) || err.message };
  }
}

module.exports = {
  healthSummary,
  recentHealthEvents,
  listFeatures, setFeature, mailAutoSummary, testVendor,
  budgetStatus, setMonthlyCap, overview, alertAdmins, canUseFeature, isFeatureEnabled, tenantSwitchFor, recordUsage, listUsage, audioBudget,
  onLedger, monthOf, nativeToBase,
  listVendors, getVendor, setVendor, getVendorConfig,
};
