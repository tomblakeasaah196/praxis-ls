/**
 * Who a costing is for, in SQL: the client of its operations file, else whoever
 * asked for the price, which is a client, a company, or somebody by name.
 *
 * It is numbered at its approval (owner, 31/12/2026, D1), so until then this is
 * the only name it has: "Draft costing for Acme". The list, the page, the alerts
 * and emails, Approvals, the search and the charges that use it read it here, so
 * that one costing has one name.
 *
 * Aliases: `file` the client of the operations file, `asked` the client who
 * asked, `request` the quote request, `lead` its lead. They are names written in
 * the code, never input.
 */
"use strict";

const ALIASES = { file: "c", asked: "qc", request: "q", lead: "l" };

/** The quote request `on` is for, its lead, and the client either of them is. */
const askedJoins = (on, { asked, request, lead } = ALIASES) =>
  `LEFT JOIN quote_request ${request} ON ${request}.quote_request_id = ${on} LEFT JOIN lead ${lead} ON ${lead}.lead_id = ${request}.lead_id ` +
  `LEFT JOIN client_master ${asked} ON ${asked}.client_id = COALESCE(${request}.client_id, ${lead}.client_id)`;

/** Whoever asked for the price; NULL when nothing says it. */
const askedBy = ({ asked, request, lead } = ALIASES) =>
  `COALESCE(NULLIF(${asked}.name, ''), NULLIF(${request}.requester_company, ''), NULLIF(${lead}.company_name, ''), ` +
  `NULLIF(${lead}.contact_name, ''), NULLIF(${request}.requester_name, ''))`;

/** Whom the costing is for; NULL when nothing says it. */
const costedFor = (aliases = ALIASES) => `COALESCE(NULLIF(${aliases.file}.name, ''), ${askedBy(aliases)})`;

module.exports = { askedJoins, askedBy, costedFor };
