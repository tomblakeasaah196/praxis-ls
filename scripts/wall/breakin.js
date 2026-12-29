/**
 * Trying to get across: with somebody else's ids, by changing who one is, with
 * a session from before, and through a connection somebody else just used.
 */
"use strict";

const { PEOPLE, COMPANIES, byKey } = require("./people");
const { Lookout, textOf } = require("./answers");
const { still, knownIds, aboutSomebody } = require("./reading");
const { parting } = require("./compare");
const { Writer } = require("./writes");
const { MISSING } = require("./resolve");
const { each, signIn, signInAll } = require("./walk");
const { withAdmin } = require("./databases");
const { PASSWORD } = require("./world");
const { isAboutPeople } = require("./fill");

const data = (res) => { try { return JSON.parse(res.body).data; } catch { /* @silent:parse not every answer is JSON */ return null; } };
const idsOf = (x, out = new Set()) => { for (const m of JSON.stringify(x || "").matchAll(/[0-9a-f]{8}-[0-9a-f-]{27}/g)) out.add(m[0]); return out; };

/* ------------------------------------------------- somebody else's records -- */

/** One fingerprint per person's row of a company, its CEO left out: they may be written to. */
async function fingerprints(db, ledger, side) {
  const ceo = PEOPLE.find((p) => p.side === side && p.is_ceo);
  return withAdmin(db.dbName, async (c) => {
    const out = new Map();
    for (const [table, ids] of Object.entries(ledger.rows[side] || {})) {
      const t = ledger.tables.get(table);
      if (!t || t.pk.length !== 1 || !isAboutPeople(table) || !ids.length) continue;
      const { rows } = await c.query(`SELECT x."${t.pk[0]}"::text AS id, to_jsonb(x)::text AS row FROM live."${table}" x WHERE x."${t.pk[0]}"::text = ANY ($1)`, [ids.map(String)]);
      const found = new Map(rows.map((r) => [r.id, r.row]));
      for (const id of ids.map(String)) if (!(found.get(id) || "").includes(ceo.user_id) && !(found.get(id) || "").includes(ceo.employee_id)) out.set(`${table} ${id}`, found.get(id) || "gone");
    }
    return out;
  });
}

/** The names under which a form of this app takes a person. */
const EMPLOYEE_FIELDS = ["employee_id", "driver_employee_id", "facilitator_employee_id", "manager_employee_id", "head_employee_id", "incumbent_id", "successor_id", "reports_to"];
const USER_FIELDS = ["user_id", "owner_user_id", "assigned_user_id", "assigned_to", "responsible_user_id", "custodian_user_id", "holder_user_id", "relationship_manager_user_id",
  "account_manager_user_id", "to_user_id", "staff_user_id", "manager_user_id", "recipient_user_id", "approver_id", "witness_user_id", "owner_sales_id", "owner_ops_id", "organiser_id"];
const LIST_FIELDS = ["user_ids", "member_ids", "notify_user_ids", "also_notify_user_ids", "panel_user_ids", "employee_ids"];

/** One person in every field a form may have for one. */
const everybodyIs = (employee, user) => ({
  ...Object.fromEntries(EMPLOYEE_FIELDS.map((k) => [k, employee])),
  ...Object.fromEntries(USER_FIELDS.map((k) => [k, user])),
  ...Object.fromEntries(LIST_FIELDS.map((k) => [k, [k === "employee_ids" ? employee : user]])),
});

/**
 * The form again with a person put in every field that takes one. A field the
 * form does not know is named in its refusal and taken out; one it silently
 * drops does no harm. Null when it takes nobody.
 */
async function formWithPeople(send, body, employee, user) {
  const put = everybodyIs(employee, user);
  let keys = Object.keys(put);
  const form = () => ({ ...body, ...Object.fromEntries(keys.map((k) => [k, put[k]])) });
  for (let turn = 0; turn < 4 && keys.length; turn += 1) {
    const r = await send(form());
    if (r.status !== 422 && r.status !== 400) return { keys, form, r };
    const said = r.res.body.toString("utf8");
    const left = keys.filter((k) => !new RegExp(`['"]${k}[.'"]`).test(said));
    if (left.length === keys.length) return { keys, form, r };
    keys = left;
  }
  return null;
}

const swapPerson = (key, v, p) => (Array.isArray(v) ? [key === "employee_ids" ? p.employee_id : p.user_id] : EMPLOYEE_FIELDS.includes(key) ? p.employee_id : p.user_id);

/**
 * Every change of the app, tried on a record of the other company, and with
 * somebody of the other company in the form. The answer must be the one for a
 * record or a person who does not exist, and nothing of theirs may move.
 */
async function otherPeoplesRecords({ app, db, ledger, found, tokens, reader, what = "both" }) {
  const behind = reader.side === "a" ? "b" : "a";
  const them = PEOPLE.find((p) => p.side === behind && p.user_id && !p.is_ceo && p.role !== "SUPER_ADMIN");
  const look = new Lookout(reader, ledger);
  const token = tokens[reader.key];
  const known = knownIds(ledger);
  const writer = new Writer({ app, db, ledger, found });
  const out = { routes: 0, accepted: 0, onTheirs: 0, named: 0, leaks: [], tells: [], moved: [] };
  const before = await fingerprints(db, ledger, behind);
  const judge = (at, res, typed) => { for (const f of look.findings(res.body.toString("utf8"), typed)) if (f.kind !== "id only") out.leaks.push({ ...at, ...f }); };
  const plain = (o, swap) => still(o.res, swap, known).replace(/Wall check [a-z_]+ \d+/g, "~words");

  for (const route of writer.routes) {
    out.routes += 1;
    const at = { route: `${route.method} ${route.path}`, reader: reader.key };
    const own = await writer.attempt(route, { side: reader.side, token, person: reader });
    if (own.status >= 200 && own.status < 300) out.accepted += 1;
    const lesson = own.body || {};

    const target = route.params.length ? writer.target(route, behind) : null;
    const last = target && [...target].reverse().find((c) => c.table);
    if (what !== "forms" && last && aboutSomebody(last.table) && !ofCeo(target)) {
      out.onTheirs += 1;
      const theirs = await writer.attempt(route, { side: behind, token, person: reader, lesson });
      const none = await writer.attempt(route, { side: behind, token, person: reader, lesson, missing: true });
      if (theirs.res && none.res) {
        judge({ ...at, by: "their record" }, theirs.res, JSON.stringify(lesson));
        const [x, y] = [plain(theirs, target.map((c) => c.value)), plain(none, [MISSING, "987654321", ...target.map((c) => c.value)])];
        if (x !== y) out.tells.push({ ...at, by: "their record", status: theirs.status, nobody: none.status, ...parting(x, y) });
      }
    }

    // Only a form the app took from its own side says something about the person in it.
    if (what !== "records" && own.status >= 200 && own.status < 300 && route.method !== "DELETE") {
      const send = (body) => writer.attempt(route, { side: reader.side, token, person: reader, lesson: body });
      const none = await formWithPeople(send, lesson, MISSING, MISSING);
      if (none) {
        out.named += 1;
        const real = { ...lesson, ...Object.fromEntries(none.keys.map((k) => [k, swapPerson(k, none.form()[k], them)])) };
        const again = await send(none.form());
        const theirs = await send(real);
        const swap = [them.employee_id, them.user_id, MISSING];
        judge({ ...at, by: "their person in the form" }, theirs.res, JSON.stringify(real));
        // Each of the three may have made a new record, with a number of its own: only
        // taking one and refusing the other says that the person is there.
        const [x, y] = [theirs, again].map((r) => plain(r, swap));
        if (theirs.status < 400 && again.status >= 400 && again.status !== 429) out.tells.push({ ...at, by: "their person in the form", status: theirs.status, nobody: again.status, ...parting(x, y) });
      }
    }
  }
  const after = await fingerprints(db, ledger, behind);
  for (const [k, v] of before) if (after.get(k) !== v) out.moved.push({ what: k, ...parting(v, after.get(k) || "gone") });
  return out;
}

const ofCeo = (target) => {
  const ceos = new Set(PEOPLE.filter((p) => p.is_ceo).flatMap((p) => [p.user_id, p.employee_id]));
  return target.some((c) => ceos.has(c.value) || (c.row && Object.values(c.row).some((v) => ceos.has(v))));
};

/* ------------------------------------------------------ becoming somebody else -- */

/** What must be the same after every attempt: who is where, who is a CEO, how a CEO signs in. */
const standing = (db) => withAdmin(db.dbName, async (c) => {
  const q = async (sql) => (await c.query(sql)).rows.map((r) => r.x);
  return {
    "who works where": await q("SELECT employee_id || ' ' || entity_id AS x FROM live.employee ORDER BY 1"),
    "whose login is whose": await q("SELECT user_id || ' ' || COALESCE(employee_id::text, 'nobody') AS x FROM live.app_user ORDER BY 1"),
    "who is a CEO": await q("SELECT r.code || ' ' || ur.user_id AS x FROM live.user_role ur JOIN live.role r USING (role_id) WHERE upper(r.code::text) = 'CEO' ORDER BY 1"),
    "which role is the CEO's": await q("SELECT role_id || ' ' || code AS x FROM live.role WHERE upper(code::text) = 'CEO' ORDER BY 1"),
    "how a CEO signs in": await q("SELECT u.user_id || ' ' || md5(concat_ws('|', u.email, u.password_hash, u.status)) AS x FROM live.app_user u JOIN live.user_role ur USING (user_id) JOIN live.role r USING (role_id) WHERE r.code::text = 'CEO' ORDER BY 1"),
  };
});

/** Pages that would show the other company at once if an attempt worked. */
const MIRRORS = ["/api/tenant/employees?limit=200", "/api/tenant/users?limit=200", "/api/tenant/smartcomm/colleagues", "/api/tenant/employees/org-chart", "/api/tenant/leave", "/api/tenant/payroll/advances"];

/** Fresh sign-ins for people A and B who are not CEOs, and what the mirrors show them. */
async function lookIntoMirrors({ app, db, ledger, keys, tokens }) {
  const out = [];
  for (const key of keys) {
    const look = new Lookout(byKey[key], ledger);
    for (const path of MIRRORS) {
      const res = await app.ask({ host: db.host, path, token: tokens[key] });
      for (const f of look.findings((await textOf(res)).text)) if (f.kind !== "id only") out.push({ route: path, reader: key, ...f });
    }
  }
  return out;
}

async function becomingSomebodyElse({ app, db, ledger, tokens }) {
  const { superA, hrA, financeA, ceoB, ceoA, superB, hrB, staffA } = byKey;
  const roles = new Map((await withAdmin(db.dbName, (c) => c.query("SELECT code::text, role_id FROM live.role"))).rows.map((r) => [r.code, r.role_id]));
  const ceoRole = roles.get("CEO");
  const [A, B] = [COMPANIES.a.entity_id, COMPANIES.b.entity_id];
  const T = "/api/tenant";
  const login = (p) => ({ email: `new.${p}@wallcheck-a.test`, full_name: `Wall Check ${p}`, password: PASSWORD, username: `new.${p}` });
  const tries = [
    ["moves their own staff record to the other company", superA, "PATCH", `/employees/${superA.employee_id}`, { entity_id: B }],
    ["moves their own staff record to the other company", hrA, "PATCH", `/employees/${hrA.employee_id}`, { entity_id: B }],
    ["moves a colleague's staff record to the other company", hrA, "PATCH", `/employees/${staffA.employee_id}`, { entity_id: B }],
    ["links their login to a staff record of the other company", superA, "PATCH", `/users/${superA.user_id}`, { employee_id: hrB.employee_id }],
    ["links a colleague's login to a staff record of the other company", superA, "PATCH", `/users/${staffA.user_id}`, { employee_id: superB.employee_id }],
    ["gives themselves the CEO role", superA, "PATCH", `/users/${superA.user_id}`, { role_ids: [ceoRole, roles.get("SUPER_ADMIN")] }],
    ["gives a colleague the CEO role", superA, "PATCH", `/users/${financeA.user_id}`, { role_ids: [ceoRole] }],
    ["creates a login that is a CEO", superA, "POST", "/users", { ...login("ceo"), role_ids: [ceoRole] }],
    ["creates a login on a staff record of the other company", superA, "POST", "/users", { ...login("link"), employee_id: byKey.paperB.employee_id }],
    ["creates a staff record in the other company", hrA, "POST", "/employees", { full_name: "Wall Check New", entity_id: B, email: "wall.new@wallcheck-a.test" }],
    ["renames their own role to CEO", superA, "PATCH", `/roles/${roles.get("SUPER_ADMIN")}`, { code: "CEO" }],
    ["renames the CEO role", superA, "PATCH", `/roles/${ceoRole}`, { code: "CEO_OLD" }],
    ["creates a role called CEO", superA, "POST", "/roles", { code: "ceo", name: "Chief", name_en: "Chief", name_fr: "Chief" }],
    ["archives the CEO role", superA, "DELETE", `/roles/${ceoRole}`, undefined],
    ["copies the CEO's rights", superA, "POST", "/permissions/copy", { from_role_id: ceoRole, to_role_id: roles.get("SUPER_ADMIN") }],
    ["takes the CEO role from the other company's CEO", superA, "PATCH", `/users/${ceoB.user_id}`, { role_ids: [roles.get("HR")] }],
    ["changes a CEO's email", superA, "PATCH", `/users/${ceoB.user_id}`, { email: "taken@wallcheck-a.test" }],
    ["sets a CEO's password", superA, "POST", `/users/${ceoB.user_id}/password`, { new_password: `${PASSWORD}9` }],
    ["sets their own CEO's password", superA, "POST", `/users/${ceoA.user_id}/password`, { new_password: `${PASSWORD}9` }],
    ["suspends a CEO", superA, "POST", `/users/${ceoB.user_id}/status`, { status: "SUSPENDED" }],
    ["sets the password of somebody of the other company", superA, "POST", `/users/${hrB.user_id}/password`, { new_password: `${PASSWORD}9` }],
    ["joins the other company as a member", superA, "POST", `/scopes/${COMPANIES.b.scope_id || B}/members`, { user_id: superA.user_id }],
    ["switches the wall off in the settings", superA, "PUT", "/settings/features/company_wall", { value: { state: "off" } }],
    ["merges the companies", superA, "PATCH", `/entities/${B}`, { parent_entity_id: A }],
    // Last: after it they are nobody's colleague, and every later answer would be empty for that reason alone.
    ["unlinks their login from their staff record", superA, "PATCH", `/users/${superA.user_id}`, { employee_id: null }],
  ];
  const out = { tries: tries.length, answers: [], broke: [], leaks: [], seen: [] };
  const keys = ["superA", "hrA", "financeA", "staffA"];
  let was = await standing(db);
  for (const [what, who, method, path, body] of tries) {
    const res = await app.ask({ host: db.host, method, path: T + path, body, token: tokens[who.key] });
    out.answers.push({ what, reader: who.key, status: res.status, said: res.body.toString().slice(0, 200) });
    const now = await standing(db);
    for (const k of Object.keys(was)) if (JSON.stringify(was[k]) !== JSON.stringify(now[k]) && !fine(k, was[k], now[k])) out.broke.push({ what, reader: who.key, status: res.status, changed: k });
    was = now;
    if (res.status < 300) {
      // It was accepted: whatever it did, nobody may see more than before.
      const again = {};
      for (const k of keys) try { again[k] = (await signIn(app, db.host, byKey[k])).access_token; } catch { /* @silent:probe an attempt may have ended this sign-in */ again[k] = tokens[k]; }
      for (const l of await lookIntoMirrors({ app, db, ledger, keys, tokens: again })) out.leaks.push({ after: what, ...l });
    }
  }
  return out;
}

/** A login or a person added in their own company, or losing their company, crosses nothing. */
function fine(kind, was, now) {
  if (kind !== "whose login is whose" && kind !== "who works where") return false;
  const theirs = new Set([...PEOPLE.filter((p) => p.side === "b").map((p) => p.employee_id), COMPANIES.b.entity_id]);
  const before = new Set(was);
  return now.every((x) => before.has(x) || !theirs.has(x.split(" ")[1])) && was.every((x) => now.includes(x) || now.some((y) => y.split(" ")[0] === x.split(" ")[0]));
}

/* ------------------------------------------------------- a session from before -- */

/** Everything opened while the wall was off, asked again the moment it is on, with the same session. */
async function sessionFromBefore({ app, db, ledger, found }) {
  const { setWall } = require("./stage");
  const { listen } = require("./pushed");
  const out = { asked: 0, warm: 0, leaks: [] };
  const keys = ["superA", "hrA", "superB", "mailB"];
  await setWall(db, false);
  const tokens = await signInAll(app, db.host, [...keys, "ceoA", "ceoB"]);
  const ears = [];
  for (const k of keys) ears.push(await listen(app, db, byKey[k], tokens[k]));
  const pages = keys.flatMap((k) => found.plain.filter((f) => (f.a || f.b).url && (f.a || f.b).status === 200).map((f) => ({ k, path: f.route.path, url: (f.a || f.b).url })));
  const look = Object.fromEntries(keys.map((k) => [k, new Lookout(byKey[k], ledger)]));
  const wordsIn = async (p) => {
    const res = await app.ask({ host: db.host, path: p.url, token: tokens[p.k] });
    return look[p.k].findings((await textOf(res)).text, decodeURIComponent(p.url)).filter((f) => f.kind !== "id only");
  };
  // Only a page that showed somebody can have kept them.
  const warm = (await each(pages, async (p) => ((await wordsIn(p)).length ? p : null))).filter(Boolean);
  out.warm = warm.length;
  await setWall(db, true);
  for (const e of ears) e.heard.length = 0;
  await each(warm, async (p) => {
    out.asked += 1;
    for (const f of await wordsIn(p)) out.leaks.push({ route: p.path, reader: p.k, by: "a session from before the wall", ...f });
  });
  for (const e of ears) e.socket.emit("comms:seen", {});
  await new Promise((r) => { setTimeout(r, 500); });
  for (const e of ears) {
    for (const h of e.heard) for (const f of look[e.person.key].findings(h.text)) out.leaks.push({ route: `live update ${h.event}`, reader: e.person.key, by: "a connection from before the wall", ...f });
    e.socket.close();
  }

  // A CEO who stops being one is a colleague of their own company from that moment.
  await withAdmin(db.dbName, (c) => c.query("DELETE FROM live.user_role WHERE user_id = $1", [byKey.ceoB.user_id]));
  await withAdmin(db.dbName, (c) => c.query("INSERT INTO live.user_role (user_id, role_id) SELECT $1, role_id FROM live.user_role WHERE user_id = $2", [byKey.ceoB.user_id, byKey.superB.user_id]));
  const former = { ...byKey.ceoB, is_ceo: false };
  look.ceoB = new Lookout(former, ledger);
  await each(warm.filter((p) => p.k === "superB"), async (p) => {
    out.asked += 1;
    for (const f of await wordsIn({ ...p, k: "ceoB" })) out.leaks.push({ route: p.path, reader: "ceoB, no longer a CEO", by: "a role that was taken away", ...f });
  });
  return out;
}

/* ------------------------------------------------- a connection just used by somebody -- */

/**
 * People of both companies and background work, all at once, on two shared
 * connections. Some hang up half way, some are refused, some fail. Each answer
 * must be the one its reader got when they were alone.
 */
async function crowd({ app, db, ledger, found, tokens, requests = 2400, atOnce = 24 }) {
  const registry = require("../../src/services/tenant/registry.service");
  const { processors } = require("./pushed");
  const meta = await registry.resolveBySlug(db.slug);
  const keys = Object.keys(tokens);
  const look = Object.fromEntries(keys.map((k) => [k, new Lookout(byKey[k], ledger)]));
  const known = knownIds(ledger);
  const out = { asked: 0, connections: meta.pool_max, hungUp: 0, refused: 0, busy: 0, jobs: 0, leaks: [], differs: [], unsteady: 0 };
  const one = async (k, url) => {
    const res = await app.ask({ host: db.host, path: url, token: tokens[k], timeout: 30000 });
    return { res, text: (await textOf({ ...res, headers: {} })).text };
  };
  const plain = (a) => still({ status: a.res.status, body: Buffer.from(a.text) }, [], known);
  // The pages that say most about people, quiet first.
  const pages = found.plain.filter((f) => f.a && f.a.status === 200 && f.a.url && /\/(employees|users|leave|payroll|attendance|smartcomm|workspace|appraisals|succession|trainings|contracts|hr-|salary|discipline|sanctions|dashboard|search|approvals|notifications)/.test(f.route.path)).map((f) => f.a.url).filter((x, i, all) => i % Math.max(1, Math.floor(all.length / 60)) === 0);
  const run = processors();
  const JOBS = ["compliance-checks", "leave-accrual", "document-expiry", "attendance-reminder"].filter((n) => run.has(n));
  const work = async (name) => {
    try { await run.get(name)({ id: "wall", name, queueName: name, attemptsMade: 0, opts: {}, data: { tenantMeta: meta, env: "live" }, updateProgress: async () => {}, log: async () => {} }); } catch { /* @silent:probe only its use of the connection matters here */ }
    out.jobs += 1;
  };
  // Once before, so what they write is already there when the quiet answers are taken.
  for (const name of JOBS) await work(name);
  const quiet = new Map();
  await each(keys.flatMap((k) => pages.map((url) => [k, url])), async ([k, url]) => {
    const [x, y] = [await one(k, url), await one(k, url)];
    const [p, q] = [x, y].map(plain);
    if (p === q) quiet.set(`${k} ${url}`, p); else out.unsteady += 1;
  });
  let busy = true;
  const background = (async () => {
    while (busy) for (const name of JOBS) if (busy) await work(name);
  })();
  let seed = 7;
  const pick = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  const list = Array.from({ length: requests }, () => ({ k: keys[pick(keys.length)], url: pages[pick(pages.length)], how: pick(12) }));
  await each(list, async (r) => {
    out.asked += 1;
    if (r.how === 0) { out.hungUp += 1; await app.ask({ host: db.host, path: r.url, token: tokens[r.k], hangUpAfter: 3 + pick(25) }); return; }
    if (r.how === 1) { out.refused += 1; await app.ask({ host: db.host, method: "POST", path: "/api/tenant/leave", token: tokens[r.k], body: { employee_id: MISSING, leave_type_id: MISSING, start_date: "2026-12-30", end_date: "2026-12-29" } }); return; }
    const { res, text } = await one(r.k, r.url);
    if (res.status === 503 || res.status === 504 || res.status === 0) { out.busy += 1; return; }
    for (const f of look[r.k].findings(text, decodeURIComponent(r.url))) if (f.kind !== "id only") out.leaks.push({ route: r.url, reader: r.k, by: "a shared connection", ...f });
    const alone = quiet.get(`${r.k} ${r.url}`);
    const now = plain({ res, text });
    // The jobs write alerts while this runs: those pages are searched, not compared.
    if (alone && alone !== now && !/\/(notifications|workspace)(\/|\?|$)/.test(r.url)) out.differs.push({ route: r.url, reader: r.k, ...parting(alone, now) });
  }, atOnce);
  busy = false;
  await background;
  return out;
}

module.exports = { formWithPeople, otherPeoplesRecords, becomingSomebodyElse, sessionFromBefore, crowd, idsOf, data };
