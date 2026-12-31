"use strict";
/**
 * The chapters of a text whose PDF lists none (reference.headings.js): what is a
 * heading, what only looks like one, and when there is no list at all.
 */
const { contentsOf } = require("../../src/modules/vault/reference/reference.headings");

const BODY = "Les marchandises importées sont présentées au bureau de douane le plus proche.\nLe déclarant en répond.\nLes droits sont dus par le propriétaire.\nLe délai court du jour de l'arrivée.";
const page = (...lines) => [...lines, BODY].join("\n");
const listed = (pages, outline = []) => contentsOf({ pages, outline }).map((h) => `${"  ".repeat(h.depth)}${h.title} (${h.page})`);

describe("the chapters printed in a text", () => {
  it("lists them in order and level, as they are written, with the name on the same line or the next", () => {
    expect(listed([
      page("LIVRE I", "DU RÉGIME DES DOUANES"),
      page("TITRE PREMIER : PRINCIPES", "CHAPITRE I - GÉNÉRALITÉS", "Section 1 - Territoire"),
      page("Section 2 - Conditions, modalités et conséquences des", "prohibitions"),
      page("CHAPITRE II"),
      page("CHAPITRE III", "Formalités antérieures au dépôt", "de la déclaration", "Définitions"),
      page("LIVRE II", "DES INFRACTIONS"),
    ])).toEqual([
      "LIVRE I. DU RÉGIME DES DOUANES (1)",
      "  TITRE PREMIER: PRINCIPES (2)",
      "    CHAPITRE I - GÉNÉRALITÉS (2)",
      "      Section 1 - Territoire (2)",
      "      Section 2 - Conditions, modalités et conséquences des prohibitions (3)",
      "    CHAPITRE II (4)",
      "    CHAPITRE III. Formalités antérieures au dépôt de la déclaration (5)",
      "LIVRE II. DES INFRACTIONS (6)",
    ]);
  });

  it("makes a word cut at the end of a line whole, and leaves one that has a hyphen", () => {
    const [one, two] = listed([page("CHAPITRE I", "DROITS D'ENREGISTRE-", "MENT"), page("CHAPITRE II", "DES WAGONS-", "CITERNES"), page("CHAPITRE III", "DU TARIF", "L'enregistrement est gratuit.")]);
    expect([one, two]).toEqual(["CHAPITRE I. DROITS D'ENREGISTREMENT (1)", "CHAPITRE II. DES WAGONS-CITERNES (2)"]);
  });

  it("knows a Roman number as a scan is read, and what is only stamped on the page", () => {
    expect(listed([
      page("PART | CERTIFIED TRYE COPY", "GENERAL PROVISIONS", "CHAPTER |", "PURPOSE AND SCOPE", "CHAPTER |l", "DEFINITIONS"),
      page("PART il", "LEGAL REGIME", "CHAPTER | |", "PRINCIPLES", "CHAPTER Il", "FORMALITIES", "CHAPTER IlI", "OBLIGATIONS"),
      page("PART il", "RIGHTS OF PEOPLE"),
      page("PART iV", "SANCTIONS"),
    ])).toEqual([
      "PART I (1)", "  CHAPTER I. PURPOSE AND SCOPE (1)", "  CHAPTER II. DEFINITIONS (1)",
      "PART II. LEGAL REGIME (2)", "  CHAPTER I. PRINCIPLES (2)", "  CHAPTER II. FORMALITIES (2)", "  CHAPTER III. OBLIGATIONS (2)",
      "PART III. RIGHTS OF PEOPLE (3)", "PART IV. SANCTIONS (4)",
    ]);
  });

  it("reads a kind printed in one word with its number", () => {
    expect(listed([page("PART I", "TAX PROCEDURES SPECIFIC TO LOCAL TAXES", "CHAPTERI", "GENERAL PROVISIONS"), page("CHAPTER II", "ASSESSMENT", "PARTI", "SECTIONS")])).toEqual([
      "PART I. TAX PROCEDURES SPECIFIC TO LOCAL TAXES (1)", "  CHAPTER I. GENERAL PROVISIONS (1)", "  CHAPTER II. ASSESSMENT PARTI SECTIONS (2)",
    ]);
  });
  it("gives a scanned heading without a name read through a stamp, and no list when a title was lost under one", () => {
    const scanned = (pages) => contentsOf({ pages, scan: true }).map((h) => `${"  ".repeat(h.depth)}${h.title} (${h.page})`);
    const law = [
      page("TITRE |", "LEGIS MIRE = CAR INDEX SERVICE", "CHAPITRE |", "DU DÉLAI DU DÉCLARANT", "CHAPITRE Il", "DES DROITS DE DOUANE"),
      page("TITRE Il", "DU PROPRIÉTAIRE DES MARCHANDISES", "CHAPITRE |", "LÉPE SSUN"),
      page("TITRE III", "DU BUREAU DE DOUANE"),
    ];
    expect(scanned(law)).toEqual([
      "TITRE I (1)", "  CHAPITRE I. DU DÉLAI DU DÉCLARANT (1)", "  CHAPITRE II. DES DROITS DE DOUANE (1)",
      "TITRE II. DU PROPRIÉTAIRE DES MARCHANDISES (2)", "  CHAPITRE I (2)", "TITRE III. DU BUREAU DE DOUANE (3)",
    ]);
    expect(scanned([law[0], law[2], page("TITRE IV", "DU DÉLAI"), page("TITRE V", "DES DROITS")])).toEqual([]);
  });
  it("reads English, where parts hold chapters and a section is an article", () => {
    expect(listed([
      page("PART I - GENERAL", "CHAPTER I - SCOPE", "Section 1: (1) This law applies to all.", "Section 2: (1) It binds the State."),
      page("CHAPTER II - TERMS", "Section 3: (1) Words have their meaning.", "Section 26: (1) Penalties apply."),
      page("PART II - WAGES"),
    ])).toEqual(["PART I - GENERAL (1)", "  CHAPTER I - SCOPE (1)", "  CHAPTER II - TERMS (2)", "PART II - WAGES (3)"]);
  });

  it("puts books inside parts where the law does", () => {
    expect(listed([
      page("PARTIE 1", "DISPOSITIONS GÉNÉRALES", "LIVRE 1", "CONSTITUTION"), page("LIVRE 2", "FONCTIONNEMENT"),
      page("PARTIE 2", "DISPOSITIONS PARTICULIÈRES", "LIVRE 1", "SOCIÉTÉ EN NOM COLLECTIF"),
    ])).toEqual([
      "PARTIE 1. DISPOSITIONS GÉNÉRALES (1)", "  LIVRE 1. CONSTITUTION (1)", "  LIVRE 2. FONCTIONNEMENT (2)",
      "PARTIE 2. DISPOSITIONS PARTICULIÈRES (3)", "  LIVRE 1. SOCIÉTÉ EN NOM COLLECTIF (3)",
    ]);
  });

  const CHAPTERS = [page("CHAPITRE I - UN"), page("CHAPITRE II - DEUX"), page("CHAPITRE III - TROIS")];
  const THREE = (from = 1) => ["UN", "DEUX", "TROIS"].map((n, i) => `CHAPITRE ${"I".repeat(i + 1)} - ${n} (${from + i})`);

  it("leaves out the text's own table of contents, with dots or without", () => {
    const dots = ["CHAPITRE I - UN ........ 2", "CHAPITRE II - DEUX ........ 3", "CHAPITRE III - TROIS ........ 4", "CHAPITRE IV - QUATRE ........ 9"].join("\n");
    const bare = ["SOMMAIRE", "Chapitre I : Un", "Chapitre II : Deux", "Chapitre III : Trois", "Chapitre IV : Quatre"].join("\n");
    expect(listed([dots, ...CHAPTERS])).toEqual(THREE(2));
    expect(listed([bare, ...CHAPTERS])).toEqual(THREE(2));
  });

  it("knows a table of contents whose dots a scan lost: its titles stand on other pages too", () => {
    const law = [page("CHAPITRE I :", "CHAMP D'APPLICATION", "Article 1. Un."), page("CHAPITRE II :", "CONTRAT DE TRANSPORT"), page("CHAPITRE III :", "DISPOSITIONS DIVERSES", "Article 9. Neuf.")];
    const contents = ["Sommaire", "Chapitre F CHAMP D'APPLICATION 5", "Champ d'application", "Chapitre II : CONTRAT DE TRANSPORT 6", "Formation du contrat", "Lettre de voiture", "Emballage", "Chapitre III DISPOSITIONS DIVERSES 8", "Nullité", "Chapitre IV DISPOSITIONS FINALES 9", "Entrée en vigueur"].join("\n");
    const wanted = (from) => [`CHAPITRE I: CHAMP D'APPLICATION (${from})`, `CHAPITRE II: CONTRAT DE TRANSPORT (${from + 1})`, `CHAPITRE III: DISPOSITIONS DIVERSES (${from + 2})`];
    expect(listed([contents, ...law])).toEqual(wanted(2));
    expect(listed([...law, contents])).toEqual(wanted(1));
    // Two titles of a code that have the same chapters are not a list of contents.
    const twice = (n) => page(`TITRE ${n}`, "CHAPITRE I - ASSIETTE", "CHAPITRE II - TAUX", "CHAPITRE III - PERCEPTION", BODY);
    expect(listed([page("Article 1. Un."), twice("I"), twice("II"), page("Article 9. Neuf.")])).toHaveLength(8);
  });
  it("leaves out what the head of each page repeats", () => {
    expect(listed([
      page("CHAPITRE I - DU TERRITOIRE"), page("CHAPITRE I - DU TERRITOIRE", "suite"), page("Chapitre I"),
      page("CHAPITRE II - DU TARIF"), page("CHAPITRE II - DU TARIF"), page("CHAPITRE III - DE L'ORIGINE"),
    ])).toEqual(["CHAPITRE I - DU TERRITOIRE (1)", "CHAPITRE II - DU TARIF (4)", "CHAPITRE III - DE L'ORIGINE (6)"]);
  });

  it("leaves out a heading named in a sentence", () => {
    expect(listed([
      ...CHAPTERS,
      page("comme il est dit au titre du", "Chapitre 3, les droits sont réduits.", "Chapitre 4 du présent code s'applique.", "au titre du chapitre 5"),
    ])).toEqual(THREE());
  });

  it("gives no list when too few are found, or when they do not follow one another", () => {
    expect(listed([page("CHAPITRE I - UN"), page("CHAPITRE II - DEUX"), page()])).toEqual([]);
    expect(listed([page("CHAPITRE IV"), page("CHAPITRE IX"), page("CHAPITRE II"), page("CHAPITRE XII")])).toEqual([]);
    expect(listed([page(), "", page()])).toEqual([]);
  });

  it("keeps the books of a badly read text and leaves out the titles that lost their first ones", () => {
    expect(listed([
      page("LIVRE 1", "UN"), page("TITRE 3 - TROIS"), page("LIVRE 2", "DEUX"), page("TITRE 4 - QUATRE"), page("LIVRE 3", "TROIS"),
    ])).toEqual(["LIVRE 1. UN (1)", "LIVRE 2. DEUX (3)", "LIVRE 3. TROIS (5)"]);
  });

  it("leaves the PDF's own list alone when it serves, and not when it has hardly an entry for its length", () => {
    const own = [1, 2, 3].map((n) => ({ title: `Chapter ${n}`, page: n, depth: 0 }));
    expect(listed(CHAPTERS, own)).toEqual([]);
    expect(listed(CHAPTERS, own.slice(0, 1))).toEqual(THREE());
  });

  it("says where on its page a heading stands", () => {
    const [, second] = contentsOf({ pages: [page("CHAPITRE I - UN"), `${BODY}\nCHAPITRE II - DEUX`, page("CHAPITRE III - TROIS")] });
    expect(`${BODY}\nCHAPITRE II - DEUX`.slice(second.at)).toBe("CHAPITRE II - DEUX");
  });
});
