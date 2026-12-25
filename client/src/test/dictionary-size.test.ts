/**
 * The build leaves out of the dictionary's English half what only repeats its
 * key, and nothing else (config/dictionary-size.ts).
 */
import { describe, expect, it } from "vitest";
import { parseAst } from "rollup/parseAst";
import { withoutRepeats } from "../../config/dictionary-size";

const parse = (code: string) => parseAst(code) as unknown as { body: unknown[] };
const lean = (code: string) => withoutRepeats(code, parse);

describe("the lean dictionary", () => {
  it("drops the English entries that repeat their key, and keeps everything else", () => {
    const out = lean(
      `export const en = { common: { save: "save" }, strings: { "Open": "Open", File_upload: "File", Paid: "Paid" }, nav: { Back: "Back" } };
       export const fr = { common: { save: "Enregistrer" }, strings: { "Open": "Ouvrir", File_upload: "Fichier", Paid: "Payé" }, nav: { Back: "Retour" } };`,
    );
    const { en, fr } = new Function(`${out.replace(/export const/g, "const")}; return { en, fr };`)();
    expect(en).toEqual({ common: { save: "save" }, strings: { File_upload: "File" }, nav: { Back: "Back" } });
    expect(fr.strings).toEqual({ Open: "Ouvrir", File_upload: "Fichier", Paid: "Payé" });
  });

  it("says so when the dictionary no longer has the shape it reads", () => {
    expect(() => lean("export const words = { strings: {} };")).toThrow(/English half/);
  });
});
