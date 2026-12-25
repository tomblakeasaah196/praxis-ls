import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fr } from "@/lib/i18n-dict";

/*
 * tr() looks a translation up by its exact English text, so two screens that
 * use the same English for different things share one French. Three Settings
 * labels did, and the French build printed the other screen's meaning:
 * the website hero's "Lead" read « Prospect » (a sales lead), the Login
 * Screen's "Copy" read « Copier » (the clipboard button) and the Calls tab's
 * "Company Default" read « Langue de la société » (the HR contract's language).
 */
const read = (f: string) => readFileSync(resolve(__dirname, f), "utf8");

describe("Settings labels carry their own French", () => {
  it("the website hero's opening line is not a sales lead", () => {
    expect(read("website-card-parts.tsx")).not.toMatch(/label=\{tr\("Lead"\)\}/);
    expect(fr.strings["Opening Line"]).toBe("Phrase d'introduction");
  });

  it("the Login Screen's words card is not the copy button", () => {
    expect(read("login-editor.tsx")).not.toMatch(/title=\{tr\("Copy"\)\}/);
    expect(fr.strings["Words"]).toBe("Textes");
  });

  it("the Calls company setting is not a language", () => {
    expect(read("calls-page.tsx")).not.toMatch(/label=\{tr\("Company Default"\)\}/);
    expect(fr.strings["Company Setting"]).toBe("Paramètre de l'entreprise");
  });
});
