/**
 * The light preview, for a machine without LibreOffice (DOC-05).
 *
 * The server image has LibreOffice (soffice.js). A developer's PC, the unit
 * tests and a CI job outside the image do not, and neither does a deployment
 * whose conversion queue is full at that instant. A preview there should still
 * show the words and the numbers rather than fail, so:
 *
 *   .docx         mammoth, to HTML, sanitised with the same rules as a Word CV
 *                 (hr/candidate/candidate.preview.js): structural tags only,
 *                 no script, no style, images only as inline data;
 *   .xlsx, .csv   a plain HTML table built here, every value escaped, capped
 *                 at MAX_ROWS rows and MAX_COLS columns per sheet;
 *   anything else (.doc, .xls, .pptx, .ppt) has no light reader worth
 *                 trusting and is "download to open".
 *
 * The layout is approximate, and the screen says so.
 *
 * Dates in a sheet are written day-first (dd/mm/yyyy): this is a page a person
 * reads, and a US-configured machine must not turn the 3rd of July into March.
 */
"use strict";

const { AppError } = require("../../utils/errors");
const { SANITIZE } = require("../../modules/hr/candidate/candidate.preview");

// Lazily, for the reason mail/compose.js gives: ESM-only htmlparser2.
const sanitizeHtml = (html) => require("sanitize-html")(html, SANITIZE);

const MAX_ROWS = 500;
const MAX_COLS = 50;
const MAX_SHEETS = 10;
/** A ceiling on what we hand to the browser, as for a CV. */
const MAX_HTML = 6 * 1024 * 1024;

const UNREADABLE = (what) =>
  new AppError("PREVIEW_UNREADABLE", `This ${what} could not be read.`, 422);

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** @returns {Promise<{ kind: "html", html: string } | { kind: "download", reason: string }>} */
async function docxToHtml(buffer) {
  let mammoth;
  try {
    mammoth = require("mammoth");
  } catch {
    /* @silent:parse a deployment built without the dependency offers the download */
    return { kind: "download", reason: "no_converter" };
  }
  let out;
  try {
    out = await mammoth.convertToHtml({ buffer });
  } catch {
    throw UNREADABLE("Word file");
  }
  const html = sanitizeHtml(out.value || "");
  if (html.length > MAX_HTML) return { kind: "download", reason: "too_large" };
  return { kind: "html", html };
}

/** `,` `;` or tab: whichever the first line uses most, outside quotes. */
function sniffSeparator(text) {
  const firstLine = String(text).split(/\r?\n/, 1)[0] || "";
  const counts = { ",": 0, ";": 0, "\t": 0 };
  let quoted = false;
  for (const ch of firstLine) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch in counts) counts[ch] += 1;
  }
  const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return best[1] > 0 ? best[0] : ",";
}

/**
 * RFC 4180, with the separator sniffed. Stops reading at `maxRows` rows and
 * says whether there was more.
 */
function parseCsv(text, { separator = sniffSeparator(text), maxRows = MAX_ROWS } = {}) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  let truncated = false;
  // A byte-order mark (Excel's "CSV UTF-8" starts with one) is not part of the first field.
  const raw = String(text);
  const src = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
  const endRow = () => {
    row.push(field);
    field = "";
    if (!(row.length === 1 && row[0] === "")) rows.push(row);
    row = [];
  };
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else field += ch;
      continue;
    }
    if (ch === '"' && field === "") quoted = true;
    else if (ch === separator) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i += 1;
      endRow();
      if (rows.length >= maxRows) {
        truncated = /\S/.test(src.slice(i + 1));
        return { rows, truncated, separator };
      }
    } else field += ch;
  }
  if (field !== "" || row.length) endRow();
  return { rows, truncated, separator };
}

const pad = (n) => String(n).padStart(2, "0");

/** A cell as a person reads it. Dates day-first; formulas show their result. */
function cellText(value) {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return "";
    const day = `${pad(value.getUTCDate())}/${pad(value.getUTCMonth() + 1)}/${value.getUTCFullYear()}`;
    const hasTime = value.getUTCHours() || value.getUTCMinutes();
    return hasTime ? `${day} ${pad(value.getUTCHours())}:${pad(value.getUTCMinutes())}` : day;
  }
  if (typeof value === "object") {
    if (value.richText) return value.richText.map((r) => r.text).join("");
    if ("result" in value) return cellText(value.result);
    if (value.text !== undefined) return String(value.text);
    if (value.error) return String(value.error);
    return "";
  }
  return String(value);
}

function tableHtml(title, rows, { truncatedRows, truncatedCols }) {
  const body = rows
    .map((r) => `<tr>${r.map((c) => `<td>${escapeHtml(c)}</td>`).join("")}</tr>`)
    .join("");
  return `${title ? `<h3>${escapeHtml(title)}</h3>` : ""}<table><tbody>${body}</tbody></table>${
    truncatedRows || truncatedCols ? "<p>…</p>" : ""}`;
}

/**
 * @param {Buffer} buffer
 * @param {"xlsx"|"csv"} kind
 * @returns {Promise<{ kind: "html", html: string, truncated: boolean } | { kind: "download", reason: string }>}
 */
async function sheetToHtml(buffer, kind) {
  if (kind === "csv") {
    const { rows, truncated } = parseCsv(buffer.toString("utf8"));
    const wide = rows.some((r) => r.length > MAX_COLS);
    const html = sanitizeHtml(tableHtml(null, rows.map((r) => r.slice(0, MAX_COLS)), { truncatedRows: truncated, truncatedCols: wide }));
    return { kind: "html", html, truncated: truncated || wide };
  }
  if (kind !== "xlsx") return { kind: "download", reason: "no_converter" };

  const ExcelJS = require("exceljs");
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer);
  } catch {
    throw UNREADABLE("spreadsheet");
  }
  let truncated = false;
  const parts = [];
  const sheets = wb.worksheets.filter((ws) => ws.state !== "hidden" && ws.state !== "veryHidden");
  if (sheets.length > MAX_SHEETS) truncated = true;
  for (const ws of sheets.slice(0, MAX_SHEETS)) {
    const rows = [];
    let wide = false;
    const lastRow = Math.min(ws.rowCount, MAX_ROWS);
    if (ws.rowCount > MAX_ROWS) truncated = true;
    const lastCol = Math.min(ws.columnCount, MAX_COLS);
    if (ws.columnCount > MAX_COLS) wide = true;
    for (let r = 1; r <= lastRow; r += 1) {
      const row = ws.getRow(r);
      const cells = [];
      for (let c = 1; c <= lastCol; c += 1) cells.push(cellText(row.getCell(c).value));
      rows.push(cells);
    }
    // Trailing empty rows are formatting, not content.
    while (rows.length && rows[rows.length - 1].every((v) => v === "")) rows.pop();
    truncated = truncated || wide;
    parts.push(tableHtml(sheets.length > 1 ? ws.name : null, rows, { truncatedRows: ws.rowCount > MAX_ROWS, truncatedCols: wide }));
  }
  const html = sanitizeHtml(parts.join(""));
  if (html.length > MAX_HTML) return { kind: "download", reason: "too_large" };
  return { kind: "html", html, truncated };
}

/**
 * The light preview of an Office file of extension `ext`.
 * @returns {Promise<{ kind: "html", html: string, truncated?: boolean } | { kind: "download", reason: string }>}
 * @throws {AppError} 422 PREVIEW_UNREADABLE when the file cannot be read
 */
async function lightPreview(buffer, ext) {
  if (ext === "docx") return docxToHtml(buffer);
  if (ext === "xlsx" || ext === "csv") return sheetToHtml(buffer, ext);
  return { kind: "download", reason: "no_converter" };
}

module.exports = {
  lightPreview, docxToHtml, sheetToHtml, parseCsv, sniffSeparator, cellText,
  MAX_ROWS, MAX_COLS, MAX_SHEETS,
};
