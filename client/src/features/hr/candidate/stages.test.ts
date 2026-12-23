import { afterEach, describe, expect, it } from "vitest";
import { setLang, tr } from "@/lib/i18n";
import { lengthText, sourceLabel, yearsText } from "./stages";

afterEach(() => setLang("en"));

describe("a candidate's facts are said as people say them", () => {
  it("reads the years without the column's two decimals", () => {
    expect(yearsText("8.00")).toBe("8");
    expect(yearsText("2.50")).toBe("2.5");
    expect(yearsText(0)).toBe("0");
    for (const none of [null, undefined, ""]) expect(yearsText(none)).toBeNull();
  });

  it("reads an hour and a half as 1 h 30", () => {
    expect([15, 45, 60, 65, 90, 120].map(lengthText)).toEqual(["15 min", "45 min", "1 h", "1 h 05", "1 h 30", "2 h"]);
  });

  it("names the places Praxis records, and leaves what a colleague typed alone", () => {
    expect(sourceLabel("careers")).toBe("Careers Page");
    expect(sourceLabel("careers_open")).toBe("Open Application");
    expect(sourceLabel("bench")).toBe("Talent Pool");
    expect(sourceLabel("Referral")).toBe("Referral");
    expect(sourceLabel(null)).toBe("");
    setLang("fr");
    for (const s of ["careers", "careers_open", "talent_pool"]) expect(tr(sourceLabel(s)), s).not.toBe(sourceLabel(s));
  });
});
