"use strict";
/**
 * Send one page of a list plus the true match count.
 *
 * `data` is unchanged — still a bare array of rows — so every existing consumer
 * keeps working. The count rides along as the `X-Total-Count` header, which is
 * what lets a client render real pagination instead of silently displaying the
 * first 50 rows and filtering those. The figures a screen shows above its list
 * (`figureCols`), when the query counted some, go in `meta`.
 *
 * That silent truncation was a live data-visibility bug: `page()` clamps every
 * list to 50, and the Finance hub filtered the truncated set in the browser, so
 * it reported "No invoices match" for invoices that existed further down.
 *
 * Note for cross-origin callers: a custom response header is invisible to
 * browser JS unless CORS advertises it. `X-Total-Count` is listed in
 * `exposedHeaders` in src/server.js — if you add another such header, add it
 * there too or the client will read `null` and never know why.
 *
 * @example
 * list: asyncHandler(async (req, res) =>
 *   sendPaged(res, await req.tenantDb((c) => service.listPaged(c, req.query)))),
 */
function sendPaged(res, { rows, total, figures }) {
  res.set("X-Total-Count", String(total));
  return res.json(figures ? { data: rows, meta: { total, figures } } : { data: rows });
}

/**
 * The body of a list answer: the rows, and in `meta`, a second top-level key
 * that readers of `data` ignore, what `listed` (shared/db/query-helpers) knows
 * beyond them.
 *
 * `meta` is left out when the list reports no total (a hand-written `list` that
 * does not go through `listed`). Emitting `total: 0` there would be a lie, and a
 * client that trusted it would show an empty pager over a full list.
 */
function listBody(rows) {
  const total = rows && rows._total;
  if (typeof total !== "number") return { data: rows };
  const { limit, offset } = rows._page || {};
  const meta = { total, limit, offset, has_more: offset + rows.length < total };
  if (rows._figures) meta.figures = rows._figures;
  return { data: rows, meta };
}

/** Send a list with its true total: see {@link listBody}. */
const sendList = (res, rows) => res.json(listBody(rows));

/**
 * A list route that serves a page when the caller asks for one and the whole
 * list, exactly as before, when it does not.
 *
 * `limit` is the signal. Every picker and report that reads a list whole sends
 * none and keeps its answer; a screen that pages sends `limit` and gets the
 * page with its true total in `X-Total-Count`. One route, two shapes, no
 * second endpoint to keep in step.
 *
 * @param {object} req
 * @param {object} res
 * @param {{ whole: () => Promise<Array>, page: () => Promise<{rows: Array, total: number}> }} how
 */
async function sendListOrPage(req, res, { whole, page }) {
  if (req.query.limit === undefined) return res.json({ data: await whole() });
  return sendPaged(res, await page());
}

module.exports = { sendPaged, sendList, listBody, sendListOrPage };
