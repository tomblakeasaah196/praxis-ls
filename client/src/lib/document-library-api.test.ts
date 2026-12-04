import { describe, expect, it } from "vitest";
import { expiryState, rowName } from "./document-library-api";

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
  it("falls back to the file's name, then the word given", () => {
    expect(rowName({ name: "Payslip Nov 2026 · Jean", original_name: "x.pdf", file_name: "x" }, "Document")).toBe(
      "Payslip Nov 2026 · Jean",
    );
    expect(rowName({ name: "", original_name: "scan.pdf", file_name: "scan" }, "Document")).toBe("scan.pdf");
    expect(rowName({ name: "", original_name: null, file_name: null }, "Document")).toBe("Document");
  });
});
