/**
 * What Praxis AI knows of the Learning texts (doc/DOCUMENT_LIBRARY.md §12).
 *
 *   cut     a page's words are cut into passages the moment they are read
 *           (reference.engine.js, reference.scan.js). It asks nobody, so a text can
 *           be found by its words as soon as it is published, whatever else is down.
 *   learn   the worker then asks for the meaning of each passage, once. The texts
 *           every company reads are learnt once for all of them; a company's own
 *           only while its AI memory is on.
 *
 * A NEW EDITION is cut and learnt while it is still a draft, and nobody is shown a
 * draft; Publish shows it and forgets the one before in one transaction
 * (reference.repo.js). So the text known is always the text on the shelf.
 *
 * NOTHING HERE STOPS A READING. A vendor that does not answer leaves passages with
 * no meaning yet: their words are still found, and the next tick asks again.
 */
"use strict";
const embeddings = require("../../../services/ai/embeddings.service");
const { VERSION, passages } = require("./reference.passages");

/** Passages asked for at once, and the most of one that is sent. */
const BATCH = 64;
const MAX_CHARS = 2000;
/** Rounds in one job: a text of a thousand pages is done in one, and one that never ends is not. */
const ROUNDS = 200;

const rowsOf = ({ page, words, language }) => passages(words, language).map((p, part) => ({ page, part, start_at: p.start, end_at: p.end, terms: p.terms }));

/**
 * Cut the pages that were just read, in the transaction that keeps them. `page`
 * null: the whole file. A replaced edition is read, and never answered from.
 */
async function cut(db, repo, file, page, read) {
  if (file.state === "replaced") return;
  const fileId = file.file_id;
  await repo.savePassages(db, fileId, page, read.flatMap(rowsOf));
  if (page === null) await repo.cutBy(db, fileId, VERSION);
}

/**
 * Files read before this release, or cut another way. Two jobs ask for it at boot,
 * so each file is held before its pages are read, and one that was cut meanwhile
 * is left: cut again, it would lose what was learnt of it.
 */
async function cutWaiting(withDb, repo, tx) {
  const ids = await withDb((db) => repo.uncut(db, VERSION));
  for (const id of ids) {
    await withDb((db) => tx(db, async (c) => {
      const way = await repo.holdFile(c, id);
      if (way !== null && way !== VERSION) await cut(c, repo, { file_id: id }, null, await repo.pages(c, id));
    }));
  }
  return ids.length;
}

/** What is sent for a passage: its document's name says what law it is of. */
function told(row) {
  const name = (row.language === "en" ? row.title_en : row.title_fr) || row.title_en || row.title_fr;
  return `${name}\n${row.words.slice(row.start_at, row.end_at)}`.slice(0, MAX_CHARS);
}

/**
 * Ask for the meaning of the passages that have none on the model in use.
 * `withDb(fn)` lends a connection for a moment; none is held while the vendor answers.
 */
async function learn(withDb, repo, { fileId = null } = {}) {
  const model = await embeddings.currentModel(null);
  if (!model) return { skipped: "no embeddings vendor" };
  let learnt = 0;
  for (let i = 0; i < ROUNDS; i += 1) {
    const rows = await withDb((db) => repo.unlearnt(db, model, BATCH, fileId));
    if (!rows.length) return { learnt };
    const vectors = await embeddings.embedBatch(null, rows.map(told));
    const good = vectors.length === rows.length && vectors.every((v) => Array.isArray(v) && v.length === embeddings.dim);
    if (!good) return { learnt, waiting: true };
    await withDb((db) => repo.learn(db, model, rows.map((r, n) => ({
      file_id: r.file_id, page: r.page, part: r.part, start_at: r.start_at, end_at: r.end_at, embedding: `[${vectors[n].join(",")}]`,
    }))));
    learnt += rows.length;
  }
  return { learnt, waiting: true };
}

module.exports = { cut, cutWaiting, learn };
