/**
 * What one person may be told (the company wall, ACC-09).
 *
 * An alert is written by somebody who may see more than its reader: a job, or a
 * colleague of the other company. `forReader` answers, for one reader and one
 * record, whether they may be told of it at all, and gives a function that
 * takes any words or facts on their way to that reader and puts the company in
 * place of every person they may not see. The database decides
 * (`company_wall_tell`, migration 16500); this only carries the words there and
 * back, however deep in an object they sit.
 *
 * With the wall off, or for a CEO, the words come back as they went.
 */
"use strict";

const viewers = require("./viewer");

const ASK = "SELECT walled, ok, words FROM company_wall_tell($1, $2, $3::text[])";
const same = async (x) => x;

/** Every string inside `x`, and a copy of `x` made with others in their place. */
function strings(x, out = []) {
  if (typeof x === "string") out.push(x);
  else if (Array.isArray(x)) x.forEach((v) => strings(v, out));
  else if (x && typeof x === "object" && !(x instanceof Date)) Object.values(x).forEach((v) => strings(v, out));
  return out;
}
function refill(x, words) {
  if (typeof x === "string") return words.shift();
  if (Array.isArray(x)) return x.map((v) => refill(v, words));
  if (x && typeof x === "object" && !(x instanceof Date)) {
    return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, refill(v, words)]));
  }
  return x;
}

/** @returns {Promise<{ ok: boolean, words: (x: any) => Promise<any> }>} */
async function forReader(client, userId, entityRef = null) {
  // Nobody was ever named on this connection: a script's or a test's own.
  if (!userId || viewers.viewerOf(client) === null) return { ok: true, words: same };
  const { rows } = await client.query(ASK, [userId, entityRef, []]);
  const answer = rows && rows[0];
  if (!answer || !answer.walled) return { ok: true, words: same };
  return {
    walled: true,
    ok: answer.ok === true,
    words: async (x) => {
      const said = strings(x);
      if (!said.length) return x;
      const back = await client.query(ASK, [userId, null, said]);
      return refill(x, [...back.rows[0].words]);
    },
  };
}

/** The same, for whoever is reading on this connection: a job reads everything. */
async function forMe(client) {
  const me = viewers.viewerOf(client);
  return !me || me === viewers.SYSTEM ? { ok: true, words: same } : forReader(client, me);
}

/**
 * Rows with words written before the wall, as this reader may have them now:
 * `fields` say a company in place of each person they may not see. The array
 * keeps what hangs on it (`_total`, `_page`).
 */
async function asRead(client, rows, fields) {
  if (!rows || !rows.length) return rows;
  const { words } = await forMe(client);
  if (words === same) return rows;
  const said = await words(rows.map((r) => fields.map((f) => r[f])));
  rows.forEach((r, i) => fields.forEach((f, k) => { if (r[f] !== undefined) r[f] = said[i][k]; }));
  return rows;
}

/** One answer, however deep, as this reader may have it: a copied name says the company. */
async function told(client, value) {
  return (await forMe(client)).words(value);
}

/**
 * The readers of one alert, grouped so that each group may be told the same:
 * by company, with every CEO and everybody alone in their case apart. One group
 * holding everybody when the wall is off.
 */
async function bySide(client, userIds) {
  if (userIds.length < 2 || viewers.viewerOf(client) === null) return [userIds];
  const { rows } = await client.query(
    `SELECT u.user_id, CASE WHEN u.user_id = ANY (live.company_wall_ceos()) THEN 'open' ELSE COALESCE(e.entity_id, u.user_id)::text END AS side
       FROM live.app_user u LEFT JOIN live.employee e ON e.employee_id = u.employee_id
      WHERE u.user_id = ANY ($1::uuid[]) AND live.company_wall_on()`, [userIds]);
  if (!rows || !rows.length) return [userIds];
  const side = new Map(rows.map((r) => [r.user_id, r.side]));
  const groups = new Map();
  for (const id of userIds) {
    const k = side.get(id) || id;
    groups.set(k, [...(groups.get(k) || []), id]);
  }
  return [...groups.values()];
}

module.exports = { forReader, forMe, asRead, told, bySide, strings, refill };
