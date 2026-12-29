/**
 * A new person's first day in company B, wall on, from beginning to end: the
 * CEO makes the staff record and the login, they sign in, connect a mailbox,
 * join the shared one, send, reply, receive, chat and call with both CEOs.
 *
 * Three things are asked: every step works for them, the other company hears
 * nothing while it happens, and nothing about them is found there afterwards.
 */
"use strict";

const { PEOPLE, COMPANIES, byKey, person: invent } = require("./people");
const { Lookout, textOf } = require("./answers");
const { sent } = require("./app");
const { withAdmin } = require("./databases");
const { Writer } = require("./writes");
const { signIn } = require("./walk");
const { listen, processors } = require("./pushed");
const { PASSWORD } = require("./world");

const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const uuid = /^[0-9a-f-]{36}$/;

/** Somebody nobody knows yet: their words are nowhere in the filled database. */
function newcomer() {
  const p = invent({ key: "newB", side: "b", role: "WALL_MAIL_CHAT", department: "Operations" }, PEOPLE.length);
  PEOPLE.push(p);
  byKey[p.key] = p;
  return p;
}

async function firstDay({ app, db, ledger, found, tokens }) {
  const out = { steps: [], leaks: [], tells: [], jobFaults: [], asked: 0, heard: 0, emails: 0 };
  const n = newcomer();
  const others = PEOPLE.filter((p) => p.side === "a" && tokens[p.key] && !p.is_ceo);
  const look = Object.fromEntries(others.map((p) => [p.key, new Lookout(p, ledger)]));
  const ears = [];
  for (const p of others) ears.push(await listen(app, db, p, tokens[p.key]));
  const ceos = { ceoA: await listen(app, db, byKey.ceoA, tokens.ceoA), ceoB: await listen(app, db, byKey.ceoB, tokens.ceoB) };

  const writer = new Writer({ app, db, ledger, found });
  /** One step: refused is a finding, unless `may` names the refusal that is right. */
  const step = async (what, who, method, path, body, may) => {
    listen.during = what;
    const res = await app.ask({ host: db.host, method, path: `/api/tenant${path}`, token: tokens[who], body });
    let data = null;
    let error = null;
    try { ({ data, error } = JSON.parse(res.body)); } catch { /* @silent:parse a file or nothing */ }
    const ok = res.status >= 200 && res.status < 300;
    out.steps.push({ what, who, status: res.status, ok: ok || Boolean(may && error && may.includes(error.code)), said: ok ? "" : res.body.toString().slice(0, 200) });
    return { ok, data, res };
  };
  const learned = async (what, who, method, path, start) => {
    listen.during = what;
    const route = writer.routes.find((r) => r.method === method && r.path === `/api/tenant${path}`);
    const a = await writer.attempt(route, { side: "b", token: tokens[who], person: n, start });
    const ok = a.status >= 200 && a.status < 300;
    out.steps.push({ what, who, status: a.status, ok, said: ok ? "" : a.said });
    return ok ? JSON.parse(a.res.body).data : null;
  };

  // The CEO of the other company does it: the harder of the two, they must choose the company.
  const staff = await learned("the staff record is made", "ceoA", "POST", "/employees", {
    full_name: n.full_name, entity_id: COMPANIES.b.entity_id, email: n.email, department: n.department, job_title: "Clerk",
    phone_mobile: n.phone_mobile, phone_desk: n.phone_desk, cnps_number: n.cnps_number, niu: n.niu, base_salary: n.base_salary, hired_on: new Date(Date.now() - 86400000).toISOString().slice(0, 10),
  });
  if (!staff) return out;
  n.employee_id = staff.employee_id;
  const role = await withAdmin(db.dbName, async (c) => {
    // Nobody is on the phone when the day begins.
    await c.query("UPDATE live.comms_call SET status = 'ENDED' WHERE status IN ('RINGING', 'IN_CALL')");
    return (await c.query("SELECT role_id FROM live.role WHERE code = 'WALL_MAIL_CHAT'")).rows[0].role_id;
  });
  const login = await learned("the login is made", "ceoA", "POST", "/users", {
    full_name: n.full_name, email: n.email, username: n.username, employee_id: n.employee_id, password: PASSWORD, role_ids: [role],
  });
  if (!login) return out;
  n.user_id = login.user_id;
  for (const id of [n.employee_id, n.user_id]) ledger.ids.set(id, { side: "b", key: n.key });

  listen.during = "the first sign-in";
  try { tokens[n.key] = (await signIn(app, db.host, n)).access_token; } catch (err) { out.steps.push({ what: "the first sign-in", who: n.key, status: 0, ok: false, said: err.message }); return out; }
  out.steps.push({ what: "the first sign-in", who: n.key, status: 200, ok: true, said: "" });
  const me = await listen(app, db, n, tokens[n.key]);

  // Who they can write to: their company and both CEOs, and nobody else.
  const { res: contacts } = await step("their list of people", n.key, "GET", "/smartcomm/colleagues");
  const listed = (await textOf(contacts)).text;
  for (const p of PEOPLE.filter((x) => x.role && x !== n)) {
    const there = listed.includes(p.full_name);
    const should = p.side === "b" || p.is_ceo;
    if (there !== should) out.leaks.push({ route: "/api/tenant/smartcomm/colleagues", reader: n.key, kind: should ? `${p.key} is missing from their contacts` : "name", near: p.full_name });
  }

  // Chat and a call with each CEO, and with a colleague.
  const talks = [];
  for (const k of ["ceoA", "ceoB", "superB"]) {
    const made = await step(`a chat with ${k}`, n.key, "POST", "/smartcomm/channels", { name: "Direct", kind: "DIRECT", member_ids: [byKey[k].user_id] });
    const id = made.data && (made.data.group_id || made.data.id);
    if (!id) continue;
    talks.push(id);
    const said = await step(`a message to ${k}`, n.key, "POST", `/smartcomm/channels/${id}/messages`, { body: `${n.given} here, my first day. @${byKey[k].full_name}` });
    const back = await step(`${k} answers`, k, "POST", `/smartcomm/channels/${id}/messages`, { body: `Welcome ${n.full_name}` });
    const mid = back.data && (back.data.message_id || back.data.comms_message_id);
    me.socket.emit("channel:typing", id);
    await step(`reads what ${k} wrote`, n.key, "POST", `/smartcomm/channels/${id}/read`, {});
    if (mid) await step(`reacts to ${k}`, n.key, "POST", `/smartcomm/messages/${mid}/react`, { emoji: "👍" });
    if (!said.ok) continue;
    const call = await step(`calls ${k}`, n.key, "POST", "/smartcomm/calls", { group_id: id }, ["CALLS_NOT_CONFIGURED", "FEATURE_DISABLED"]);
    const cid = call.data && (call.data.call_id || (call.data.call && call.data.call.call_id));
    if (cid) await step(`ends the call with ${k}`, n.key, "POST", `/smartcomm/calls/${cid}/hangup`, {});
  }
  // The one group the wall refuses: them and an ordinary person of A, even made by a CEO.
  const mixed = await step("a CEO tries a group of both companies", "ceoA", "POST", "/smartcomm/channels", { name: "Both of us", kind: "PROJECT", member_ids: [n.user_id, byKey.superA.user_id] });
  const refused = out.steps[out.steps.length - 1];
  refused.ok = !mixed.ok && refused.status >= 400 && refused.status < 500;

  // The job runner, as pushed.js runs it.
  const { resolveBySlug } = require("../../src/services/tenant/registry.service");
  const tenantMeta = await resolveBySlug(db.slug);
  const run = processors();
  const work = async (queue, data, name = queue) => {
    if (!run.has(queue)) return;
    listen.during = `job ${queue}`;
    const job = { id: "wall-new", name, queueName: queue, attemptsMade: 0, opts: { attempts: 1 }, timestamp: Date.now(), data: { tenantMeta, env: "live", ...data }, updateProgress: async () => {}, log: async () => {} };
    await Promise.race([Promise.resolve(run.get(queue)(job)).catch((err) => out.jobFaults.push(`${queue}: ${err.message}`.slice(0, 160))), wait(6000)]);
  };
  await mailDay({ out, n, step, db, work });

  // Their own page, their papers, their time.
  await step("their profile", n.key, "GET", "/employees/mine", undefined, ["PERMISSION_DENIED"]);
  await step("clocks in", n.key, "POST", "/attendance/clock-in", { latitude: 4.05, longitude: 9.7, accuracy: 10 }, ["PERMISSION_DENIED"]);
  // Not annual leave: that one waits a year, for everybody.
  const kind = await withAdmin(db.dbName, async (c) => (await c.query("SELECT leave_type_id FROM live.leave_type WHERE code !~* 'annual' AND requires_document IS NOT TRUE ORDER BY code LIMIT 1")).rows[0]);
  await learned("asks for leave", n.key, "POST", "/leave/mine", { leave_type_id: kind && kind.leave_type_id, starts_on: "2027-03-01", ends_on: "2027-03-02" });
  await step("the CEO finds them", "ceoA", "GET", `/employees/${n.employee_id}`);
  await step("their own HR finds them", "superB", "GET", `/employees/${n.employee_id}`);

  // The work all this queued, then what the clock starts.
  for (const j of sent.jobs.take().slice(0, 400)) await work(j.queue, j.data, j.name);
  for (const queue of ["mail-send-flush", "notification-deliver", "mail-sla-sweep"]) await work(queue, {});
  await wait(500);

  for (const e of ears) {
    out.heard += e.heard.length;
    for (const h of e.heard) for (const f of look[e.person.key].findings(h.text)) out.leaks.push({ route: `live update: ${h.event}`, reader: e.person.key, ...f, near: `during ${h.during}: ${f.near}` });
  }
  for (const m of sent.mail.take()) {
    out.emails += 1;
    const to = JSON.stringify([m.to, m.cc, m.bcc]).toLowerCase();
    for (const p of others.filter((x) => to.includes(x.email) || to.includes(x.personal_email))) for (const f of look[p.key].findings(JSON.stringify({ ...m, attachments: 0 }))) out.leaks.push({ route: `email: ${m.subject}`, reader: p.key, ...f });
  }
  for (const e of [...ears, me, ceos.ceoA, ceos.ceoB]) e.socket.close();

  // Side A walks the app again: every page, and the newcomer's own numbers typed by hand.
  const theirs = new Set();
  const swap = (f) => {
    if (!f.b || !f.b.url) return f;
    let url = f.b.url;
    if (f.b.chosen.some((c) => ["employee", "app_user"].includes(c.table))) theirs.add(f.route.path);
    const chosen = f.b.chosen.map((c) => {
      const mine = { employee: n.employee_id, app_user: n.user_id, comms_group: talks[0] }[c.table];
      if (!mine || !uuid.test(String(c.value))) return c;
      url = url.split(String(c.value)).join(mine);
      return { ...c, value: mine };
    });
    return { ...f, b: { ...f.b, url, chosen } };
  };
  const seen = await require("./reading").read({ app, db, ledger, tokens, found: { plain: found.plain, withIds: found.withIds.map(swap) }, readers: others.filter((p) => ["superA", "hrA"].includes(p.key)), env: "live" });
  out.asked = seen.asked;
  // Whatever else is wrong in the filled organisation is the other parts' business.
  out.leaks.push(...seen.leaks.filter((l) => l.who === n.key));
  out.tells = seen.tells.filter((t) => theirs.has(t.route));
  return out;
}

/** A mail server that holds one letter for each mailbox: the app's own sync fetches it. */
function mailServer(letters) {
  const { ImapSmtpProvider } = require("../../src/modules/mail/mail/providers/imapSmtp.provider");
  const { simpleParser } = require("mailparser");
  Object.assign(ImapSmtpProvider.prototype, {
    async verify() { return { ok: true }; },
    async listFolders() { return [{ path: "INBOX", name: "INBOX", delimiter: "/", flags: ["\\inbox"], specialUse: "\\Inbox" }]; },
    async fetchSince(cursor) {
      const nextCursor = { uidvalidity: 1, last_uid: 1 };
      const letter = letters[this.conn.email_address];
      if ((cursor && cursor.last_uid) || !letter) return { messages: [], nextCursor };
      const item = { uid: 1, source: Buffer.from(letter), flags: new Set(), internalDate: new Date() };
      return { messages: [{ ...this._normalize(await simpleParser(item.source), item), direction: "IN" }], nextCursor };
    },
  });
}

/** Their own mailbox, the shared one, an email out, one in, and a reply. */
async function mailDay({ out, n, step, db, work }) {
  const desk = "desk@wallcheck-b.test";
  const letter = (to) => `From: Buyer <buyer@client.test>\r\nTo: ${to}\r\nSubject: For ${n.given}\r\nMessage-ID: <wall.${to}>\r\nDate: ${new Date().toUTCString()}\r\n\r\nDear ${n.full_name}, thank you.\r\n`;
  mailServer({ [n.email]: letter(n.email), [desk]: letter(desk) });
  const server = { imap_host: "imap.wallcheck.test", smtp_host: "smtp.wallcheck.test", password: "wall-check-only" };
  await step("connects their mailbox", n.key, "POST", "/mail/connections", { email_address: n.email, provider: "imap_smtp", display_name: n.full_name, auth_user: n.email, ...server });
  await step("a shared mailbox is made", "ceoB", "POST", "/mail/mailboxes/shared", { email_address: desk, display_name: "Beta desk", entity_id: COMPANIES.b.entity_id, auth_user: desk, ...server });
  // The numbers are read from the database: this is about the wall, not about the shape of an answer.
  const boxes = await withAdmin(db.dbName, async (c) => (await c.query("SELECT email_address, email_connection_id AS id FROM live.email_connection WHERE email_address = ANY($1)", [[n.email, desk]])).rows);
  const box = (a) => (boxes.find((b) => b.email_address === a) || {}).id;
  if (box(desk)) await step("joins the shared mailbox", "ceoB", "POST", `/mail/mailboxes/${box(desk)}/members`, { user_id: n.user_id, member_role: "AGENT" });
  for (const [name, address] of [["their own", n.email], ["the shared", desk]]) {
    const id = box(address);
    if (!id) continue;
    await step(`sends from ${name} mailbox`, n.key, "POST", "/mail/send", { connectionId: id, to: ["buyer@client.test"], subject: `Hello from ${n.given}`, text: `${n.full_name}\n${n.phone_mobile}` });
    await work("mail-sync-now", { connectionId: id });
    const got = await withAdmin(db.dbName, async (c) => (await c.query("SELECT email_message_id, email_thread_id FROM live.email_message WHERE email_connection_id = $1 AND direction = 'IN' ORDER BY created_at DESC LIMIT 1", [id])).rows[0]);
    out.steps.push({ what: `an email arrives in ${name} mailbox`, who: n.key, status: got ? 200 : 0, ok: Boolean(got), said: got ? "" : "the sync did not store it" });
    if (!got) continue;
    await step(`opens it in ${name} mailbox`, n.key, "GET", `/mail/thread/${got.email_message_id}`);
    await step(`replies from ${name} mailbox`, n.key, "POST", "/mail/send", { connectionId: id, email_thread_id: got.email_thread_id, reply_to_message_id: got.email_message_id, to: ["buyer@client.test"], subject: `Re: For ${n.given}`, text: `Thank you, ${n.full_name}` });
  }
}

module.exports = { firstDay };
