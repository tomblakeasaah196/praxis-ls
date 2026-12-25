import { afterEach, describe, expect, it } from "vitest";
import { setLang } from "./i18n";
import { statusWords } from "./status-words";

/** Every status a document page can show, as the tables allow them. */
const STATUSES: Record<string, string[]> = {
  FINAL_INVOICE: ["DRAFT", "SUBMITTED_FOR_VALIDATION", "SUBMITTED_FOR_APPROVAL", "ISSUED_LOCKED", "APPROVED_LOCKED", "POSTED_LOCKED", "CANCELLED", "REVERSED"],
  QUOTATION: ["DRAFT", "SENT", "ACCEPTED", "REJECTED", "EXPIRED", "CONVERTED"],
  COSTING: ["DRAFT", "SUBMITTED_FOR_APPROVAL", "APPROVED_LOCKED", "UNLOCK_REQUESTED", "REJECTED"],
  CASH_REQUEST: ["DRAFT", "SUBMITTED", "VALIDATED", "APPROVED", "PARTIALLY_DISBURSED", "DISBURSED", "CLOSED_SHORT", "JUSTIFIED", "REJECTED"],
  SUPPLIER_INVOICE: ["DRAFT", "MATCHED", "POSTED_LOCKED", "PAID", "REVERSED"],
  PURCHASE_ORDER: ["DRAFT", "ISSUED_LOCKED", "APPROVED_LOCKED", "RECEIVED", "CLOSED", "CANCELLED", "UNLOCK_REQUESTED", "PARTIAL", "PAID"],
  PURCHASE_REQUEST: ["DRAFT", "SUBMITTED", "APPROVED", "REJECTED", "ORDERED"],
  PAYSLIP: ["OPEN", "COMPUTED", "SUBMITTED", "APPROVED", "VALIDATED", "DISBURSED", "REJECTED"],
  EMPLOYMENT_CONTRACT: ["DRAFT", "ISSUED", "SIGNED", "ENDED"],
  SALARY_ADVANCE_AGREEMENT: ["ACTIVE", "SETTLED", "SUSPENDED", "WRITTEN_OFF"],
  TRANSIT_ORDER: ["DRAFT", "ISSUED", "SIGNED", "LODGED", "CANCELLED"],
  DELIVERY_NOTE: ["DRAFT", "ISSUED", "DELIVERED", "CANCELLED"],
  WORK_ORDER: ["OPEN", "IN_PROGRESS", "DONE", "CANCELLED"],
};
const every = Object.entries(STATUSES).flatMap(([type, codes]) => codes.map((code) => [type, code] as const));

afterEach(() => setLang("en"));

describe("statusWords", () => {
  it("never says a code, a lock or an underscore", () => {
    for (const [type, code] of every) expect(statusWords(code, type)).toMatch(/^[A-Z][a-z]+( [a-z]+)*$/);
    for (const [type, code] of every) expect(statusWords(code, type)).not.toMatch(/locked/i);
    expect(["POSTED_LOCKED", "SUBMITTED_FOR_APPROVAL", "PARTIAL"].map((s) => statusWords(s))).toEqual(["Posted", "Waiting for approval", "Part paid"]);
  });

  it("says what the code means for that document", () => {
    expect([statusWords("REJECTED", "QUOTATION"), statusWords("REJECTED", "COSTING")]).toEqual(["Declined", "Rejected"]);
    expect([statusWords("APPROVED", "CASH_REQUEST"), statusWords("APPROVED", "PURCHASE_REQUEST")]).toEqual(["To disburse", "Approved"]);
  });

  it("has a French word for every one of them", () => {
    const english = every.map(([type, code]) => statusWords(code, type));
    setLang("fr");
    const same = every.filter(([type, code], i) => statusWords(code, type) === english[i]);
    expect(same).toEqual([]);
    expect(statusWords("POSTED_LOCKED")).toBe("Comptabilisé");
  });
});
