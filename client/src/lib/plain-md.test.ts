import { describe, expect, it } from "vitest";
import { spacedMd } from "./plain-md";
import { docToMd, mdToDoc } from "./contract-md";

/** As a draft arrives: headings, sentences and lists with no blank line. */
const DRAFT = [
  "## Purpose",
  "Every container is checked at the gate.",
  "## Procedure",
  "The clerk does this, in order:",
  "1. Receive the manifest.",
  "2. **Weigh** the container.",
  "Report any difference:",
  "- to the supervisor",
  "- in the logbook",
].join("\n");

describe("a stored text opens in the formatted editor", () => {
  it("shows headings and lists as headings and lists, not as signs", () => {
    const doc = mdToDoc(spacedMd(DRAFT));
    expect((doc.content || []).map((n) => n.type)).toEqual([
      "heading",
      "paragraph",
      "heading",
      "paragraph",
      "orderedList",
      "paragraph",
      "bulletList",
    ]);
  });

  it("moves no word, and saves back to the same text every time", () => {
    const once = docToMd(mdToDoc(spacedMd(DRAFT)));
    expect(once.replace(/\s+/g, " ")).toBe(DRAFT.replace(/\s+/g, " "));
    expect(docToMd(mdToDoc(spacedMd(once)))).toBe(once);
  });

  it("leaves an empty text empty", () => {
    expect(spacedMd(null)).toBe("");
    expect(spacedMd("\n\n")).toBe("");
  });
});
