/**
 * What a French reader sees beside a file: the hour something was sent, and the
 * size of what is attached. Both stayed in English while the page around them
 * was French ("23 Dec 2026, 21:24", "43 KB").
 */
import { afterEach, describe, expect, it } from "vitest";
import i18n from "./i18n";
import { dateTimeFmt, fileSizeFmt } from "./format";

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
    expect([512, 43 * 1024, 5 * 1024 * 1024].map(fileSizeFmt)).toEqual(["512 B", "43 KB", "5.0 MB"]);
    await i18n.changeLanguage("fr");
    expect([512, 43 * 1024, 5 * 1024 * 1024].map(fileSizeFmt)).toEqual(["512 o", "43 Ko", "5,0 Mo"]);
  });
});
