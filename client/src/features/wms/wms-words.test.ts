/** A receipt or a count made before they were numbered is named in words, never by its id (D1). */
import { describe, expect, it } from "vitest";
import { countTitle } from "./cycle-count-words";
import { receiptTitle } from "./inbound-words";

describe("what a warehouse paper is called", () => {
  it("is its number once it has one", () => {
    expect(receiptTitle({ doc_number: "REC-0009" })).toBe("REC-0009");
    expect(countTitle({ doc_number: "CC-0002" })).toBe("CC-0002");
  });

  it("is its name in words until then", () => {
    expect(receiptTitle({ doc_number: null })).toBe("Goods Receipt");
    expect(countTitle({ doc_number: null })).toBe("Stock Count");
  });
});
