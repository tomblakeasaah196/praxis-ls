"use strict";
/**
 * The Account Opening Form B2B (15590) for Praxis AI: the assistant can read
 * the applications and send one back to the applicant with what to correct.
 *
 * Approving and declining are deliberately NOT tools: they are the approval
 * chain's decision, taken by the person the chain names, from Control ·
 * Approvals or the application itself, where the papers can be looked at.
 * Changing a company's link or settings is not a tool either: a rotated link
 * silently breaks every copy already printed and sent.
 */
const service = require("./client_application.service");
const { z } = require("zod");

const aiReturn = z.object({ client_application_id: z.string().guid(), reason: z.string().trim().min(3).max(2000) }).strict();

module.exports = {
  entity: "client_application",
  module_key: "MOD-03",
  screens: [],
  reads: [
    { key: "list_account_opening_applications", service: (c, p) => service.list(c, p || {}), permission: { module: "MOD-03", action: "view" }, describe: "Account Opening Form applications: companies that applied to become clients through a company's link. status filters (AWAITING_SIGNATURE, SUBMITTED, RETURNED, APPROVED, REJECTED, or OPEN for those still needing somebody); entity_id filters by our company." },
    { key: "get_account_opening_application", service: (c, p) => service.get(c, { id: p && typeof p === "object" ? p.client_application_id : p }), permission: { module: "MOD-03", action: "view" }, describe: "One Account Opening Form application: the answers as signed (IBAN masked), the papers attached, the clients it resembles, and the decision waiting on it." },
  ],
  writes: [
    { key: "return_account_opening_application", service: (c, p, actor) => service.returnForCorrections(c, { id: p.client_application_id, reason: p.reason, actor }), schema: aiReturn, permission: { module: "MOD-03", action: "edit" }, confirm: true, describe: "Send a signed Account Opening Form application back to the applicant to correct, with the reason (what to correct). Its pending approval closes; they correct it and sign again with a new code." },
  ],
};
