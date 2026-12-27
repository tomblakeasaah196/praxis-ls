import { describe, it, expect } from "vitest";
import { dictLabel, itemDescription } from "./dict-label";

describe("dictLabel — a dictionary line in the reader's language", () => {
  const both = { label_en: "Additional Code AEC", label_fr: "Code Additionnel AEC", code: "#D001" };
  it("reads French to a French reader and English to everyone else", () => {
    expect(dictLabel(both, "fr")).toBe("Code Additionnel AEC");
    expect(dictLabel(both, "fr-FR")).toBe("Code Additionnel AEC");
    expect(dictLabel(both, "en")).toBe("Additional Code AEC");
  });
  it("falls back to the other language, then the code — never to nothing", () => {
    expect(dictLabel({ label_fr: "Frais", label_en: null }, "en")).toBe("Frais");
    expect(dictLabel({ label_en: "Fee", label_fr: "  " }, "fr")).toBe("Fee");
    expect(dictLabel({ code: "#E004" }, "fr")).toBe("#E004");
  });
});

/** E2E-109: the catalogue's reclassifications left their own notes in the text people read. */
describe("a charge's description", () => {
  it("is read without the notes of a reclassification", () => {
    const both = "Dédouanement du dossier. Customs clearance of the file.";
    expect(itemDescription(`${both} [Reclassé #R014 → #D132 par audit interne. Reclassified from #R014 by internal audit.]`)).toBe(both);
    expect(itemDescription(`${both} [Recodé #R002 → #D028 (changement de nature). Recoded from #R002 after a direction change.]`)).toBe(both);
    expect(itemDescription("[Reclassé #E005 → #D148 par audit interne. Reclassified from #E005 by internal audit.]")).toBe("");
  });
  it("keeps what somebody wrote, brackets included", () => {
    expect(itemDescription("Per container [20' and 40'].")).toBe("Per container [20' and 40'].");
    expect(itemDescription(null)).toBe("");
  });
});
