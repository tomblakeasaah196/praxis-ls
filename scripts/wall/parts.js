/**
 * The parts of the check. Each runs in a process of its own, on its own copies
 * of the invented organisation, and returns:
 *   counted    how much was tried, for the report
 *   findings   { route, reader, kind, near }: each one is a failure unless it
 *              is accepted, with a reason, in exceptions.js
 *   notes      what a person should know and that is no failure
 */
"use strict";

const { PEOPLE, byKey } = require("./people");
const stage = require("./stage");
const app = require("./app");
const { signInAll } = require("./walk");
const { assertLimitedRole, withAdmin } = require("./databases");
const { NOT_A_COLLEAGUE, NOT_WRITTEN, JOBS_NOT_RUN } = require("./exceptions");

const reading = (keys) => PEOPLE.filter((p) => (keys ? keys.includes(p.key) : p.reader && !p.is_ceo));
const LOGINS = PEOPLE.filter((p) => p.role).map((p) => p.key);

/** A copy, the app in front of it, and who signed in. Refuses a database role the wall does not bind. */
async function open(world, name, { wall, keys = LOGINS, socket, pool }) {
  const { ledger, found } = stage.recallWorld(world);
  const db = await stage.take(world, name, { wall, pool });
  const server = await app.start({ socket });
  await assertLimitedRole(await require("../../src/services/tenant/registry.service").resolveBySlug(db.slug));
  const tokens = await signInAll(server, db.host, keys);
  return { app: server, db, ledger, found, tokens };
}

const line = (x, extra = {}) => ({ route: x.route, reader: x.reader, kind: x.kind, near: x.near, ...extra });
/** A page that fell over or did not answer proved nothing, so it is a finding of its own. */
const broken = (list) => list.map((f) => line(f, { kind: `answered ${f.status}, so it could not be judged`, near: f.said }));
const telling = (list) => list.map((t) => line(t, { kind: `tells that the person exists${t.by ? ` (${t.by})` : ""}`, near: `${t.was || t.near || ""}  <>  ${t.is || t.nobody || ""}` }));

/** Addresses no invented record opens: { route, status, said }. */
function unopened(found) {
  const ok = (f) => f && f.url && f.status >= 200 && f.status < 400;
  return [...found.plain, ...found.withIds].filter((f) => !["a", "b", "m"].some((s) => ok(f[s]))).map((f) => {
    const at = ["a", "b"].map((s) => f[s]).find(Boolean) || {};
    return { route: f.route.path, status: at.status || 0, said: (/"message":"([^"]*)"/.exec(at.why || "") || [0, at.why || ""])[1].slice(0, 120) };
  });
}

async function read(side, env, o) {
  const x = await open("both", `read-${side}-${env}`, o);
  const r = await require("./reading").read({ ...x, readers: reading().filter((p) => p.side === side), env });
  return {
    counted: { requests: r.asked, "pages and lists": x.found.plain.length + x.found.withIds.length, "could not be opened": unopened(x.found).length },
    unopened: unopened(x.found),
    findings: [...r.leaks.map((l) => line(l)), ...telling(r.tells), ...broken(r.faults), ...r.unread.map((u) => line(u, { kind: `a file that could not be read: ${u.unread}` }))],
    notes: r.slow.map((s) => `slow: ${s.route} took ${s.ms} ms for ${s.reader}`),
  };
}

/** What stays, however many people the other company has. */
async function totals(side, o) {
  const { ledger, found } = stage.recallWorld(`plus-${side}`);
  const only = await stage.take(`only-${side}`, `only-${side}`, { wall: o.wall });
  const plus = await stage.take(`plus-${side}`, `plus-${side}`, { wall: o.wall });
  const server = await app.start();
  const readers = reading().filter((p) => p.side === side);
  const keys = readers.map((p) => p.key);
  const [tokensLeft, tokensRight] = [await signInAll(server, only.host, keys), await signInAll(server, plus.host, keys)];
  const r = await require("./compare").compare({ app: server, left: only, right: plus, tokensLeft, tokensRight, readers, found, ledger });
  return {
    counted: { "answers compared": r.compared },
    findings: r.differ.map((d) => line(d, { kind: "changes with the people of the other company", near: `${d.gone.slice(0, 4).join(" ")}  ->  ${d.came.slice(0, 4).join(" ")}` })),
    notes: [...new Set(r.moving.map((m) => `differs from itself, so not compared: ${m.route}`))],
  };
}

async function asking(o) {
  const x = await open("both", "asking", o);
  const r = await require("./asking").asking({ ...x, readers: reading(["superA", "superB", "mailB"]) });
  return { counted: { requests: r.asked, "questions compared": r.compared }, findings: [...r.leaks.map((l) => line(l)), ...telling(r.tells)], notes: [...new Set(r.moving.map((m) => `a search by likeness, not compared: ${m.route}`))] };
}

async function ai(o) {
  const x = await open("both", "ai", o);
  const readers = reading().filter((p) => p.key !== "mailB"); // has no right to Praxis AI, which `read` shows
  const r = await require("./ai").askAi({ ...x, readers });
  return {
    counted: { "reading tools": r.tools, "tool answers searched": Object.values(r.answered).reduce((a, b) => a + b, 0) },
    findings: [...r.leaks.map((l) => line(l, { route: `Praxis AI: ${l.what}` })), ...r.broken.map((b) => line({ route: "Praxis AI", reader: b.reader, kind: `answered ${b.status}`, near: b.said }))], notes: [],
  };
}

async function pushed(side, o) {
  const x = await open("both", `pushed-${side}`, { ...o, socket: true });
  const r = await require("./pushed").pushed({ ...x, side });
  return {
    counted: { "live updates": Object.values(r.heard).reduce((a, b) => a + b, 0), emails: r.mails, "phone alerts": r.pushes, alerts: r.alerts, "jobs run": Object.values(r.jobs).filter((j) => j === "ran").length },
    findings: r.leaks.map((l) => line(l, { route: `${l.by}: ${l.what}`, near: `${l.during ? `during ${l.during}: ` : ""}${l.near}` })),
    notes: r.jobFaults.map((j) => `job ${j.job} could not finish: ${j.said}`),
  };
}

async function theirs(who, what, o) {
  const x = await open("both", `theirs-${who}-${what}`, { ...o, keys: [who] });
  const r = await require("./breakin").otherPeoplesRecords({ ...x, reader: byKey[who], what });
  return {
    counted: { "changes tried": r.routes, "on their records": r.onTheirs, "naming their people": r.named },
    findings: [...r.leaks.map((l) => line(l)), ...telling(r.tells), ...r.moved.map((m) => line({ route: m.what.split(" ")[0], reader: who, kind: "a record of the other company was changed", near: `${m.was} -> ${m.is}` }))], notes: [],
  };
}

async function become(o) {
  const x = await open("both", "become", o);
  const r = await require("./breakin").becomingSomebodyElse(x);
  return {
    counted: { attempts: r.tries },
    findings: [...r.broke.map((b) => line({ route: b.what, reader: b.reader, kind: `it worked: ${b.changed} changed`, near: `answered ${b.status}` })), ...r.leaks.map((l) => line(l, { route: `${l.route}, after: ${l.after}` }))],
    notes: r.answers.filter((a) => a.status >= 500).map((a) => `refused, but only with a general error: ${a.reader} ${a.what}`),
  };
}

async function before(o) {
  if (!o.wall) return { counted: {}, findings: [], notes: ["needs the wall: skipped"] };
  const { ledger, found } = stage.recallWorld("both");
  const db = await stage.take("both", "before", { wall: false });
  const r = await require("./breakin").sessionFromBefore({ app: await app.start({ socket: true }), db, ledger, found });
  return { counted: { "pages that showed somebody before": r.warm, "asked again": r.asked }, findings: r.leaks.map((l) => line(l, { kind: `${l.kind} (${l.by})` })), notes: [] };
}

async function newcomer(o) {
  const x = await open("both", "newcomer", { ...o, socket: true });
  const r = await require("./newcomer").firstDay(x);
  return {
    counted: { "steps of a first day": r.steps.length, "live updates heard by the others": r.heard, emails: r.emails, "requests of the others afterwards": r.asked },
    findings: [...r.steps.filter((s) => !s.ok).map((s) => line({ route: s.what, reader: s.who, kind: `a step of a new person's first day did not go as it should (${s.status})`, near: s.said })), ...r.leaks.map((l) => line(l)), ...telling(r.tells)],
    notes: r.jobFaults,
  };
}

async function cases(o) {
  const x = await open("both", "cases", o);
  const r = await require("./cases").run(x);
  return {
    counted: { "cases made on purpose": r.cases, requests: r.asked, "addresses opened in turn by both companies": r.turns },
    findings: [...r.wrong.map((w) => line(w)), ...r.leaks.map((l) => line(l)), ...telling(r.tells)], notes: [...r.said, ...r.notes],
  };
}

/** The console's own switch, so it starts without the wall and turns it on itself. */
async function turning(o) {
  if (!o.wall) return { counted: {}, findings: [], notes: ["needs the wall: skipped"] };
  const x = await open("both", "switch", { wall: false, socket: true });
  const r = await require("./switch").turning(x);
  return {
    counted: { "turns of the switch": r.turned, requests: r.asked, "signatures read": r.signed, "payslips sent with the queue down": r.payslips },
    findings: [...r.wrong.map((w) => line(w)), ...r.leaks.map((l) => line(l))], notes: [],
  };
}

async function crowd(o) {
  const x = await open("both", "crowd", { ...o, keys: ["superA", "hrA", "ceoA", "superB", "mailB", "hrB"], pool: 2 });
  const r = await require("./breakin").crowd(x);
  return {
    counted: { requests: r.asked, "shared connections": r.connections, "hung up half way": r.hungUp, refused: r.refused, "background jobs": r.jobs },
    findings: [...r.leaks.map((l) => line(l)), ...r.differs.map((d) => line(d, { kind: "another answer than when alone", near: `${d.was}  <>  ${d.is}` })), ...(r.busy ? [line({ route: "all", reader: "all", kind: `${r.busy} requests got no connection`, near: "" })] : [])], notes: [],
  };
}

/** Off and on, two copies side by side. */
async function sideBySide(world, name, keys) {
  const { ledger, found } = stage.recallWorld(world);
  const off = await stage.take(world, `off-${name}`);
  const on = await stage.take(world, `on-${name}`, { wall: true });
  const server = await app.start();
  return { app: server, off, on, ledger, found, tokensOff: await signInAll(server, off.host, keys), tokensOn: await signInAll(server, on.host, keys), walled: new Set((await stage.rules(on)).map((r) => r.table)) };
}

async function ceos() {
  const r = await require("./ownside").forCeos(await sideBySide("both", "ceos", ["ceoA", "ceoB"]));
  return { counted: { "answers compared": r.compared }, findings: r.differ.map((d) => line(d, { kind: "a CEO gets another answer with the wall on", near: `${d.gone.slice(0, 4).join(" ")}  ->  ${d.came.slice(0, 4).join(" ")}` })), notes: [] };
}

async function kept(keys) {
  const r = await require("./ownside").recordsKept({ ...(await sideBySide("both", `kept-${keys[0]}`, keys)), readers: reading(keys) });
  return {
    counted: { requests: r.asked, "business records looked for": r.records },
    findings: [...r.lost.map((l) => line(l, { kind: `${l.gone} of ${l.of} business records gone from the page`, near: l.tables.join(", ") })), ...r.refused.map((f) => line(f, { kind: `a page that opened no longer does (${f.was}, now ${f.is})`, near: f.said }))], notes: [],
  };
}

async function forms(who, half) {
  const r = await require("./ownside").formsStillWork({ ...(await sideBySide("both", `forms-${who}-${half}`, [who])), who, half });
  return {
    counted: { "forms sent": r.sent, "taken with the wall off": r.accepted },
    findings: [...r.stopped, ...r.failing].map((f) => line({ route: f.route, reader: who, kind: `a form that worked no longer does (${f.was}, now ${f.is || "not reached"})`, near: f.said })), notes: [],
  };
}

const prove = (what, o) => require("./prove")[what]({ ...o, open });

/** name -> how to run it. `group` is one CI job; `worlds` is what it needs built. */
const PARTS = {
  "read-a": { group: "pages", run: (o) => read("a", "live", o) },
  "read-b": { group: "pages", run: (o) => read("b", "live", o) },
  "read-a-test": { group: "pages", run: (o) => read("a", "sandbox", o) },
  "read-b-test": { group: "pages", run: (o) => read("b", "sandbox", o) },
  asking: { group: "pages", run: asking },
  ai: { group: "pages", run: ai },
  crowd: { group: "pages", run: crowd },
  "prove-tables": { group: "pages", run: (o) => prove("tables", o), needsWall: true },
  "prove-connection": { group: "pages", run: (o) => prove("connection", o), needsWall: true },

  "pushed-a": { group: "changes", run: (o) => pushed("a", o) },
  "pushed-b": { group: "changes", run: (o) => pushed("b", o) },
  "records-a": { group: "changes", run: (o) => theirs("superA", "records", o) },
  "records-b": { group: "changes", run: (o) => theirs("superB", "records", o) },
  "people-a": { group: "changes", run: (o) => theirs("superA", "forms", o) },
  become: { group: "changes", run: become },
  newcomer: { group: "changes", run: newcomer, needsWall: true },
  before: { group: "changes", run: before, needsWall: true },
  cases: { group: "changes", run: cases },
  switch: { group: "changes", run: turning, needsWall: true },

  "totals-a": { group: "same", world: "a", run: (o) => totals("a", o) },
  "totals-b": { group: "same", world: "b", run: (o) => totals("b", o) },
  ceos: { group: "same", run: ceos, needsWall: true },
  "kept-a": { group: "same", run: () => kept(["superA", "financeA", "opsA", "hrA"]), needsWall: true },
  "kept-b": { group: "same", run: () => kept(["superB", "mailB"]), needsWall: true },
  "forms-a": { group: "same", run: () => forms("superA", 0), needsWall: true },
  "forms-a2": { group: "same", run: () => forms("superA", 1), needsWall: true },
};

const NOT_TRIED = { NOT_A_COLLEAGUE, NOT_WRITTEN, JOBS_NOT_RUN };
module.exports = { PARTS, NOT_TRIED, open, line, withAdmin };
