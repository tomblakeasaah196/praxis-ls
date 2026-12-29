/**
 * What the app sends without being asked: live updates (presence, typing,
 * calls, new mail), alerts, phone alerts and the emails of background jobs.
 *
 * Everybody listens on a real socket while one company works for real: every
 * form of the app is sent once (writes.js). Then every background job runs,
 * those the work queued and those the clock would start, through the same
 * runner as on the server. What each person received is then searched.
 */
"use strict";

const { PEOPLE, byKey } = require("./people");
const { Lookout } = require("./answers");
const { sent } = require("./app");
const { withAdmin } = require("./databases");
const { Writer } = require("./writes");
const { JOBS_NOT_RUN } = require("./exceptions");

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** The job runner's own processors, wrapped as production wraps them, without its queues. */
function processors() {
  const found = new Map();
  const where = require.resolve("bullmq");
  const real = require("bullmq");
  class Kept {
    constructor(name, fn) { found.set(name, fn); }
    on() { return this; }
    async close() {}
  }
  require.cache[where].exports = new Proxy(real, { get: (o, k) => (k === "Worker" ? Kept : o[k]) });
  require("../../src/jobs/workers").startWorkers();
  require.cache[where].exports = real;
  return found;
}

/**
 * One listening socket for a person; `heard` fills as events arrive.
 *
 * The browser's library is not a dependency of the server, so the few frames
 * needed are written here: 0 opened, 2/3 are you there, 40 join, 42 an event,
 * 43 the answer to one.
 */
async function listen(app, db, person, token) {
  const WebSocket = require("ws");
  const heard = [];
  const answers = new Map();
  let next = 0;
  const ws = new WebSocket(`ws://127.0.0.1:${app.port}/socket.io/?EIO=4&transport=websocket`);
  await new Promise((resolve, reject) => {
    const fail = (why) => reject(new Error(`wall check: ${person.key} could not listen to the live updates: ${why}`));
    const late = setTimeout(() => fail("no answer in 10 s"), 10000);
    ws.on("error", (e) => fail(e.message));
    ws.on("message", (raw) => {
      const m = raw.toString();
      if (m === "2") ws.send("3");
      else if (m[0] === "0") ws.send(`40${JSON.stringify({ token, host: db.host })}`);
      else if (m.startsWith("40")) { clearTimeout(late); resolve(); }
      else if (m.startsWith("44")) fail(m.slice(2));
      else if (/^4[25]/.test(m)) {
        const at = m.indexOf("[");
        const [event, ...args] = JSON.parse(m.slice(at));
        heard.push({ event, text: JSON.stringify(args), during: listen.during });
      } else if (m.startsWith("43")) {
        const at = m.indexOf("[");
        const id = Number(m.slice(2, at));
        if (answers.has(id)) answers.get(id)(JSON.parse(m.slice(at))[0]);
      }
    });
  });
  const socket = {
    emit: (event, ...args) => ws.send(`42${JSON.stringify([event, ...args])}`),
    ask: (event, ...args) => new Promise((r) => {
      next += 1;
      answers.set(next, r);
      ws.send(`42${next}${JSON.stringify([event, ...args])}`);
      setTimeout(() => r(null), 3000).unref();
    }),
    close: () => ws.close(),
  };
  return { person, socket, heard };
}

const groupsOf = (ledger, ...sides) => sides.flatMap((s) => ((ledger.sample[s] || {}).comms_group || []).map((g) => g.group_id));

/** What a job is told by whoever starts it, for those the clock does not start alone. */
function jobData(name, row, person) {
  const call = { callId: row("comms_call").call_id, side: "caller", partIndex: 0, language: "en", outcome: undefined, alert: 0 };
  const known = {
    "payslip-mail": { runId: row("payroll_run").payroll_run_id },
    "comms-call-ring-escalate": call, "call-transcribe-part": call, "call-finalise": call, "call-summary-regenerate": call,
    "regie-aging": { entityId: row("corporate_entity").entity_id },
    "mail-certified-copy": { copyId: row("email_certified_copy").email_certified_copy_id },
    "mail-ocr-extract": { attachmentId: row("email_attachment").email_attachment_id },
    "client-application-mail": { applicationId: row("client_application").client_application_id },
    "application-receipt": { applicantId: row("applicant").applicant_id },
    "vacancy-score-all": { runId: row("vacancy_score_run").vacancy_score_run_id, actorUserId: person.user_id },
    "portal-notify-deliver": { clientId: row("client").client_id, topic: "message", stage: "now" },
  };
  return known[name] || {};
}

/** `side` works, everybody listens. */
async function pushed({ app, db, ledger, found, tokens, side }) {
  const out = { leaks: [], heard: {}, mails: 0, toStrangers: 0, pushes: 0, alerts: 0, jobs: {}, jobFaults: [], wrote: {}, joins: [] };
  const everybody = PEOPLE.filter((p) => tokens[p.key]);
  const look = Object.fromEntries(everybody.map((p) => [p.key, new Lookout(p, ledger)]));
  const started = new Date();
  // An id in a live update says who is online or typing, so it counts here.
  const judge = (p, text, where) => { for (const f of look[p.key].findings(text)) if (f.kind !== "id only" || where.ids) out.leaks.push({ reader: p.key, ...where, ...f }); };

  listen.during = "signing in";
  const [first, second] = [everybody.filter((p) => p.side !== side), everybody.filter((p) => p.side === side)];
  const ears = [];
  for (const p of [...first, ...second]) ears.push(await listen(app, db, p, tokens[p.key]));
  await wait(400);

  listen.during = "typing";
  const all = groupsOf(ledger, "a", "b", "m");
  for (const e of ears) {
    for (const g of all) {
      const ok = await e.socket.ask("channel:join", g);
      if (ok && ok.ok) out.joins.push(`${e.person.key} ${g}`);
    }
  }
  for (const e of ears.filter((x) => x.person.side === side)) for (const g of all) e.socket.emit("channel:typing", g);
  await wait(300);

  const writer = new Writer({ app, db, ledger, found });
  const shared = /\/(smartcomm|workspace|mail|leave|notifications|operations|approvals|purchase-requests|payment-requests|q-tickets|my-notes)(\/|$)/;
  const strong = byKey[side === "a" ? "superA" : "superB"];
  const people = PEOPLE.filter((p) => p.side === side && tokens[p.key]);
  for (const route of writer.routes) {
    listen.during = `${route.method} ${route.path}`;
    const tries = [{ person: strong, on: side }];
    if (shared.test(route.path)) tries.push({ person: people[1 + (route.path.length % (people.length - 1))], on: side }, { person: strong, on: "m" });
    for (const t of tries) {
      const done = await writer.attempt(route, { side: t.on, token: tokens[t.person.key], person: t.person });
      out.wrote[done.status] = (out.wrote[done.status] || 0) + 1;
    }
  }
  listen.during = "after";
  await wait(500);

  const registry = require("../../src/services/tenant/registry.service");
  const tenantMeta = await registry.resolveBySlug(db.slug);
  const run = processors();
  const queue = [];
  const row = (table) => ((ledger.sample[side] || {})[table] || [{}])[0];
  for (const [name] of run) if (!/-scheduler$/.test(name)) queue.push({ queue: name, data: jobData(name, row, strong) });
  queue.unshift(...sent.jobs.take());
  const seen = new Set();
  for (let i = 0; i < queue.length && i < 1500; i += 1) {
    const j = queue[i];
    const skip = JOBS_NOT_RUN.find((x) => x.name.test(j.queue));
    if (skip) { out.jobs[j.queue] = "not run"; continue; }
    const key = `${j.queue} ${JSON.stringify({ ...j.data, tenantMeta: 0, __ctx: 0 })}`;
    if (seen.has(key) || !run.has(j.queue)) continue;
    seen.add(key);
    listen.during = `job ${j.queue}`;
    try {
      const result = run.get(j.queue)({ id: `wall-${i}`, name: j.name || j.queue, queueName: j.queue, attemptsMade: 0, opts: { attempts: 1 }, timestamp: Date.now(), data: { tenantMeta, env: "live", ...j.data }, updateProgress: async () => {}, log: async () => {} });
      const late = Symbol("late");
      const got = await Promise.race([result, wait(8000).then(() => late)]);
      out.jobs[j.queue] = got === late ? "still running after 8 s" : (out.jobs[j.queue] || "ran");
    } catch (err) {
      // Started by the clock with nothing to work on: no fault of the job.
      const idle = /needs|requires|unknown job/.test(err.message);
      if (!out.jobs[j.queue] || !idle) out.jobs[j.queue] = idle ? "had nothing to work on" : "failed";
      if (!idle) out.jobFaults.push({ job: j.queue, said: String(err.message).slice(0, 160) });
    }
    queue.push(...sent.jobs.take());
  }
  await wait(500);
  for (const e of ears) e.socket.close();

  for (const e of ears) {
    out.heard[e.person.key] = e.heard.length;
    for (const h of e.heard) judge(e.person, h.text, { by: "live update", what: h.event, during: h.during, ids: true });
  }
  const address = new Map(everybody.flatMap((p) => [[p.email, p], [p.personal_email, p]]));
  for (const m of sent.mail.take()) {
    out.mails += 1;
    const to = [m.to, m.cc, m.bcc].flat().filter(Boolean).flatMap((x) => String(x.address || x).toLowerCase().match(/[^\s<>,"]+@[^\s<>,"]+/g) || []);
    const known = to.filter((x) => address.has(x));
    if (!known.length) out.toStrangers += 1;
    const words = JSON.stringify({ ...m, attachments: (m.attachments || []).map((a) => [a.filename, Buffer.isBuffer(a.content) ? a.content.toString("utf8") : a.content]) });
    for (const x of known) judge(address.get(x), words, { by: "email", what: m.subject });
  }
  await withAdmin(db.dbName, async (c) => {
    const subs = new Map((await c.query("SELECT endpoint, user_id FROM live.push_subscription")).rows.map((r) => [r.endpoint, r.user_id]));
    const person = (id) => everybody.find((p) => p.user_id === id);
    for (const x of sent.push.take()) {
      out.pushes += 1;
      const p = person(subs.get(x.endpoint));
      if (p) judge(p, x.payload, { by: "phone alert", what: "push" });
    }
    const { rows } = await c.query("SELECT user_id, to_jsonb(n) AS row FROM live.notification n WHERE created_at >= $1", [started]);
    for (const r of rows) {
      out.alerts += 1;
      const p = person(r.user_id);
      if (p) judge(p, JSON.stringify(r.row), { by: "alert", what: r.row.event_type_key });
    }
  });
  return out;
}

module.exports = { pushed, processors, listen };
