/**
 * B-09: which language the salary advance agreement opens in. The employee's
 * own language is the one they read the app in; once signed, the signed one.
 */
import { afterEach, describe, expect, it } from "vitest";
import i18n from "@/lib/i18n";
import { openingLanguage, screenLanguage } from "./agreement-language";

afterEach(async () => {
  await i18n.changeLanguage("en");
});

describe("the agreement's opening language", () => {
  it("is English for somebody reading the app in English", () => {
    expect(screenLanguage()).toBe("en");
    expect(openingLanguage({ signed_language: null })).toBe("en");
  });

  it("is French for somebody reading the app in French", async () => {
    await i18n.changeLanguage("fr");
    expect(screenLanguage()).toBe("fr");
    expect(openingLanguage({ signed_language: undefined })).toBe("fr");
  });

  it("is the signed language once signed, whatever the screen reads", async () => {
    await i18n.changeLanguage("fr");
    expect(openingLanguage({ signed_language: "en" })).toBe("en");
  });
});
