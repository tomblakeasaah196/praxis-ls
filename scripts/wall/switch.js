/**
 * The switch itself, turned at the console's own address, as its button does,
 * while somebody of each company is signed in and has the app open. The same sign-ins are used from beginning to end:
 *
 *   refused while an active person has no company, and it says who
 *   on: both sides stop seeing and hearing each other at once
 *   what a shared mailbox signs, and a payroll run paid while the queue is down
 *   off: everything is as it was, in every answer asked
 */
"use strict";

const { PEOPLE, COMPANIES, byKey } = require("./people");
const { Lookout, textOf } = require("./answers");
const { sent } = require("./app");
const { config } = require("../../src/config/env");
const { withAdmin, ident } = require("./databases");
const { listen, processors } = require("./pushed");
const { still } = require("./reading");

const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const id = (key) => byKey[key].user_id;
/** One ordinary person of each company: neither is a CEO. */
const PAIR = ["superA", "superB"];
const across = { superA: "superB", superB: "superA" };
/** Pages that name colleagues with the wall off, and the emptied answer with it on. */
const PAGES = ["/employees?limit=200", "/users?limit=200", "/smartcomm/colleagues", "/employees/org-chart"];

const insert = async (c, table, row) => {
  const keys = Object.keys(row);
  const { rows } = await c.query(`INSERT INTO live."${table}" (${keys.map(ident).join(", ")}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING *`, Object.values(row));
  return rows[0];
};

/** Somebody invented who may use the console of this throwaway platform, and their sign-in. */
async function consoleUser() {
  const id_ = await withAdmin(config.DB_NAME, async (c) => (await c.query(
    `INSERT INTO platform.platform_user (email, full_name, role, password_hash) VALUES ('console@wallcheck.test', 'Wall Check', 'PLATFORM_ROOT_ADMIN', 'none')
     ON CONFLICT (email) DO UPDATE SET is_active = true RETURNING platform_user_id`)).rows[0].platform_user_id);
  return require("jsonwebtoken").sign({ sub: id_, typ: "platform", role: "PLATFORM_ROOT_ADMIN" }, config.JWT_ACCESS_SECRET, { expiresIn: "1h" });
}

async function turning({ app, db, ledger, tokens }) {
  const flush = processors().get("mail-send-flush");
  const out = { asked: 0, turned: 0, signed: 0, payslips: 0, leaks: [], wrong: [] };
  const wrong = (route, reader, kind, near = "") => out.wrong.push({ route, reader, kind, near: String(near).slice(0, 200) });
  const console_ = await consoleUser();
  /** Presses the button. Answers what the console would show: nothing, or the refusal. */
  const turn = async (state) => {
    const res = await app.ask({ host: config.APP_BASE_DOMAIN, method: "PATCH", path: `/api/platform/tenants/${db.slug}/features/company_wall`, token: console_, body: { state } });
    if (res.status !== 200) return JSON.parse(res.body).error;
    out.turned += 1;
    await wait(500);
    return null;
  };
  const ask = (key, method, path, body) => { out.asked += 1; return app.ask({ host: db.host, method, path: `/api/tenant${path}`, token: tokens[key], body }); };
  const look = Object.fromEntries(PAIR.map((k) => [k, new Lookout(byKey[k], ledger)]));
  const judge = (route, reader, text, own) => { for (const f of look[reader].findings(text, own)) if (f.kind !== "id only") out.leaks.push({ route, reader, ...f }); };

  await withAdmin(db.dbName, async (c) => {
    const must = async (state) => { const no = await turn(state); if (no) wrong("the switch", "the console", `could not be turned ${state}`, no.message); };
    // Refused, with the name, while somebody would be on neither side.
    const lost = byKey.hrB;
    await c.query("UPDATE live.employee SET entity_id = NULL WHERE employee_id = $1", [lost.employee_id]);
    const said = await turn("on");
    const after = (await c.query("SELECT live.company_wall_on() AS on")).rows[0].on;
    if (!said || said.code !== "COMPANY_WALL_NOT_READY" || after) wrong("the switch", "the console", "turned on while an active person has no company", said && said.message);
    else if (!said.message.includes(lost.full_name)) wrong("the switch", "the console", "refused, but does not say who has no company", said.message);
    await c.query("UPDATE live.employee SET entity_id = $2 WHERE employee_id = $1", [lost.employee_id, COMPANIES[lost.side].entity_id]);

    // Both signed in, both listening, in one conversation from before the wall.
    const ears = {};
    for (const k of PAIR) ears[k] = await listen(app, db, byKey[k], tokens[k]);
    const made = await ask("superA", "POST", "/smartcomm/channels", { name: "From before", kind: "PROJECT", member_ids: [id("superB")] });
    const group = made.status < 300 && JSON.parse(made.body).data.group_id;
    if (!group) wrong("/smartcomm/channels", "superA", "the conversation from before could not be made", made.body);
    for (const k of PAIR) await ears[k].socket.ask("channel:join", group);

    const pages = async () => {
      const got = {};
      for (const k of PAIR) for (const p of PAGES) got[`${k} ${p}`] = await ask(k, "GET", p);
      return got;
    };
    const hears = async () => {
      const got = {};
      for (const k of PAIR) {
        ears[across[k]].heard.length = 0;
        ears[k].socket.emit("channel:typing", group);
        await wait(250);
        got[across[k]] = ears[across[k]].heard.some((h) => h.event === "channel:typing" && h.text.includes(id(k)));
      }
      return got;
    };
    const expect = async (state, seen) => {
      const got = await pages();
      for (const [at, res] of Object.entries(got)) {
        const [reader, path] = at.split(" ");
        const { text } = await textOf(res);
        if (res.status !== 200) wrong(path, reader, `answered ${res.status} with the switch ${state}, on the sign-in from before`, text);
        if (seen !== text.includes(byKey[across[reader]].full_name)) wrong(path, reader, `the switch is ${state}, and the other company is ${seen ? "not there" : "still there"}`);
        if (!seen) judge(`/api/tenant${path}`, reader, text, path);
      }
      for (const [reader, heard] of Object.entries(await hears())) if (heard !== seen) wrong("live updates", reader, `the switch is ${state}, and the other company is ${seen ? "not heard" : "still heard"}`);
      return got;
    };

    const first = await expect("off, before", true);
    await must("on");
    await expect("on", false);
    await signatures({ c, ask, out, wrong, db, flush, walled: true });
    await payslips({ c, ask, out, wrong, judge });
    await must("off");
    const last = await expect("off again", true);
    for (const [at, res] of Object.entries(first)) if (still(res) !== still(last[at])) wrong(at.split(" ")[1], at.split(" ")[0], "another answer than before the switch was ever turned on");
    await signatures({ c, ask, out, wrong, db, flush, walled: false });
    await must("on");
    await expect("on, the second time", false);
    for (const k of PAIR) ears[k].socket.close();
  });
  return out;
}

/**
 * What the letter of a shared mailbox says of who wrote it. Worked in by
 * ordinary people of both companies: nobody, whatever was asked for. Where the
 * other company has only a CEO: "Sent by", as without a wall.
 */
async function signatures({ c, ask, out, wrong, db, flush, walled }) {
  const { resolveBySlug } = require("../../src/services/tenant/registry.service");
  const tenantMeta = await resolveBySlug(db.slug);
  for (const [writer, colleague, boss] of [["hrA", "mailB", "ceoB"], ["mailB", "hrA", "ceoA"]]) {
    for (const [what, others, names] of [["both companies work in", [colleague], !walled], ["the other company has only a CEO in", [boss], true]]) {
      const address = `desk-${out.signed}@wallcheck-box.test`;
      const box = await insert(c, "email_connection", { email_address: address, provider: "imap_smtp", display_name: "Desk", kind: "SHARED", status: "CONNECTED", visibility: "TEAM" });
      for (const k of [writer, ...others]) await insert(c, "email_connection_member", { email_connection_id: box.email_connection_id, user_id: id(k), member_role: "AGENT" });
      const me = byKey[writer];
      const at = `the signature of a mailbox ${what}, wall ${walled ? "on" : "off"}`;
      const judge = (where, text) => {
        out.signed += 1;
        const there = text.toLowerCase().includes(me.family.toLowerCase()); // a signature writes the family name in capitals
        if (there !== names) wrong(`${at}: ${where}`, writer, names ? "does not say who sent it" : "says who sent it", text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(-300));
      };
      const preview = await ask(writer, "GET", `/mail/signature/preview?connection_id=${box.email_connection_id}&sign_as=TEAM_AND_ME`);
      judge("the preview", preview.body.toString());
      for (const sign_as of ["TEAM_AND_ME", undefined]) {
        sent.mail.take();
        const res = await ask(writer, "POST", "/mail/send", { connectionId: box.email_connection_id, to: ["buyer@client.test"], subject: "A price", text: "One thousand.", ...(sign_as ? { sign_as } : {}) });
        if (res.status >= 300) { wrong(at, writer, `could not send (${res.status})`, res.body); continue; }
        await c.query("UPDATE live.email_send_queue SET release_at = now() - interval '1 minute' WHERE status IN ('HELD', 'QUEUED')");
        await flush({ id: "wall-switch", name: "mail-send-flush", data: { tenantMeta, env: "live" }, attemptsMade: 0, opts: { attempts: 1 }, updateProgress: async () => {}, log: async () => {} });
        const letter = sent.mail.take().find((m) => JSON.stringify([m.to, m.envelope]).includes("buyer@client.test"));
        if (!letter) wrong(at, writer, "the letter never left");
        else {
          const read = await require("mailparser").simpleParser(letter.raw);
          judge(sign_as ? "the letter, name asked for" : "the letter, nothing asked for", `${read.html || ""} ${read.text || ""}`);
        }
      }
    }
  }
}

/**
 * A payroll run of both companies' people, started by one of them while the
 * queue takes nothing, so it runs in the web process: everybody is paid their
 * payslip, and who started it learns nothing of the others.
 */
async function payslips({ c, ask, out, wrong, judge }) {
  const producer = require("../../src/jobs/queue-producer");
  const { enqueue } = producer;
  const staff = PEOPLE.filter((p) => p.employee_id);
  for (const starter of PAIR) {
    const run = await insert(c, "payroll_run", { entity_id: COMPANIES[byKey[starter].side].entity_id, period_code: starter === "superA" ? "2031-01" : "2031-02", status: "DISBURSED" });
    for (const p of staff) await insert(c, "payroll_run_item", { payroll_run_id: run.payroll_run_id, employee_id: p.employee_id, gross: p.base_salary, net_pay: p.base_salary });
    const page = async () => (await textOf(await ask(starter, "GET", `/payroll/${run.payroll_run_id}`))).text;
    await page();
    sent.mail.take();
    producer.enqueue = async () => { throw new Error("the queue is down"); };
    let res;
    try { res = await ask(starter, "POST", `/payroll/${run.payroll_run_id}/payslips/send`, {}); } finally { producer.enqueue = enqueue; }
    if (res.status >= 300) { wrong("/api/tenant/payroll/:id/payslips/send", starter, `refused (${res.status})`, res.body); continue; }
    const left = async () => (await c.query("SELECT employee_id, payslip_email_error AS why FROM live.payroll_run_item WHERE payroll_run_id = $1 AND payslip_emailed_at IS NULL", [run.payroll_run_id])).rows;
    let waiting = await left();
    for (let i = 0; i < 120 && waiting.some((w) => !w.why); i += 1) { await wait(250); waiting = await left(); }
    const letters = sent.mail.take();
    for (const p of staff) {
      const got = letters.filter((m) => JSON.stringify(m.to).toLowerCase().includes(p.email));
      if (got.length === 1) out.payslips += 1;
      else wrong("payslips with the queue down", starter, `${p.key} got ${got.length} payslips`, (waiting.find((w) => w.employee_id === p.employee_id) || {}).why);
    }
    judge("/api/tenant/payroll/:id/payslips/send", starter, res.body.toString());
    judge("/api/tenant/payroll/:id", starter, await page());
    judge("/api/tenant/notifications", starter, (await textOf(await ask(starter, "GET", "/notifications?limit=100"))).text);
  }
}

module.exports = { turning };
