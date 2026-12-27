/**
 * E2E-18 and E2E-31 (end-to-end test of 17/12/2026): one Incoterm spelling,
 * no dash for an empty value, containers counted as a person counts them.
 */
import { afterEach, describe, it, expect } from "vitest";
import i18n from "@/lib/i18n";
import { containersOf, containersText, incotermText, officeText, withUnit } from "./request-facts";

describe("incotermText", () => {
  it("writes the ICC name in brackets, never after a dash", () => {
    expect(incotermText("FCA")).toBe("FCA (Free Carrier)");
    expect(incotermText("dap")).toMatch(/^DAP \(Delivered at Place\)$/);
    expect(incotermText("FCA")).not.toMatch(/[—–]/);
  });
  it("is empty for no term, and words for the two non-terms", () => {
    expect(incotermText(null)).toBe("");
    expect(incotermText("")).toBe("");
    expect(incotermText("TBD")).toBe("To be determined");
    expect(incotermText("N/A")).toBe("Not applicable");
  });
});

describe("containers", () => {
  it("reads the stored lines, whatever shape they arrive in", () => {
    const lines = [{ container_type_ref_id: "a", qty: 2 }, { container_type_ref_id: "b", qty: 0 }];
    expect(containersOf(lines)).toEqual([{ container_type_ref_id: "a", qty: 2 }]);
    expect(containersOf(JSON.stringify(lines))).toEqual([{ container_type_ref_id: "a", qty: 2 }]);
    expect(containersOf(null)).toEqual([]);
    expect(containersOf("not json")).toEqual([]);
  });
  it("counts them by name, leaving out a type it cannot name", () => {
    const names: Record<string, string> = { a: "40' High Cube", b: "20' Dry" };
    expect(
      containersText(
        [
          { container_type_ref_id: "a", qty: 2 },
          { container_type_ref_id: "b", qty: 1 },
          { container_type_ref_id: "gone", qty: 3 },
        ],
        (id) => names[id],
      ),
    ).toBe("2 × 40' High Cube, 1 × 20' Dry");
  });
});

describe("withUnit", () => {
  it("is empty rather than a dash when there is no value", () => {
    expect(withUnit(null, "kg")).toBe("");
    expect(withUnit("", "kg")).toBe("");
    expect(withUnit("abc", "kg")).toBe("");
    expect(withUnit(1200, "kg").replace(/\D/g, "")).toBe("1200");
    expect(withUnit(1200, "kg").endsWith(" kg")).toBe(true);
  });
});

describe("officeText", () => {
  afterEach(() => i18n.changeLanguage("en"));

  it("names the region, says when it was left to us, and is empty when nobody was asked", () => {
    expect(officeText("CEMAC")).toBe("CEMAC Office");
    expect(officeText("TEAM")).toBe("Left to the team to choose");
    expect(officeText(null)).toBe("");
    expect(officeText("ATLANTIS")).toBe("");
  });

  it("reads in French", async () => {
    await i18n.changeLanguage("fr");
    expect(officeText("EUROPE")).toBe("Bureau européen");
    expect(officeText("TEAM")).toBe("Au choix de l'équipe");
  });
});
