"use strict";
/**
 * Reading a text (doc/DOCUMENT_LIBRARY.md §12): where each person stopped, so it
 * opens there on their phone and on their desk; its table of contents; and the
 * pages that hold the words they look for. The same reader opens every PDF of
 * the Library (`shelf` vault): there the reader finds chapters and words in the
 * file itself, and only the place is kept here.
 */
const { findWords } = require("@praxis/shared");
const service = require("./reference.service");
const { unzip } = require("./reference.scan");

async function placeOf(c, { userId, shelf, itemId }) {
  const { rows } = await c.query("SELECT page FROM reading_place WHERE user_id = $1 AND shelf = $2 AND item_id = $3", [userId, shelf, itemId]);
  return rows[0] ? rows[0].page : null;
}

async function open(c, { userId, shelf, itemId, editor }) {
  const page = await placeOf(c, { userId, shelf, itemId });
  if (shelf === "vault") return { page, chapters: null };
  const text = await service.textOf(c, shelf, itemId, { editor });
  return { page, chapters: await text.chapters() };
}

const stop = (c, { userId, shelf, itemId, page }) =>
  c.query(
    `INSERT INTO reading_place (user_id, shelf, item_id, page) VALUES ($1, $2, $3, $4)
     ON CONFLICT (user_id, shelf, item_id) DO UPDATE SET page = EXCLUDED.page, updated_at = now()`,
    [userId, shelf, itemId, page],
  );

async function find(c, { scope, fileId, q, editor }) {
  const text = await service.textOf(c, scope, fileId, { editor });
  return findWords.inPages(await text.pages(), q);
}

/** Where the pages of a file are (services/pdf-map.js), zipped, or null. */
async function pageMap(c, { scope, fileId, editor }) {
  const text = await service.textOf(c, scope, fileId, { editor });
  return text.pageMap();
}

/** The words of a page of a scan with their places, for the reader to lay over the picture. Null: the page has its own. */
async function wordsOn(c, { scope, fileId, page, editor }) {
  const text = await service.textOf(c, scope, fileId, { editor });
  return unzip(await text.places(page));
}

module.exports = { open, stop, find, pageMap, wordsOn };
