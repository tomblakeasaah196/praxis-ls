"use strict";
/** Configurable field-requirements (spec §5) — the runtime validator. */
const { partyConfig } = require("@praxis/shared");

describe("defaultsFor", () => {
  it("seeds `name` (+ the client phone, review #26) as the required set", () => {
    // Review #26 / migration 13900: a client must carry a company-level phone
    // by default. Suppliers are unchanged — the ask was client creation.
    const clientRequired = partyConfig
      .defaultsFor("CLIENT")
      .filter((c) => c.is_required)
      .map((c) => c.field_key);
    expect(clientRequired).toEqual(["name", "phone"]);

    const supplierRequired = partyConfig
      .defaultsFor("SUPPLIER")
      .filter((c) => c.is_required)
      .map((c) => c.field_key);
    expect(supplierRequired).toEqual(["name"]);
  });
});

describe("checkRequired", () => {
  it("passes the seeded default when name + phone are provided (no setup needed — gate 7)", () => {
    expect(
      partyConfig.checkRequired(
        { name: "Acme", phone: "+237 699 00 00 00" },
        partyConfig.defaultsFor("CLIENT"),
      ),
    ).toEqual({ ok: true, missing: [] });
  });
  it("flags the missing client phone (review #26)", () => {
    const r = partyConfig.checkRequired(
      { name: "Acme" },
      partyConfig.defaultsFor("CLIENT"),
    );
    expect(r.ok).toBe(false);
    expect(r.missing).toEqual(["phone"]);
  });
  it("flags a blank required field", () => {
    const r = partyConfig.checkRequired(
      { name: "   " },
      partyConfig.defaultsFor("CLIENT"),
    );
    expect(r.ok).toBe(false);
    expect(r.missing).toContain("name");
  });
  it("enforces a tenant that has toggled a field to required", () => {
    const cfg = [
      { field_key: "name", is_required: true, is_visible: true },
      { field_key: "niu", is_required: true, is_visible: true },
    ];
    expect(partyConfig.checkRequired({ name: "Acme" }, cfg).missing).toEqual([
      "niu",
    ]);
    expect(
      partyConfig.checkRequired({ name: "Acme", niu: "P123" }, cfg),
    ).toEqual({ ok: true, missing: [] });
  });
  // D6 (14/12/2026) removed the Visible column: nothing read it but this
  // check, so a row Settings showed as Required was silently not enforced.
  // What the form cannot fill is now decided by FORM_FIELDS instead.
  it("enforces what Settings shows, whatever the old Visible flag says", () => {
    const cfg = [{ field_key: "niu", is_required: true, is_visible: false }];
    expect(partyConfig.checkRequired({}, cfg).missing).toEqual(["niu"]);
  });
  it("resolves a structural key against a nested collection", () => {
    const cfg = [
      { field_key: "bank_accounts", is_required: true, is_visible: true },
    ];
    expect(
      partyConfig.checkRequired({ bank_accounts: [] }, cfg).missing,
    ).toEqual(["bank_accounts"]);
    expect(
      partyConfig.checkRequired({ bank_accounts: [{ iban: "x" }] }, cfg).ok,
    ).toBe(true);
  });
});

describe("effectiveConfig", () => {
  it("falls back to seeded defaults when the tenant has no rows", () => {
    expect(partyConfig.effectiveConfig("CLIENT", []).length).toBe(
      partyConfig.defaultsFor("CLIENT").length,
    );
    expect(partyConfig.effectiveConfig("CLIENT", null).length).toBeGreaterThan(
      0,
    );
  });
  it("uses the tenant rows when present", () => {
    const rows = [{ field_key: "name", is_required: true, is_visible: true }];
    expect(partyConfig.effectiveConfig("CLIENT", rows)).toBe(rows);
  });
});

// D6 / F-05 (14/12/2026): only what the New form fills is demanded at create,
// the form's own shapes answer their keys, and a refusal names the field.
describe("required fields the New form can fill (D6, F-05)", () => {
  const row = (applies_to, field_key) => ({ applies_to, field_key, is_required: true });

  it("never demands a field the form has no box for", () => {
    const cfg = [row("CLIENT", "documents"), row("CLIENT", "bank_accounts"), row("CLIENT", "name")];
    expect(partyConfig.checkRequired({ name: "Acme" }, cfg)).toEqual({ ok: true, missing: [] });
  });

  it("the primary contact, the primary address and the registration rows answer their keys", () => {
    const cfg = [row("CLIENT", "contacts.billing"), row("CLIENT", "addresses.registered"), row("CLIENT", "niu"), row("CLIENT", "rccm")];
    const data = {
      primary_contact: { name: "Awa" },
      primary_address: { city: "Douala" },
      registrations: [{ kind: "NIU", number: "M0123" }, { kind: "RCCM", number: "" }],
    };
    expect(partyConfig.checkRequired(data, cfg).missing).toEqual(["rccm"]);
  });

  it("a supplier's payment methods answer Payment Method", () => {
    expect(partyConfig.checkRequired({ payment_methods: ["BANK"] }, [row("SUPPLIER", "payment_method")]).ok).toBe(true);
  });

  it("names every key as a person would", () => {
    expect(partyConfig.labelFor("contacts.billing")).toBe("Billing Contact");
    expect(partyConfig.labelFor("relationship_manager_user_id")).toBe("Account Manager");
    expect(partyConfig.labelFor("some_new_key")).toBe("Some New Key");
    expect(partyConfig.labelFor("niu", "Taxpayer No.")).toBe("Taxpayer No.");
  });

  it("every form field has a label", () => {
    for (const side of ["CLIENT", "SUPPLIER"]) {
      for (const k of partyConfig.FORM_FIELDS[side]) expect(partyConfig.FIELD_LABELS[k]).toBeTruthy();
    }
  });
});
