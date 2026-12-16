/**
 * treasury_category — pure rules.
 *
 * A category is the user-editable dimension a treasury account picks from.
 * Seeded rows (BANK, CASH, PETTY_CASH, MTN_MOMO, ORANGE_MONEY) carry
 * is_system=true and cannot be deleted; the treasurer may rename them or
 * deactivate them, but the row survives so history that references its
 * category_id stays resolvable.
 */
"use strict";
const { AppError } = require("../../../utils/errors");

// The wire's `code` is UPPER_SNAKE_CASE. Not enforced by the DB (citext
// UNIQUE), but by the create rule so the picker labels stay tidy.
const CODE_RE = /^[A-Z][A-Z0-9_]{1,63}$/;

function assertCode(code) {
  if (!code || !CODE_RE.test(code)) {
    throw new AppError(
      "BAD_CODE",
      "The Code may use capital letters, digits and underscores, and starts with a letter, for example AIRTEL_MONEY.",
      422,
    );
  }
  return true;
}

/** The CoA parent this category will hang leaves under. Class 5, non-postable. */
function assertCoaParent(row) {
  if (!row) throw new AppError("BAD_PARENT", "That parent ledger account was not found.", 422);
  if (row.class !== 5) {
    throw new AppError(
      "NOT_TREASURY_CLASS",
      "Ledger account " + row.code + " is class " + row.class + ". Treasury accounts hang under a class 5 account.",
      422,
    );
  }
  if (row.is_postable === true) {
    throw new AppError(
      "PARENT_POSTABLE",
      "Ledger account " + row.code + " is postable. Pick a heading account that is not postable.",
      422,
    );
  }
  return true;
}

/** legacy_kind is denormalised onto each treasury_account so pre-revamp readers
 *  keep working. It's the wide bucket the category lives in. */
function assertLegacyKind(k) {
  if (!k || !["BANK", "CASH", "MOMO"].includes(k)) {
    throw new AppError("BAD_LEGACY_KIND", "Pick a Kind: Bank, Cash or Mobile Money.", 422);
  }
  return true;
}

module.exports = { assertCode, assertCoaParent, assertLegacyKind };
