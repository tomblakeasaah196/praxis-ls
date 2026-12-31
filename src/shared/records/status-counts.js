"use strict";
/**
 * The totals above a list that filter it when they are pressed: how many of its
 * records stand at each status.
 *
 * They are counted under the list's own search and filters EXCEPT the status
 * itself. Under it, pressing "Drafts" would leave every other total at zero,
 * and the reader could not go from one to the next. So they are a query of
 * their own beside the page's, and not the window columns of `figureCols`,
 * which count what the page's whole WHERE keeps.
 *
 *   const figures = await countByStatus(client, {
 *     column: "t.status", from: "training t", where, params, statuses: ["SCHEDULED", "LIVE"],
 *   });
 *   // { all: 12, scheduled: 3, live: 1 }
 *
 * `column`, `from` and `where` are the repository's own words, never a request's:
 * what a reader typed travels in `params`. A status nobody asked about counts in
 * `all` alone.
 */
async function countByStatus(client, { column, from, where = [], params = [], statuses }) {
  const { rows } = await client.query(
    `SELECT ${column} AS status, COUNT(*)::int AS n FROM ${from}` +
      `${where.length ? " WHERE " + where.join(" AND ") : ""} GROUP BY 1`,
    params,
  );
  const at = new Map(rows.map((r) => [r.status, Number(r.n)]));
  return {
    all: rows.reduce((sum, r) => sum + Number(r.n), 0),
    ...Object.fromEntries(statuses.map((s) => [s.toLowerCase(), at.get(s) || 0])),
  };
}

module.exports = { countByStatus };
