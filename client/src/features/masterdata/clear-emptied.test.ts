/**
 * An emptied box on an EDIT form is sent as `null`, not dropped.
 *
 * The forms built their body with `x.trim() || undefined`, so an emptied field
 * became an absent key, which the PATCH reads as "leave it alone": a deleted
 * supplier email, a client's NIU or a dictionary line's English label came
 * straight back on the next open. `withClears` is what Edit Client, Edit
 * Supplier, the dictionary form, the margin simulation and the quote request
 * now send through.
 */
import { describe, it, expect } from "vitest";
import { CLIENT_CLEARABLE, SUPPLIER_CLEARABLE, emptiedRegistrations } from "./clear-emptied";
import { withClears, held } from "@/lib/clear-on-edit";

describe("withClears", () => {
  it("sends null for a listed field the operator emptied on a record that held it", () => {
    const before = { email: "ap@acme.cm", trading_name: "Acme", rating: 4 };
    const body = { name: "Acme SA", email: undefined, trading_name: "", rating: undefined };
    expect(withClears(body, before, ["email", "trading_name", "rating"])).toEqual({
      name: "Acme SA",
      email: null,
      trading_name: null,
      rating: null,
    });
  });

  it("leaves a field alone when the record never held a value (a redacted or empty column)", () => {
    const before = { email: null, credit_limit: undefined };
    const body = { email: undefined, credit_limit: undefined };
    const out = withClears(body, before, ["email", "credit_limit"]);
    expect(out.email).toBeUndefined();
    expect(out.credit_limit).toBeUndefined();
  });

  it("never touches a field that is not listed (a required field)", () => {
    const out = withClears({ name: undefined }, { name: "Acme" }, ["email"]);
    expect(out.name).toBeUndefined();
  });

  it("keeps a value the operator typed, including zero and false", () => {
    const before = { credit_limit: 500, payment_terms_days: 30, flag: true };
    const body = { credit_limit: 0, payment_terms_days: 45, flag: false };
    expect(withClears(body, before, ["credit_limit", "payment_terms_days", "flag"])).toEqual(body);
  });

  it("empties a list to [] rather than null", () => {
    const out = withClears({ payment_methods: undefined }, { payment_methods: ["BANK"] }, ["payment_methods"]);
    expect(out.payment_methods).toEqual([]);
  });

  it("does nothing on a create", () => {
    const body = { email: undefined };
    expect(withClears(body, null, ["email"])).toBe(body);
  });

  it("treats a blank string as not held", () => {
    expect(held("  ")).toBe(false);
    expect(held("x")).toBe(true);
    expect(held(0)).toBe(true);
    expect(held([])).toBe(false);
  });
});

describe("the party forms", () => {
  it("Edit Client never clears the name, the legal name or the required phone", () => {
    for (const k of ["name", "legal_name", "phone", "country_code"]) {
      expect(CLIENT_CLEARABLE as readonly string[]).not.toContain(k);
    }
  });

  it("Edit Supplier never clears the name or the legal name", () => {
    for (const k of ["name", "legal_name", "country_code"]) {
      expect(SUPPLIER_CLEARABLE as readonly string[]).not.toContain(k);
    }
  });

  it("an emptied NIU or RCCM box clears its master column; a kept one does not", () => {
    expect(emptiedRegistrations({ NIU: "", RCCM: "RC/DLA/2020/B/1" })).toEqual(["niu"]);
    expect(emptiedRegistrations({ NIU: " ", RCCM: "" })).toEqual(["niu", "rccm"]);
    expect(emptiedRegistrations({ NIU: "M0123", RCCM: "RC/1" })).toEqual([]);
  });

  it("a supplier edit with the email and every payment method removed", () => {
    const row = { supplier_id: "s1", email: "ap@acme.cm", payment_methods: ["BANK", "CASH"], niu: "M0123", rccm: null };
    const body = { name: "Acme", email: undefined, payment_methods: undefined, is_active: true };
    const out = withClears(body, row, [...SUPPLIER_CLEARABLE, ...emptiedRegistrations({ NIU: "", RCCM: "" })]);
    expect(out).toEqual({
      name: "Acme",
      email: null,
      payment_methods: [],
      is_active: true,
      niu: null,
    });
    // RCCM was never held, so the key stays out of the PATCH.
    expect("rccm" in out).toBe(false);
  });
});
