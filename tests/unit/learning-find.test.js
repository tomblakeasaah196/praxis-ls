"use strict";
/**
 * Praxis AI finds the page (doc/DOCUMENT_LIBRARY.md §12): how a page of a law is
 * cut into sentences, and which one answers a question. The wording is made up,
 * in the shapes the official texts have. Through the database and the routes:
 * tests/integration/reference-library.test.js.
 */
const { sentences, passages, askedOf } = require("../../src/modules/vault/reference/reference.passages");
const { rank, rarity } = require("../../src/modules/vault/reference/reference.ranking");

const said = (text) => sentences(text).map((s) => text.slice(s.start, s.end).replace(/\s+/g, " "));

/** Rank the passages of some pages, as the search does. */
function find(question, pages, { language = "fr", title = "", similarity } = {}) {
  const { termsOf } = require("../../src/modules/vault/reference/reference.passages");
  const asked = askedOf(question);
  const all = pages.flatMap((text, i) => passages(text, language).map((p) => ({
    page: i + 1, text: text.slice(p.start, p.end), language, terms: new Set(p.terms), title: termsOf(title, null),
    head: asked.articles.some((a) => p.terms.includes(a)), similarity: similarity ? similarity[i] : null,
  })));
  const weights = rarity(all.length, asked.words.map((forms) => all.filter((p) => forms.some((t) => p.terms.has(t))).length));
  return rank(all, asked, weights).map((p) => ({ page: p.page, sentence: p.sentence && p.text.slice(p.sentence.start, p.sentence.end).replace(/\s+/g, " ") }));
}

describe("the sentences of a page", () => {
  it("starts one at each article, numbered paragraph and line of a list", () => {
    expect(said("40\nCHAPITRE VI - CONTRÔLE\nArticle 65. Les importateurs doivent se conformer\naux règles.\n2. La douane fixe les conditions.\n− les délais ;\n− les lieux de dépôt.")).toEqual([
      "40 CHAPITRE VI - CONTRÔLE", "Article 65. Les importateurs doivent se conformer aux règles.", "2. La douane fixe les conditions.", "− les délais ;", "− les lieux de dépôt.",
    ]);
  });
  it("keeps one whole over the end of a line, a bracketed number and an abbreviation", () => {
    expect(said("Elle a droit à un congé de quatorze\n(14) semaines. L'art. 12 s'applique aussi au n. 3 de la liste annexée.")).toEqual([
      "Elle a droit à un congé de quatorze (14) semaines.", "L'art. 12 s'applique aussi au n. 3 de la liste annexée.",
    ]);
  });
  it("gives the words of the page and nothing else", () => {
    const text = "Article 1. Un.\n\nArticle 2. Le deuxième article est plus long que le premier.\n";
    for (const s of sentences(text)) expect(text.slice(s.start, s.end)).toBe(text.slice(s.start, s.end).trim());
    expect(sentences("")).toEqual([]);
  });
});

describe("the passages of a page", () => {
  it("knows where an article begins, and not where it is only named", () => {
    const terms = passages("Article 45.- Le dépôt est fait au bureau de la douane.\nComme le prévoit\nl’article 46 du présent code, il est gratuit.\nSection 47 of this law applies to the owner.", null).flatMap((p) => p.terms);
    expect(terms.filter((t) => t.startsWith("art:"))).toEqual(["art:45"]);
  });
  it("leaves out a list of contents: it has the words of every article and the text of none", () => {
    expect(passages(Array.from({ length: 8 }, (_, i) => `Article ${i + 1} Les droits de douane ........ ${i + 10}`).join("\n"))).toEqual([]);
  });
});

describe("the page that answers", () => {
  const LABOUR = [
    "Article 27.- Le contrat de travail est passé librement.\nIl peut être écrit ou verbal.",
    "Article 28.- (1) Il y a engagement à l'essai lorsque l'employeur le décide.\n(2) L'engagement à l'essai ne peut porter que sur une période maximale de six (6) mois.",
    "Article 84.- (1) Toute femme enceinte peut rompre son contrat pendant la durée du congé de maternité.\n(2) Elle a droit à un congé de maternité de quatorze\n(14) semaines.",
  ];

  it("finds the sentence with the figure, asked how long", () => {
    expect(find("Quelle est la durée du congé de maternité ?", LABOUR)[0]).toEqual({ page: 3, sentence: "(2) Elle a droit à un congé de maternité de quatorze (14) semaines." });
    expect(find("durée maximale période d'essai", LABOUR)[0].page).toBe(2);
  });
  it("opens an article by its number, at the article itself", () => {
    expect(find("que dit l'article 28 du code du travail ?", LABOUR, { title: "Code du travail" })).toEqual([{ page: 2, sentence: "Article 28.- (1) Il y a engagement à l'essai lorsque l'employeur le décide." }]);
    expect(find("article 99 du code du travail", LABOUR, { title: "Code du travail" })).toEqual([]);
  });
  it("says nothing rather than the nearest thing there is", () => {
    expect(find("Que mange-t-on à midi ?", LABOUR)).toEqual([]);
    expect(find("What is for lunch today?", LABOUR, { similarity: [0.12, 0.2, 0.18] })).toEqual([]);
  });
  it("finds a page in the other language by its meaning", () => {
    expect(find("How long is maternity leave?", LABOUR, { similarity: [0.2, 0.31, 0.55] }).map((p) => p.page)).toEqual([3]);
  });
});
