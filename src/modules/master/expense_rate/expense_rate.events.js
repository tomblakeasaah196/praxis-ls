"use strict";
// Event keys emitted by MOD-10 expense rate cards.
module.exports = { MODULE: "MOD-10", CREATED: "expense_rate.created", UPDATED: "expense_rate.updated", ARCHIVED: "expense_rate.archived", DELETED: "expense_rate.deleted", IMPORTED: "expense_rate.imported",
  // Services audit D1: a rate saved again on its own start day replaces the
  // first (before / after in the audit trail), and a rate that has not started
  // can be withdrawn, re-opening the one it closed. Audit actions.
  REPLACED: "expense_rate.replaced", WITHDRAWN: "expense_rate.withdrawn" };
