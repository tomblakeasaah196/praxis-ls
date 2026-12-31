"use strict";
/**
 * Reading a text (doc/DOCUMENT_LIBRARY.md §12): where each person stopped, so it
 * opens there on their phone and on their desk; what they highlighted in it, seen
 * by them alone (every statement here is keyed on the reader); its table of
 * contents; and the pages that hold the words they look for. The same reader opens every PDF of
 * the Library (`shelf` vault): there the reader finds chapters and words in the
 * file itself, and only the place and the highlights are kept here.
 */
const { findWords } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");
const service = require("./reference.service");
const { unzip } = require("./reference.scan");

async function placeOf(c, { userId, shelf, itemId }) {
  const { rows } = await c.query("SELECT page FROM reading_place WHERE user_id = $1 AND shelf = $2 AND item_id = $3", [userId, shelf, itemId]);
  return rows[0] ? rows[0].page : null;
}

async function open(c, { userId, shelf, itemId, editor }) {
  const page = await placeOf(c, { userId, shelf, itemId });
  const highlights = await highlightsOf(c, { userId, shelf, itemId });
  if (shelf === "vault") return { page, highlights, chapters: null };
  const text = await service.textOf(c, shelf, itemId, { editor });
  return { page, highlights, chapters: await text.chapters() };
}

/* ── highlights ── */

const SHOWN = "highlight_id, page, colour, words, areas";
/** More than anybody marks in one text; every one of them is sent when it opens. */
const MOST = 2000;

async function highlightsOf(c, { userId, shelf, itemId }) {
  const { rows } = await c.query(`SELECT ${SHOWN} FROM reading_highlight WHERE user_id = $1 AND shelf = $2 AND item_id = $3 ORDER BY created_at, highlight_id`, [userId, shelf, itemId]);
  return rows;
}

/** Keep one, in place of those it covers. Sent twice, it is the same one. */
async function highlight(c, { userId, shelf, itemId, editor, highlight_id: id, page, colour, words, areas, replaces }) {
  // Nothing is kept of a text they may not open. A Library document is opened by its own rights.
  if (shelf !== "vault") await service.textOf(c, shelf, itemId, { editor });
  const { rows } = await c.query(
    `WITH gone AS (
       DELETE FROM reading_highlight WHERE user_id = $1 AND shelf = $2 AND item_id = $3 AND highlight_id = ANY($9::uuid[])
     )
     INSERT INTO reading_highlight (user_id, shelf, item_id, highlight_id, page, colour, words, areas)
     SELECT $1, $2, $3, $4, $5, $6, $7, $8::jsonb
      WHERE (SELECT count(*) FROM reading_highlight WHERE user_id = $1 AND shelf = $2 AND item_id = $3) < ${MOST}
     ON CONFLICT (highlight_id) DO UPDATE SET colour = EXCLUDED.colour WHERE reading_highlight.user_id = $1
     RETURNING ${SHOWN}`,
    [userId, shelf, itemId, id, page, colour, words, JSON.stringify(areas), replaces],
  );
  if (!rows[0]) throw new AppError("HIGHLIGHTS_FULL", "You have too many highlights in this text. Remove some to add more.", 409);
  return rows[0];
}

async function recolour(c, { userId, id, colour }) {
  const { rows } = await c.query(`UPDATE reading_highlight SET colour = $3 WHERE user_id = $1 AND highlight_id = $2 RETURNING ${SHOWN}`, [userId, id, colour]);
  if (!rows[0]) throw new AppError("HIGHLIGHT_NOT_FOUND", "That highlight is no longer there. Open the text again to see yours.", 404);
  return rows[0];
}

/** Gone already is gone. */
const unhighlight = (c, { userId, id }) => c.query("DELETE FROM reading_highlight WHERE user_id = $1 AND highlight_id = $2", [userId, id]);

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

module.exports = { open, stop, highlight, recolour, unhighlight, find, pageMap, wordsOn };
