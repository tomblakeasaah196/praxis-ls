/**
 * VAT as a person reads it, and the VAT a new line starts with (rows E2E-07,
 * E2E-10 and E2E-41 of the end-to-end test, retest of 22/12/2026).
 */
import { afterEach, describe, expect, it } from "vitest";
import i18n from "@/lib/i18n";
import { asksVatReason, defaultVat, rateText, vatChoices, vatName, vatOfCharge, type VatCode } from "./vat";

// A company's codes as the API sends them: rates as text, two codes at the
// standard rate (services, goods) and the export one.
const CODES: VatCode[] = [
  { tax_code_id: "exp", code: "TVA_EXPORT", rate_percent: "0.0000" },
  { tax_code_id: "goods", code: "TVA_STD_SALES", rate_percent: "19.2500" },
  { tax_code_id: "std", code: "TVA_STD", rate_percent: "19.2500" },
];
const REGISTERED = { charged: true, regime: "REEL", tax_code_id: "std", rate_percent: 19.25 };
const FRANCHISE = { charged: false, regime: "FRANCHISE", tax_code_id: null, rate_percent: null };

afterEach(async () => {
  await i18n.changeLanguage("en");
});

describe("the words", () => {
  it("say the rate, never the code behind it nor its trailing zeros", () => {
    expect(vatName(CODES[2])).toBe("VAT 19.25%");
    expect(vatName(CODES[0])).toBe("VAT 0% (Exports)");
    expect(vatName({ code: "TVA_ZERO", rate_percent: 0 })).toBe("VAT 0%");
    expect(rateText("5.5000")).toBe("5.5%");
    expect(rateText(null)).toBe("");
  });

  it("are written the French way in French", async () => {
    await i18n.changeLanguage("fr");
    expect(vatName(CODES[2])).toBe("TVA 19,25\u00a0%");
    expect(vatName(CODES[0])).toBe("TVA 0\u00a0% (exportations)");
  });
});

describe("the choices a VAT box offers", () => {
  it("name each rate once, the highest first", () => {
    expect(vatChoices(CODES, { prefer: "std" })).toEqual([
      { tax_code_id: "std", label: "VAT 19.25%" },
      { tax_code_id: "exp", label: "VAT 0% (Exports)" },
    ]);
  });

  it("keep the very code the line carries, so what was saved is what shows", () => {
    expect(vatChoices(CODES, { keep: "goods", prefer: "std" })[0]).toEqual({ tax_code_id: "goods", label: "VAT 19.25%" });
  });

  it("leave a zero rate out of a supplier's box, unless the line carries it", () => {
    expect(vatChoices(CODES, { prefer: "std", zero: false }).map((c) => c.label)).toEqual(["VAT 19.25%"]);
    expect(vatChoices(CODES, { keep: "exp", prefer: "std", zero: false }).map((c) => c.label)).toEqual(["VAT 19.25%", "VAT 0% (Exports)"]);
  });
});

describe("the VAT a new line starts with", () => {
  it("is the company's standard rate, whatever the order of the list", () => {
    expect(defaultVat(CODES, REGISTERED)?.tax_code_id).toBe("std");
    // Before the server has answered: the highest rate, never the export one.
    expect(defaultVat(CODES)?.rate_percent).toBe("19.2500");
  });

  it("is the charge's own when its sale rule names one", () => {
    expect(vatOfCharge({ sale_tax_code_id: "exp" }, CODES, REGISTERED)?.tax_code_id).toBe("exp");
    expect(vatOfCharge({ sale_tax_code_id: null }, CODES, REGISTERED)?.tax_code_id).toBe("std");
    // A code this company's list does not hold is not guessed at.
    expect(vatOfCharge({ sale_tax_code_id: "gone" }, CODES, REGISTERED)?.tax_code_id).toBe("std");
  });

  it("is none for a company that charges no VAT, whatever the charge says", () => {
    expect(defaultVat(CODES, FRANCHISE)).toBeUndefined();
    expect(vatOfCharge({ sale_tax_code_id: "std" }, CODES, FRANCHISE)).toBeUndefined();
  });
});

describe("why a service has no VAT (owner, 23/12/2026)", () => {
  const service = (over = {}) => ({ qty: 1, unit_price: 100_000, is_disbursement: false, tax_code_id: null, sale_tax_rate_percent: "19.2500", ...over });

  it("is asked of a service sold without VAT, or at 0 %", () => {
    expect(asksVatReason(service(), CODES, REGISTERED)).toBe(true);
    expect(asksVatReason(service({ tax_code_id: "exp" }), CODES, REGISTERED)).toBe(true);
    expect(asksVatReason(service({ sale_tax_rate_percent: null }), CODES)).toBe(true);
    expect(asksVatReason(service({ tax_code_id: "std" }), CODES, REGISTERED)).toBe(false);
  });

  it("is not asked when the charge or the company explains it, of what we pay for the client, nor of nothing", () => {
    expect(asksVatReason(service({ sale_tax_rate_percent: "0.0000" }), CODES, REGISTERED)).toBe(false);
    expect(asksVatReason(service(), CODES, FRANCHISE)).toBe(false);
    expect(asksVatReason(service({ is_disbursement: true }), CODES, REGISTERED)).toBe(false);
    expect(asksVatReason(service({ unit_price: "0" }), CODES, REGISTERED)).toBe(false);
  });

  it("is left to the server for a code this screen could not load", () => {
    expect(asksVatReason(service({ tax_code_id: "gone" }), CODES, REGISTERED)).toBe(false);
  });
});
