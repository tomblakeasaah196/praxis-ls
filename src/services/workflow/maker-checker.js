/**
 * Maker-checker, with the CEO exception (tracker APR-01, owner decision Q9 of
 * 10/12/2026).
 *
 * The rule everywhere in the product: the person who raised or prepared a
 * record does not decide it. The owner's exception, decided in the review of
 * 09/12/2026 and confirmed in writing the next day: the CEO may decide
 * anything, including what the CEO raised, so that work never waits on a phone
 * call to unblock it. Every such decision is written to the audit log as
 * `approval.ceo_override`, sensitive, so it is never silent.
 *
 * One function, so that every surface applies the same rule and the same log
 * line: the approvals engine, client and supplier sensitive changes, costing
 * approval, margin simulation approval, file settlement and HR's direct leave
 * decision. Before this, each spelled the rule its own way and only costing had
 * an exemption (for the Super Admin training account, which it keeps).
 */
"use strict";

const { AppError } = require("../../utils/errors");

/**
 * Refuse, allow, or allow-and-log a decision by the person who made the record.
 *
 * @returns {Promise<{ override: boolean }>} `override: true` when the CEO
 *   decided their own record (already audited here).
 */
async function makerCheck(client, {
  actor = {},
  makerId,
  entityRef = null,
  moduleKey = null,
  code = "SELF_APPROVAL",
  message = "You raised this item, so someone else must decide it.",
  status = 403,
  what = null,
}) {
  if (!actor || !actor.user_id || !makerId) return { override: false };
  if (String(makerId) !== String(actor.user_id)) return { override: false };
  if (actor.is_ceo !== true) throw new AppError(code, message, status);
  await logOverride(client, { actor, entityRef, moduleKey, rule: code, what });
  return { override: true };
}

/** The audit line every CEO override writes. */
async function logOverride(client, { actor, entityRef, moduleKey, rule, what = null }) {
  const { audit } = require("../../shared/events/emit");
  await audit(client, {
    actorUserId: actor.user_id,
    action: "approval.ceo_override",
    moduleKey: moduleKey || "MOD-67",
    entityRef,
    isSensitive: true,
    after: { rule, what, decided_by_maker: true },
  });
}

module.exports = { makerCheck, logOverride };
