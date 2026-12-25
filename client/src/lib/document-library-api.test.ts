import { afterEach, describe, expect, it } from "vitest";
import { expiryState, rowName, typeName } from "./document-library-api";
import i18n from "./i18n";

describe("expiryState", () => {
  const today = new Date(2026, 11, 4); // 4 December 2026, local

  it("is expired the day after its date, and not on the day", () => {
    expect(expiryState("2026-12-03", today)).toBe("expired");
    expect(expiryState("2026-12-04", today)).toBe("soon");
  });

  it("is expiring soon up to 60 days out, and nothing after", () => {
    expect(expiryState("2027-02-02", today)).toBe("soon");
    expect(expiryState("2027-02-03", today)).toBeNull();
  });

  it("has nothing to say without a date", () => {
    expect(expiryState(null, today)).toBeNull();
    expect(expiryState(undefined, today)).toBeNull();
  });
});

describe("rowName", () => {
  afterEach(async () => {
    await i18n.changeLanguage("en");
  });

  it("says the type in French, one of the company's list by the French it was given", async () => {
    const proof = { name: "Proof of payment TRF-1 · Acme", type_label: "Proof of payment", type_label_fr: "Preuve de paiement", doc_type: "PAYMENT_PROOF", doc_type_ref_id: "r1", number: "TRF-1", party: "Acme" };
    expect(rowName(proof, "Document")).toBe("Proof of payment TRF-1 · Acme");
    await i18n.changeLanguage("fr");
    expect(rowName(proof, "Document")).toBe("Preuve de paiement TRF-1 · Acme");
    expect(typeName({ type_label: "Quotation", type_label_fr: null, doc_type: "QUOTATION", doc_type_ref_id: "r2" })).toBe("Devis");
  });

  it("falls back to the file's name, then the word given", () => {
    expect(rowName({ name: "Payslip Nov 2026 · Jean", original_name: "x.pdf", file_name: "x" }, "Document")).toBe(
      "Payslip Nov 2026 · Jean",
    );
    expect(rowName({ name: "", original_name: "scan.pdf", file_name: "scan" }, "Document")).toBe("scan.pdf");
    expect(rowName({ name: "", original_name: null, file_name: null }, "Document")).toBe("Document");
  });
});
