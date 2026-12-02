/**
 * The PATCH Edit Purchase Order sends.
 *
 * The form turns a blank into "absent" (`x || undefined`), which is right for a
 * new order and wrong for an edit: the API reads an absent key as "leave it
 * alone", so emptying the remarks, the delivery date or the supplier on a DRAFT
 * and saving left the old value in place, and it came back on the next open.
 *
 * On EDIT a field the operator emptied is sent as its clear value, and only
 * when the order held one:
 *  - a nullable column (supplier, file, delivery date and place, terms,
 *    remarks) gets `null`;
 *  - payment days, withholding % and the advance are `NOT NULL DEFAULT 0`, so
 *    an emptied box means 0, which is also what a new order stores for it;
 *  - the payment block is replaced whole, so emptying every bank (or mobile
 *    money) field the form is SHOWING sends `{}`. A block hidden because the
 *    payment means is cash or cheque is left alone: nobody emptied it.
 */
import type * as api from "@/lib/procurement-api";
import { held, withClears } from "@/lib/clear-on-edit";

const NULLABLE = [
  "supplier_id",
  "dossier_id",
  "delivery_on",
  "delivery_location",
  "terms",
  "remarks",
] as const;
const ZERO_DEFAULT = ["pay_days", "air_rate", "adv_paid"] as const;
const BANK_KEYS = {
  BANK: ["bank", "account_number", "account_name"],
  MOBILE_MONEY: ["momo_network", "momo_number"],
} as const;

export function purchaseOrderPatch(
  initial: api.PurchaseOrder,
  payload: api.PurchaseOrderInput,
): api.PurchaseOrderPatch {
  const out: api.PurchaseOrderPatch = withClears({ ...payload }, initial, NULLABLE);
  const before = initial as unknown as Record<string, unknown>;
  for (const k of ZERO_DEFAULT) {
    if (out[k] === undefined && held(before[k]) && Number(before[k]) !== 0) {
      out[k] = 0;
    }
  }
  const means = out.payment_means;
  if (out.bank_block === undefined && (means === "BANK" || means === "MOBILE_MONEY")) {
    const block = (initial.bank_block || {}) as Record<string, unknown>;
    if (BANK_KEYS[means].some((k) => held(block[k]))) out.bank_block = {};
  }
  return out;
}
