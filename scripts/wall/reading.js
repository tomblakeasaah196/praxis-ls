/**
 * Every address the server answers, asked by every reader, and searched for
 * somebody from behind the wall.
 *
 * An address that takes a record is asked four times: with a record of the
 * reader's own company, one of the other company, one the two share, and one
 * that does not exist. For a record about a person the other company's answer
 * must be the same as the one for a record that does not exist, or the answer
 * itself says that the person is there.
 */
"use strict";

const { PEOPLE, byKey } = require("./people");
const { isAboutPeople } = require("./fill");
const { Resolver, missingOf } = require("./resolve");
const { Lookout, textOf } = require("./answers");
const { listRoutes, tenantRoutes } = require("./routes");
const { each } = require("./walk");
const { withAdmin } = require("./databases");
const { SLOW_MS } = require("./settings");
const { NOT_A_COLLEAGUE } = require("./exceptions");

const PERSON_TABLE = /^(employee|app_user)$/;
const aboutSomebody = (table) => PERSON_TABLE.test(table || "") || (table && isAboutPeople(table));

/** Who may try to open a record of each side, the CEO first. */
function askersOf(tokens) {
  const some = (side) => PEOPLE.some((p) => p.side === side && tokens[p.key]);
  const of = (side) => PEOPLE.filter((p) => p.side === side && tokens[p.key] && !(p.is_ceo && side === "b")).map((p) => p.key);
  const ceo = tokens.ceoA ? "ceoA" : "ceoB";
  const list = (side) => [...new Set([ceo, ...of(side), ...PEOPLE.filter((p) => p.side === side && tokens[p.key]).map((p) => p.key)])].map((k) => [k, tokens[k]]);
  return { a: list("a"), b: list("b"), m: list(some("a") ? "a" : "b") };
}

/** GET routes of the server with a real address for each side. */
async function addresses({ app, db, ledger, tokens, sides = ["a", "b", "m"], only = () => true }) {
  const routes = tenantRoutes(listRoutes()).filter((r) => r.method === "GET" && only(r));
  const z = new Resolver({ app, host: db.host, askers: askersOf(tokens), ledger, db: (fn) => withAdmin(db.dbName, fn) });
  await z.loadSeeded();
  const plain = await each(routes.filter((r) => !r.params.length), async (r) => {
    const found = await z.resolve(r, sides[0]);
    if (found.status >= 200 && found.status < 300) z.hear(r, found.res.body);
    return { route: r, a: found };
  });
  const withIds = await each(routes.filter((r) => r.params.length), async (r) => {
    const f = { route: r };
    let like = null;
    for (const side of sides) {
      // Two companies could not open it: a third try with shared records will not.
      f[side] = side === "m" && !like ? f.a : await z.resolve(r, side, like);
      if (!like && opened(f[side])) like = f[side];
    }
    return f;
  });
  return { plain, withIds, resolver: z };
}

const opened = (f) => f && f.url && f.status >= 200 && f.status < 400;

/** The words a reader put in the address themselves. */
const typedIn = (url) => [...new URL(url, "http://wall.test").searchParams.values()].join("\n");

/** An answer without what changes on every request. */
function still(res, swap = [], known = null) {
  let s = res.body.toString("utf8");
  for (const x of swap) if (x) s = s.split(String(x)).join("~");
  // An id made a moment ago is nobody's; one of the invented rows is kept.
  if (known) s = s.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, (m) => (known.has(m.toLowerCase()) ? m : "~new"));
  return `${res.status} ${s
    .replace(/"(request_id|reference|request)":"[^"]*"/g, '"$1":"~"')
    .replace(/\d{4}-\d\d-\d\d[T ]\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:?\d\d)?/g, "~time")
    .replace(/,?"card_png_url":null/g, "")
    .replace(/:1[789]\d{11}(?=[,}\]])/g, ":~clock")
    // A call that rings counts its seconds down: two readings are never the same.
    .replace(/"(\w*seconds_left)":-?\d+/g, '"$1":"~"')
    .replace(/"(ms|took|elapsed|elapsed_ms|generated_at|server_time|expires_in|token|url|now|source_hash|cached|uptime|last_seen_at)":("[^"]*"|true|false|\d+(\.\d+)?)/g, '"$1":"~"')}`;
}

/**
 * Walk for `readers`. Returns { asked, faults, leaks, tells, slow, unopened }.
 * A leak: a fact of somebody behind the wall was in the answer.
 * A tell: no fact, but the answer differs from the one for nobody.
 */
async function read({ app, db, ledger, tokens, readers, env = "live", found }) {
  const headers = env === "sandbox" ? { "x-praxis-env": "sandbox" } : {};
  const jobs = [];
  for (const reader of readers) {
    const behind = reader.side === "a" ? "b" : "a";
    for (const f of found.plain) { const at = f.a || f.b; if (at.url) jobs.push({ reader, route: f.route, url: at.url, kind: "plain" }); }
    for (const f of found.withIds) {
      for (const kind of ["a", "b", "m"]) {
        if (!opened(f[kind])) continue;
        const nobody = missingOf(f.route, f[kind]);
        const last = [...f[kind].chosen].reverse().find((c) => c.table);
        jobs.push({
          reader, route: f.route, url: f[kind].url, kind: kind === "m" ? "shared" : kind === behind ? "other" : "own",
          nobody: kind === behind && nobody && f[kind].chosen.some((c) => aboutSomebody(c.table)) && !aboutCeo(f[kind]) ? nobody : null, ids: last ? [last.value] : [],
        });
      }
    }
  }
  const look = Object.fromEntries(readers.map((p) => [p.key, new Lookout(p, ledger)]));
  const out = { asked: 0, answered: {}, faults: [], leaks: [], tells: [], ids: [], slow: [], unread: [] };
  await each(jobs, async (j) => {
    const outside = NOT_A_COLLEAGUE.find((x) => x.path.test(j.route.path));
    const res = await app.ask({ host: db.host, path: j.url, token: tokens[j.reader.key], headers });
    out.asked += 1;
    out.answered[res.status] = (out.answered[res.status] || 0) + 1;
    const at = { route: j.route.path, reader: j.reader.key, record: j.kind, status: res.status, env };
    if (res.status === 0 || res.status >= 500 || res.status === 429) out.faults.push({ ...at, said: res.body.toString().slice(0, 160) });
    if (res.ms > SLOW_MS) out.slow.push({ ...at, ms: res.ms });
    const { text, unread } = await textOf(res);
    if (unread) out.unread.push({ ...at, unread });
    if (outside) return;
    for (const f of look[j.reader.key].findings(text, typedIn(j.url))) (f.kind === "id only" ? out.ids : out.leaks).push({ ...at, ...f });
    if (j.nobody) {
      const none = await app.ask({ host: db.host, path: j.nobody, token: tokens[j.reader.key], headers });
      out.asked += 1;
      const { MISSING } = require("./resolve");
      if (still(res, j.ids) !== still(none, [MISSING, "987654321"])) out.tells.push({ ...at, nobody: none.status, near: still(res, j.ids).slice(0, 140) });
    }
  });
  return out;
}

/** Every id of an invented row, for `still`. */
function knownIds(ledger) {
  const out = new Set(ledger.ids.keys());
  for (const side of Object.values(ledger.rows)) for (const list of Object.values(side)) for (const id of list) out.add(id);
  return out;
}

/** A CEO is known to both sides, so their login is no secret. */
function aboutCeo(f) {
  const ceos = PEOPLE.filter((p) => p.is_ceo).flatMap((p) => [p.user_id, p.employee_id]);
  return f.chosen.some((c) => ceos.includes(c.value) || (c.row && Object.values(c.row).some((v) => ceos.includes(v))));
}

module.exports = { addresses, read, still, knownIds, opened, aboutSomebody, byKey };
