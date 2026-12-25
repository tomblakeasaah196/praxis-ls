/**
 * Everything answer-workbook.js writes in the file, in the two languages.
 *
 * The file follows the screen it was downloaded from: the person reads « Encours
 * par client » on the page and must find the same words in Excel. The question,
 * the titles and the headings arrive already written; what is here is the file's
 * own voice. Chrome is Title Case in English and sentence case in French, and
 * neither has a dash (the rules at the top of answer-workbook.js).
 *
 * `n`, `total` and the like arrive already grouped for the language.
 */
"use strict";

const FILTER = {
  en: {
    eq: (v) => v, ne: (v) => `not ${v}`, contains: (v) => `contains "${v}"`, starts_with: (v) => `starts with "${v}"`,
    gt: (v) => `more than ${v}`, gte: (v) => `${v} or more`, lt: (v) => `less than ${v}`, lte: (v) => `${v} or less`,
    in: (v) => v, empty: () => "empty", not_empty: () => "filled in",
  },
  fr: {
    eq: (v) => v, ne: (v) => `sauf ${v}`, contains: (v) => `contient « ${v} »`, starts_with: (v) => `commence par « ${v} »`,
    gt: (v) => `plus de ${v}`, gte: (v) => `${v} ou plus`, lt: (v) => `moins de ${v}`, lte: (v) => `${v} ou moins`,
    in: (v) => v, empty: () => "vide", not_empty: () => "renseigné",
  },
};
/** The same comparisons said of a day: "after 01/12/2026", not "more than". */
const DAY_FILTER = {
  en: { gt: (v) => `after ${v}`, gte: (v) => `from ${v}`, lt: (v) => `before ${v}`, lte: (v) => `up to ${v}` },
  fr: { gt: (v) => `après le ${v}`, gte: (v) => `à partir du ${v}`, lt: (v) => `avant le ${v}`, lte: (v) => `jusqu'au ${v}` },
};
const IS_DAY = /^(\d{4}-\d{2}-\d{2}|\d{2}\/\d{2}\/\d{4})/;

const WORDS = {
  en: {
    summary: "Summary",
    about: "About This File",
    answer: "Praxis AI Answer",
    table: (n) => `Table ${n}`,
    column: (n) => `Column ${n}`,
    figure: (n) => `Figure ${n}`,
    yes: "Yes",
    no: "No",
    rows: (n, one) => `${n} ${one ? "row" : "rows"}`,
    rowsOf: (n, total) => `${n} of ${total} rows`,
    firstRows: (n, one) => `First ${n} ${one ? "row" : "rows"}`,
    hiddenFields: (n, one) => `${n} ${one ? "field" : "fields"} hidden for your role`,
    testNotice: "TEST: sample data, not your live records.",
    stopped: (n, total) => `Stopped at ${n}${total ? ` of ${total}` : ""} rows, the most one file holds. About This File says how to get the rest.`,
    holds: (n, total) => (total ? `Holds ${n} of ${total} rows.` : `Holds the first ${n} rows. The answer has more.`),
    noRows: "No rows matched this question.",
    total: "Total",
    totalOfThese: (n) => `Total of These ${n} Rows`,
    asked: (who, when) => (who && when ? `Asked by ${who} on ${when}` : who ? `Asked by ${who}` : `Asked on ${when}`),
    testBand: "TEST: made in Test with sample data, not your live records.",
    inThisFile: "In This File",
    aboutNote: "Who asked, when, and where each table comes from",
    testFile: "TEST: this file was made in Test with sample data. Nothing in it comes from your live records.",
    question: "The Question",
    thisFile: "This File",
    answerLine: "Answer",
    askedBy: "Asked By",
    askedOn: "Asked On",
    exportedOn: "Exported On",
    exportedBy: "Exported By",
    environment: "Environment",
    testEnvironment: "Test: sample data, not your live records",
    live: "Live",
    organisation: "Organisation",
    tables: "Tables in This File",
    heads: ["Sheet", "Source", "Filters", "Rows in File", "Rows in Answer", "Hidden for You"],
    none: "None",
    notRecorded: "Not recorded",
    moreThan: (n) => `More than ${n}`,
    notes: "Notes",
    noteStopped: (sheet, n, total) => `${sheet} stopped at ${n} rows, the most one file holds. The answer has ${total ? `${total} rows` : "more"}: ask a narrower question, such as a shorter period or one customer, to get the rest.`,
    noteHolds: (sheet, n, total) => (total ? `${sheet} holds ${n} of the answer's ${total} rows.` : `${sheet} holds the first ${n} rows of the answer, which has more.`),
    noteHidden: (list, one, sheet) => `Your role does not see ${list}, so ${one ? "it is" : "they are"} not in ${sheet}.`,
    noteTotals: "Each Total row is a live formula: filter a sheet and it adds up only the rows you can see.",
    and: "and",
    to: "to",
    pair: (label, value) => `${label}: ${value}`,
    poweredBy: "Powered by Praxis LS",
    generated: (stamp) => `Generated ${stamp}`,
    page: "Page &P of &N",
    tableInAnswer: "Table in the answer",
  },
  fr: {
    summary: "Synthèse",
    about: "À propos de ce fichier",
    answer: "Réponse de l'IA Praxis",
    table: (n) => `Tableau ${n}`,
    column: (n) => `Colonne ${n}`,
    figure: (n) => `Chiffre ${n}`,
    yes: "Oui",
    no: "Non",
    rows: (n, one) => `${n} ${one ? "ligne" : "lignes"}`,
    rowsOf: (n, total) => `${n} lignes sur ${total}`,
    firstRows: (n, one) => (one ? "Première ligne" : `${n} premières lignes`),
    hiddenFields: (n, one) => (one ? "1 champ masqué pour votre rôle" : `${n} champs masqués pour votre rôle`),
    testNotice: "TEST : données d'exemple, et non vos données réelles.",
    stopped: (n, total) => `Arrêt à ${n} lignes${total ? ` sur ${total}` : ""}, le maximum d'un fichier. La feuille « À propos de ce fichier » indique comment obtenir le reste.`,
    holds: (n, total) => (total ? `Contient ${n} lignes sur ${total}.` : `Contient les ${n} premières lignes. La réponse en compte davantage.`),
    noRows: "Aucune ligne ne correspond à cette question.",
    total: "Total",
    totalOfThese: (n) => `Total de ces ${n} lignes`,
    asked: (who, when) => (who && when ? `Question posée par ${who} le ${when}` : who ? `Question posée par ${who}` : `Question posée le ${when}`),
    testBand: "TEST : fichier produit dans TEST avec des données d'exemple, et non vos données réelles.",
    inThisFile: "Dans ce fichier",
    aboutNote: "Qui a posé la question, quand, et d'où vient chaque tableau",
    testFile: "TEST : ce fichier a été produit dans TEST avec des données d'exemple. Rien n'y provient de vos données réelles.",
    question: "La question",
    thisFile: "Ce fichier",
    answerLine: "Réponse",
    askedBy: "Question posée par",
    askedOn: "Question posée le",
    exportedOn: "Exporté le",
    exportedBy: "Exporté par",
    environment: "Environnement",
    testEnvironment: "TEST : données d'exemple, et non vos données réelles",
    live: "LIVE",
    organisation: "Organisation",
    tables: "Tableaux de ce fichier",
    heads: ["Feuille", "Source", "Filtres", "Lignes du fichier", "Lignes de la réponse", "Masqué pour vous"],
    none: "Aucun",
    notRecorded: "Non précisée",
    moreThan: (n) => `Plus de ${n}`,
    notes: "Notes",
    noteStopped: (sheet, n, total) => `${sheet} : arrêt à ${n} lignes, le maximum d'un fichier. La réponse en compte ${total || "davantage"} : posez une question plus précise, par exemple sur une période plus courte ou un seul client, pour obtenir le reste.`,
    noteHolds: (sheet, n, total) => (total ? `${sheet} contient ${n} des ${total} lignes de la réponse.` : `${sheet} contient les ${n} premières lignes de la réponse, qui en compte davantage.`),
    noteHidden: (list, one, sheet) => `Votre rôle ne donne pas accès à : ${list}. ${one ? "Cette donnée ne figure" : "Ces données ne figurent"} donc pas dans ${sheet}.`,
    noteTotals: "Chaque ligne « Total » est une formule active : filtrez une feuille, et elle n'additionne que les lignes visibles.",
    and: "et",
    to: "au",
    pair: (label, value) => `${label} : ${value}`,
    poweredBy: "Propulsé par Praxis LS",
    generated: (stamp) => `Produit le ${stamp}`,
    page: "Page &P sur &N",
    tableInAnswer: "Tableau de la réponse",
  },
};

/** One filter in words: "from 2026-12-01" for `gte`, "Overdue" for `eq`. The day is turned day-first by the caller. */
function filterWords({ op, value }, lang) {
  const v = Array.isArray(value) ? value.join(", ") : value === null || value === undefined ? "" : String(value);
  const said = (IS_DAY.test(v) && DAY_FILTER[lang][op]) || FILTER[lang][op];
  return said ? said(v) : v;
}

module.exports = { WORDS, filterWords };
