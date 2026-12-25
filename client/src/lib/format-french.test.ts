/**
 * What a French reader sees beside a file: the hour something was sent, and the
 * size of what is attached. Both stayed in English while the page around them
 * was French ("23 Dec 2026, 21:24", "43 KB").
 */
import { afterEach, describe, expect, it } from "vitest";
import i18n from "./i18n";
import { dateTimeFmt, fileSizeFmt, percentFmt } from "./format";
import { monthName } from "./months";

const AT = "2026-12-23T20:24:00Z";

afterEach(() => i18n.changeLanguage("en"));

describe("a day with its hour", () => {
  it("reads in the language of the screen, on the same clock", async () => {
    expect(dateTimeFmt(AT, "Africa/Douala")).toBe("23 Dec 2026, 21:24");
    await i18n.changeLanguage("fr");
    expect(dateTimeFmt(AT, "Africa/Douala")).toMatch(/^23 déc\. 2026.* 21:24$/);
  });
});

describe("a file's size", () => {
  it("is in the units of the language", async () => {
    expect([512, 43 * 1024, 5 * 1024 * 1024, 1.44 * 1024 * 1024].map(fileSizeFmt)).toEqual(["512 B", "43 KB", "5 MB", "1.4 MB"]);
    await i18n.changeLanguage("fr");
    expect([512, 43 * 1024, 5 * 1024 * 1024, 1.44 * 1024 * 1024].map(fileSizeFmt)).toEqual(["512 o", "43 Ko", "5 Mo", "1,4 Mo"]);
  });
});

describe("a share", () => {
  it("has its sign set apart in French", async () => {
    expect([60, "33.5", 0, null].map((share) => percentFmt(share))).toEqual(["60%", "33.5%", "0%", "—"]);
    await i18n.changeLanguage("fr");
    expect([60, "33.5", 0, null].map((share) => percentFmt(share))).toEqual(["60\u202f%", "33,5\u202f%", "0\u202f%", "—"]);
  });
});

describe("a month of the year", () => {
  it("has its French name, without the English capital", async () => {
    expect([monthName(1), monthName(12), monthName(2, "short")]).toEqual(["January", "December", "Feb"]);
    await i18n.changeLanguage("fr");
    expect([monthName(1), monthName(12), monthName(2, "short")]).toEqual(["janvier", "décembre", "févr."]);
  });
});
