/** What a page becomes for the voice: its sentences, their language, and what is left out. */
import { describe, it, expect } from "vitest";
import { piecesOf } from "./read-aloud";

const said = (text: string, beside = "", known: "fr" | "en" = "en", page = 12) => piecesOf(page, text, beside, known).map((p) => p.said);
const langs = (text: string, known: "fr" | "en" = "en") => piecesOf(1, text, "", known).map((p) => p.lang);

const FR = "Article 45\nToutes les marchandises importées doivent faire l'objet d'une décla-\nration en détail. Elle est déposée au bureau de douane avec les documents.";
const EN = "Article 45\nAll goods brought to a customs office shall be covered by a detailed declaration. It is lodged with the documents at the office.";

describe("the language", () => {
  it("is the page's own, whatever the file and the app say", () => {
    expect(new Set(langs(FR, "en"))).toEqual(new Set(["fr"]));
    expect(new Set(langs(EN, "fr"))).toEqual(new Set(["en"]));
  });
  it("is the file's for a page too short to tell", () => {
    expect(langs("ANNEXE III", "fr")).toEqual(["fr"]);
    expect(langs("ANNEXE III", "en")).toEqual(["en"]);
  });
  it("changes with the sentence on a page that is in both", () => {
    const both = "Toutes les marchandises sont déclarées au bureau de la douane.\nAll the goods are declared to the office of the customs.";
    expect(langs(both)).toEqual(["fr", "en"]);
  });
});

describe("the sentences", () => {
  it("say a word cut at the end of a line whole, and keep the words as they stand on the page", () => {
    const [first] = piecesOf(1, FR, "", "fr");
    expect(first.said).toBe("Article 45. Toutes les marchandises importées doivent faire l'objet d'une déclaration en détail.");
    expect(FR).toContain(first.words);
  });
  it("stop at a title and at a heading, not at the end of every line", () => {
    expect(said("CUSTOMS CODE\nArticle 1\nAll goods brought to a customs\nOffice shall be declared.")).toEqual(["CUSTOMS CODE. Article 1. All goods brought to a customs Office shall be declared."]);
  });
  it("are never longer than a voice holds, and lose no word", () => {
    const long = `The carrier shall ${"give the goods, and the papers that go with them, to the office ".repeat(12)}at once.`;
    const pieces = said(long);
    expect(Math.max(...pieces.map((p) => p.length))).toBeLessThanOrEqual(200);
    expect(pieces.join(" ")).toBe(long);
  });
  it("know which of two places that say the same is theirs", () => {
    const twice = "The declaration shall be lodged at the office.\nThe declaration shall be lodged at the office.";
    expect(piecesOf(1, twice, "", "en").map((p) => p.nth)).toEqual([0, 1]);
  });
});

describe("what every page repeats", () => {
  const page = (n: number, body: string) => `CEMAC Official Bulletin ${n}\n\n${body}\n\n- ${n} -`;
  it("is left out: the running head, the foot and the page number", () => {
    expect(said(page(12, EN), page(11, "Other goods are declared by the carrier at the office."))).toEqual(said(EN));
  });
  it("never takes the heading of an article for one", () => {
    expect(said(EN, "Article 44\nOther goods are declared by the carrier.")[0]).toMatch(/^Article 45\. All/);
  });
  it("leaves a page read as it is when nothing else is on it", () => {
    expect(said("Annexes", "Annexes")).toEqual(["Annexes"]);
  });
});
