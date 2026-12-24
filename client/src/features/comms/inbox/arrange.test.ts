import { describe, expect, it } from "vitest";
import { recordKind } from "./arrange";

describe("the label of a linked record whose name did not come", () => {
  it("says the kind of record and never its code", () => {
    expect(recordKind("lead:a964163d-5885-4d7d-80ce-9bbf7cfdf97c")).toBe("Lead");
    expect(recordKind("dossier:a964163d-5885-4d7d-80ce-9bbf7cfdf97c")).toBe("File");
    expect(recordKind("quotation:a964163d-5885-4d7d-80ce-9bbf7cfdf97c")).toBe("Record");
    expect(recordKind(null)).toBe("Record");
  });
});
