/**
 * Scans become searchable by themselves (doc/DOCUMENT_LIBRARY.md §12, owner,
 * 29/12/2026). When a file's words are read, each page that is a picture is
 * marked for reading; the worker then reads those one by one and keeps their
 * words, with their places, beside the file. The file itself is never touched,
 * and people read it meanwhile.
 *
 *   free first     our own server reads each page, twice when it must
 *                  (services/scan-page.js)
 *   Praxis AI      only a page both tries left unsure, and only when it may
 *   marked         what stays unsure is said to be: a page by `unsure` (`words`
 *                  when search may miss some, `figures` when Praxis AI read other
 *                  numbers than we did), and each doubtful word by itself
 *
 * Each page is saved as it is read, so a restart goes on from the next one. A job
 * takes a few pages and asks for the next job: two scans at once take turns, and
 * one people already read goes before a draft.
 */
"use strict";
const zlib = require("zlib");
const { logger } = require("../../../config/logger");
const scanPage = require("../../../services/scan-page");
const scanWords = require("../../../services/scan-words");
const languages = require("./reference.language");
const learning = require("./reference.learn");
const contents = require("./reference.headings");

/** Pages a job reads before the next scan has its turn: the file is fetched once for them. */
const PAGES_A_JOB = 5;
/** Pages whose language is known before a scan's is shown; the end of it has the last word. */
const ENOUGH_PAGES = 3;
/** Praxis AI has to have read the page we saw: this share of the words we are sure of is in its text. */
const SAME_PAGE = 0.3;

const zip = (words) => (words.length ? zlib.gzipSync(JSON.stringify(words.map((w) => [w.text, w.x, w.y, w.w, w.h, w.line, ...(scanWords.doubtful(w) ? [1] : [])]))) : null);

/** The words of a page with their places, or null. `doubtful`: not to be quoted. */
function unzip(places) {
  if (!places) return null;
  return JSON.parse(zlib.gunzipSync(places).toString("utf8")).map(([text, x, y, w, h, line, doubtful]) => ({ text, x, y, w, h, line, ...(doubtful ? { doubtful: true } : {}) }));
}

/** What Praxis AI read, when it is the page we saw: its words at our places, and what stays unsure. */
function fromPraxis(text, ours) {
  const sure = ours.filter((w) => w.sure >= scanWords.DOUBT && scanWords.letters(w.text) > 2);
  const theirs = new Set(text.toLowerCase().split(/[^\p{L}\p{N}]+/u));
  const shared = sure.filter((w) => w.text.toLowerCase().split(/[^\p{L}\p{N}]+/u).some((t) => t.length > 2 && theirs.has(t)));
  if (sure.length && shared.length / sure.length < SAME_PAGE) return null;
  const words = scanWords.placed(text, ours);
  if (!words.length) return null;
  const unsure = text.includes(scanWords.UNREAD) ? "words" : scanWords.figuresDiffer(text, ours) ? "figures" : null;
  return { words, unsure, origin: "ai" };
}

/** `ask(picture)`: the text of a page as Praxis AI reads it, or null when it may not or cannot. */
async function pageOf({ file, page, own, fetchPdf, cleanFirst, ask }) {
  const read = await scanPage.read({ key: file.file_id, n: page, fetchPdf, cleanFirst });
  let out = { words: read.words, origin: "scan", unsure: read.bad ? "words" : null };
  if (read.bad) {
    const text = await ask(await read.picture());
    out = (text && fromPraxis(text, read.words)) || out;
  }
  const text = scanWords.textOf(out.words);
  // A page number typed on a scan, a title on an empty page: what the file says of itself stays when we saw no more.
  if (scanWords.letters(own) >= scanWords.letters(text)) return { text: own, language: languages.ofPage(own), origin: "file", unsure: null, places: null, cleanFirst: read.cleanFirst };
  return { text, language: languages.ofPage(text), origin: out.origin, unsure: out.unsure, places: zip(out.words), cleanFirst: read.cleanFirst };
}

/** Whether the last page of a file read best cleaned: a watermark is on all of them. For the files in hand only. */
const watermarked = new Map();
function remember(fileId, clean) {
  watermarked.delete(fileId);
  watermarked.set(fileId, clean);
  if (watermarked.size > 20) watermarked.delete(watermarked.keys().next().value);
}

/**
 * Read the next few pages of a scan.
 *
 * `withDb(fn)` lends a connection for a moment; `fetchPdf(file)` gives its bytes;
 * `done(db, file)` is told once, when the last page is read; `stopping()` ends the
 * job early when the worker is asked to stop.
 *
 * @returns {Promise<{ more: boolean, read: number, from?: number, live?: boolean }>} `more`: pages are left, so ask for the next job, `from` there.
 */
async function readPages({ repo, tx, withDb, fileId, fetchPdf, ask, done, stopping = () => false }) {
  let from = 0;
  for (let read = 0; ; read += 1) {
    const { file, next } = await withDb(async (db) => {
      const f = await repo.file(db, fileId);
      const going = f && !f.removed_at && f.scan_state === "reading";
      return { file: going ? f : null, next: going ? await repo.nextPicture(db, fileId) : null };
    });
    if (!file) return { more: false, read };
    from = file.scan_done;
    if (!next) {
      const finished = await withDb((db) => tx(db, async (c) => {
        const found = languages.ofFile(await repo.pageLanguages(c, fileId));
        const ended = await repo.finishScan(c, fileId, found);
        if (ended) await contents.keepList(c, repo, fileId);
        return ended;
      }));
      if (finished) await withDb((db) => done(db, { ...file, ...finished }));
      return { more: false, read };
    }
    if (!(await scanPage.available())) {
      await withDb((db) => repo.setScan(db, fileId, "failed"));
      return { more: false, read };
    }
    if (read >= PAGES_A_JOB || stopping()) return { more: true, from, read, live: file.live };

    const began = Date.now();
    let away = null; // storage that does not answer is tried again later; a page that cannot be read is marked
    const page = await pageOf({
      file, page: next.page, own: next.words, ask, cleanFirst: watermarked.get(fileId) === true,
      fetchPdf: () => fetchPdf(file).catch((err) => { away = err; throw err; }),
    }).catch((err) => {
      if (away) throw away;
      logger.warn({ err: err.message, file: fileId, page: next.page }, "[reference] a page of a scan could not be read");
      return { text: next.words, language: languages.ofPage(next.words), origin: "scan", unsure: "words", places: null, cleanFirst: false };
    });
    remember(fileId, page.cleanFirst);
    await withDb((db) => tx(db, async (c) => {
      const kept = await repo.savePicture(c, fileId, next.page, { ...page, took: Date.now() - began });
      if (kept) await learning.cut(c, repo, file, next.page, [{ page: next.page, words: page.text, language: page.language }]);
      if (!kept || kept.language) return;
      const called = (await repo.pageLanguages(c, fileId)).filter(Boolean);
      if (called.length >= ENOUGH_PAGES) await repo.languageSeen(c, fileId, languages.ofFile(called));
    }));
  }
}

module.exports = { readPages, unzip, fromPraxis, PAGES_A_JOB };
