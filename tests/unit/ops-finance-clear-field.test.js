/**
 * An edit form can CLEAR an optional field, not only replace it.
 *
 * The edit forms for a financing facility, an office expense, a delivery note,
 * an operations file and a purchase order send `null` for a field the operator
 * emptied. The purchase order's delivery place, terms and remarks, and the
 * operations file's client, used to refuse null, so the only way those forms
 * could save at all was to leave the key out, and the old value came back.
 * The others already accepted null; this pins that they still do.
 */
"use strict";

const debt = require("../../src/modules/finance/debt/debt.validator").schemas;
const expense = require("../../src/modules/finance/office_expense/office_expense.validator").schemas;
const deliveryNote = require("../../src/modules/operations/delivery_note/delivery_note.validator").schemas;
const dossier = require("../../src/modules/operations/operations_file/operations_file.validator").schemas;
const po = require("../../src/modules/procurement/purchase_order/purchase_order.validator").schemas;

const cases = [
  ["financing", debt.update, ["lender_name", "interest_rate", "started_on", "due_on"]],
  ["office expense", expense.update, ["notes"]],
  ["delivery note", deliveryNote.update, ["consignee", "city_zone", "contact_person", "address", "phone", "delivery_date"]],
  ["operations file", dossier.update, ["client_id"]],
  ["purchase order", po.update, ["supplier_id", "dossier_id", "delivery_on", "delivery_location", "terms", "remarks"]],
];

describe.each(cases)("%s: the update schema accepts null for a field the form emptied", (_name, schema, fields) => {
  test.each(fields)("%s: null", (field) => {
    const p = schema.safeParse({ [field]: null });
    expect(p.success).toBe(true);
    expect(p.data[field]).toBeNull();
  });
});

describe("what stays uncleared", () => {
  test("a purchase order's NOT NULL DEFAULT 0 numbers take 0, not null", () => {
    for (const field of ["pay_days", "air_rate", "adv_paid"]) {
      expect(po.update.safeParse({ [field]: null }).success).toBe(false);
      expect(po.update.safeParse({ [field]: 0 }).success).toBe(true);
    }
  });

  test("an office expense amount and account cannot be cleared", () => {
    expect(expense.update.safeParse({ amount: null }).success).toBe(false);
    expect(expense.update.safeParse({ expense_coa: null }).success).toBe(false);
  });

  test("an operations file's entity cannot be cleared", () => {
    expect(dossier.update.safeParse({ entity_id: null }).success).toBe(false);
  });
});
