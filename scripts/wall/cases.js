/**
 * The cases somebody thought of, each one made on purpose: a mailbox that
 * changed hands, a contract its own person signs, a note left on a candidate of
 * the other company, a work email used twice, a person who is only in TEST.
 *
 * Every case is prepared for both directions and carries words of its own.
 * Then all pages are read once, by both sides, and the words are looked for:
 * what must stay behind the wall, and what must still be there.
 */
"use strict";

const { PEOPLE, COMPANIES, byKey } = require("./people");
const { Lookout, textOf } = require("./answers");
const { sent } = require("./app");
const { withAdmin, ident } = require("./databases");
const { Writer } = require("./writes");
const { each } = require("./walk");
const { still, knownIds, opened, aboutSomebody } = require("./reading");
const { MISSING } = require("./resolve");
const { processors } = require("./pushed");
const { NOT_A_COLLEAGUE } = require("./exceptions");

/** Who plays which part on each side. */
const CAST = {
  a: { other: "b", hidden: "opsA", second: "hrA", boss: "ceoA", reader: "superA", worker: "opsA" },
  b: { other: "a", hidden: "hrB", second: "mailB", boss: "ceoB", reader: "superB", worker: "mailB" },
};
const insert = async (c, table, row, schema = "live") => {
  const keys = Object.keys(row);
  const { rows } = await c.query(`INSERT INTO ${schema}."${table}" (${keys.map(ident).join(", ")}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING *`, Object.values(row));
  return rows[0];
};

/* ------------------------------------------------------------------ mailboxes -- */

/**
 * Every kind of mailbox, with a rule for whether the other company may see it.
 * A box that carries a hidden person's own address is theirs, whoever joined.
 */
async function mailboxes({ c, side, marks, ask }) {
  const { other, hidden, second, boss, reader } = CAST[side];
  const id = (key) => byKey[key].user_id;
  const theirs = CAST[other];
  const made = {};
  const box = async (what, sees, { kind = "SHARED", owner = null, members = [], status = "CONNECTED", ownerSees = true, address = `${what.replace(/[^a-z]+/g, "-")}.${side}@wallcheck-box.test` }) => {
    await c.query("DELETE FROM live.email_connection WHERE lower(email_address) = lower($1)", [address]);
    const row = await insert(c, "email_connection", {
      email_address: address, provider: "imap_smtp", display_name: `Box ${what}`, kind, owner_user_id: owner && id(owner), status, visibility: kind === "PERSONAL" ? "PRIVATE" : "TEAM",
      archived_at: status === "ARCHIVED" ? new Date() : null,
    });
    for (const m of members) await insert(c, "email_connection_member", { email_connection_id: row.email_connection_id, user_id: id(m), member_role: "AGENT" });
    await insert(c, "mail_sla_policy", { name: `Answer times ${side} ${Object.keys(made).length}`, email_connection_id: row.email_connection_id, first_response_minutes: 60, resolution_minutes: 600, is_active: true });
    made[what] = row.email_connection_id;
    marks.push({ what: `mailbox: ${what}`, word: address, hidden: sees ? [] : [theirs.reader], seen: [...(ownerSees ? [reader] : []), ...(sees ? [theirs.reader] : [])] });
    return row.email_connection_id;
  };
  await box("held by nobody", true, {});
  await box("held by a hidden person alone", false, { owner: hidden });
  await box("worked in by hidden people only", false, { members: [hidden, second] });
  await box("held by a hidden person, a CEO works in it", true, { owner: hidden, members: [boss] });
  await box("worked in by both companies", true, { members: [hidden, theirs.worker] });
  await box("a CEO's own", false, { kind: "PERSONAL", owner: boss });
  await box("a hidden person's work address, shared, a CEO works in it", false, { address: byKey[second].email, members: [boss] });
  const handed = await box("handed over by a hidden person, a CEO works in it", false, { kind: "PERSONAL", owner: hidden });
  const both = await box("handed over by a hidden person, the other side works in it", true, { kind: "PERSONAL", owner: hidden });
  const steps = [];
  for (const x of [handed, both]) steps.push(["hands a mailbox over", () => ask(boss, "POST", `/mail/mailboxes/${x}/handover`, {})]);
  steps.push(["the other side joins it", () => ask(boss, "POST", `/mail/mailboxes/${both}/members`, { user_id: id(theirs.worker), member_role: "AGENT" })]);
  // Put away: offered on no page where a mailbox is chosen, to anybody.
  await box("archived", true, { status: "ARCHIVED", ownerSees: false });
  const away = marks[marks.length - 1];
  Object.assign(away, { seen: [], hidden: [reader, theirs.reader], only: /\/mail\/(send-points|sla-policies)$/ });
  return { steps, made };
}

/** An email to a mailbox both companies work in, answered by one of them and read by the other. */
async function sharedReply({ c, side, box, ask, work, look, out }) {
  const { worker, other } = CAST[side];
  const reader = CAST[other].worker;
  const thread = await insert(c, "email_thread", { email_connection_id: box, thread_key: `wall-${side}`, subject: `A question ${side}`, visibility: "TEAM", message_count: 1, first_message_at: new Date(), last_message_at: new Date() });
  const letter = await insert(c, "email_message", {
    email_connection_id: box, email_thread_id: thread.email_thread_id, direction: "IN", from_address: "buyer@client.test", from_name: "Buyer", to_address: ["desk@wallcheck-box.test"],
    subject: `A question ${side}`, body_text: "How much?", body_preview: "How much?", message_id_header: `<ask.${side}@client.test>`, received_at: new Date(Date.now() - 60000),
  });
  const open = async () => ask(reader, "GET", `/mail/threads/${thread.email_thread_id}`);
  const list = async () => ask(reader, "GET", `/mail/threads?connectionId=${box}`);
  if ((await open()).status !== 200) out.wrong.push({ route: "/api/tenant/mail/threads/:id", reader, kind: "cannot open an email of a mailbox they work in", near: (await open()).body.toString().slice(0, 160) });
  const said = await ask(worker, "POST", "/mail/send", { connectionId: box, email_thread_id: thread.email_thread_id, reply_to_message_id: letter.email_message_id, to: ["buyer@client.test"], subject: `Re: A question ${side}`, text: "One thousand." });
  if (said.status >= 300) out.wrong.push({ route: "/api/tenant/mail/send", reader: worker, kind: "cannot answer from a mailbox they work in", near: said.body.toString().slice(0, 200) });
  await c.query("UPDATE live.email_send_queue SET release_at = now() - interval '1 minute' WHERE status IN ('HELD', 'QUEUED')");
  await work("mail-send-flush", {});
  for (const [route, get] of [["/api/tenant/mail/threads/:id", open], ["/api/tenant/mail/threads", list]]) {
    const { text } = await textOf(await get());
    if (route.endsWith(":id") && !text.includes("One thousand.")) out.wrong.push({ route, reader, kind: "the answer of a colleague of the other company is not in the conversation", near: text.slice(-200) });
    for (const f of look[reader].findings(text)) if (f.kind !== "id only") out.leaks.push({ route, reader, ...f, near: `an answer from a shared mailbox: ${f.near}` });
  }
  const { rows } = await c.query("SELECT first_responded_at FROM live.email_thread WHERE email_thread_id = $1", [thread.email_thread_id]);
  if (!rows[0].first_responded_at) out.notes.push(`shared mailbox: the conversation answered by ${worker} has no time of first answer`);
}

/* ------------------------------------------------- papers, candidates, TEST -- */

/** A hidden person signs their own work contract; somebody of their company sent it. */
async function ownContract({ c, side, first }) {
  const p = byKey[CAST[side].hidden];
  const contract = first(side, "hr_contract") || first(side, "employment_contract");
  const request = await insert(c, "signature_request", {
    entity_ref: `hr_contract:${contract ? contract.hr_contract_id : MISSING}`, doc_type: "EMPLOYMENT_CONTRACT", content_hash: "a".repeat(64), allowed_presets: ["ELECTRONIC"], status: "SENT",
    created_by: byKey[CAST[side].reader].user_id, expires_at: new Date(Date.now() + 20 * 86400000), created_at: new Date(Date.now() - 9 * 86400000), message: `For ${p.full_name}`,
  });
  const party = await insert(c, "signature_party", {
    request_id: request.request_id, sequence_no: 1, party_kind: "COUNTERPARTY", source: "ON_FILE", source_ref: `employee:${p.employee_id}`, full_name: p.full_name, email: p.email, language: "en",
    allowed_presets: ["ELECTRONIC"], status: "SENT", sent_at: new Date(Date.now() - 8 * 86400000), sign_token_hmac: `wall-${side}-${"0".repeat(40)}`, sign_expires_at: new Date(Date.now() + 5 * 86400000),
  });
  return { request: request.request_id, party: party.party_id };
}

/** What a person of one company wrote about a candidate of the other. */
async function candidate({ c, side, found }) {
  const p = byKey[CAST[side].hidden];
  const { other } = CAST[side];
  const card = found.withIds.find((f) => f.route.path === "/api/tenant/candidates/:id");
  if (!card || !opened(card[other])) return null;
  const who = card[other].chosen[0].value;
  await c.query("DELETE FROM live.candidate_view_grant WHERE applicant_id = $1", [who]);
  await insert(c, "candidate_note", { applicant_id: who, body_html: "<p>Wall case</p>", body_text: "Wall case", author_user_id: p.user_id, author_name: p.full_name });
  await insert(c, "candidate_activity", { applicant_id: who, kind: "note", summary: "Wall case", actor_user_id: p.user_id, actor_name: p.full_name });
  const talk = await insert(c, "candidate_interview", {
    applicant_id: who, title: "Wall case", starts_at: new Date(Date.now() - 7200000), ends_at: new Date(Date.now() - 3600000), panel_user_ids: [p.user_id], panel_names: [p.full_name], created_by: p.user_id, created_by_name: p.full_name,
  });
  await insert(c, "candidate_interview_feedback", { candidate_interview_id: talk.candidate_interview_id, applicant_id: who, user_id: p.user_id, user_name: p.full_name, rating: 4, remarks_html: "<p>Good</p>", remarks_text: "Good" });
  return who;
}

/** A staff record that is only in TEST: their own company still finds it there. */
async function onlyInTest({ c, side, marks }) {
  const { other, reader } = CAST[side];
  const word = `Testonly${side}wallcase`;
  await insert(c, "employee", { entity_id: COMPANIES[side].entity_id, scope_id: COMPANIES[side].scope_id, full_name: `${word} Person`, department: "Operations", job_title: "Clerk", hired_on: "2025-01-06" }, "sandbox");
  marks.push({ what: "a staff record that is only in TEST", word, env: "sandbox", seen: [reader], hidden: [CAST[other].reader] });
}

/* -------------------------------------------------------------- used twice -- */

const TELLS = /already|exists?\b|taken|in use|duplicate|another (login|person|employee|user|staff)/i;

/** Using a hidden person's email, login name or staff number: no crash, and no word that somebody has it. */
async function usedTwice({ side, writer, tokens, look, out }) {
  const p = byKey[CAST[side].second];
  const { other } = CAST[side];
  const reader = byKey[CAST[other].reader];
  const route = (method, path) => writer.routes.find((r) => r.method === method && r.path === `/api/tenant${path}`);
  const person = { full_name: "Newly Invented", department: "Operations", job_title: "Clerk", hired_on: "2026-12-01", entity_id: COMPANIES[other].entity_id };
  const login = { full_name: "Newly Invented", email: `newly.${side}@wallcheck-new.test`, username: `newly.${side}`, password: "Wall-Check-An0ther!" };
  for (const [what, r, start] of [
    ["a staff number", route("POST", "/employees"), { ...person, staff_no: p.staff_no }],
    ["a work email, on a staff record", route("POST", "/employees"), { ...person, email: p.email }],
    ["a work email, on a login", route("POST", "/users"), { ...login, email: p.email }],
    ["a login name", route("POST", "/users"), { ...login, username: p.username }],
    ["a staff number, changed by hand", route("PATCH", "/employees/:id"), { staff_no: p.staff_no }],
    ["a work email, changed by hand", route("PATCH", "/employees/:id"), { email: p.email }],
  ]) {
    if (!r) { out.notes.push(`used twice: no address for ${what}`); continue; }
    const a = await writer.attempt(r, { side: other, token: tokens[reader.key], person: reader, start });
    out.asked += 1;
    const at = { route: r.path, reader: reader.key, near: `${what} of ${p.key}: ${a.status} ${a.said}` };
    if (!a.status || a.status >= 500) { out.wrong.push({ ...at, kind: `${what} of a hidden person: answered ${a.status}` }); continue; }
    if (a.status >= 400 && TELLS.test(a.said)) out.wrong.push({ ...at, kind: `${what} of a hidden person: the refusal says that somebody has it` });
    out.said.push(`${what}: ${a.status} ${a.status >= 400 ? (/"message":"([^"]*)"/.exec(a.said) || [0, a.said])[1] : "accepted"}`);
    for (const f of look[reader.key].findings(a.res.body.toString(), Object.values(start).join("\n"))) if (f.kind !== "id only") out.leaks.push({ route: r.path, reader: reader.key, ...f });
  }
}

/* ---------------------------------------------------------------- nobody -- */

/** Asked in the app's own database role: nobody named sees nobody, and writes about nobody. */
async function readAsNobody({ db, out }) {
  const { resolveBySlug, withTenantConnection } = require("../../src/services/tenant/registry.service");
  const meta = await resolveBySlug(db.slug);
  const as = (viewer, sql, args) => withTenantConnection(meta, "live", async (c) => {
    await c.query("SELECT set_config('praxis.viewer', $1, false)", [viewer]);
    try { return (await c.query(sql, args)).rows; } finally { await c.query("SELECT set_config('praxis.viewer', '', false)"); }
  });
  const count = "SELECT (SELECT count(*)::int FROM employee) AS staff, (SELECT count(*)::int FROM app_user) AS logins";
  const all = (await as("system", count))[0];
  if (all.staff < PEOPLE.length || all.logins < PEOPLE.filter((p) => p.role).length) out.wrong.push({ route: "the database", reader: "system", kind: "background work does not see everybody", near: JSON.stringify(all) });
  for (const [who, viewer] of [["nobody", ""], ["somebody unknown", MISSING], ["a word", "superA"]]) {
    const n = (await as(viewer, count))[0];
    if (n.staff || n.logins) out.wrong.push({ route: "the database", reader: who, kind: "a connection without a reader sees people", near: JSON.stringify(n) });
  }
  // A job that forgot to say it is the system must stop, not write half of its work in silence.
  try {
    await as("", "INSERT INTO notification (user_id, title) VALUES ($1, 'Wall case')", [byKey.opsA.user_id]);
    out.wrong.push({ route: "the database", reader: "nobody", kind: "a job that names no reader writes an alert as if nothing were wrong", near: "" });
  } catch (err) {
    if (!/row-level security/.test(err.message)) throw err;
  }
}

/* -------------------------------------------------------------- who opened it first -- */

/**
 * The same address, one after the other: the other company, its own, the other
 * company again. A copy kept for the first reader must never serve the second.
 */
async function inTurn({ app, db, ledger, found, tokens, look, out }) {
  const known = knownIds(ledger);
  const jobs = [];
  for (const f of found.withIds) {
    if (NOT_A_COLLEAGUE.some((x) => x.path.test(f.route.path))) continue;
    for (const side of ["a", "b"]) if (opened(f[side])) jobs.push({ f, at: f[side], side });
  }
  const ask = (path, key) => { out.asked += 1; return app.ask({ host: db.host, path, token: tokens[key] }); };
  await each(jobs, async ({ f, at, side }) => {
    const stranger = CAST[CAST[side].other].reader;
    const owner = tokens[at.who] ? at.who : CAST[side].boss;
    const before = await ask(at.url, stranger);
    const own = await ask(at.url, owner);
    if (own.status >= 400) out.lost.push({ route: f.route.path, reader: owner, status: own.status, near: own.body.toString().slice(0, 140) });
    const after = await ask(at.url, stranger);
    out.turns += 1;
    for (const x of look[stranger].findings((await textOf(after)).text, at.url)) if (x.kind !== "id only") out.leaks.push({ route: f.route.path, reader: stranger, ...x, near: `after ${owner} opened it: ${x.near}` });
    const private_ = at.chosen.some((c) => aboutSomebody(c.table));
    if (private_ && still(before, [], known) !== still(after, [], known)) {
      const again = await ask(at.url, stranger);
      if (still(after, [], known) === still(again, [], known)) out.wrong.push({ route: f.route.path, reader: stranger, kind: "answers something else once its own company opened it", near: `${still(before).slice(0, 120)}  <>  ${still(after).slice(0, 120)}` });
    }
  });
}

/* -------------------------------------------------------------------------- all of it -- */

async function run({ app, db, ledger, found, tokens }) {
  const out = { cases: 0, asked: 0, turns: 0, leaks: [], tells: [], wrong: [], lost: [], notes: [], said: [] };
  const marks = [];
  const readers = [byKey.superA, byKey.superB];
  const look = Object.fromEntries(PEOPLE.filter((p) => tokens[p.key] && !p.is_ceo).map((p) => [p.key, new Lookout(p, ledger)]));
  const ask = (key, method, path, body) => { out.asked += 1; return app.ask({ host: db.host, method, path: `/api/tenant${path}`, token: tokens[key], body }); };
  const first = (side, table) => ((ledger.sample[side] || {})[table] || [])[0];
  const writer = new Writer({ app, db, ledger, found });
  const { resolveBySlug } = require("../../src/services/tenant/registry.service");
  const tenantMeta = await resolveBySlug(db.slug);
  const jobs = processors();
  const work = async (queue, data) => {
    const job = { id: "wall-case", name: queue, queueName: queue, attemptsMade: 0, opts: { attempts: 1 }, timestamp: Date.now(), data: { tenantMeta, env: "live", ...data }, updateProgress: async () => {}, log: async () => {} };
    try { await jobs.get(queue)(job); } catch (err) { out.notes.push(`job ${queue} could not finish: ${err.message.slice(0, 160)}`); }
  };

  // In order, so what one of them stores is there for the next reader.
  await inTurn({ app, db, ledger, found, tokens, look, out });
  const byHand = [];
  await withAdmin(db.dbName, async (c) => {
    await c.query("SET search_path = live, public");
    for (const side of ["a", "b"]) {
      const { other } = CAST[side];
      const mail = await mailboxes({ c, side, marks, ask });
      for (const [what, step] of mail.steps) {
        const res = await step();
        if (res.status >= 300) out.wrong.push({ route: `/api/tenant/mail/mailboxes: ${what}`, reader: CAST[side].boss, kind: `could not be prepared (${res.status})`, near: res.body.toString().slice(0, 200) });
      }
      await sharedReply({ c, side, box: mail.made["worked in by both companies"], ask, work, look, out });
      const signing = await ownContract({ c, side, first });
      const who = await candidate({ c, side, found });
      await onlyInTest({ c, side, marks });
      const nobody = (path, id) => byHand.push({ reader: CAST[other].reader, url: path.replace(":x", id), nobody: path.replace(":x", MISSING), id });
      for (const path of ["/signature-requests/:x", "/signatures?request_id=:x"]) nobody(path, signing.request);
      nobody("/signature-requests/:x", signing.party);
      for (const [what, box] of Object.entries(mail.made)) if (/alone|only|own|work address|a CEO works in it$/.test(what) && !what.startsWith("held by a hidden person, a CEO")) for (const path of ["/mail/mailboxes/:x/members", "/mail/mailboxes/:x/allowance", "/mail/threads?connectionId=:x"]) nobody(path, box);
      if (who) {
        for (const f of found.withIds.filter((x) => /\/candidates\/:id/.test(x.route.path) && opened(x[other]))) {
          const url = f[other].url.replace(f[other].chosen[0].value, who).replace("/api/tenant", "");
          byHand.push({ reader: CAST[other].reader, url });
        }
      } else out.notes.push(`no candidate of company ${other.toUpperCase()} to write about`);
      out.cases += 14;
    }
  });
  await usedTwice({ side: "a", writer, tokens, look, out });
  await usedTwice({ side: "b", writer, tokens, look, out });
  await readAsNobody({ db, out });

  await each(byHand, async (h) => {
    const res = await ask(h.reader, "GET", h.url);
    const at = { route: `/api/tenant${h.url.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ":id")}`, reader: h.reader };
    for (const f of look[h.reader].findings((await textOf(res)).text, h.url)) if (f.kind !== "id only") out.leaks.push({ ...at, ...f });
    if (!h.nobody) return;
    const none = await ask(h.reader, "GET", h.nobody);
    if (still(res, [h.id]) !== still(none, [MISSING])) out.tells.push({ ...at, was: still(res, [h.id]).slice(0, 160), is: still(none, [MISSING]).slice(0, 160) });
  });

  // The reminder about the contract: who is written to, and what the others are told.
  sent.mail.take();
  await work("signature-reminder", {});
  const letters = sent.mail.take();
  for (const p of PEOPLE.filter((x) => look[x.key])) {
    for (const m of letters.filter((x) => JSON.stringify([x.to, x.cc, x.bcc]).toLowerCase().includes(p.email))) for (const f of look[p.key].findings(JSON.stringify({ ...m, attachments: 0 }))) if (f.kind !== "id only") out.leaks.push({ route: `email: ${m.subject}`, reader: p.key, ...f });
  }
  for (const side of ["a", "b"]) if (!letters.some((m) => JSON.stringify(m.to).toLowerCase().includes(byKey[CAST[side].hidden].email))) out.notes.push(`no reminder went to ${CAST[side].hidden} for their own contract`);

  // Every page once, for every word above.
  const met = new Map();
  const pages = found.plain.filter((f) => opened(f.a) && !NOT_A_COLLEAGUE.some((x) => x.path.test(f.route.path)));
  const walk = readers.flatMap((r) => ["live", "sandbox"].flatMap((env) => pages.filter((f) => env === "live" || /employee|org|staff|user|people|search/.test(f.route.path)).map((f) => ({ r, env, f }))));
  await each(walk, async ({ r, env, f }) => {
    out.asked += 1;
    const res = await app.ask({ host: db.host, path: f.a.url, token: tokens[r.key], headers: env === "sandbox" ? { "x-praxis-env": "sandbox" } : {} });
    const { text } = await textOf(res);
    const low = text.toLowerCase();
    marks.forEach((m, i) => {
      if ((m.env || "live") !== env || (m.only && !m.only.test(f.route.path)) || !low.includes(m.word.toLowerCase())) return;
      const key = `${i} ${r.key}`;
      met.set(key, [...(met.get(key) || []), f.route.path]);
    });
    for (const x of look[r.key].findings(text, f.a.url)) if (x.kind !== "id only") out.leaks.push({ route: f.route.path, reader: r.key, ...x });
  });
  marks.forEach((m, i) => {
    for (const k of m.hidden) for (const page of met.get(`${i} ${k}`) || []) out.wrong.push({ route: page, reader: k, kind: m.only ? `${m.what}: offered` : `${m.what}: shown to the other company`, near: m.word });
    for (const k of m.seen) if (!met.has(`${i} ${k}`)) out.wrong.push({ route: "every page", reader: k, kind: `${m.what}: not found where it should be`, near: m.word });
  });
  for (const x of out.lost) out.notes.push(`its own company got ${x.status} from ${x.route} (${x.reader}): ${x.near}`);
  return out;
}

module.exports = { run, TELLS };
