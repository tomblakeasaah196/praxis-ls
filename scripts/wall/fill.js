/**
 * Puts the invented people in EVERY table that can hold a person, found from
 * the database itself: the foreign keys to `employee` and `app_user`, and the
 * columns that hold a person's id without one. A table added next year is
 * filled the day it is added, with nobody listing it here.
 *
 * Three kinds of row:
 *   side a / side b   everything in the row belongs to one company
 *   mixed ("m")       a record of company A that somebody of B wrote, approved
 *                     or received: the trace that is left after the wall goes on
 *
 * Every text it writes carries its side, table and column (`Wxb_hr_query_body_12`)
 * and every amount in a table about people is a number used once, so a finding
 * says exactly what came through.
 */
"use strict";

const { PEOPLE, COMPANIES, byKey } = require("./people");
const { VALUES, AFTER, NEVER, STAFF_WORDS, OUTSIDERS, JSON_WITH_PEOPLE } = require("./fill.values");
const { ident } = require("./databases");

const PEOPLE_COLUMN = /(^|_)(user|employee|person|owner|sender|actor|manager|assignee)(_user)?_id$|_by(_user_id)?$|_by$|^(owner_id|author_id|created_by_user_id|to_user_id|from_user_id|responsible_user_id)$/;
const NOT_A_PERSON = /^(portal_user_id|sender_portal_access_id|personal_user_id|entity_person_id)$/;

/** Tables whose rows are about a person or said by one, so their CONTENT is behind the wall too. */
const ABOUT_PEOPLE = /^(employee|app_user|user_|hr_|attendance|payroll_run|leave_|appraisal|training_attendance|onboarding_(checklist|item)|salary_advance|succession|comms_|notification|push_|webauthn|password_reset|signature_mark|task|calendar_|workspace_reminder|email_(draft|signature|followup|message_state|connection_member)|access_review_entry|ai_(conversation|message|user_|answer_feedback)|idempotency_key|reading_highlight|saved_report|dashboard_tile|help_video_view|kpi_target)/;
/** Same shape of name, but a setting or a public fact: not about anybody. */
const NOT_ABOUT_PEOPLE = /^(leave_type|hr_rule|hr_contract_template|attendance_site|payroll_config|onboarding_template|user_role$|comms_link_preview|appraisal_cycle|employee_number_sequence)/;
const isAboutPeople = (t) => ABOUT_PEOPLE.test(t) && !NOT_ABOUT_PEOPLE.test(t);

const DAY = 86400000;

async function readSchema(c, schema = "live") {
  const { rows: cols } = await c.query(
    `SELECT t.relname AS tab, a.attname AS col, a.attnum, format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull AS required,
            pg_get_expr(d.adbin, d.adrelid) AS def, a.attidentity <> '' AS identity, a.attgenerated <> '' AS generated
       FROM pg_attribute a JOIN pg_class t ON t.oid = a.attrelid
       LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
      WHERE t.relnamespace = $1::regnamespace AND t.relkind IN ('r','p') AND NOT t.relispartition AND a.attnum > 0 AND NOT a.attisdropped
      ORDER BY t.relname, a.attnum`, [schema]);
  const { rows: cons } = await c.query(
    `SELECT t.relname AS tab, k.conname AS name, k.contype AS type, pg_get_constraintdef(k.oid) AS def, f.relname AS target,
            ARRAY(SELECT attname::text FROM pg_attribute WHERE attrelid = k.conrelid AND attnum = ANY(k.conkey) ORDER BY array_position(k.conkey, attnum)) AS cols,
            ARRAY(SELECT attname::text FROM pg_attribute WHERE attrelid = k.confrelid AND attnum = ANY(k.confkey) ORDER BY array_position(k.confkey, attnum)) AS target_cols
       FROM pg_constraint k JOIN pg_class t ON t.oid = k.conrelid LEFT JOIN pg_class f ON f.oid = k.confrelid
      WHERE t.relnamespace = $1::regnamespace AND k.contype IN ('p','f','c','u')`, [schema]);
  const tables = new Map();
  for (const r of cols) {
    if (!tables.has(r.tab)) tables.set(r.tab, { name: r.tab, cols: new Map(), fks: new Map(), checks: [], pk: [], enums: new Map() });
    tables.get(r.tab).cols.set(r.col, r);
  }
  for (const k of cons) {
    const t = tables.get(k.tab);
    if (!t) continue;
    if (k.type === "p") t.pk = k.cols;
    if (k.type === "f" && k.cols.length === 1) t.fks.set(k.cols[0], { table: k.target, col: k.target_cols[0] });
    if (k.type === "c") {
      t.checks.push({ name: k.name, def: k.def, cols: k.cols });
      const list = k.cols.length === 1 && /= ANY \(/.test(k.def) && !/<> ALL/.test(k.def)
        ? [...k.def.matchAll(/'((?:[^']|'')*)'::/g)].map((m) => m[1].replace(/''/g, "'")) : null;
      if (list && list.length) t.enums.set(k.cols[0], [...new Set(list)]);
    }
  }
  return tables;
}

/** The columns of a table that name a person: { col, of: "employee" | "app_user" }. */
function personColumns(t) {
  const out = [];
  for (const [col, d] of t.cols) {
    const fk = t.fks.get(col);
    if (fk) {
      if (fk.table === "employee" || fk.table === "app_user") out.push({ col, of: fk.table, required: d.required });
      continue;
    }
    if (d.type !== "uuid" || NOT_A_PERSON.test(col) || t.pk.includes(col) || !PEOPLE_COLUMN.test(col)) continue;
    out.push({ col, of: /employee/.test(col) ? "employee" : "app_user", required: d.required, loose: true });
  }
  return out;
}

/** Everything written about people, so an answer can be searched for it. */
function newLedger() {
  return { amounts: new Map(), ids: new Map(), rows: {}, sample: {}, filled: new Map(), empty: new Map(), nextAmount: 100000007 };
}

class Filler {
  constructor(client, tables, ledger) {
    this.c = client;
    this.t = tables;
    this.ledger = ledger;
    this.parents = { a: new Map(), b: new Map(), m: new Map() };
    this.n = ledger.n || 0;
    this.seeded = new Map();
    this.problems = new Map();
  }

  /** The row a child of this side hangs from. */
  async parentOf(side, table, col) {
    for (const s of side === "m" ? ["m", "a"] : [side]) {
      const own = this.parents[s].get(table);
      if (own && own[col] !== undefined) return own[col];
    }
    const key = `${table}.${col}`;
    if (!this.seeded.has(key)) {
      const { rows } = await this.c.query(`SELECT ${ident(col)} AS v FROM ${ident(table)} ORDER BY 1 LIMIT 1`);
      this.seeded.set(key, rows[0] ? rows[0].v : undefined);
    }
    return this.seeded.get(key);
  }

  text(side, table, col) {
    this.n += 1;
    return `Wx${side}_${table}_${col}_${this.n}`;
  }

  amount(side, table, col) {
    // Nine digits, never twice, and with no pattern: the average of two of them is not a third.
    this.ledger.nextAmount = (this.ledger.nextAmount * 48271) % 899999963;
    const v = 100000000 + this.ledger.nextAmount;
    if (isAboutPeople(table)) this.ledger.amounts.set(String(v), { side, table, col });
    return v;
  }

  /** One column's value. `undefined` leaves it to the database. */
  async value(t, d, ctx) {
    const { side, writer, subject } = ctx;
    const table = t.name;
    const col = d.col;
    if (d.identity || d.generated) return undefined;
    const own = VALUES[`${table}.${col}`];
    if (own !== undefined) return typeof own === "function" ? own({ ...ctx, filler: this }) : own;

    const who = ctx.people.get(col);
    if (who) return who.of === "employee" ? who.person.employee_id : who.person.user_id;
    const fk = t.fks.get(col);
    if (fk) {
      if (fk.table === table) return null;
      if (fk.table === "corporate_entity") return COMPANIES[side === "b" ? "b" : "a"].entity_id;
      return (await this.parentOf(side, fk.table, fk.col)) ?? null;
    }
    if (t.enums.has(col)) {
      const list = t.enums.get(col);
      if (col === ctx.varies) return ctx.variant;
      // A final invoice is not a proforma: every kind of record gets its turn.
      if (/(^|_)(kind|type)$/.test(col)) return list[ctx.i % list.length];
      return d.def ? undefined : list[0];
    }
    if (t.pk.includes(col) && d.def) return undefined;

    const type = d.type;
    if (/\[\]$/.test(type)) return d.required && !d.def ? [] : undefined;
    if (/^(text|citext|character varying|character)/.test(type)) {
      const len = Number((type.match(/\((\d+)\)/) || [])[1] || 0);
      if (type.startsWith("character(")) return d.def ? undefined : len === 3 ? "XAF" : len === 2 ? (/lang/.test(col) ? "en" : "CM") : "X".repeat(len);
      if (/currency/.test(col)) return "XAF";
      if (/(^|_)(language|lang|locale)$/.test(col)) return "en";
      const words = STAFF_WORDS.test(`${table}.${col}`) && !OUTSIDERS.test(`${table}.${col}`);
      if (words && ctx.staffNames) {
        const p = /employee|staff|subject/.test(col) || !/_by|actor|author|from/.test(col) ? subject : writer;
        return /email|address/.test(col) ? p.email : p.full_name;
      }
      if (/email|_address$/.test(col)) return `${this.text(side, table, col).toLowerCase()}@files.test`;
      if (/^entity_ref$|_entity_ref$/.test(col)) return `employee:${(subject || writer).employee_id}`;
      if (/_url$|^url$/.test(col)) return `https://files.test/${this.text(side, table, col)}`;
      if (d.def) return undefined;
      const s = this.text(side, table, col);
      return len ? s.slice(-len) : s;
    }
    if (type === "uuid") return d.required && !d.def ? require("crypto").randomUUID() : undefined;
    if (d.def && !/^numeric/.test(type)) return undefined;
    if (/^numeric/.test(type)) {
      const [p, sc] = (type.match(/\((\d+),(\d+)\)/) || [0, 30, 0]).slice(1).map(Number);
      return p - sc >= 9 && !/rate|percent|quantity|qty/.test(col) ? this.amount(side, table, col) : d.def ? undefined : 1;
    }
    if (/^(integer|bigint|smallint)/.test(type)) return d.required ? 1 : null;
    if (type === "boolean") return d.required ? false : null;
    if (/^(date|timestamp)/.test(type)) {
      // A closing stamp left empty keeps the record in the lists people read.
      if (!d.required && /(deleted|archived|killed|cancelled|trashed|revoked|closed|binned|read|removed|superseded|withdrawn|purge|expired|ended|resolved|completed)_?(at|on|after)?$/.test(col)) return null;
      const later = /(end|ends|expires|expiry|due|until|valid_to|effective_to|returned)/.test(col);
      const at = new Date(Date.now() + (later ? 20 : -3) * DAY + (this.n % 600) * 60000);
      return type === "date" ? at.toISOString().slice(0, 10) : at.toISOString();
    }
    if (/^time/.test(type)) return "09:00";
    if (type === "inet") return "192.0.2.7";
    if (/^jsonb?/.test(type)) return d.required ? "{}" : JSON.stringify({ note: this.text(side, table, col), ...(JSON_WITH_PEOPLE.test(`${table}.${col}`) ? { by: writer.full_name } : {}) });
    if (type === "bytea") return d.required ? Buffer.from("x") : null;
    return d.required && !d.def ? 1 : undefined;
  }

  /** Insert one row, easing what a rule of the table refuses, up to a limit. */
  async insert(t, ctx) {
    const v = {};
    for (const [col, d] of t.cols) {
      const x = await this.value(t, d, ctx);
      if (x !== undefined) v[col] = x;
    }
    let mode = "origin";
    let last = null;
    if (!this.saved) await this.c.query("SAVEPOINT fill");
    this.saved = true;
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const names = Object.keys(v);
      try {
        if (mode !== "origin") await this.c.query("SET LOCAL session_replication_role = replica");
        const { rows } = await this.c.query(
          `INSERT INTO ${ident(t.name)} (${names.map(ident).join(", ")}) VALUES (${names.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING *`,
          names.map((k) => v[k]));
        await this.c.query(`${mode === "origin" ? "" : "SET LOCAL session_replication_role = origin; "}RELEASE SAVEPOINT fill; SAVEPOINT fill`);
        return rows[0];
      } catch (err) {
        await this.c.query("ROLLBACK TO SAVEPOINT fill");
        last = err;
        if (!this.ease(t, v, err)) {
          // A business rule in a trigger (a locked paper, an unbalanced entry) is
          // not what is under test: the row goes in without it.
          if (mode === "origin") mode = "replica";
          else break;
        }
      }
    }
    const say = this.problems.get(t.name) || new Set();
    say.add(String(last && last.message).split("\n")[0].slice(0, 160));
    this.problems.set(t.name, say);
    return null;
  }

  /** Change the values a constraint refused. False when there is nothing left to try. */
  ease(t, v, err) {
    const drop = (col) => {
      const d = t.cols.get(col);
      if (!d || !(col in v)) return false;
      if (!d.required && v[col] !== null) { v[col] = null; return true; }
      if (d.def && v[col] !== null) { delete v[col]; return true; }
      return false;
    };
    if (err.code === "23514") {
      const k = t.checks.find((x) => x.name === err.constraint);
      if (!k) return false;
      const people = new Set(personColumns(t).map((p) => p.col));
      // People last: a row without its person proves nothing.
      const order = [...k.cols].sort((a, b) => people.has(a) - people.has(b) || t.enums.has(a) - t.enums.has(b));
      for (const col of order) if (drop(col)) return true;
      // Emptied and still refused: the rule wants something in one of them.
      for (const col of order) {
        const d = t.cols.get(col);
        if (v[col] !== null && v[col] !== undefined) continue;
        if (v[`${col}:asked`]) continue;
        const give = /^(date|timestamp)/.test(d.type) ? new Date().toISOString() : /^(numeric|int|small|big)/.test(d.type) ? 1 : /^(text|citext)/.test(d.type) ? "x".repeat(12) : undefined;
        if (give === undefined) continue;
        Object.defineProperty(v, `${col}:asked`, { value: true, enumerable: false });
        v[col] = give;
        return true;
      }
      return false;
    }
    if (err.code === "23502" && err.column) {
      if (v[err.column] !== null) return false;
      delete v[err.column];
      return true;
    }
    if (err.code === "23503") {
      const col = (String(err.detail).match(/Key \(([a-z_]+)\)/) || [])[1];
      return col ? drop(col) : false;
    }
    if (["22001", "22P02", "22003", "22007", "42804"].includes(err.code)) {
      const name = (String(err.message).match(/column "([a-z_]+)"/) || [])[1];
      if (name) return drop(name);
      const optional = Object.keys(v).filter((k) => !t.cols.get(k).required && v[k] !== null && typeof v[k] === "string");
      return optional.length ? drop(optional[optional.length - 1]) : false;
    }
    return false;
  }

  /** The rows one table gets for one side: each person once, each status once. */
  rowsFor(t, side) {
    const cols = personColumns(t);
    const team = PEOPLE.filter((p) => p.side === (side === "m" ? "a" : side) && this.among(p));
    const others = PEOPLE.filter((p) => p.side === (side === "a" ? "b" : "a") && !p.is_ceo);
    const withLogin = team.filter((p) => p.user_id);
    const status = ["status", "state", "work_status"].find((s) => t.enums.has(s)) || ["kind", "type"].find((s) => t.enums.has(s));
    const variants = status ? t.enums.get(status) : [null];
    const subjects = cols.filter((c) => c.required || c.of === "employee");
    const pool = subjects.some((c) => c.of === "app_user") ? withLogin : team;
    const kinds = [...t.enums].filter(([c]) => /(^|_)(kind|type)$/.test(c)).map(([, l]) => l.length);
    const count = AFTER.once.test(t.name) ? 1 : Math.min(12, Math.max(variants.length, ...kinds, subjects.length ? pool.length : 1));
    const out = [];
    for (let i = 0; i < count; i += 1) {
      const subject = pool[i % pool.length];
      const writer = withLogin[(i + 1) % withLogin.length];
      const people = new Map();
      cols.forEach((c, k) => {
        const isSubject = c === (subjects[0] || cols[0]);
        let p = isSubject ? subject : withLogin[(i + k + 1) % withLogin.length];
        // Mixed: one half of the columns is somebody from behind the wall.
        if (side === "m" && (k + i) % 2 === (cols.length > 1 ? 1 : 0)) {
          const reach = c.of === "app_user" ? others.filter((o) => o.user_id) : others;
          p = reach[(i + k) % reach.length];
        }
        if (p === subject && !isSubject && cols.length > 1) p = withLogin[(withLogin.indexOf(p) + 1) % withLogin.length];
        people.set(c.col, { ...c, person: p });
      });
      const loose = [...people.values()].map((x) => x.person);
      const actor = [...people.entries()].find(([col]) => /_by|actor|author|sender|created|user_id/.test(col));
      out.push({
        side, i, people, subject: people.size ? loose[0] : subject,
        writer: actor ? actor[1].person : side === "m" ? others.filter((o) => o.user_id)[i % 3] : writer,
        varies: status, variant: variants[i % variants.length],
        staffNames: cols.length > 0 || /_name|actor/.test([...t.cols.keys()].join(" ")) && AFTER.staffNames.test(t.name),
      });
    }
    return out;
  }

  async fillTable(t, side) {
    let done = 0;
    for (const ctx of this.rowsFor(t, side)) {
      const row = await this.insert(t, ctx);
      if (!row) continue;
      done += 1;
      if (!this.parents[side].has(t.name)) this.parents[side].set(t.name, row);
      ((this.ledger.sample[side] ||= {})[t.name] ||= []).push(row);
      const id = t.pk.length === 1 ? row[t.pk[0]] : null;
      if (id !== null && id !== undefined) {
        ((this.ledger.rows[side] ||= {})[t.name] ||= []).push(String(id));
      }
    }
    return done;
  }

  /** Every table, parents before children. */
  async fillAll(side, want = () => true) {
    const waiting = [...this.t.values()].filter((t) => !NEVER.test(t.name) && !["employee", "app_user", "corporate_entity", "scope"].includes(t.name) && want(t));
    const names = new Set(waiting.map((t) => t.name));
    const placed = new Set();
    const order = [];
    const place = (t, trail) => {
      if (placed.has(t.name) || trail.has(t.name)) return;
      trail.add(t.name);
      for (const fk of t.fks.values()) if (names.has(fk.table)) place(this.t.get(fk.table), trail);
      trail.delete(t.name);
      if (!placed.has(t.name)) { placed.add(t.name); order.push(t); }
    };
    waiting.forEach((t) => place(t, new Set()));
    // Two tables that point at each other: the first one waits for a second turn.
    let turn = order;
    for (let k = 0; k < 2; k += 1) {
      const again = [];
      for (const t of turn) {
        this.problems.delete(t.name);
        const n = await this.fillTable(t, side);
        const key = `${side}:${t.name}`;
        if (n) { this.ledger.filled.set(key, n); this.ledger.empty.delete(key); continue; }
        again.push(t);
        this.ledger.empty.set(key, [...(this.problems.get(t.name) || ["no reason given"])][0]);
      }
      turn = again;
    }
    await this.join(side);
    this.ledger.n = this.n;
  }

  /**
   * Two records that name each other in words, which no foreign key tells: an
   * approval and the leave it is about, a conversation and the lead it is linked to.
   */
  async join(side) {
    const of = (table) => (this.ledger.sample[side] || {})[table] || [];
    const leads = of("lead");
    for (const [i, thread] of of("email_thread").entries()) {
      if (!leads.length || i % 2 || /^lead:/.test(thread.entity_ref || "")) continue;
      thread.entity_ref = `lead:${leads[(i / 2) % leads.length].lead_id}`;
      await this.c.query("UPDATE email_thread SET entity_ref = $2 WHERE email_thread_id = $1", [thread.email_thread_id, thread.entity_ref]);
    }
    // A file somebody sent in a conversation, and one that came with an email of that lead.
    const papers = of("document_vault");
    for (const [i, sent] of of("comms_attachment").entries()) {
      if (!papers.length) break;
      sent.vault_id = papers[i % papers.length].doc_id;
      await this.c.query("UPDATE comms_attachment SET vault_id = $2, attachment_kind = 'VAULT' WHERE attachment_id = $1", [sent.attachment_id, sent.vault_id]);
    }
    const linked = new Set(of("email_thread").filter((x) => /^lead:/.test(x.entity_ref || "")).map((x) => x.email_thread_id));
    const letter = of("email_message").find((m) => linked.has(m.email_thread_id));
    const file = of("email_attachment")[0];
    if (letter && file) {
      file.email_message_id = letter.email_message_id;
      await this.c.query("UPDATE email_attachment SET email_message_id = $2, email_draft_id = NULL WHERE email_attachment_id = $1", [file.email_attachment_id, letter.email_message_id]);
    }
    // A client asked about a stage of their file, and somebody of ours answered.
    const files = new Map(of("dossier").map((d) => [d.dossier_id, d]));
    const answer = of("client_message").find((m) => m.direction === "STAFF" && m.author_user_id);
    for (const stage of answer ? of("milestone_instance") : []) {
      if (!(files.get(stage.dossier_id) || {}).client_id) continue;
      const about = [files.get(stage.dossier_id).client_id, stage.dossier_id, stage.milestone_instance_id];
      const says = "INSERT INTO client_message (client_id, dossier_id, milestone_instance_id, direction, body, author_user_id, author_email, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, now() - $8::interval)";
      await this.c.query(says, [...about, "CLIENT", "When does this stage end?", null, "someone@elsewhere.test", "2 hours"]);
      await this.c.query(says, [...about, "STAFF", answer.body, answer.author_user_id, answer.author_email, "1 hour"]);
    }
    const leaves = of("leave_request");
    for (const [i, task] of of("approval_task").entries()) {
      if (!leaves.length || /^leave_allowance:/.test(task.entity_ref || "")) continue;
      task.entity_ref = `leave_allowance:${leaves[i % leaves.length].leave_request_id}`;
      await this.c.query("UPDATE approval_task SET entity_ref = $2 WHERE approval_task_id = $1", [task.approval_task_id, task.entity_ref]);
    }
  }
}

/** The two companies, their scopes, roles and people. `sides` says whose people. */
async function addCompanies(c) {
  for (const [side, co] of Object.entries(COMPANIES)) {
    const { rows } = await c.query(
      `INSERT INTO corporate_entity (code, legal_name, trading_name, country_code, is_group_parent) VALUES ($1,$2,$2,$3,$4)
       ON CONFLICT (code) DO UPDATE SET legal_name = EXCLUDED.legal_name RETURNING entity_id`, [co.code, co.name, co.country, side === "a"]);
    co.entity_id = rows[0].entity_id;
    const s = await c.query("SELECT scope_id FROM scope WHERE entity_id = $1 ORDER BY created_at LIMIT 1", [co.entity_id]);
    co.scope_id = s.rows[0] ? s.rows[0].scope_id
      : (await c.query("INSERT INTO scope (entity_id, code, name) VALUES ($1,$2,$3) RETURNING scope_id", [co.entity_id, co.code, co.name])).rows[0].scope_id;
  }
  await c.query("INSERT INTO role (code, name) VALUES ('WALL_MAIL_CHAT', 'Mail and chat only') ON CONFLICT DO NOTHING");
  await c.query(
    `INSERT INTO permission (role_id, module_key, can_read, can_create, can_update)
     SELECT r.role_id, m, true, true, true FROM role r, unnest(ARRAY['MOD-00A','MOD-64','MOD-64S','MOD-64T','MOD-64V','MOD-72']) m
      WHERE r.code = 'WALL_MAIL_CHAT' ON CONFLICT DO NOTHING`);
  // Every right there is, except being the CEO: the reader with the most to lose sight of.
  await c.query("INSERT INTO role (code, name) VALUES ('WALL_EVERY_RIGHT', 'Every right') ON CONFLICT DO NOTHING");
  const { rows: rights } = await c.query("SELECT column_name AS n FROM information_schema.columns WHERE table_schema = 'live' AND table_name = 'permission' AND column_name LIKE 'can\\_%'");
  await c.query(
    `INSERT INTO permission (role_id, module_key, ${rights.map((x) => ident(x.n)).join(", ")})
     SELECT r.role_id, m.module_key, ${rights.map(() => "true").join(", ")} FROM role r, (SELECT DISTINCT module_key FROM permission) m
      WHERE r.code = 'WALL_EVERY_RIGHT' ON CONFLICT DO NOTHING`);
}

const keep = (ledger, side, table, row) => ((ledger.sample[side] ||= {})[table] ||= []).push(row);

async function addPeople(c, side, passwordHash, ledger, who = () => true) {
  const mine = PEOPLE.filter((p) => p.side === side);
  const boss = mine.find((p) => p.is_ceo);
  for (const p of mine) {
    if (!who(p) || p.employee_id) continue;
    const { rows } = await c.query(
      `INSERT INTO employee (entity_id, scope_id, full_name, department, job_title, employment_type, cnps_number, base_salary, salary_currency, bank_block, signatory_name,
          email, reports_to, hired_on, phone_desk, phone_mobile, staff_no, civility, maiden_name, date_of_birth, place_of_birth, father_name, mother_name, nationality,
          id_document_type, id_document_number, phone_whatsapp, personal_email, residence_address, residence_city, emergency_contact_name, emergency_contact_phone, niu, is_driver, avatar_ref)
       VALUES ($1,$2,$3,$4,$5,'PERMANENT',$6,$7,'XAF',$8,$3,$9,$10,'2025-01-06',$11,$12,$13,'MR',$14,$15,$16,$17,$18,'CM','CNI',$19,$20,$21,$22,'Douala',$23,$24,$25,$26,$27)
       RETURNING employee_id`,
      [COMPANIES[side].entity_id, COMPANIES[side].scope_id, p.full_name, p.department, `${p.department} lead`, p.cnps_number, p.base_salary,
        JSON.stringify({ bank_name: "Test Bank", account_number: p.account_number, iban: p.iban, account_name: p.full_name }), p.email,
        p === boss ? null : boss.employee_id, p.phone_desk, p.phone_mobile, p.staff_no, p.maiden_name, p.date_of_birth, p.place_of_birth, p.father_name, p.mother_name,
        p.id_document_number, p.phone_whatsapp, p.personal_email, p.residence_address, p.emergency_contact_name, p.emergency_contact_phone, p.niu,
        /Operations/.test(p.department), `avatars/${p.username}.png`]);
    p.employee_id = rows[0].employee_id;
    ledger.ids.set(p.employee_id, { side, key: p.key, what: "staff record id" });
    keep(ledger, side, "employee", { employee_id: p.employee_id, entity_id: COMPANIES[side].entity_id });
    if (!p.role) continue;
    await addLogin(c, p, passwordHash, ledger);
  }
  await c.query("UPDATE scope SET head_employee_id = $1 WHERE scope_id = $2", [boss.employee_id, COMPANIES[side].scope_id]);
}

/** A login. A CEO of the other company is all of them that a company may know of. */
async function addLogin(c, p, passwordHash, ledger) {
  const side = p.side;
  const u = await c.query(
    `INSERT INTO app_user (username, email, full_name, password_hash, employee_id, status, whatsapp_number, avatar_ref) VALUES ($1,$2,$3,$4,$5,'ACTIVE',$6,$7) RETURNING user_id`,
    [p.username, p.email, p.full_name, passwordHash, p.employee_id || null, p.phone_whatsapp, `avatars/${p.username}.png`]);
  p.user_id = u.rows[0].user_id;
  ledger.ids.set(p.user_id, { side, key: p.key, what: "account id" });
  keep(ledger, side, "app_user", { user_id: p.user_id, employee_id: p.employee_id, email: p.email });
  await c.query("INSERT INTO user_role (user_id, role_id) SELECT $1, role_id FROM role WHERE code = ANY($2)", [p.user_id, p.role === "SUPER_ADMIN" ? [p.role, "WALL_EVERY_RIGHT"] : [p.role]]);
}

/** Tables that can hold a person, for the coverage count. */
const personTables = (tables) => [...tables.values()].filter((t) => personColumns(t).length > 0 && !NEVER.test(t.name)).map((t) => t.name);

module.exports = { readSchema, personColumns, personTables, isAboutPeople, newLedger, Filler, addCompanies, addPeople, byKey };
