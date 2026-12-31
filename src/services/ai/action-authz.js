/**
 * Authorization for AI-executed actions.
 *
 * Audit SEC H1 (High). The AI action catalogue has carried a
 * `required_permission` column from the start. The registrar populates it from
 * each module's manifest. The orchestrator even SELECTs it into the tool list.
 * IT WAS NEVER COMPARED AGAINST ANYTHING. Both execution sites called the
 * executor directly:
 *
 *     const out = fn ? await fn({ client, user, payload }) : { error: "no executor" };
 *     const result = await fn({ client, user, payload });
 *
 * Authorization in this codebase lives exclusively in route middleware —
 * services do not check grants. `action-registry.js` says of its executors
 * "Each calls a module SERVICE with the caller's client + identity (module
 * RBAC/audit applies)". The audit half was true. The RBAC half was not, and the
 * assistant router carries only `authMiddleware` plus a tenant-wide feature
 * flag. So the assistant was a general-purpose bypass around the module grant
 * matrix, available to every authenticated user in any tenant with AI enabled.
 *
 * Ten write actions were reachable that way: create_client, open_dossier,
 * update_dossier, transition_dossier, create_costing, draft_quotation,
 * draft_final_invoice, draft_purchase_order, draft_supplier_invoice,
 * draft_cash_request. A warehouse operator holding only WMS grants could ask
 * the assistant, in ordinary language, to draft a supplier invoice and a cash
 * request — creating financial documents they cannot create through any screen
 * or route available to them. Every one was faithfully written to the immutable
 * ledger, so the audit trail would have recorded the unauthorized action
 * accurately. Recording is not preventing.
 *
 * THE RULE HERE IS FAIL CLOSED
 *
 * An action whose `required_permission` is null does not execute. That is the
 * opposite of the usual instinct — "no requirement means no restriction" — and
 * it is deliberate: a missing requirement means the catalogue is incomplete,
 * and the safe reading of an incomplete authorization record is "no". A
 * registrar that forgets to declare a permission produces a visibly broken
 * action rather than an invisibly open one.
 *
 * Reads are gated too, not just writes. A read action returns tenant data the
 * caller may have no grant to see, and the audit's scenario only used writes
 * because writes were the sharper edge.
 */

"use strict";

const identityCache = require("../../shared/cache/identity-cache");
const { AppError } = require("../../utils/errors");
const { logger } = require("../../config/logger");
const metrics = require("../../shared/observability/metrics");
const featureModules = require("../../shared/http/feature-modules");

/**
 * Action verb -> permission column. Must stay in step with middleware/rbac.js;
 * divergence here would mean the AI path enforced a DIFFERENT rule from the
 * HTTP path, which is worse than enforcing none because it would look correct.
 */
const COLUMN = {
  view: "can_read",
  read: "can_read",
  create: "can_create",
  edit: "can_update",
  update: "can_update",
  delete: "can_delete",
  approve: "can_approve",
  // 12771 gave these three real columns. Kept in step with rbac.js on purpose:
  // an assistant gated more loosely than a person at a screen is the AI-only
  // capability failure this file exists to prevent.
  export: "can_export",
  validate: "can_validate",
  disburse: "can_disburse",
  test: "can_test",
  publish: "can_update",
};

/**
 * A READ open to every signed-in person that cuts its own answer to them: the
 * Help Center's `search_help`, which returns only the sections and video moments
 * this person's grants reach (doc/HELP_CENTER.md §10). Declared in a manifest as
 * `permission: { selfGated: true }`, explicitly, so it is never the accident a
 * missing requirement would be: null is still refused below, and the registrar
 * never stores this for a write.
 */
const SIGNED_IN = "signed-in";

/**
 * `required_permission` is stored as "MOD-12:create".
 *
 * Returns null when it cannot be parsed, which the caller treats as a denial.
 */
function parseRequirement(required) {
  if (typeof required !== "string") return null;
  const [moduleKey, action] = required.split(":").map((x) => (x || "").trim());
  if (!moduleKey || !action) return null;
  const column = COLUMN[action.toLowerCase()];
  if (!column) return null;
  return { moduleKey, action: action.toLowerCase(), column };
}

/** Why a module switched off for the company refuses: the person's words, as the route gate says it. */
const SWITCHED_OFF = "switched off for the company";

function deny(actionKey, reason, required) {
  metrics.inc("praxis_ai_action_denials_total", { action: actionKey }, 1,
    "AI actions refused for want of a permission.");
  logger.warn({ ai_action: actionKey, required_permission: required || null, reason },
    "AI action denied");
  // The person reads this (a refused Confirm, or the model passing it on), so
  // it says what happened in their words. The action key and the module code
  // are for the log line above, not for them (Praxis AI audit A28).
  if (reason === SWITCHED_OFF) {
    return new AppError("AI_ACTION_FORBIDDEN", "This is switched off for your company.", 403);
  }
  return new AppError(
    "AI_ACTION_FORBIDDEN",
    "Your role does not allow this. Ask your administrator if you need it.",
    403,
  );
}

/*
 * ── KNOWN GAP: THE AUTHORITY OVERLAY IS NOT CHECKED HERE ───────────────────
 *
 * `requirePermission` has a sibling — `requireCapability` — and four HTTP
 * routes demand both: a module grant AND an authority code (ISSUER / VALIDATOR
 * / APPROVER / LINE_MANAGER, optionally banded by document type and amount).
 * This path checks only the grant, so an assistant can run an action a person
 * at a screen would be refused for want of the capability.
 *
 * It is PRE-EXISTING and is not widened by 12771: `disburse_cash_request` moved
 * from `can_approve` to `can_disburse`, and the migration backfills the second
 * from the first, so exactly the same callers can run it today and an
 * administrator narrowing `can_disburse` narrows this path too.
 *
 * Closing it properly means carrying a required capability through
 * `action-registrar.buildCatalogue` and the `ai_action_catalogue` table it
 * persists to — a migration and a schema change, which does not belong in a
 * change about budgets. Recorded here, in the file that would host the fix,
 * rather than left for someone to rediscover from a manifest key that quietly
 * does nothing.
 */

/**
 * May `user` run `def`?
 *
 * Resolves grants through `identityCache.getGrants` — the same cache, the same
 * 30-second TTL and the same invalidation as `requirePermission`, so the two
 * paths cannot drift apart or disagree during a grant change.
 *
 * @param {{query: Function}} client   identity-schema client
 * @param {{user_id: string, role_ids: string[], is_ceo?: boolean}} user
 * @param {{action_key: string, required_permission: string|null}} def
 * @returns {Promise<true>} or throws AppError 403
 */
/**
 * Why this caller may not run `def`, or null when they may. No logging and no
 * counting: `assertAllowed` does that for a refusal that is acted on, and
 * `allows` asks without one (a proposal checked before it is offered).
 */
async function refusal(client, user, def, off, grantsMemo) {
  if (!user) return { reason: "not authenticated" };

  // A module switched off for the company (decision D3) refuses everyone, the
  // CEO included, as `requireFeature` does on its routes. The assistant calls
  // services directly, so the route's gate never sees these calls.
  const target = parseRequirement(def && def.required_permission);
  if (target) {
    const offKeys = off || (await featureModules.offModuleKeys(client));
    if (offKeys.includes(String(target.moduleKey).toUpperCase())) {
      return { reason: SWITCHED_OFF, required: def.required_permission };
    }
  }

  // CEO bypass, matching rbac.js. PRD §3: the CEO sees everything by design.
  if (user.is_ceo) return null;

  if (def && def.required_permission === SIGNED_IN) {
    // A write can never be open to everyone signed in: the registrar does not
    // store it, and a row edited by hand to say so is refused here.
    if (def.is_write === true) return { reason: "a change cannot be open to everyone", required: SIGNED_IN };
    if (!user.user_id) return { reason: "not authenticated", required: SIGNED_IN };
    return null;
  }

  const req = parseRequirement(def && def.required_permission);
  if (!req) {
    return {
      reason: "this action declares no required permission, so it cannot be authorised",
      required: def && def.required_permission,
    };
  }

  // One lookup per module for a whole list (`allowedOf`): the catalogue is
  // several hundred actions over some seventy modules.
  const memoKey = String(req.moduleKey).toUpperCase();
  let grants = grantsMemo ? grantsMemo.get(memoKey) : undefined;
  if (!grants) {
    grants = await identityCache.getGrants(client, {
      role_ids: user.role_ids || [],
      module: req.moduleKey,
    });
    if (grantsMemo) grantsMemo.set(memoKey, grants);
  }
  if (!grants.some((g) => g[req.column] === true)) {
    return { reason: `requires ${req.moduleKey} ${req.action}`, required: def.required_permission };
  }
  return null;
}

async function assertAllowed(client, user, def, off) {
  const actionKey = (def && def.action_key) || "unknown";
  const no = await refusal(client, user, def, off);
  if (no) throw deny(actionKey, no.reason, no.required);
  return true;
}

/** May this caller run `def`? Asked quietly, before a change is offered to them. */
async function allows(client, user, def) {
  return !(await refusal(client, user, def));
}

/**
 * Which of `defs` this caller may run: `allows` for a list, with the company's
 * switched-off modules read once. Quiet like `allows` (no log line, no denial
 * counted), because every question asks it twice, to decide which cards of the
 * company memory a reader may be handed (memory-access.js) and which tools
 * they are offered (tool-access.js), and "this reader has no right on
 * suppliers" is not an event. The grants of a module are read once per call.
 */
async function allowedOf(client, user, defs) {
  if (!Array.isArray(defs) || !defs.length) return [];
  const off = await featureModules.offModuleKeys(client);
  const grants = new Map();
  const out = [];
  for (const def of defs) if (!(await refusal(client, user, def, off, grants))) out.push(def);
  return out;
}

/**
 * Filter a tool catalogue down to what this caller may actually run.
 *
 * Offering a tool the caller cannot execute is its own small harm: the model
 * proposes it, the user confirms it, and the refusal arrives at the end of the
 * interaction instead of the beginning. Filtering the OFFER keeps the
 * assistant's suggestions inside the user's authority.
 *
 * Never a substitute for assertAllowed at execution — the offer is advisory and
 * the caller controls what it sends back.
 */
async function filterAllowed(client, user, defs) {
  if (!Array.isArray(defs)) return [];
  const off = await featureModules.offModuleKeys(client);
  if (user && user.is_ceo) return withoutOff(defs, off);
  const out = [];
  for (const def of defs) {
    try {
      await assertAllowed(client, user, def, off);
      out.push(def);
    } catch (err) {
      /*
       * A DENIAL IS THE ANSWER HERE, not a fault: this loop filters a catalogue
       * down to what the caller may run, and `assertAllowed` has already logged
       * and counted the refusal (see `deny` above).
       *
       * Anything else is re-raised. The bare catch-all this replaces swallowed
       * EVERY error — so a database outage inside the grant lookup produced an
       * empty catalogue, which is indistinguishable from a correct answer of
       * "you may run nothing" and is exactly the kind of failure that gets
       * diagnosed as a permissions problem for a day.
       */
      if (!(err instanceof AppError) || err.code !== "AI_ACTION_FORBIDDEN") throw err;
    }
  }
  return out;
}

/** `defs` less those of a module switched off for the company. */
function withoutOff(defs, off) {
  if (!off || !off.length) return defs;
  return defs.filter((def) => {
    const req = parseRequirement(def && def.required_permission);
    return !req || !off.includes(String(req.moduleKey).toUpperCase());
  });
}

/** Is the module `def` belongs to switched on for the company? */
const isOn = async (client, def) => withoutOff([def], await featureModules.offModuleKeys(client)).length > 0;

module.exports = { assertAllowed, allows, allowedOf, filterAllowed, withoutOff, isOn, parseRequirement, COLUMN, SIGNED_IN };
