/**
 * The other half of the wall: what it must NOT change.
 *
 *   for a CEO           nothing at all, on or off
 *   for everybody else  no business record goes missing from a list or a page
 *                       because somebody behind the wall wrote it, and every
 *                       form they could send they can still send
 */
"use strict";

const { PEOPLE, COMPANIES, byKey } = require("./people");
const { formWithPeople } = require("./breakin");
const { isAboutPeople } = require("./fill");
const { compare } = require("./compare");
const { opened } = require("./reading");
const { textOf } = require("./answers");
const { Writer } = require("./writes");
const { each } = require("./walk");
const { OF_A_PERSON, OF_A_MAILBOX } = require("./exceptions");

/** `off` and `on` are two copies of one world. */
async function forCeos({ app, off, on, tokensOff, tokensOn, found, ledger, only }) {
  const readers = PEOPLE.filter((p) => p.is_ceo && (!only || p.key === only));
  return compare({ app, left: off, right: on, tokensLeft: tokensOff, tokensRight: tokensOn, readers, found, ledger });
}

/** The business records an answer LISTS: an object that opens with its own key. One only mentioned inside a person's row goes with that row. */
function recordsIn(text, tableOf, keys) {
  const out = new Set();
  for (const m of text.matchAll(/\{"([a-z_]+)":"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"/g)) {
    const known = tableOf.get(m[2]);
    if (known && keys.get(known.table) === m[1]) out.add(m[2]);
  }
  return out;
}

/** Tables whose rows are no person and nothing said by one. */
function businessRows(ledger, about) {
  const out = new Map();
  for (const [side, tables] of Object.entries(ledger.rows)) {
    for (const [table, ids] of Object.entries(tables)) if (!about(table)) for (const id of ids) out.set(String(id), { side, table });
  }
  return out;
}

async function recordsKept({ app, off, on, tokensOff, tokensOn, readers, found, ledger, walled }) {
  // A row the wall covers may go. Every other row a reader had must stay.
  const rows = businessRows(ledger, (t) => isAboutPeople(t) || walled.has(t));
  const keys = new Map([...ledger.tables.values()].map((t) => [t.name, t.pk[0]]));
  const out = { asked: 0, records: 0, lost: [], refused: [] };
  const jobs = readers.flatMap((reader) => [
    ...found.plain.map((f) => ({ reader, route: f.route, at: f.a || f.b })),
    ...found.withIds.flatMap((f) => ["a", "b", "m"].filter((s) => opened(f[s])).map((s) => ({ reader, route: f.route, at: f[s], side: s }))),
  ]).filter((j) => j.at.url);
  await each(jobs, async (j) => {
    const go = async ([db, t]) => {
      const res = await app.ask({ host: db.host, path: j.at.url, token: t[j.reader.key] });
      return res.status === 409 ? app.ask({ host: db.host, path: j.at.url, token: t[j.reader.key] }) : res;
    };
    const [x, y] = await Promise.all([[off, tokensOff], [on, tokensOn]].map(go));
    out.asked += 2;
    if (x.status >= 400) return;
    const at = { route: j.route.path, reader: j.reader.key, record: j.side || "list" };
    const target = [...(j.at.chosen || [])].reverse().find((c) => c.table);
    const theirs = (side) => side !== j.reader.side; // or neither's: such a mailbox may be a person's of the other company
    if (y.status >= 400) {
      if (j.side && theirs(j.side) && OF_A_MAILBOX.pages.test(j.route.path)) return;
      if (!OF_A_PERSON.some((o) => o.path.test(j.route.path)) && (!target || !(isAboutPeople(target.table) || walled.has(target.table)))) out.refused.push({ ...at, was: x.status, is: y.status, said: `${j.side ? `a record of ${{ a: "A", b: "B", m: "both" }[j.side]}: ` : ""}${y.body.toString().slice(0, 160)}` });
      return;
    }
    const [p, q] = [recordsIn((await textOf(x)).text, rows, keys), recordsIn((await textOf(y)).text, rows, keys)];
    out.records += p.size;
    const gone = [...p].filter((id) => !q.has(id) && !(theirs(rows.get(id).side) && OF_A_MAILBOX.tables.includes(rows.get(id).table)));
    if (gone.length) out.lost.push({ ...at, of: p.size, gone: gone.length, tables: [...new Set(gone.map((id) => `${rows.get(id).table} (${rows.get(id).side})`))] });
  });
  return out;
}

/** Forms that take a person or a company and do not ask for it: these are sent once more with it filled in. */
const ABOUT_ONE = /^\/api\/tenant\/(employees|contracts|attendance|appraisals)$/;

/** The same forms, sent with the wall off and with it on, by the same person on their own company's records. */
async function formsStillWork({ app, off, on, tokensOff, tokensOn, found, ledger, who, half }) {
  const person = byKey[who];
  const mate = PEOPLE.find((p) => p.side === person.side && p.user_id && !p.is_ceo && p !== person);
  const run = async (db, tokens) => {
    const writer = new Writer({ app, db, ledger, found });
    const out = new Map();
    for (const [i, route] of writer.routes.entries()) {
      if (half !== undefined && i % 2 !== half) continue;
      const r = await writer.attempt(route, { side: person.side, token: tokens[who], person });
      out.set(`${route.method} ${route.path}`, { status: r.status, said: r.said || r.why });
      if (route.method === "POST" && ABOUT_ONE.test(route.path)) {
        const start = { employee_id: mate.employee_id, entity_id: COMPANIES[person.side].entity_id };
        const s = await writer.attempt(route, { side: person.side, token: tokens[who], person, start });
        out.set(`${route.method} ${route.path} (for a colleague)`, { status: s.status, said: s.said || s.why });
      }
      // And with colleagues of their own named in it, in every field that takes one.
      if (route.method === "DELETE" || ABOUT_ONE.test(route.path) || !(r.status >= 200 && r.status < 300)) continue;
      let turn = i * 100; // a code of its own each time: a second one of the same is refused, rightly
      const send = (body) => writer.attempt(route, { side: person.side, token: tokens[who], person, lesson: { ...body, entity_id: COMPANIES[person.side].entity_id, ...(body.code ? { code: `${String(body.code).slice(0, 2)}${turn += 1}N` } : {}) } });
      const named = await formWithPeople(send, r.body || {}, mate.employee_id, mate.user_id);
      if (named) out.set(`${route.method} ${route.path} (naming a colleague)`, { status: named.r.status, said: named.r.said });
    }
    return out;
  };
  const [x, y] = await Promise.all([run(off, tokensOff), run(on, tokensOn)]);
  const good = (s) => s >= 200 && s < 300;
  const out = { sent: x.size, accepted: [...x.values()].filter((v) => good(v.status)).length, stopped: [], opened: [], failing: [] };
  for (const [route, was] of x) {
    const is = y.get(route) || { status: 0, said: "refused before this could be tried" };
    if (good(was.status) && !good(is.status)) out.stopped.push({ route, reader: who, was: was.status, is: is.status, said: is.said });
    else if (!good(was.status) && good(is.status)) out.opened.push({ route, reader: who, was: was.status, is: is.status, said: was.said });
    else if (is.status >= 500 && was.status < 500) out.failing.push({ route, reader: who, was: was.status, is: is.status, said: is.said });
  }
  return out;
}

module.exports = { forCeos, recordsKept, formsStillWork };
