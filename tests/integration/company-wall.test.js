"use strict";
/**
 * The company wall (ACC-09), against a real schema: with the switch on, the
 * people of one company cannot see the people of another in the same workspace.
 *
 * Everything here reads as a login Postgres holds to the rules (see
 * helpers/company-wall.js for why that matters). Everything runs in one
 * transaction that is rolled back; self-skips without DATABASE_URL.
 */
const { ensureRole, world, turn, reader } = require("./helpers/company-wall");

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

d("The company wall", () => {
  let pool;
  let su;
  let w;
  let live;
  const one = async (sql, p) => (await su.query(sql, p)).rows[0];
  const ids = (...people) => people.map((p) => p.user).sort();
  let everyone;

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    su = await pool.connect();
    await ensureRole(su);
    await su.query("BEGIN");
    w = await world(su, "T1");
    everyone = [w.ann, w.abe, w.sue, w.sam, w.ceo];
    live = reader(su);
    await turn(su, true, { inTransaction: true });
  }, 60_000);
  afterAll(async () => {
    if (su) {
      await su.query("ROLLBACK");
      su.release();
    }
    if (pool) await pool.end();
  });

  // One failed statement must not fail every test after it.
  beforeEach(() => su.query("SAVEPOINT each_test"));
  afterEach(() => su.query("ROLLBACK TO SAVEPOINT each_test"));

  const USERS = "SELECT user_id FROM app_user WHERE user_id = ANY($1::uuid[]) ORDER BY 1";
  const users = (v) => live.list(v, USERS, [everyone.map((p) => p.user)]);
  const staff = (v) => live.list(v, "SELECT employee_id FROM employee WHERE employee_id = ANY($1::uuid[])", [everyone.map((p) => p.staff)]);

  describe("who sees whom", () => {
    it("shows a person their own company and the CEO, both ways", async () => {
      expect(await users(w.ann)).toEqual(ids(w.ann, w.abe, w.ceo));
      expect(await users(w.sue)).toEqual(ids(w.sue, w.sam, w.ceo));
    });

    it("shows a CEO everybody", async () => {
      expect(await users(w.ceo)).toEqual(ids(...everyone));
    });

    it("shows nobody to a connection nobody was named on, or named nonsense", async () => {
      expect(await users(null)).toEqual([]);
      expect(await users("SYSTEM ")).toEqual([]);
      expect(await users("00000000-0000-4000-8000-000000000000")).toEqual(ids(w.ceo));
      expect(await staff(null)).toEqual([]);
    });

    it("keeps a CEO's staff record, and so their pay, with their own company", async () => {
      expect((await staff(w.ann)).sort()).toEqual([w.ann.staff, w.abe.staff].sort());
      expect((await staff(w.sue)).sort()).toEqual([w.sue.staff, w.sam.staff, w.ceo.staff].sort());
    });

    it("lets background work read everybody", async () => {
      expect(await users("system")).toEqual(ids(...everyone));
    });

    it("leaves a login with no company seeing itself and the CEO, and seen by neither side", async () => {
      const lone = await one(
        "INSERT INTO live.app_user (email, full_name, password_hash, status) VALUES ('lone.t1@example.test', 'Lone T1', 'x', 'ACTIVE') RETURNING user_id");
      const seen = await live.list({ user: lone.user_id }, "SELECT user_id FROM app_user");
      expect(seen).toContain(lone.user_id);
      expect(seen).toContain(w.ceo.user);
      expect(seen).not.toContain(w.ann.user);
      for (const v of [w.ann, w.sue]) {
        expect(await live.list(v, "SELECT 1 FROM app_user WHERE user_id = $1", [lone.user_id])).toEqual([]);
      }
    });

    it("answers the same in TEST, for people who are always LIVE and staff who exist only there", async () => {
      const test = reader(su, { schema: "sandbox" });
      await su.query(
        "INSERT INTO sandbox.employee (full_name, entity_id, status, is_active) VALUES ('Only In Test North', $1, 'ACTIVE', true), ('Only In Test South', $2, 'ACTIVE', true)",
        [w.north.id, w.south.id]);
      const q = "SELECT full_name FROM employee WHERE full_name LIKE 'Only In Test %' ORDER BY 1";
      expect(await test.list(w.ann, q)).toEqual(["Only In Test North"]);
      expect(await test.list(w.sue, q)).toEqual(["Only In Test South"]);
      expect(await test.list(w.ceo, q)).toEqual(["Only In Test North", "Only In Test South"]);
      expect(await test.list(null, q)).toEqual([]);
    });
  });

  describe("what hangs from a person", () => {
    let run;
    beforeAll(async () => {
      for (const p of everyone) {
        await su.query("INSERT INTO live.attendance_log (employee_id, clock_in_at) VALUES ($1, now())", [p.staff]);
      }
      run = {};
      for (const [k, co, person] of [["n", w.north, w.abe], ["s", w.south, w.sam]]) {
        const r = await one("INSERT INTO live.payroll_run (entity_id, period_code, status) VALUES ($1, '2026-12', 'OPEN') RETURNING payroll_run_id AS id", [co.id]);
        const i = await one("INSERT INTO live.payroll_run_item (payroll_run_id, employee_id, gross, net_pay) VALUES ($1, $2, 100, 90) RETURNING payroll_run_item_id AS id", [r.id, person.staff]);
        run[k] = { run: r.id, item: i.id };
      }
    });

    it("hides clock-ins, payroll runs and pay lines of the other company", async () => {
      expect((await live.list(w.abe, "SELECT employee_id FROM attendance_log WHERE employee_id = ANY($1::uuid[])", [everyone.map((p) => p.staff)])).sort())
        .toEqual([w.ann.staff, w.abe.staff].sort());
      const runs = [run.n.run, run.s.run];
      expect(await live.list(w.abe, "SELECT payroll_run_id FROM payroll_run WHERE payroll_run_id = ANY($1::uuid[])", [runs])).toEqual([run.n.run]);
      expect(await live.list(w.sue, "SELECT payroll_run_id FROM payroll_run_item WHERE payroll_run_id = ANY($1::uuid[])", [runs])).toEqual([run.s.run]);
      expect(await live.list(w.ceo, "SELECT count(*)::int FROM payroll_run_item WHERE payroll_run_id = ANY($1::uuid[])", [runs])).toEqual([2]);
    });

    it("hides a filed paper by what it is about, and not a business paper", async () => {
      for (const ref of [`payslip:${run.s.item}`, `payslip:${run.n.item}`, `employee:${w.sue.staff}`, "invoice:7d3f0a52-0000-4000-8000-000000000001"]) {
        await su.query("INSERT INTO live.event_log (event_type_key, entity_ref) VALUES ('company.wall.test', $1)", [ref]);
      }
      const q = "SELECT split_part(entity_ref::text, ':', 1) || ':' || right(entity_ref::text, 4) FROM event_log WHERE event_type_key = 'company.wall.test' ORDER BY 1";
      const tail = (k, id) => `${k}:${id.slice(-4)}`;
      expect(await live.list(w.ann, q)).toEqual(["invoice:0001", tail("payslip", run.n.item)]);
      expect(await live.list(w.sue, q)).toEqual([tail("employee", w.sue.staff), "invoice:0001", tail("payslip", run.s.item)].sort());
    });
  });

  it("can look up every kind of record it knows, and answers no when it is nowhere", async () => {
    // Postgres does not check these lookups when the migration runs: a wrong
    // column name would only show as an error on the page that asks.
    const { rows: [{ src }] } = await su.query("SELECT pg_get_functiondef('live.company_wall_ref_ok'::regproc) AS src");
    const kinds = [...new Set([...src.split("NOT IN (")[1].split(")")[0].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]))];
    expect(kinds.length).toBeGreaterThan(35);
    for (const schema of ["live", "sandbox"]) {
      for (const kind of kinds) {
        const { rows } = await su.query(`SELECT ${schema}.company_wall_ref_ok($1, '{}', '{}', NULL) AS ok`, [`${kind}:7d3f0a52-0000-4000-8000-000000000001`]);
        // Two are named by what they contain; a group or a training that does not exist hides nothing.
        expect([kind, rows[0].ok]).toEqual([kind, ["comms_group", "training", "vacancy", "applicant", "job_applicant"].includes(kind)]);
      }
    }
  });

  it("knows every table that points at a person: behind the wall, or a trace with a reason", async () => {
    // A trace: a business record that says WHO only by an id. The row stays, and
    // its name is read through person_seen or staff_seen. If a new table fails
    // here, ask: is the row itself about a person, or lists them (give it the
    // policy in its own migration, doc/COMPANY_WALL.md), or is it business (add it)?
    const TRACES = {
      money: ["cash_count", "client_master", "costing_nudge", "costing_request_notice", "debt_reminder_person", "fx_rate_daily", "fx_sync_run",
        "regie_advance", "supplier_master", "tax_calendar", "treasury_account", "treasury_account_signatory"],
      sales: ["contact_enquiry", "contact_enquiry_response", "insight_article", "lead", "lead_activity", "quote_request", "quote_request_attachment"],
      operations: ["fleet_dispatch", "fleet_incident", "milestone_rebaseline_log", "q_ticket_reply"],
      companies: ["company_seal_holder", "entity_establishment", "entity_tax_registration"],
      "clients and their portal, whose users are not staff": ["client_message", "client_message_cursor", "client_notify_person", "portal_invite",
        "portal_login_code", "portal_passkey", "portal_push_subscription", "portal_session", "portal_user"],
      "mail, by who is on the mailbox": ["email_inbound_legacy", "email_message", "email_send_queue", "email_thread", "email_thread_lock", "email_thread_note", "email_thread_share"],
      "papers and their signatures": ["document_activity", "signature_mark", "signature_otp", "signature_party", "signature_render", "signing_password_guard", "signing_window"],
      "never listed to anybody": ["idempotency_key"],
    };
    const { rows } = await su.query(
      `SELECT DISTINCT c.relname AS t FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
        WHERE c.relnamespace = 'live'::regnamespace AND c.relkind IN ('r', 'p') AND NOT c.relispartition
          AND a.atttypid = 'uuid'::regtype AND a.attname ~ '(^|_)(user|employee)_id$'
          AND NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid AND p.polname = 'company_wall')`);
    expect(rows.map((r) => r.t).sort()).toEqual(Object.values(TRACES).flat().sort());
  });

  it("hides the other company's people in the lists that name them", async () => {
    const ask = await one("INSERT INTO live.reading_request (shelf, document_id, edition_id, due_on, asked_by) VALUES ('own', gen_random_uuid(), gen_random_uuid(), CURRENT_DATE, $1) RETURNING request_id AS id", [w.ceo.user]);
    await su.query("INSERT INTO live.reading_request_person (request_id, user_id) VALUES ($1, $2), ($1, $3)", [ask.id, w.ann.user, w.sue.user]);
    expect(await live.list(w.ann, "SELECT user_id FROM reading_request_person WHERE request_id = $1", [ask.id])).toEqual([w.ann.user]);
    for (const p of [w.ann, w.sue]) {
      await su.query("INSERT INTO live.entity_person (entity_id, role, full_name, employee_id) SELECT entity_id, 'OFFICER', full_name, employee_id FROM live.employee WHERE employee_id = $1", [p.staff]);
    }
    expect(await live.list(w.sue, "SELECT employee_id FROM entity_person WHERE employee_id = ANY($1::uuid[])", [[w.ann.staff, w.sue.staff]])).toEqual([w.sue.staff]);
  });

  describe("chat, calls, tasks and the audit log", () => {
    const group = async (kind, ...people) => {
      const g = await one("INSERT INTO live.comms_group (name, kind) VALUES ('wall', $1) RETURNING group_id AS id", [kind]);
      for (const p of people) {
        await su.query("INSERT INTO live.comms_member (group_id, user_id) VALUES ($1, $2)", [g.id, p.user]);
        await su.query("INSERT INTO live.comms_message (group_id, sender_user_id, body) VALUES ($1, $2, $3)", [g.id, p.user, `from ${p.name}`]);
      }
      return g.id;
    };

    it("hides a chat between hidden people, and a hidden member and their words in a mixed group", async () => {
      const south = await group("DIRECT", w.sue, w.sam);
      const mixed = await group("GROUP", w.ann, w.sue, w.ceo);
      const withCeo = await group("DIRECT", w.ann, w.ceo);
      const groups = [south, mixed, withCeo];
      const q = "SELECT group_id FROM comms_group WHERE group_id = ANY($1::uuid[])";
      expect((await live.list(w.ann, q, [groups])).sort()).toEqual([mixed, withCeo].sort());
      expect((await live.list(w.sue, q, [groups])).sort()).toEqual([south, mixed].sort());
      expect(await live.list(w.ann, "SELECT count(*)::int FROM comms_message WHERE group_id = $1", [south])).toEqual([0]);
      expect((await live.list(w.ann, "SELECT user_id FROM comms_member WHERE group_id = $1", [mixed])).sort()).toEqual(ids(w.ann, w.ceo));
      expect((await live.list(w.ann, "SELECT body FROM comms_message WHERE group_id = $1", [mixed])).sort())
        .toEqual([`from ${w.ann.name}`, `from ${w.ceo.name}`]);
    });

    it("tells of a message only the members who may see its author, a scheduled one sent by a job included", async () => {
      const repo = require("../../src/modules/smartcomm/smartcomm.repo");
      const mixed = await group("GROUP", w.ann, w.abe, w.sue, w.sam, w.ceo);
      for (const viewer of [w.sue, "system"]) {
        const told = await live.as(viewer, () => repo.memberUserIds(su, mixed, w.sue.user));
        expect(told.sort()).toEqual(ids(w.sam, w.ceo));
      }
      expect((await live.as(w.ceo, () => repo.memberUserIds(su, mixed, w.ceo.user))).sort()).toEqual(ids(w.ann, w.abe, w.sue, w.sam));
      const strangers = async (p) => (await live.list("system", "SELECT unnest(live.company_wall_strangers($1))", [p && p.user])).filter((id) => ids(...everyone).includes(id)).sort();
      expect(await strangers(w.ann)).toEqual(ids(w.sue, w.sam));
      expect(await strangers(w.sam)).toEqual(ids(w.ann, w.abe));
      expect(await strangers(w.ceo)).toEqual([]);
      expect(await strangers(null)).toEqual([]);
    });

    it("lets the CEO write to either side, and neither side write to the other", async () => {
      const g = await group("DIRECT", w.ceo, w.ann);
      const msg = "INSERT INTO comms_message (group_id, sender_user_id, body) VALUES ($1, $2, 'hello') RETURNING message_id";
      expect(await live.code(w.ceo, msg, [g, w.ceo.user])).toBeNull();
      expect(await live.code(w.ann, msg, [g, w.ann.user])).toBeNull();
      // Being added to a conversation with somebody hidden is refused as a write.
      const other = await group("DIRECT", w.sue, w.sam);
      expect(await live.code(w.ann, msg, [other, w.ann.user])).toBe("42501");
      expect(await live.code(w.ann, "INSERT INTO comms_member (group_id, user_id) VALUES ($1, $2)", [g, w.sue.user])).toBe("42501");
    });

    it("hides a task between hidden people and keeps one given to the reader", async () => {
      const task = async (by, to, title) => su.query("INSERT INTO live.task (title, created_by, assigned_to) VALUES ($1, $2, $3)", [title, by.user, to.user]);
      await task(w.sue, w.sam, "wall south");
      await task(w.ceo, w.ann, "wall from the ceo");
      await task(w.ann, w.abe, "wall north");
      const q = "SELECT title FROM task WHERE title LIKE 'wall %' ORDER BY 1";
      expect(await live.list(w.ann, q)).toEqual(["wall from the ceo", "wall north"]);
      expect(await live.list(w.sam, q)).toEqual(["wall south"]);
    });

    it("writes an audit line whoever it is about, keeps its seal unbroken, and hides it from the other side", async () => {
      const write = "INSERT INTO immutable_ledger (actor_user_id, action, entity_ref, after_json) VALUES ($1, 'wall_test', $2, $3)";
      await live.rows(w.ann, write, [w.ann.user, `employee:${w.abe.staff}`, "{}"]);
      await live.rows(w.sue, write, [w.sue.user, `employee:${w.sam.staff}`, "{}"]);
      await live.rows(w.ann, write, [w.ann.user, `invoice:${w.abe.staff}`, JSON.stringify({ employee_id: w.sam.staff })]);
      const all = (await su.query("SELECT before_hash, after_hash, entity_ref FROM live.immutable_ledger WHERE action = 'wall_test' ORDER BY created_at, ledger_id")).rows;
      expect(all).toHaveLength(3);
      const seals = new Set(all.map((r) => r.after_hash));
      expect(all.filter((r) => seals.has(r.before_hash))).toHaveLength(2);
      const q = "SELECT entity_ref FROM immutable_ledger WHERE action = 'wall_test' ORDER BY 1";
      expect(await live.list(w.abe, q)).toEqual([`employee:${w.abe.staff}`]);
      expect(await live.list(w.sam, q)).toEqual([`employee:${w.sam.staff}`]);
    });
  });

  describe("writing still works for the reader's own company", () => {
    it("adds a staff member, reads them back, changes them and upserts", async () => {
      const rows = await live.rows(w.abe,
        "INSERT INTO employee (full_name, entity_id, status, is_active) VALUES ('New North', $1, 'ACTIVE', true) RETURNING employee_id, entity_id", [w.north.id]);
      expect(rows[0].entity_id).toBe(w.north.id);
      expect(await live.rows(w.abe, "UPDATE employee SET job_title = 'Clerk' WHERE employee_id = $1 RETURNING job_title", [rows[0].employee_id])).toEqual([{ job_title: "Clerk" }]);
      expect(await live.code(w.abe, "INSERT INTO attendance_log (employee_id, clock_in_at) VALUES ($1, now()) RETURNING attendance_id", [rows[0].employee_id])).toBeNull();
      const pref = "INSERT INTO comms_user_presence (user_id, last_seen_at) VALUES ($1, now()) ON CONFLICT (user_id) DO UPDATE SET last_seen_at = now() RETURNING user_id";
      expect(await live.code(w.abe, pref, [w.abe.user])).toBeNull();
      expect(await live.code(w.abe, pref, [w.abe.user])).toBeNull();
    });

    it("keeps the copies TEST holds of them", async () => {
      await live.rows(w.abe, "UPDATE employee SET job_title = 'Followed' WHERE employee_id = $1", [w.ann.staff]);
      expect((await su.query("SELECT job_title FROM sandbox.employee WHERE employee_id = $1", [w.ann.staff])).rows).toEqual([{ job_title: "Followed" }]);
    });

    it("keeps the checks that must read every row able to, in both schemas", async () => {
      // A later migration that replaces one of these must write SECURITY
      // DEFINER again, or it would judge by what the writer may see.
      const { rows } = await su.query(
        `SELECT n.nspname || '.' || p.proname AS f FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname IN ('live', 'sandbox') AND NOT p.prosecdef
            AND p.proname IN ('ledger_chain_hash', 'comms_history_chain', 'sandbox_follow_live', 'sandbox_follow_live_scope', 'user_role_personal_owner', 'assert_one_exit')`);
      expect(rows).toEqual([]);
    });

    it("refuses to add, move or touch somebody across", async () => {
      expect(await live.code(w.abe, "INSERT INTO employee (full_name, entity_id, status) VALUES ('Spy', $1, 'ACTIVE')", [w.south.id])).toBe("42501");
      expect(await live.code(w.abe, "UPDATE employee SET entity_id = $1 WHERE employee_id = $2", [w.south.id, w.ann.staff])).toBe("42501");
      expect(await live.rows(w.abe, "UPDATE employee SET base_salary = 1 WHERE employee_id = $1 RETURNING 1", [w.sam.staff])).toEqual([]);
      expect(await live.rows(w.abe, "DELETE FROM employee WHERE employee_id = $1 RETURNING 1", [w.sam.staff])).toEqual([]);
    });

    it("keeps a record that points at somebody hidden: the reference still holds", async () => {
      // A foreign key is checked as the table's owner, whom no rule stops.
      const id = (await one("INSERT INTO live.task (title, created_by, assigned_to) VALUES ('wall ref', $1, $2) RETURNING task_id", [w.sue.user, w.ann.user])).task_id;
      expect(await live.rows(w.ann, "UPDATE task SET status = status WHERE task_id = $1 RETURNING created_by", [id])).toEqual([{ created_by: w.sue.user }]);
    });
  });

  describe("everybody added has a company", () => {
    const wall = require("../../src/services/tenant/company-wall.service");
    const put = (who, wanted) => live.as(who, () => wall.companyFor(su, wanted)).catch((e) => e.code);
    const login = (who, record) => live.as(who, () => wall.assertHasCompany(su, record)).then(() => "fine", (e) => e.code);

    it("puts new staff in the reader's own company, asks a CEO which, and lets only a CEO choose the other", async () => {
      expect(await put(w.abe, undefined)).toBe(w.north.id);
      expect(await put(w.abe, w.north.id)).toBe(w.north.id);
      expect(await put(w.abe, w.south.id)).toBe("CEO_ONLY");
      expect(await put(w.ceo, w.north.id)).toBe(w.north.id);
      expect(await put(w.ceo, undefined)).toBe("COMPANY_NEEDED");
      expect([await login(w.ceo, null), await login(w.abe, null), await login(w.abe, w.ann.staff)]).toEqual(["COMPANY_NEEDED", "COMPANY_NEEDED", "fine"]);
    });

    it("asks nothing with the wall off", async () => {
      await turn(su, false, { inTransaction: true });
      expect(await put(w.abe, undefined)).toBeUndefined();
      expect(await put(w.abe, w.south.id)).toBe(w.south.id);
      expect(await login(w.abe, null)).toBe("fine");
    });
  });

  describe("departments, whose names say what the other company does", () => {
    const wall = require("../../src/services/tenant/company-wall.service");
    const add = async (code, entity = null, parent = null) => (await one(
      "INSERT INTO live.scope (code, name, entity_id, parent_scope_id) VALUES ($1, $2, $3, $4) RETURNING scope_id AS id", [`${code}T1`, code, entity, parent])).id;
    const place = (p, scope) => su.query("UPDATE live.employee SET scope_id = $2 WHERE employee_id = $1", [p.staff, scope]);
    const seen = async (v, map) => {
      const got = await live.list(v, "SELECT scope_id FROM scope WHERE scope_id = ANY($1::uuid[])", [Object.values(map)]);
      return Object.keys(map).filter((k) => got.includes(map[k])).sort();
    };

    it("belong, with no company on them, to the company of the people in and under them", async () => {
      const t = {};
      t.head = await add("HEAD");
      t.north = await add("NORTH", w.north.id, t.head);
      t.sales = await add("SALES", null, t.head);
      t.desk = await add("DESK", null, t.sales);
      t.empty = await add("EMPTY", null, t.sales);
      t.board = await add("BOARD", null, t.head);
      t.free = await add("FREE");
      await place(w.ann, t.north);
      await place(w.sue, t.desk);
      await place(w.ceo, t.board);
      expect(await seen(w.ann, t)).toEqual(["board", "free", "head", "north"]);
      expect(await seen(w.sue, t)).toEqual(["board", "desk", "empty", "free", "head", "sales"]);
      expect(await seen(w.ceo, t)).toEqual(Object.keys(t).sort());
      // Shared, it is on both charts.
      await place(w.abe, t.sales);
      expect(await seen(w.ann, t)).toEqual(["board", "empty", "free", "head", "north", "sales"]);
    });

    it("carry their audit lines and their vacancies with them", async () => {
      const desk = await add("DESK");
      const gone = "00000000-0000-4000-8000-0000000000aa";
      await place(w.sue, desk);
      await su.query("INSERT INTO live.immutable_ledger (action, module_key, entity_ref, after_json) SELECT 'scope.created', 'MOD-67', 'scope:' || x, '{}' FROM unnest($1::text[]) x", [[desk, gone]]);
      await su.query("INSERT INTO live.vacancy (title, scope_id) VALUES ('Desk clerk T1', $1)", [desk]);
      const lines = (v) => live.list(v, "SELECT entity_ref FROM immutable_ledger WHERE entity_ref = ANY($1::text[])", [[`scope:${desk}`, `scope:${gone}`]]);
      const roles = (v) => live.list(v, "SELECT title FROM vacancy WHERE title = 'Desk clerk T1'");
      expect([await lines(w.ann), await roles(w.ann)]).toEqual([[], []]);
      expect([await lines(w.sue), await roles(w.sue)]).toEqual([[`scope:${desk}`], ["Desk clerk T1"]]);
      expect(await lines(w.ceo)).toHaveLength(2);
    });

    it("are added to the adder's company, or the one above, and a CEO chooses", async () => {
      const north = await add("NORTH", w.north.id);
      const put = (who, wanted, under) => live.as(who, () => wall.companyForDepartment(su, wanted, under)).catch((e) => e.code);
      expect(await put(w.abe, undefined, null)).toBe(w.north.id);
      expect(await put(w.abe, w.south.id, null)).toBe("CEO_ONLY");
      expect(await put(w.ceo, undefined, north)).toBe(w.north.id);
      expect(await put(w.ceo, w.south.id, null)).toBe(w.south.id);
      expect(await put(w.ceo, undefined, null)).toBeNull();
      await turn(su, false, { inTransaction: true });
      expect(await put(w.abe, undefined, null)).toBeUndefined();
    });

    it("are printed one company at a time by a CEO, and as one chart by everybody else", async () => {
      const chart = require("../../src/modules/master/employees/employees.orgchart");
      const apart = (v) => live.as(v, () => chart.companiesApart(su));
      expect((await apart(w.ceo)).map((c) => c.entity_id)).toEqual(expect.arrayContaining([w.north.id, w.south.id]));
      expect(await apart(w.ann)).toEqual([]);
      const rows = await live.as(w.ceo, async () => ({ departments: await chart.departmentRows(su), people: await chart.peopleRows(su) }));
      const north = chart.ofCompany(rows, w.north.id).people.map((p) => p.employee_id);
      expect(north).toEqual(expect.arrayContaining([w.ann.staff, w.abe.staff]));
      expect(north).not.toContain(w.sue.staff);
      await turn(su, false, { inTransaction: true });
      expect(await apart(w.ceo)).toEqual([]);
    });
  });

  describe("nobody opens the gate for themselves", () => {
    const give = "INSERT INTO user_role (user_id, role_id) SELECT $1, role_id FROM role WHERE code = 'CEO'";

    it("refuses the CEO role from anybody but a CEO, a Super Admin included", async () => {
      expect(await live.code(w.ann, give, [w.ann.user])).toBe("42501");
      expect(await live.code(w.ann, give, [w.abe.user])).toBe("42501");
      expect(await live.code(w.ceo, give, [w.sam.user])).toBeNull();
    });

    it("refuses to rename a role into CEO, or to take the CEO's away", async () => {
      // The reserved code has a rule of its own, which may answer first.
      expect(["42501", "23514"]).toContain(await live.code(w.ann, "UPDATE role SET code = 'CEO' WHERE code = 'HR'"));
      expect(await live.code(w.ann, "UPDATE role SET name = 'Anybody' WHERE code = 'CEO'")).toBe("42501");
      expect(await live.code(w.ann, "DELETE FROM user_role WHERE user_id = $1", [w.ceo.user])).toBe("42501");
    });

    it("refuses to change how a CEO signs in, or to join a login to the other company", async () => {
      expect(await live.code(w.ann, "UPDATE app_user SET password_hash = 'y' WHERE user_id = $1", [w.ceo.user])).toBe("42501");
      expect(await live.code(w.ann, "UPDATE app_user SET email = 'mine@example.test' WHERE user_id = $1", [w.ceo.user])).toBe("42501");
      expect(await live.code(w.ann, "UPDATE app_user SET employee_id = $1 WHERE user_id = $2", [w.sam.staff, w.ann.user])).toBe("42501");
    });

    it("refuses the switch itself to the app, and to turn the rules off", async () => {
      expect(await live.code(w.ann, "UPDATE feature_state SET state = 'off' WHERE feature_key = 'company_wall'")).toBe("42501");
      expect(await live.code(w.ann, "ALTER TABLE employee DISABLE ROW LEVEL SECURITY")).toBe("42501");
      expect(await live.code(w.ann, "SET LOCAL row_security = off; SELECT * FROM employee")).toBe("42501");
    });
  });

  describe("the names that stand on a record the reader may open", () => {
    it("shows the company in place of somebody hidden, with nothing else of them", async () => {
      const q = "SELECT * FROM person_seen WHERE user_id = $1";
      const [hidden] = await live.rows(w.ann, q, [w.sue.user]);
      expect(hidden).toEqual({
        user_id: w.sue.user, full_name: w.south.name, email: null, username: null, employee_id: null,
        avatar_ref: null, whatsapp_number: null, status: null, behind_wall: true,
      });
      const [own] = await live.rows(w.ann, q, [w.abe.user]);
      expect(own).toMatchObject({ full_name: w.abe.name, email: w.abe.email, behind_wall: false });
      const [ceo] = await live.rows(w.ann, q, [w.ceo.user]);
      expect(ceo).toMatchObject({ full_name: w.ceo.name, behind_wall: false });
    });

    it("shows a CEO's card from the staff side, never the record behind it", async () => {
      const q = "SELECT * FROM staff_seen WHERE employee_id = $1";
      const [ceo] = await live.rows(w.ann, q, [w.ceo.staff]);
      expect(ceo).toMatchObject({ full_name: w.ceo.name, job_title: "Officer", staff_no: null, behind_wall: false });
      const [hidden] = await live.rows(w.ann, q, [w.sam.staff]);
      expect(hidden).toMatchObject({ full_name: w.south.name, job_title: null, email: null, staff_no: null, behind_wall: true });
    });

    it("shows nobody by name to a connection nobody was named on", async () => {
      const names = await live.list(null, "SELECT full_name FROM person_seen WHERE user_id = ANY($1::uuid[])", [ids(...everyone)]);
      expect(new Set(names)).toEqual(new Set([w.north.name, w.south.name]));
    });

    it("keeps a record's history whole: a hidden author's line stays, with their company and nothing of what they wrote about people", async () => {
      const ref = `lead:${w.ann.user}`;
      const line = "INSERT INTO live.immutable_ledger (actor_user_id, actor_name_snapshot, action, entity_ref, after_json) VALUES ($1, $2, $3, $4, $5)";
      await su.query(line, [w.sue.user, w.sue.name, "wall_saved", ref, JSON.stringify({ stage: "WON" })]);
      await su.query(line, [w.ann.user, w.ann.name, "wall_opened", ref, "{}"]);
      await su.query(line, [w.sue.user, w.sue.name, "wall_about_staff", `employee:${w.sam.staff}`, "{}"]);
      await su.query("INSERT INTO live.event_log (event_type_key, entity_ref, actor_user_id) VALUES ('wall.saved', $1, $2)", [ref, w.sue.user]);
      const q = "SELECT l.action, l.actor_name_snapshot AS name, l.behind_wall, p.full_name FROM ledger_seen l LEFT JOIN person_seen p ON p.user_id = l.actor_user_id WHERE l.action LIKE 'wall_%' ORDER BY 1";
      const seen = await live.rows(w.ann, q);
      expect(seen.map((r) => [r.action, r.behind_wall])).toEqual([["wall_opened", false], ["wall_saved", true]]);
      expect(seen[1].name).toBe(w.south.name);
      expect(JSON.stringify(seen)).not.toContain(w.sue.name);
      expect(await live.list(w.sam, "SELECT action FROM ledger_seen WHERE action LIKE 'wall_%' ORDER BY 1")).toEqual(["wall_about_staff", "wall_opened", "wall_saved"]);
      expect(await live.list(w.ann, "SELECT count(*)::int FROM event_seen WHERE event_type_key = 'wall.saved'")).toEqual([1]);
      expect(await live.list(w.ann, "SELECT count(*)::int FROM event_log WHERE event_type_key = 'wall.saved'")).toEqual([0]);
    });

    it("cannot be written through", async () => {
      expect(await live.code(w.ann, "UPDATE person_seen SET full_name = 'x' WHERE user_id = $1", [w.sue.user])).not.toBeNull();
      expect(await live.code(w.ann, "DELETE FROM staff_seen WHERE employee_id = $1", [w.sam.staff])).not.toBeNull();
    });
  });

  describe("switched off", () => {
    it("puts every rule back to sleep and shows everybody again, named or not", async () => {
      const out = await turn(su, false, { inTransaction: true });
      expect(out.on).toBe(false);
      expect(out.changed).toBeGreaterThan(200);
      const { rows } = await su.query("SELECT count(*)::int AS n FROM pg_class WHERE relrowsecurity AND relnamespace IN ('live'::regnamespace, 'sandbox'::regnamespace)");
      expect(rows[0].n).toBe(0);
      expect(await users(w.ann)).toEqual(ids(...everyone));
      expect(await users(null)).toEqual(ids(...everyone));
      expect((await turn(su, false, { inTransaction: true })).changed).toBe(0);
    });
  });
});
