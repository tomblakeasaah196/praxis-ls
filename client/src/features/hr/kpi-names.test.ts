/** The KPIs Praxis ships in the reader's language, and one a company typed left as it is (kpi-names.ts). */
import { afterEach, describe, expect, it } from "vitest";
import { kpiRoles } from "@shared";
import i18n from "@/lib/i18n";
import { fr } from "@/lib/i18n-dict";
import { kpiName } from "./kpi-names";

afterEach(() => void i18n.changeLanguage("en"));

describe("a KPI's name", () => {
  it("has French for every name and sentence Praxis ships", () => {
    expect(kpiRoles.WORDS.length).toBeGreaterThan(70);
    expect(kpiRoles.WORDS.filter((w) => !(w in fr.strings) && !(`${w}_kpi` in fr.strings))).toEqual([]);
  });

  it("is said in French when Praxis wrote it, and left alone when a company did", () => {
    expect(kpiName("Punctuality")).toBe("Punctuality");
    void i18n.changeLanguage("fr");
    expect(kpiName("Punctuality")).toBe("Ponctualité");
    // "Sales" has French in the app; as a KPI somebody named, it is theirs.
    expect(kpiName("Sales")).toBe("Sales");
    expect(kpiName(null)).toBe("");
  });
});
