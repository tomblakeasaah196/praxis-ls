/**
 * The Remove confirm says plainly when a document is a legal record, names how
 * many when several go at once, and is destructive-styled only then (owner
 * answers of 10/12/2026).
 */
import { describe, it, expect } from "vitest";
import { removeConfirm, removeOutcome, legalSentence, type RemovableRow } from "./remove";

const row = (over: Partial<RemovableRow> = {}): RemovableRow => ({
  doc_id: "d-1",
  name: "Invoice FCT-2026-0001 · Acme",
  original_name: null,
  file_name: null,
  category: "business",
  legal_record: null,
  ...over,
} as RemovableRow);

describe("removeConfirm", () => {
  it("names one ordinary document and says what happens next, not destructive", () => {
    const c = removeConfirm([row()]);
    expect(c.title).toBe("Move this document to the Trash?");
    expect(c.paragraphs[0]).toBe("Invoice FCT-2026-0001 · Acme");
    expect(c.paragraphs.join(" ")).toContain("30 days in the Trash");
    expect(c.confirmLabel).toBe("Remove");
    expect(c.destructive).toBe(false);
  });

  it("says an invoice is an accounting record OHADA keeps 10 years, destructive", () => {
    const c = removeConfirm([row({ legal_record: "accounting" })]);
    expect(c.paragraphs).toContain("This is an accounting record. OHADA asks you to keep accounting records for 10 years.");
    expect(c.destructive).toBe(true);
  });

  it("counts several and how many of them are legal records", () => {
    const c = removeConfirm([
      row({ doc_id: "a", legal_record: "accounting" }),
      row({ doc_id: "b", legal_record: "payroll" }),
      row({ doc_id: "c" }),
    ]);
    expect(c.title).toBe("Move 3 documents to the Trash?");
    expect(c.confirmLabel).toBe("Remove 3");
    expect(c.paragraphs[0]).toMatch(/^2 of them are legal records\./);
    expect(c.paragraphs[0]).toContain("OHADA");
    expect(c.paragraphs[0]).toContain("payroll record");
    expect(c.destructive).toBe(true);
  });

  it("several with no legal record is not destructive", () => {
    const c = removeConfirm([row({ doc_id: "a" }), row({ doc_id: "b" })]);
    expect(c.paragraphs.join(" ")).not.toContain("legal record");
    expect(c.destructive).toBe(false);
  });

  it("tells a mail attachment's remover that the email keeps it", () => {
    expect(removeConfirm([row({ category: "mail" })]).paragraphs).toContain("The email it came with keeps its attachment.");
    expect(removeConfirm([row({ doc_id: "a", category: "mail" }), row({ doc_id: "b" })]).paragraphs).toContain(
      "An email that carries one of these files keeps its attachment.",
    );
  });
});

describe("legalSentence", () => {
  it("has a sentence for each kind and none for an ordinary document", () => {
    for (const k of ["accounting", "payroll", "employment", "signed"] as const) expect(legalSentence(k)).toBeTruthy();
    expect(legalSentence(null)).toBeNull();
  });
});

describe("removeOutcome", () => {
  it("says what went and what did not", () => {
    expect(removeOutcome(1, 0)).toBe("Moved to the Trash.");
    expect(removeOutcome(4, 0)).toBe("4 documents moved to the Trash.");
    expect(removeOutcome(0, 1)).toBe("That document could not be removed.");
    expect(removeOutcome(3, 2)).toBe("3 moved to the Trash. 2 could not be removed.");
  });
});
