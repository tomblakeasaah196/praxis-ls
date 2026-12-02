/**
 * Clearing a field on Edit Purchase Order actually clears it.
 *
 * The form sent an emptied remark, delivery date or supplier as an absent key,
 * which the PATCH reads as "leave it alone", so it came back on the next open.
 */
import { describe, it, expect } from "vitest";
import { purchaseOrderPatch } from "./purchase-order-model";
import type * as api from "@/lib/procurement-api";

const po = (over: Partial<api.PurchaseOrder> = {}) =>
  ({
    po_id: "po-1",
    status: "DRAFT",
    supplier_id: "s-1",
    dossier_id: "f-1",
    delivery_on: "2026-12-10",
    delivery_location: "Douala HQ",
    payment_means: "BANK",
    pay_days: 30,
    air_rate: 5,
    adv_paid: 100000,
    terms: "Net 30",
    remarks: "Call before delivery",
    bank_block: { bank: "Specimen Bank", account_number: "000123", account_name: "Specimen Ltd" },
    ...over,
  }) as api.PurchaseOrder;

describe("purchaseOrderPatch", () => {
  it("sends null for an emptied nullable field", () => {
    const p = purchaseOrderPatch(po(), { payment_means: "BANK", items: [] });
    expect(p).toMatchObject({
      supplier_id: null,
      dossier_id: null,
      delivery_on: null,
      delivery_location: null,
      terms: null,
      remarks: null,
    });
  });

  it("sends 0 for an emptied number whose column defaults to 0", () => {
    const p = purchaseOrderPatch(po(), { payment_means: "BANK" });
    expect(p).toMatchObject({ pay_days: 0, air_rate: 0, adv_paid: 0 });
  });

  it("clears the bank block when every shown bank field was emptied", () => {
    expect(purchaseOrderPatch(po(), { payment_means: "BANK" }).bank_block).toEqual({});
  });

  it("leaves a bank block alone when the form is not showing it", () => {
    expect(purchaseOrderPatch(po(), { payment_means: "CASH" })).not.toHaveProperty("bank_block");
  });

  it("leaves out a blank the order never held", () => {
    const p = purchaseOrderPatch(
      po({ remarks: null, terms: "", pay_days: 0, bank_block: {} }),
      { payment_means: "BANK" },
    );
    expect(p).not.toHaveProperty("remarks");
    expect(p).not.toHaveProperty("terms");
    expect(p).not.toHaveProperty("pay_days");
    expect(p).not.toHaveProperty("bank_block");
  });

  it("sends typed values unchanged", () => {
    const p = purchaseOrderPatch(po(), { payment_means: "BANK", remarks: "New", pay_days: 15 });
    expect(p.remarks).toBe("New");
    expect(p.pay_days).toBe(15);
  });
});
