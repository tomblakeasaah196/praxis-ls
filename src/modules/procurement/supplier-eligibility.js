"use strict";

const { AppError } = require("../../utils/errors");

function isUsableSupplier(row) {
  return Boolean(row)
    && row.registration_status === "ACTIVE"
    && row.verification_status === "VERIFIED"
    && row.avl_status === "APPROVED";
}

/**
 * `notBlocked` (audit A-07): a NEW document refuses a hard-blocked supplier,
 * as a new purchase order already does through the compliance gate. Posting
 * or paying a bill raised before the block is left alone: the debt is real.
 */
async function assertSupplierUsable(client, supplierId, { required = false, lock = false, notBlocked = false } = {}) {
  if (!supplierId) {
    if (required) {
      throw new AppError("SUPPLIER_REQUIRED", "A verified supplier is required", 422,
        { supplier_id: ["required"] });
    }
    return null;
  }
  const { rows } = await client.query(
    `SELECT supplier_id, name, registration_status, verification_status, avl_status,
            hard_blocked_at, hard_block_reason
       FROM supplier_master
      WHERE supplier_id = $1${lock ? " FOR UPDATE" : ""}`,
    [supplierId],
  );
  const row = rows[0] || null;
  if (!row) throw new AppError("NOT_FOUND", "Supplier not found", 404);
  if (notBlocked && row.hard_blocked_at) {
    throw new AppError(
      "SUPPLIER_BLOCKED",
      `${row.name || "This supplier"} is blocked${row.hard_block_reason ? `: ${row.hard_block_reason}` : ""}. Unblock it before raising anything new for it.`,
      409,
      { supplier_id: ["blocked"] },
    );
  }
  if (!isUsableSupplier(row)) {
    throw new AppError(
      "SUPPLIER_NOT_VERIFIED",
      `${row.name || "This supplier"} is not active, verified and AVL-approved. Complete supplier verification before using it for procurement.`,
      422,
      { supplier_id: ["The supplier must be active, verified and AVL-approved"] },
    );
  }
  return row;
}

module.exports = { isUsableSupplier, assertSupplierUsable };
