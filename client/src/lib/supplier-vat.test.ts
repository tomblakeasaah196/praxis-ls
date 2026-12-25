/**
 * The supplier's VAT on a charge paid for the client, as a screen holds it
 * (QUO-05): it follows the quantity and the cost at the rate it was charged,
 * unless the amount itself was typed.
 */
import { describe, expect, it } from "vitest";
import { NO_SUPPLIER_VAT, followSupplierVat, startingRate, storedSupplierVat, supplierVatOn, supplierVatToSave } from "./supplier-vat";
import type { VatCode } from "./vat";

const net = { qty: "2", unit_cost: "1250000" };

describe("the supplier's VAT follows what it is charged on", () => {
  it("at the rate chosen, while a quantity or a cost is typed", () => {
    const vat = supplierVatOn(net, 19.25, 0);
    expect(vat).toEqual({ supplier_vat_amount: "481250", supplier_vat_rate: 19.25 });
    expect(followSupplierVat(vat, { qty: "3", unit_cost: "1000" }, 0).supplier_vat_amount).toBe("578");
    expect(followSupplierVat(vat, { qty: "3", unit_cost: "1000" }, 2).supplier_vat_amount).toBe("577.5");
    // A box emptied to be typed again loses the amount, never the rate.
    const emptied = followSupplierVat(vat, { qty: "2", unit_cost: "" }, 0);
    expect(emptied).toEqual({ supplier_vat_amount: "0", supplier_vat_rate: 19.25 });
    expect(followSupplierVat(emptied, net, 0).supplier_vat_amount).toBe("481250");
  });

  it("an amount typed by hand stays as typed", () => {
    const typed = { supplier_vat_amount: "90000", supplier_vat_rate: null };
    expect(followSupplierVat(typed, { qty: "9", unit_cost: "1" }, 0)).toEqual(typed);
  });

  it("none is none, whatever changes under it", () => {
    expect(followSupplierVat(NO_SUPPLIER_VAT, net, 0)).toEqual(NO_SUPPLIER_VAT);
    expect(followSupplierVat({}, net, 0)).toEqual(NO_SUPPLIER_VAT);
  });
});

describe("a stored amount, read back", () => {
  it("shows the rate it was charged at, or as typed when no rate explains it", () => {
    expect(storedSupplierVat("481250.00", net, 0)).toEqual({ supplier_vat_amount: "481250", supplier_vat_rate: 19.25 });
    expect(storedSupplierVat("500000.00", net, 0)).toEqual({ supplier_vat_amount: "500000", supplier_vat_rate: 20 });
    expect(storedSupplierVat("481999.00", net, 0)).toEqual({ supplier_vat_amount: "481999", supplier_vat_rate: null });
    expect(storedSupplierVat("75000", { qty: 1, unit_cost: 0 }, 0).supplier_vat_rate).toBeNull();
  });

  it("nothing recorded is no VAT", () => {
    for (const none of [null, undefined, "", "0.00"]) expect(storedSupplierVat(none, net, 0)).toEqual(NO_SUPPLIER_VAT);
  });

  it("saves the amount, and null when there is none", () => {
    expect(supplierVatToSave({ supplier_vat_amount: "481250" })).toBe(481250);
    for (const none of ["", " ", "0", "abc"]) expect(supplierVatToSave({ supplier_vat_amount: none })).toBeNull();
    expect(supplierVatToSave({})).toBeNull();
  });
});

describe("the rate it starts at", () => {
  const codes = [{ tax_code_id: "a", code: "TVA_STD", rate_percent: "18.0000", kind: "VAT" }] as unknown as VatCode[];

  it("is the standard rate, and 19.25% until the codes have loaded", () => {
    expect(startingRate(codes, null)).toBe(18);
    expect(startingRate([], null)).toBe(19.25);
  });
});
