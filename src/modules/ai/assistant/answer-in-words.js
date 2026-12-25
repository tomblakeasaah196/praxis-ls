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
 */
"use strict";

const { isCodeColumn } = require("../../../services/ai/answer-visuals");
const { filterWords } = require("./answer-workbook.words");

const own = (words, key, otherwise) => (Object.hasOwn(words, key) ? words[key] : otherwise);

function inWords(table, { language = "en", title, source, columns = {}, values = {} } = {}) {
  const from = table.source || { label: "", filters: [] };
  const said = (key, v) => (typeof v === "string" && isCodeColumn(key) ? own(values, v, v) : v);
  return {
    ...table,
    title: title || table.title,
    columns: table.columns.map((c) => ({ ...c, label: own(columns, c.key, c.label) })),
    rows: table.rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, said(k, v)]))),
    hidden: (table.hidden || []).map((c) => own(columns, c.key, c.label)),
    source: {
      label: source || from.label,
      filters: from.filters.map((f) => ({
        label: own(columns, f.column, f.label),
        value: filterWords({ op: f.op, value: Array.isArray(f.value) ? f.value.map((v) => said(f.column, v)) : said(f.column, f.value) }, language),
      })),
    },
  };
}

module.exports = { inWords };
