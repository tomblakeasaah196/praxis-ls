"use strict";
/**
 * Praxis AI finds the page (doc/DOCUMENT_LIBRARY.md §12): how a page of a law is
 * cut into sentences, and which one answers a question. The wording is made up,
 * in the shapes the official texts have. Through the database and the routes:
 * tests/integration/reference-library.test.js.
 */
const { sentences, passages, termsOf, askedOf } = require("../../src/modules/vault/reference/reference.passages");
const { rank, rarity } = require("../../src/modules/vault/reference/reference.ranking");
const { says, takeOut } = require("../../src/modules/vault/reference/reference.abbreviations");

const said = (text) => sentences(text).map((s) => text.slice(s.start, s.end).replace(/\s+/g, " "));

/** Rank the passages of some pages, as the search does. */
function find(question, pages, { language = "fr", title = "", similarity } = {}) {
  const asked = askedOf(question);
  const all = pages.flatMap((text, i) => passages(text, language).map((p) => ({
    page: i + 1, text: text.slice(p.start, p.end), language, terms: new Set(p.terms), title: termsOf(title, null),
    head: asked.articles.some((a) => p.terms.includes(a)), similarity: similarity ? similarity[i] : null,
  })));
  const weights = rarity(all.length, asked.words.map((forms) => all.filter((p) => says(forms, (t) => p.terms.has(t))).length));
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
  it("gives the one that says it in the fewest words, of two that say as much", () => {
    const long = "Section 133.- (1) An act constituting liability to VAT shall be defined as one satisfying all the legal conditions, at the rate of 10 % of the price.";
    const short = "Section 142.- (1) The rate of VAT shall be 17.5 % of the price.";
    for (const pages of [[long, short], [short, long]]) expect(find("What is the VAT rate?", pages, { language: "en" })[0].sentence).toBe(short);
  });
  it("says nothing rather than the nearest thing there is", () => {
    expect(find("Que mange-t-on à midi ?", LABOUR)).toEqual([]);
    expect(find("What is for lunch today?", LABOUR, { similarity: [0.12, 0.2, 0.18] })).toEqual([]);
  });
  it("finds a page in the other language by its meaning", () => {
    expect(find("How long is maternity leave?", LABOUR, { similarity: [0.2, 0.31, 0.55] }).map((p) => p.page)).toEqual([3]);
  });
});

describe("a name people ask in four letters", () => {
  const ACT = [
    "Article 9.- Le capital d'une société est formé des apports. Le minimum est celui de la loi.",
    "Article 311.- Le capital social de la société à responsabilité limitée est au minimum d'un million (1 000 000) de francs CFA.",
    "Annexe III\nETS BOISSONS DU CENTRE SARL\nDEPOT DU NORD SARL",
  ];

  it("finds what the law writes in full, and the other way round", () => {
    expect(find("Capital minimum d'une SARL ?", ACT)[0]).toMatchObject({ page: 2, sentence: expect.stringMatching(/^Article 311/) });
    expect(find("capital minimum des sociétés à responsabilité limitée", ["Le capital minimum d'une SARL est fixé par la loi du pays."])[0].page).toBe(1);
    expect(find("Quel est le taux de la TVA ?", ["Article 142.- Le taux de la taxe sur la valeur ajoutée est fixé à 17,5 %.", "La taxe est due sur la valeur des biens."])[0].page).toBe(1);
    expect(find("What is the rate of VAT?", ["Section 142.- The rate of value-added tax shall be 17.5 %."], { language: "en" })[0].page).toBe(1);
  });

  it("knows a rate given in the lines after, and an amount of money as a figure", () => {
    expect(find("taux de la TVA", [
      "Article 80.- Le taux des centimes additionnels est de dix pour cent (10 %) de la taxe sur la valeur ajoutée des communes.",
      "Article 142.- Les taux de la taxe sur la valeur ajoutée sont fixés de la manière suivante :\na) taux général : 17,5 %\nb) taux réduit : 10 %",
    ]).map((p) => p.page).sort()).toEqual([1, 2]);
    expect(find("Quel est le capital minimum ?", ["Article 311.- Le capital social est d'un million (1.000.000) de francs CFA au moins."])[0].page).toBe(1);
  });

  it("puts the chapter called by it before a law that only mentions it", () => {
    const asked = askedOf("Capital minimum d'une SARL");
    const p = (text, under) => ({ text, language: "fr", terms: termsOf(text, "fr"), title: new Set(), under: termsOf(under, null), head: false, similarity: null });
    const elsewhere = p("Article 177.- Une société à responsabilité limitée ne peut posséder d'actions d'une société qui détient dix pour cent (10%) de son capital.", "LIENS DE DROIT ENTRE LES SOCIÉTÉS");
    const itself = p("Article 311.- Le capital social doit être d'un million (1.000.000) de francs CFA au moins.", "LIVRE 3. SOCIÉTÉ À RESPONSABILITÉ LIMITÉE");
    expect(rank([elsewhere, itself], asked, [2.8, 4.3, 4.3])[0].text).toBe(itself.text);
    expect(rank([{ ...itself, under: undefined }], asked, [2.8, 4.3, 4.3])[0]?.score || 0).toBeLessThan(rank([itself], asked, [2.8, 4.3, 4.3])[0].score);
  });

  it("needs every word of the full name: a company is not a SARL", () => {
    const { groups: [forms] } = takeOut("SARL");
    const has = (...terms) => says(forms, (t) => terms.includes(t));
    expect([has("societ"), has("societ", "limit"), has("societ", "responsabilit", "limit"), has("sarl")]).toEqual([false, false, true, true]);
  });

  it("reads S.A.R.L., plurals and small letters, and leaves the words that only look like one", () => {
    const taken = (q) => takeOut(q).groups.length;
    for (const q of ["S.A.R.L. ?", "sarl", "les sociétés anonymes", "taux de l'IS", "irpp", "SA et SAS", "value added tax"]) expect([q, taken(q) > 0]).toEqual([q, true]);
    for (const q of ["quelle est sa durée", "what is the rate", "WHAT IS THE RATE", "a pit in the port", "la valeur en douane"]) expect([q, taken(q)]).toEqual([q, 0]);
  });
});
