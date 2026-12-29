/**
 * The Supporting Documents of a file (BIL-04; owner, 29/12/2026): every proof of
 * a cost, cost line by cost line, and all of them in one download.
 *
 * WHERE THEY COME FROM is operations_file.supporting.repo. The same scan is
 * often named in several places (on a payment request, then on the sheet, then
 * on the invoice): it is one document, listed once on each line it proves.
 *
 * WHICH LINE. The one it was put on; else the only budget line its charge is
 * on; else none, and it is listed last under no line. A document that has a
 * line somewhere is never repeated under none.
 *
 * WHO. The route lets in whoever reads the money of a file. Opening a document
 * is the library's own question, asked of each one: a document this reader may
 * not open is listed, so nobody believes the proof is missing, and stays out of
 * their download, which says so.
 */
"use strict";

const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");
const repo = require("./operations_file.supporting.repo");
const files = require("./operations_file.repo");
const zip = require("../../../shared/files/zip");
const vault = require("../../vault/document_vault/document_vault.service");
const storage = require("../../../services/storage.service");

/** Built in memory for one answer: far more than the scans of a file weigh, and bounded all the same. */
const MAX_BYTES = 150 * 1024 * 1024;

const keyOf = (label) => (label ? String(label).trim().toLowerCase() : "");
const withoutExtension = (name) => String(name || "").trim().replace(/\.[a-z0-9]{2,5}$/i, "");
const extensionOf = (row) => {
  const found = [row.original_name, row.storage_path].map((s) => /\.([a-z0-9]{2,5})$/i.exec(String(s || ""))).find(Boolean);
  return (found ? found[1] : "pdf").toLowerCase();
};

/** The budget line each document is on, and the documents of each line in the order of the budget. */
function byLine(rows, budget) {
  const only = new Map();
  for (const l of budget) {
    if (l.dictionary_item_id) only.set(l.dictionary_item_id, only.has(l.dictionary_item_id) ? null : l);
  }
  const placed = rows.map((r) => {
    const line = r.line_label ? { label: r.line_label, line_no: r.line_no } : only.get(r.dictionary_item_id) || null;
    return { ...r, line };
  });
  const onALine = new Set(placed.filter((r) => r.line).map((r) => r.doc_id));
  const groups = new Map();
  for (const r of placed) {
    if (!r.line && onALine.has(r.doc_id)) continue;
    const key = keyOf(r.line && r.line.label);
    const group = groups.get(key) || { label: r.line ? r.line.label : null, line_no: r.line ? r.line.line_no : null, documents: new Map() };
    // The first source wins: the sheet says more about a document than the invoice that borrowed it.
    if (!group.documents.has(r.doc_id)) group.documents.set(r.doc_id, r);
    groups.set(key, group);
  }
  return [...groups.values()]
    .sort((a, b) => Number(!a.label) - Number(!b.label) || (a.line_no ?? Infinity) - (b.line_no ?? Infinity) || String(a.label).localeCompare(String(b.label)))
    .map((g) => ({ ...g, documents: [...g.documents.values()] }));
}

async function gather(client, { id, user, reach }) {
  const file = await files.get(client, id);
  if (!file) throw new AppError("NOT_FOUND", "Operations file not found", 404);
  const groups = byLine(await repo.proofs(client, id), await repo.budgetLines(client, id));
  const ids = [...new Set(groups.flatMap((g) => g.documents.map((r) => r.doc_id)))];
  const open = await vault.readableAmong(client, reach, ids, user);
  return { file, groups, ids, open };
}

const documentView = (r, open) => ({
  doc_id: r.doc_id, name: r.note || r.original_name || null, original_name: r.original_name || null,
  doc_type: r.doc_type, doc_type_name_en: r.doc_type_name_en || null, doc_type_name_fr: r.doc_type_name_fr || null,
  source: r.source, paper: r.paper || null, charge_en: r.charge_en || null, charge_fr: r.charge_fr || null,
  added_at: r.added_at, added_by_name: r.added_by_name || null, can_open: open.has(r.doc_id),
});

/** What the tab shows: `closed_to_reader` is how many this reader may not open. */
async function list(client, { id, user, reach = null }) {
  const { groups, ids, open } = await gather(client, { id, user, reach });
  return {
    count: ids.length,
    closed_to_reader: ids.filter((d) => !open.has(d)).length,
    groups: groups.map((g) => ({ label: g.label, documents: g.documents.map((r) => documentView(r, open)) })),
  };
}

const WORDS = {
  en: {
    file: "supporting-documents", none: "Not on a budget line", document: "Document", left: "Not included",
    intro: "These documents are on the file and are not in this download:",
    closed: "you do not have access to it", lost: "it cannot be opened right now",
  },
  fr: {
    file: "pieces-justificatives", none: "Hors ligne budgétaire", document: "Document", left: "Non inclus",
    intro: "Ces documents sont sur le dossier et ne sont pas dans ce téléchargement :",
    closed: "vous n'y avez pas accès", lost: "il ne peut pas être ouvert pour le moment",
  },
};
const wordsOf = (lang) => (lang === "fr" ? WORDS.fr : WORDS.en);

/** What the download will hold, read while the database is there. `pack` makes it once it is let go. */
async function archive(client, { id, user, reach = null, lang = "en" }) {
  const { file, groups, open } = await gather(client, { id, user, reach });
  if (!groups.some((g) => g.documents.some((r) => open.has(r.doc_id)))) {
    throw new AppError("NOTHING_TO_DOWNLOAD", "There is no supporting document to download on this file.", 404);
  }
  return { ref: file.ref, groups, open, lang };
}

/** "01 Port Dues, Receipt 4471.pdf": the folder reads line by line, in the order of the budget. Two alike are told apart by the writer. */
const entryName = (n, line, name, extension) => {
  const said = [line, name].map((s) => String(s).replace(/\s+/g, " ").trim().slice(0, 70)).join(", ");
  return `${String(n).padStart(2, "0")} ${said}.${extension}`;
};

/**
 * The ZIP. `documents` are the ones it holds, for the library's own log. One
 * that cannot be read is written in the list that opens the folder: one lost
 * scan never holds back the others, and is never left out in silence.
 */
async function pack({ ref, groups, open, lang }) {
  const words = wordsOf(lang);
  const entries = [];
  const left = [];
  const read = new Map();
  let total = 0;
  for (const [i, g] of groups.entries()) {
    const line = g.label || words.none;
    for (const r of g.documents) {
      const name = r.note || r.original_name || words.document;
      const miss = (why) => left.push(`${line}: ${r.original_name || name} (${why})`);
      if (!open.has(r.doc_id)) { miss(words.closed); continue; }
      if (!read.has(r.doc_id)) read.set(r.doc_id, await bytesOf(r));
      const data = read.get(r.doc_id);
      if (!data) { miss(words.lost); continue; }
      total += data.length;
      if (total > MAX_BYTES) {
        throw new AppError("BUNDLE_TOO_LARGE", "These documents are too large to download together. Open them one by one.", 413);
      }
      entries.push({ name: entryName(i + 1, line, withoutExtension(name), extensionOf(r)), data });
    }
  }
  if (left.length) entries.unshift({ name: `00 ${words.left}.txt`, data: Buffer.from(`\uFEFF${words.intro}\r\n\r\n${left.join("\r\n")}\r\n`, "utf8") });
  return { buffer: zip.build(entries), name: `${ref}-${words.file}.zip`, documents: [...read].filter(([, data]) => data).map(([doc]) => doc) };
}

async function bytesOf(row) {
  try {
    if (!row.storage_path || row.storage_path.startsWith("pending://")) return null;
    return await storage.get(row.storage_path);
  } catch (err) {
    logger.error({ err, doc_id: row.doc_id }, "[operations-file] a supporting document cannot be read");
    return null;
  }
}

module.exports = { list, count: repo.count, archive, pack, MAX_BYTES };
