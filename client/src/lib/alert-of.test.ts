/** What an alert says on screen: the French the server kept with it, else the dictionary's (WSP-03). */
import { afterEach, describe, expect, it } from "vitest";
import i18n from "./i18n";
import { alertOf } from "./server-words";

const both = { title: "An invoice was issued", body: "INV-7", title_fr: "Une facture est émise", body_fr: "INV-7. Elle est définitive." };
afterEach(() => void i18n.changeLanguage("en"));

describe("alertOf", () => {
  it("follows the language button, both ways", async () => {
    expect(alertOf(both)).toEqual({ title: "An invoice was issued", body: "INV-7" });
    await i18n.changeLanguage("fr");
    expect(alertOf(both)).toEqual({ title: "Une facture est émise", body: "INV-7. Elle est définitive." });
  });
  it("says an older alert, kept in English only, with the words of the dictionary", async () => {
    await i18n.changeLanguage("fr");
    const said = alertOf({ title: "Approved", body: "Your quotation SLS-QT-0001 was approved.", title_fr: null, body_fr: null });
    expect({ ...said, body: said.body.replace(/[\u00a0\u202f]/g, " ") }).toEqual({ title: "Approuvé", body: "Votre demande est approuvée : devis SLS-QT-0001." });
  });
  it("leaves one it has no words for as it was sent", async () => {
    await i18n.changeLanguage("fr");
    expect(alertOf({ title: "Qwerty", body: "Zxcvb 12" })).toEqual({ title: "Qwerty", body: "Zxcvb 12" });
  });
  it("keeps two lines apart, with no empty one between them", () => {
    expect(alertOf({ title: "T", body: "Clear the container\n\n Due 05/12/2026 at 17:00\n" }).body).toBe("Clear the container\nDue 05/12/2026 at 17:00");
  });
  it("never puts an English line under a French title", async () => {
    await i18n.changeLanguage("fr");
    expect(alertOf({ ...both, body_fr: null })).toEqual({ title: "Une facture est émise", body: "" });
  });
});
