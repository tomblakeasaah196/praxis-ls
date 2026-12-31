/**
 * Asking for somebody by name. An answer can be empty of names and still tell:
 * "1 result", "already taken", "not allowed" where a word nobody owns gives
 * "0 results", "free", "not found".
 *
 * Every plain address is asked twice, once for a real person of the other
 * company and once for somebody who does not exist, in every way a list can be
 * searched or narrowed. The two answers must be the same.
 */
"use strict";

const { URLSearchParams } = require("url");
const { byKey, word } = require("./people");
const { Lookout, textOf } = require("./answers");
const { still, knownIds } = require("./reading");
const { each } = require("./walk");
const { parting } = require("./compare");
const { MISSING } = require("./resolve");
const { NOT_A_COLLEAGUE } = require("./exceptions");

const SEARCHED = ["q", "search", "term", "query", "name"];
const NARROWED = ["employee_id", "user_id", "assignee_id", "owner_id", "manager_id", "created_by", "actor_id"];

/** Same company address, so an answer about the address's domain is the same for both. */
const nobody = (n, side) => ({ family: word(700 + n), email: `${word(720 + n)}.${word(740 + n)}@wallcheck-${side}.test`.toLowerCase(), id: MISSING, user: MISSING });

/** The two ways of asking, as query words. */
function ways(p) {
  const words = Object.fromEntries(SEARCHED.map((k) => [k, p.family]));
  return {
    searched: { ...words, email: p.email },
    narrowed: Object.fromEntries(NARROWED.map((k) => [k, k === "employee_id" ? p.id : p.user])),
  };
}

const withWords = (url, extra) => {
  const [path, q] = url.split("?");
  const s = new URLSearchParams(q || "");
  for (const [k, v] of Object.entries(extra)) s.set(k, v);
  return `${path}?${s}`;
};

async function asking({ app, db, ledger, tokens, readers, found, env = "live" }) {
  const headers = env === "sandbox" ? { "x-praxis-env": "sandbox" } : {};
  const known = knownIds(ledger);
  const out = { asked: 0, compared: 0, refused: 0, leaks: [], tells: [], moving: [] };
  const jobs = readers.flatMap((reader) => found.plain
    .filter((f) => (f.a || f.b).url && !NOT_A_COLLEAGUE.some((x) => x.path.test(f.route.path)))
    .flatMap((f) => ["searched", "narrowed"].map((way) => ({ reader, route: f.route, url: (f.a || f.b).url, way }))));
  const look = Object.fromEntries(readers.map((p) => [p.key, new Lookout(p, ledger)]));
  const target = (reader) => {
    const p = byKey[reader.side === "a" ? "hrB" : "hrA"];
    return { family: p.family, email: p.email, id: p.employee_id, user: p.user_id };
  };
  const spellings = (list) => [...new Set(list.flatMap((t) => [t, t.toLowerCase(), encodeURIComponent(t)]))].sort((x, y) => y.length - x.length);
  await each(jobs, async (j) => {
    const hidden = target(j.reader);
    const other = j.reader.side === "a" ? "b" : "a";
    // The same words are taken out of both answers, whoever was asked about.
    const words = spellings([hidden, nobody(0, other), nobody(1, other)].flatMap((p) => Object.values(ways(p)[j.way])));
    const go = async (who, only) => {
      const all = ways(who)[j.way];
      const extra = only ? { [only]: all[only] } : all;
      const url = withWords(j.url, extra);
      let res = await app.ask({ host: db.host, path: url, token: tokens[j.reader.key], headers });
      // Two readers drawing the same picture at the same moment collide. A refusal that means something stays.
      if (res.status === 409) res = await app.ask({ host: db.host, path: url, token: tokens[j.reader.key], headers });
      out.asked += 1;
      const { text } = await textOf({ ...res, headers: {} });
      // What stood in the address before is typed too.
      const typed = [...Object.values(extra), ...new URL(url, "http://wall.test").searchParams.values()];
      return { status: res.status, text, typed, plain: still({ status: res.status, body: Buffer.from(text) }, words, known) };
    };
    // Some addresses refuse a word they do not know: those are asked one word at a time.
    const first = await go(hidden);
    if (first.status === 401 || first.status === 403) return;
    const onlys = first.status === 422 || first.status === 400 ? Object.keys(ways(hidden)[j.way]) : [null];
    for (const only of onlys) {
      const real = only ? await go(hidden, only) : first;
      if (only && (real.status === 422 || real.status === 400)) { out.refused += 1; continue; }
      const none = await go(nobody(0, other), only);
      out.compared += 1;
      const at = { route: j.route.path, reader: j.reader.key, by: only || j.way, env };
      for (const f of look[j.reader.key].findings(real.text, real.typed.join("\n"))) if (f.kind !== "id only") out.leaks.push({ ...at, ...f });
      if (real.plain === none.plain) continue;
      // Two people who do not exist answered differently: a search by likeness, which proves nothing.
      const third = await go(nobody(1, other), only);
      if (third.plain !== none.plain && j.way === "searched") { out.moving.push(at); continue; }
      const again = await go(hidden, only);
      if (again.plain === none.plain) continue;
      out.tells.push({ ...at, ...parting(real.plain, none.plain) });
    }
  });
  return out;
}

module.exports = { asking };
