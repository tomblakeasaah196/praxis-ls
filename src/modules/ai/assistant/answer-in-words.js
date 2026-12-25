/**
 * A table read again for a file, in the words of the page it was asked from.
 *
 * The rows of an Excel file or a report are read again on the server, with the
 * person's rights as they stand now, and come back under their columns' own
 * names ("Total Ttc", "In progress"). The page has already said both in the
 * reader's language, out of the one dictionary the app has, so it sends the
 * words it shows and the file repeats them: `columns` by column, `values` for
 * the statuses and kinds a list writes as codes. Anything it did not send stays
 * as the list has it, and nothing a person typed is ever looked up.
 *
 * The one name the page does not show is the list a table was read from. Its
 * French is where the panel's own is, next to the screen registry the server
 * reads the same way.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const { logger } = require("../../../config/logger");
const { isCodeColumn } = require("../../../services/ai/answer-visuals");
const { filterWords } = require("./answer-workbook.words");

const FRENCH = path.resolve(__dirname, "../../../../client/src/components/ai/ai-words.fr.json");
let reads = null;
function frenchList(label) {
  if (!reads) {
    try {
      reads = JSON.parse(fs.readFileSync(FRENCH, "utf8")).reads || {};
    } catch (err) {
      logger.warn({ err }, "[ai] the French names of the lists are unreadable: a file names its source in English");
      reads = {};
    }
  }
  const said = own(reads, String(label).toLowerCase(), "");
  return said ? said.charAt(0).toUpperCase() + said.slice(1) : label;
}

const own = (words, key, otherwise) => (Object.hasOwn(words, key) ? words[key] : otherwise);

function inWords(table, { language = "en", title, columns = {}, values = {} } = {}) {
  const from = table.source || { label: "", filters: [] };
  const said = (key, v) => (typeof v === "string" && isCodeColumn(key) ? own(values, v, v) : v);
  return {
    ...table,
    title: title || table.title,
    columns: table.columns.map((c) => ({ ...c, label: own(columns, c.key, c.label) })),
    rows: table.rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, said(k, v)]))),
    hidden: (table.hidden || []).map((c) => own(columns, c.key, c.label)),
    source: {
      label: language === "fr" ? frenchList(from.label) : from.label,
      filters: from.filters.map((f) => ({
        label: own(columns, f.column, f.label),
        value: filterWords({ op: f.op, value: Array.isArray(f.value) ? f.value.map((v) => said(f.column, v)) : said(f.column, f.value) }, language),
      })),
    },
  };
}

module.exports = { inWords };
