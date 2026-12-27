/**
 * Why a charge may not be on a client's document, in the reader's language: the
 * server says it in English, and names the charges beside its sentence.
 */
import { afterEach, describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api-client";
import { setLang } from "@/lib/i18n";
import { chargeRefusal, creditRefusal } from "./charge-refusal";

const refused = (code: string, lines?: unknown) => new ApiError(code, "The server's own words.", 422, { lines } as never);
const both = [{ line_no: 1, label: "Facility Payment" }, { line_no: 3, label: "Staff Transport Fees" }];

afterEach(() => setLang("en"));

describe("a credit note above what its invoice was issued for", () => {
  const above = (total: number, open: number) =>
    new ApiError("CREDIT_ABOVE_INVOICE", "The server's own words.", 422, { credit: { number: "INV-12", currency: "XAF", total, open } } as never);

  it("says what it comes to and what is left, in the reader's language", () => {
    expect(creditRefusal(above(59625, 47700))).toMatch(/^This credit note comes to 59,625\sXAF with its VAT, and only 47,700\sXAF of INV-12 is left/);
    expect(creditRefusal(above(1000, 0))).toBe("INV-12 is already credited in full, so nothing is left to credit.");
    setLang("fr");
    expect(creditRefusal(above(59625, 47700))).toMatch(/^Cet avoir s'élève à 59\s625\sXAF/);
  });

  it("leaves any other refusal as the server said it", () => {
    expect(creditRefusal(new ApiError("LOCKED", "The server's own words.", 409))).toBe("The server's own words.");
  });
});

describe("a charge that may not be billed, or not at that price", () => {
  it("is named, with what to do", () => {
    expect(chargeRefusal(refused("CHARGE_NEVER_BILLED", both))).toBe("Not billed to clients: Facility Payment, Staff Transport Fees. Remove it, then save again.");
    // Priced for two sizes of box, it is one charge and is named once.
    expect(chargeRefusal(refused("PRICE_NOT_AT_COST", [{ label: "Port Charges" }, { label: "Port Charges" }]))).toBe("What we pay for the client is billed at what it cost us: Port Charges. Set the price to the cost.");
  });

  it("is said in French to a French reader", () => {
    setLang("fr");
    expect(chargeRefusal(refused("CHARGE_NEVER_BILLED", both))).toContain("Facility Payment, Staff Transport Fees");
    expect(chargeRefusal(refused("CHARGE_NEVER_BILLED", both))).not.toContain("Not billed");
  });

  it("names what a client is billed instead, where there is something: our own gate pass, and theirs", () => {
    const twin = { label_en: "Gate-Pass Fee (Client Account)", label_fr: "Laissez-passer (compte client)" };
    const gatePass = { label: "Gate-Pass Fee", billed_as: [twin] };
    const refusal = refused("CHARGE_NEVER_BILLED", [gatePass, gatePass, { label: "Facility Payment", billed_as: [] }]);
    expect(chargeRefusal(refusal)).toBe(
      "Not billed to clients: Gate-Pass Fee, Facility Payment. Remove it, then save again. To bill Gate-Pass Fee, use Gate-Pass Fee (Client Account).",
    );
    setLang("fr");
    expect(chargeRefusal(refusal)).toMatch(/Pour facturer Gate-Pass Fee, utilisez Laissez-passer \(compte client\)\.$/);
  });

  it("a line typed by hand is asked for its charge by name, on a credit note too", () => {
    const unnamed = refused("LINE_NEEDS_CHARGE", [{ line_no: 2, label: "Weekend release" }, { line_no: 5, label: "" }]);
    const said = "Pick the charge for “Weekend release”, or remove that line. Pick the charge for line 5, or remove that line.";
    expect(chargeRefusal(unnamed)).toBe(said);
    expect(creditRefusal(unnamed)).toBe(said);
  });

  it("a service without VAT is asked why by name", () => {
    const silent = refused("VAT_REASON_REQUIRED", [{ line_no: 1, label: "File Opening" }, { line_no: 4, label: "Agency" }]);
    expect(chargeRefusal(silent)).toBe("Say why there is no VAT on “File Opening”, in at least 10 characters. Say why there is no VAT on “Agency”, in at least 10 characters.");
    setLang("fr");
    expect(chargeRefusal(silent)).toMatch(/^Dites pourquoi «\sFile Opening\s» est sans TVA, en 10 caractères au moins\. Dites pourquoi «\sAgency\s» est sans TVA/);
  });

  it("a charge no longer offered is named with what takes its place, told apart by the code", () => {
    const retired = refused("CHARGE_RETIRED", [
      { label: "Ocean Freight", label_fr: "Fret Maritime", code: "#D081", instead: { label_en: "Ocean Freight", label_fr: "Fret Maritime", code: "#R021" } },
      { label: "Old Fee", label_fr: "Ancien Frais", code: "#D900", instead: null },
    ]);
    expect(chargeRefusal(retired)).toBe("Ocean Freight (#D081) is no longer offered. Use Ocean Freight (#R021). Old Fee (#D900) is no longer offered. Choose another charge.");
    setLang("fr");
    expect(chargeRefusal(retired)).toBe("Fret Maritime (#D081) n'est plus proposé. Utilisez Fret Maritime (#R021). Ancien Frais (#D900) n'est plus proposé. Choisissez un autre frais.");
  });

  it("a family that cannot be sold at its price is named in the reader's language, with why", () => {
    const refusal = new ApiError("FAMILY_PRICE_REFUSED", "Check the price of Agency Fees. These services have different VAT. Type a price on each.", 422, {
      family: "AGENCY_FEES", family_en: "Agency Fees", family_fr: "Frais d'agence", reason: "DIFFERENT_VAT",
    } as never);
    expect(chargeRefusal(refusal)).toBe("Agency Fees: These services have different VAT. Type a price on each.");
    setLang("fr");
    expect(chargeRefusal(refusal)).toBe("Frais d'agence\u202f: Ces prestations n'ont pas la même TVA. Saisissez un prix pour chacune.");
  });

  it("anything else reads as the server said it", () => {
    expect(chargeRefusal(refused("CHARGE_NEVER_BILLED"))).toBe("The server's own words.");
    expect(chargeRefusal(refused("CHARGE_RETIRED"))).toBe("The server's own words.");
    expect(chargeRefusal(refused("LOCKED", both))).toBe("The server's own words.");
  });
});
