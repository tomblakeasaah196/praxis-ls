"use strict";

/**
 * Every look-up of the assistant (a manifest's `reads`), asked on a REAL
 * database (owner, 31/12/2026).
 *
 * Three of them had never answered: a vacancy's applicants, a tax place's codes,
 * an order's lines. They were handed the whole question where they take one id,
 * and the database refused it. Looking for others found 39 of the 353 that lost
 * on the way what they were asked with, and most said nothing: one company's
 * result was every company's, a file far over its budget was "0 spent". Nothing
 * had ever asked them the way the assistant does.
 *
 * So each one is asked here through the assistant's own path (`buildExecutorMap`
 * and `runRead`), whatever it is and whoever wrote it:
 *
 *   - with nothing: it answers, or says what it needs to be told;
 *   - about a record that is not there: it says so, or is empty. It never breaks,
 *     and never hands the whole question to the database;
 *   - with everything it says it takes: it uses each one of them;
 *   - with something it has no use for: it says so, never silently;
 *   - in somebody else's name: the name goes nowhere. The question is written by
 *     a model, so whose things are read is never the question's to say.
 *
 * And the ones that were repaired give the answer of their own page, about the
 * record that was asked and not another (`LIKE_ITS_PAGE`).
 *
 * The same lists are what a card the assistant prepares chooses from, so they are
 * asked that way too: with the record the card is about, and by somebody who may
 * open none of them.
 *
 * `src/services/ai/read-facts.js` has the rule, and
 * `tests/unit/ai-read-contract.test.js` the half of it a manifest shows as it is
 * written.
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant; self-skips
 * otherwise. Everything happens in one transaction that is rolled back.
 */

require("../../src/shared/http/async-safe");
const express = require("express");
const request = require("supertest");
const { nested } = require("../helpers/nested-transaction");
const { loadManifests, buildCatalogue, buildExecutorMap, syncCatalogue } = require("../../src/services/ai/action-registrar");
const { sourcesOf, watched } = require("../../src/services/ai/read-facts");
const { runRead } = require("../../src/services/ai/read-runner");
const { rowsOf } = require("../../src/services/ai/datasets");
const { buildFieldMeta, choicesFrom } = require("../../src/services/ai/action-fields");
const { SIGNED_IN } = require("../../src/services/ai/action-authz");
const { PICK_LISTS } = require("../../src/middleware/pick-list");

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

jest.mock("../../src/middleware/auth", () => ({
  ...jest.requireActual("../../src/middleware/auth"),
  authMiddleware: (_req, _res, next) => next(),
}));

/** Everything twice, `a` and `b`, so the answer about one is seen not to be the answer about both. */
const KINDS = ["entity", "client", "dossier", "vacancy", "applicant", "place", "order", "item", "training", "employee", "journal", "period", "entry", "dictionary", "treasury", "workflow", "costing", "invoice", "owner"];
const side = (letter) => Object.fromEntries(KINDS.map((k, n) => [k, `${letter.repeat(8)}-0000-4000-8000-${String(n + 1).padStart(12, "0")}`]));
const a = side("a");
const b = side("b");
const ME = "cccccccc-0000-4000-8000-000000000001";
const SOMEBODY_ELSE = "cccccccc-0000-4000-8000-000000000002";
const NOBODY = "00000000-0000-4000-8000-00000000dead";
const SECRET = "Zanzibar secret";

const person = (id, name) => [
  "INSERT INTO app_user (user_id, email, full_name, password_hash, status) VALUES ($1, $2, $3, 'x', 'ACTIVE')", [id, `${name.toLowerCase().replace(/ /g, "-")}@example.test`, name],
];

/** One side: `n` is 1 for `a` and 2 for `b`, in how many there are and in every amount. */
const seedsOf = (s, n) => [
  ["INSERT INTO corporate_entity (entity_id, code, legal_name, country_code, registration_status) VALUES ($1, $2, $3, 'CM', 'ACTIVE')", [s.entity, `ZZ${n}`, `Zanzibar ${n}`]],
  ["INSERT INTO client_master (client_id, name, country_code) VALUES ($1, $2, 'CM')", [s.client, `Zanzibar Client ${n}`]],
  ["INSERT INTO dossier (dossier_id, ref, client_id, entity_id, status) VALUES ($1, $2, $3, $4, 'OPEN')", [s.dossier, `ZZF-${n}`, s.client, s.entity]],
  ["INSERT INTO cost_entry (dossier_id, amount) SELECT $1::uuid, $2::numeric * g FROM generate_series(1, $3::int) g", [s.dossier, n * 1000, n]],
  ["INSERT INTO employee (employee_id, full_name, entity_id, is_active) VALUES ($1, $2, $3, true)", [s.employee, `Zanzibar Person ${n}`, s.entity]],
  ["INSERT INTO vacancy (vacancy_id, title, status, entity_id) VALUES ($1, $2, 'OPEN', $3)", [s.vacancy, `Zanzibar Post ${n}`, s.entity]],
  ["INSERT INTO job_applicant (applicant_id, vacancy_id, full_name) VALUES ($1, $2, $3)", [s.applicant, s.vacancy, `Zanzibar Applicant ${n}`]],
  ["INSERT INTO tax_jurisdiction (jurisdiction_id, name, country_code, currency) VALUES ($1, $2, 'CM', 'XAF')", [s.place, `Zanzibar Place ${n}`]],
  ["INSERT INTO tax_code (jurisdiction_id, code, kind, rate_percent, effective_from) VALUES ($1, 'ZZVAT', 'VAT', $2, '2020-01-01')", [s.place, n * 10]],
  ["INSERT INTO inventory_item (inventory_item_id, description, qty_on_hand) VALUES ($1, $2, 10)", [s.item, `Zanzibar Goods ${n}`]],
  ["INSERT INTO stock_movement (inventory_item_id, movement_kind, qty) VALUES ($1, 'INBOUND', $2)", [s.item, n]],
  ["INSERT INTO outbound_order (outbound_order_id, dossier_id, client_id) VALUES ($1, $2, $3)", [s.order, s.dossier, s.client]],
  ["INSERT INTO outbound_line (outbound_order_id, inventory_item_id, qty) VALUES ($1, $2, $3)", [s.order, s.item, n]],
  ["INSERT INTO training (training_id, title, status) VALUES ($1, $2, 'SCHEDULED')", [s.training, `Zanzibar Training ${n}`]],
  ["INSERT INTO training_attendance (training_id, employee_id) VALUES ($1, $2)", [s.training, s.employee]],
  ["INSERT INTO journal (journal_id, code, name, entity_id) VALUES ($1, 'ZZ', 'Zanzibar', $2)", [s.journal, s.entity]],
  ["INSERT INTO accounting_period (period_id, entity_id, code, starts_on, ends_on, status) VALUES ($1, $2, '2026', '2026-01-01', '2026-12-31', 'OPEN')", [s.period, s.entity]],
  ["INSERT INTO journal_entry (entry_id, journal_id, entity_id, period_id, entry_no, entry_date, status, source, source_doc_ref) VALUES ($1, $2, $3, $4, 1, $5, 'draft', 'HUMAN_MANUAL', 'test:zanzibar')", [s.entry, s.journal, s.entity, s.period, n === 1 ? "2026-11-10" : "2026-12-10"]],
  [`INSERT INTO journal_line (entry_id, dossier_id, account_code, debit, credit, line_no) VALUES
      ($1, $3, '4111', $2::numeric * 1000, 0, 1), ($1, $3, '7061', 0, $2::numeric * 700, 2), ($1, $3, '4431', 0, $2::numeric * 300, 3)`, [s.entry, n, s.dossier]],
  ["UPDATE journal_entry SET status = 'validated', validated_at = now() WHERE entry_id = $1", [s.entry]],
  ["INSERT INTO invoice (invoice_id, entity_id, client_id, dossier_id, type, status, issued_on, payment_due_on, total_ttc, service_ht) VALUES ($1, $2, $3, $4, 'FINAL', 'POSTED_LOCKED', '2026-01-10', '2026-02-10', $5, $5)", [s.invoice, s.entity, s.client, s.dossier, n * 5000]],
  ["INSERT INTO dictionary_item (dictionary_item_id, code, label_fr, label_en, category, direction) VALUES ($1, $2, $3, $3, 'service', 'EXPENSE')", [s.dictionary, `ZZ-${n}`, `Zanzibar Charge ${n}`]],
  ["INSERT INTO expense_rate (dictionary_item_id, rate, currency, effective_from) VALUES ($1, $2, 'XAF', '2020-01-01')", [s.dictionary, n * 250]],
  ["INSERT INTO treasury_account (treasury_account_id, entity_id, kind, label, coa_code) VALUES ($1, $2, 'BANK', $3, '5211')", [s.treasury, s.entity, `Zanzibar Bank ${n}`]],
  ["INSERT INTO bank_statement (treasury_account_id, entity_id, source_kind, file_hash, status) VALUES ($1, $2, 'CSV', $3, 'PARSED')", [s.treasury, s.entity, `zz-${n}`]],
  ["INSERT INTO cash_count (treasury_account_id, entity_id, counted_on, currency, counted_total, status) VALUES ($1, $2, '2026-12-01', 'XAF', $3, 'DRAFT')", [s.treasury, s.entity, n * 100]],
  ["INSERT INTO workflow (workflow_id, event_type_id, name) SELECT $1, event_type_id, $2 FROM event_type ORDER BY event_type_id LIMIT 1", [s.workflow, `Zanzibar Flow ${n}`]],
  ["INSERT INTO workflow_version (workflow_id, version_no, snapshot, changed_by_name) VALUES ($1, 1, '{}', $2)", [s.workflow, `Zanzibar Hand ${n}`]],
];

/** What is somebody else's alone: a notification, a letter in their own mailbox, a saved report, a tile. */
const THEIRS = [
  ["INSERT INTO notification (user_id, title, body, channel) VALUES ($1, $2, $2, 'IN_APP')", [SOMEBODY_ELSE, SECRET]],
  ["INSERT INTO email_connection (email_connection_id, email_address, kind, visibility, owner_user_id, status) VALUES ($1, 'zz-else@example.test', 'PERSONAL', 'PRIVATE', $2, 'CONNECTED')", [b.owner, SOMEBODY_ELSE]],
  ["INSERT INTO email_thread (email_thread_id, email_connection_id, thread_key, subject, entity_ref, last_message_at) VALUES ($1, $2, 'zz', $3, $4, now())", [a.owner, b.owner, SECRET, `client:${a.client}`]],
  ["INSERT INTO email_message (email_thread_id, email_connection_id, direction, folder, from_address, to_address, subject, body_text, received_at) VALUES ($1, $2, 'IN', 'INBOX', 'x@example.test', '{zz-else@example.test}', $3, $3, now())", [a.owner, b.owner, SECRET]],
  ["INSERT INTO saved_report (name, report_key, params, owner_user_id, is_shared) VALUES ($2, 'cash_position', '{}', $1, false)", [SOMEBODY_ELSE, SECRET]],
  ["INSERT INTO dashboard_tile (user_id, tile_key, position, is_visible, config) VALUES ($1, $2, 1, true, '{}')", [SOMEBODY_ELSE, SECRET]],
];

/**
 * The repaired look-ups: what the assistant asks, and the page that shows the
 * same. Asked about `a`, then about `b`, whose answer has to be another.
 */
const LIKE_ITS_PAGE = {
  list_applicants: (s) => [{ vacancy_id: s.vacancy }, `/vacancies/${s.vacancy}/applicants`],
  list_tax_codes: (s) => [{ jurisdiction_id: s.place }, `/tax-jurisdictions/${s.place}/codes`],
  effective_tax_code: (s) => [{ jurisdiction_id: s.place, code: "ZZVAT", date: "2026-12-01" }, `/tax-jurisdictions/${s.place}/effective?code=ZZVAT&date=2026-12-01`],
  list_outbound_lines: (s) => [{ outbound_order_id: s.order }, `/outbound/${s.order}/lines`],
  list_movements: (s) => [{ inventory_item_id: s.item }, `/inventory/${s.item}/movements`],
  list_attendees: (s) => [{ training_id: s.training }, `/trainings/${s.training}/attendees`],
  reconcile_dossier: (s) => [{ dossier_id: s.dossier }, `/cost-tracking/dossier/${s.dossier}/reconcile`],
  cost_tracking_kpis: (s) => [{ client_id: s.client }, `/cost-tracking/kpis?client_id=${s.client}`],
  cost_tracking_portfolio: (s) => [{ client_id: s.client }, `/cost-tracking/portfolio?client_id=${s.client}`],
  get_trial_balance: (s) => [{ entity_id: s.entity }, `/statements/trial-balance?entity_id=${s.entity}`],
  get_income_statement: (s) => [{ entity_id: s.entity, from: "2026-11-01", to: "2026-11-30" }, `/statements/income-statement?entity_id=${s.entity}&from=2026-11-01&to=2026-11-30`],
  get_balance_sheet: (s) => [{ entity_id: s.entity }, `/statements/balance-sheet?entity_id=${s.entity}`],
  get_grand_livre: (s) => [{ account_code: "4111", entity_id: s.entity }, `/statements/grand-livre?account=4111&entity_id=${s.entity}`],
  get_vat_return: (s) => [{ entity_id: s.entity }, `/tax/vat-return?entity_id=${s.entity}`],
  get_corporate_tax: (s) => [{ entity_id: s.entity }, `/tax/corporate-tax?entity_id=${s.entity}`],
  receivables_ageing: (s) => [{ client_id: s.client }, `/receivables/ageing?client_id=${s.client}`],
  resolve_expense_rate: (s) => [{ dictionary_item_id: s.dictionary, date: "2026-12-01" }, `/expense-rates/resolve?dictionary_item_id=${s.dictionary}&date=2026-12-01`],
  list_bank_statements: (s) => [{ treasury_account_id: s.treasury }, `/reconciliation/statements?treasury_account_id=${s.treasury}`],
  list_cash_counts: (s) => [{ treasury_account_id: s.treasury }, `/reconciliation/cash-counts?treasury_account_id=${s.treasury}`],
  list_workflow_versions: (s) => [{ workflow_id: s.workflow }, `/workflows/${s.workflow}/versions`],
  employee_roster: (s) => [{ entity_id: s.entity }, `/employees/roster?entity_id=${s.entity}`],
};

/** Every way a question has of naming a person. */
const IN_THE_NAME_OF = [
  "user_id", "userId", "user", "viewer_id", "viewerId", "viewer", "owner_id", "owner_user_id", "ownerUserId", "caller_id", "caller",
  "actor_id", "actor", "for_user_id", "recipient_user_id", "assigned_to", "requested_by", "created_by", "holder_user_id", "custodian_user_id",
];

/**
 * The lists a person may be named to, and why each may: it narrows rows the
 * asker sees anyway, on a register everybody with the module's grant reads whole.
 */
const NARROWED_TO_A_PERSON = {
  list_cash_requests: "who asked for the money",
  list_receipts_owed: "who owes the receipts",
  list_regie_advances: "who holds the advance",
  list_treasury_accounts: "who keeps the cash box",
  list_leads: "whose lead it is",
  list_my_tasks: "whom the asker gave the task to",
};

/** Names a service reads as its screen sends them. New ones are snake_case, as every row the model reads. */
const OTHER_NAMES = {
  list_signature_requests: ["entityRef"], list_signature_templates: ["includeInactive"], list_service_types: ["includeInactive"], list_hr_sanctions: ["visibleToEmployee"],
};

/** Looked at one row at a time, so not at all where there is no row. */
const WITH_A_ROW = { list_outflows: ["family", "sub_family", "q"], outflows_summary: ["family", "sub_family", "q"] };

const PAGING = new Set(["limit", "offset", "page", "sort", "focus", "cursor"]);

/** The columns a query compares with parameter `n`, unless it says what to do without it. */
function comparedWith(sql, n) {
  if (new RegExp(`\\$${n}(::[a-z\\[\\]]+)?\\s+IS\\s+NULL`, "i").test(sql)) return [];
  return [...sql.matchAll(new RegExp(`([a-z_.]+)\\s*(?:=|<=|>=|<|>)\\s*\\$${n}(?![0-9])`, "gi"))].map((m) => m[1]);
}

/** One whole question where one fact is wanted: `{ vacancy_id: "…" }` sent to a uuid column. */
const isWholeQuestion = (v) => Boolean(v) && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype;

/** What went wrong, when it is not something the reader is told: a fault of the database's, or of ours. */
const broke = (err) => (err && !(err.status >= 400 && err.status < 500) ? `${err.code || err.name}: ${String(err.message).slice(0, 140)}` : null);

d("every look-up of the assistant, asked on a real database", () => {
  let pool;
  let c;
  let app;
  let run;
  let reads;
  /** What reached the database for the question being asked: `[sql, parameters]`. */
  let sent = [];

  const contractOf = {};
  const client = () => {
    const inside = nested(c);
    return new Proxy(inside, {
      get(target, key) {
        if (key !== "query") return target[key];
        return (sql, params) => {
          const asObject = sql && typeof sql === "object";
          sent.push([String(asObject ? sql.text : sql), (asObject ? sql.values : params) || []]);
          return asObject ? c.query(sql) : target.query(sql, params);
        };
      },
    });
  };

  /** One question, that nothing outlives. */
  const asked = async (fn) => {
    sent = [];
    await c.query("SAVEPOINT asked");
    try {
      return { out: await fn(client()) };
    } catch (err) {
      return { err };
    } finally {
      await c.query("ROLLBACK TO SAVEPOINT asked");
    }
  };
  const asker = (id = ME, isCeo = true) => ({ user_id: id, role_ids: [], is_ceo: isCeo });
  const ask = (key, payload = {}, user = asker()) =>
    asked((db) => runRead({ fn: run[key], client: db, user, payload, actionKey: key }));
  const data = async (key, payload, user) => {
    const { out, err } = await ask(key, payload, user);
    if (err) throw err;
    return JSON.parse(JSON.stringify(out.data));
  };

  /** The first row of the read an id comes from, when it has one. */
  const firstRows = {};
  const anIdFrom = async (source, fact) => {
    if (!(source in firstRows)) {
      const { out } = contractOf[source].required ? {} : await ask(source);
      const list = out && rowsOf(out.data);
      firstRows[source] = (list && list.rows[0]) || null;
    }
    const row = firstRows[source];
    if (!row) return NOBODY;
    return row[fact] || row[Object.keys(row).find((k) => k.endsWith("_id") && row[k])] || NOBODY;
  };

  /** Something a fact can be, by its own rules: `real` asks for a record that is there. */
  const aValue = async (fact, prop, source, rules, { real }) => {
    if (prop.format === "uuid") return real && source ? anIdFrom(source, fact) : NOBODY;
    const could = [...(prop.enum || []), "ZZZ", "2026-12-15", "2026-12", "nobody@example.test", "general", 1, true, [NOBODY], {}];
    const one = could.find((v) => rules.safeParse(v).success);
    if (one === undefined) throw new Error(`nothing to say for ${fact}: ${JSON.stringify(prop)}`);
    return one;
  };
  const question = async (read, { real = false, all = false } = {}) => {
    const { properties = {}, required = [] } = contractOf[read.key];
    const from = read.schema ? sourcesOf(read.schema) : {};
    const out = {};
    for (const fact of all ? Object.keys(properties) : required) {
      if (!PAGING.has(fact)) out[fact] = await aValue(fact, properties[fact], from[fact], read.schema && read.schema.shape[fact], { real });
    }
    return out;
  };

  beforeAll(async () => {
    const { Pool } = require("pg");
    const { discover } = require("../../src/shared/http/module-loader");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    c = await pool.connect();
    await c.query("BEGIN");
    await c.query("SELECT set_config('praxis.viewer', 'system', true)");
    for (const [sql, params] of [person(ME, "Zanzibar Asker"), person(SOMEBODY_ELSE, "Zanzibar Else"), ...seedsOf(a, 1), ...seedsOf(b, 2), ...THEIRS]) {
      await c.query(sql, params).catch((err) => { throw new Error(`${err.message}\n${sql}`); });
    }

    const manifests = loadManifests();
    run = buildExecutorMap(manifests);
    reads = manifests.flatMap(({ manifest }) => manifest.reads || []);
    for (const row of buildCatalogue(manifests)) if (!row.is_write) contractOf[row.action_key] = row.payload_schema;

    const db = async (fn) => {
      const { out, err } = await asked(fn);
      if (err) throw err;
      return out;
    };
    app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      Object.assign(req, { user: asker(), tenant: { slug: "acme", db_name: "tenant_acme" }, env: "live", tenantDb: db, identityDb: db });
      next();
    });
    for (const m of discover()) {
      const { basePath, router } = require(m.routesFile);
      if (router) app.use(basePath || "/", router);
    }
    app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: { code: err.code, message: err.message } }));
  }, 120000);

  afterAll(async () => {
    if (c) { await c.query("ROLLBACK"); c.release(); }
    if (pool) await pool.end();
  });

  test("asked with nothing, each answers or says what it needs", async () => {
    expect(reads.length).toBeGreaterThan(300);
    const wrong = [];
    for (const { key } of reads) {
      const { err } = await ask(key);
      if (err && !["WHICH_ONE", "NOT_SAID"].includes(err.code)) wrong.push(`${key}: ${err.code || err.name}: ${err.message}`);
      // Compared with a fact nobody said, a column matches nothing: "none", whatever is there.
      for (const [sql, params] of sent) {
        params.forEach((v, i) => { if (v === undefined && comparedWith(sql, i + 1).length) wrong.push(`${key} looks for a ${comparedWith(sql, i + 1)[0]} it was not told: declare it, required`); });
      }
    }
    expect(wrong).toEqual([]);
  }, 120000);

  test("asked about a record that is not there, none breaks, and none hands the database the whole question", async () => {
    const wrong = [];
    for (const read of reads) {
      const { err } = await ask(read.key, await question(read));
      if (broke(err)) wrong.push(`${read.key}: ${broke(err)}`);
      if (sent.some(([, params]) => params.some(isWholeQuestion))) wrong.push(`${read.key} hands the whole question to the database`);
    }
    expect(wrong).toEqual([]);
  }, 120000);

  test("each uses everything it says it takes", async () => {
    const wrong = [];
    for (const read of reads.filter((r) => r.schema)) {
      const facts = await question(read, { real: true, all: true });
      const looked = new Set();
      const watching = new Proxy(facts, {
        get(target, k) { looked.add(k); return target[k]; },
        has(target, k) { looked.add(k); return k in target; },
        ownKeys(target) { Object.keys(target).forEach((k) => looked.add(k)); return Reflect.ownKeys(target); },
      });
      const { err } = await asked((db) => read.service(db, watching, asker()));
      if (broke(err)) wrong.push(`${read.key}: ${broke(err)}`);
      const never = Object.keys(facts).filter((k) => !looked.has(k) && !(WITH_A_ROW[read.key] || []).includes(k));
      // One that stopped to say something had no need of the rest.
      if (!err && never.length) wrong.push(`${read.key} says it takes ${never.join(" and ")}, and never looks at ${never.length > 1 ? "them" : "it"}`);
    }
    expect(wrong).toEqual([]);
  }, 120000);

  test("each report uses what it says it takes, and nothing it does not say", async () => {
    const service = require("../../src/modules/vault/report/report.service");
    const named = { entity_id: "entityId", as_of: "asOf", client_id: "clientId" };
    const wrong = [];
    for (const { report_key: reportKey, takes } of service.catalogue()) {
      const watch = watched({ entityId: a.entity, from: "2026-01-01", to: "2026-12-31", asOf: "2026-12-31", clientId: a.client, dossier_id: a.dossier });
      const { err } = await asked((db) => service.run(db, { reportKey, params: watch.facts }));
      const says = takes.map((k) => named[k] || k);
      const unused = watch.unused();
      if (err) wrong.push(`${reportKey}: ${err.message}`);
      if (says.some((k) => unused.includes(k))) wrong.push(`${reportKey} says it takes ${takes.join(", ")}, and never looks at ${unused.join(", ")}`);
      // With nothing left over, it copied what it was given and cannot be followed.
      const more = unused.length ? Object.keys(watch.facts).filter((k) => !unused.includes(k) && !says.includes(k)) : [];
      if (more.length) wrong.push(`${reportKey} looks at ${more.join(", ")} and does not say it takes it`);
    }
    expect(wrong).toEqual([]);
  });

  test("told what a fact cannot be, each says so before the database is asked", async () => {
    const wrong = [];
    let tried = 0;
    for (const read of reads.filter((r) => r.schema)) {
      const rest = await question(read);
      for (const [fact, rules] of Object.entries(read.schema.shape)) {
        for (const value of ["not this", ["not this"]]) {
          if (PAGING.has(fact) || rules.safeParse(value).success) continue;
          tried += 1;
          const { err } = await ask(read.key, { ...rest, [fact]: value });
          if (!err || !["WHICH_ONE", "NOT_TAKEN"].includes(err.code) || sent.length) wrong.push(`${read.key} takes ${JSON.stringify(value)} for ${fact}: ${broke(err) || (err && err.message) || "it answered"}`);
        }
      }
    }
    expect(tried).toBeGreaterThan(200);
    expect(wrong).toEqual([]);
  }, 120000);

  test("asked with something it has no use for, none answers as if it had been used", async () => {
    const wrong = [];
    for (const read of reads) {
      const { out, err } = await asked((db) => run[read.key]({ client: db, user: asker(), payload: { zz_colour: "red" } }));
      if (broke(err)) wrong.push(`${read.key}: ${broke(err)}`);
      if (err) continue;
      if (!out.unused) { wrong.push(`${read.key} says nothing: it copies what it is asked with, so declare what it takes`); continue; }
      if (out.takes.length && !/^list_/.test(read.key)) wrong.push(`${read.key} looks for ${out.takes.join(", ")} and does not say so: declare it`);
      const odd = out.takes.filter((k) => !/^[a-z][a-z0-9_]*$/.test(k) && !(OTHER_NAMES[read.key] || []).includes(k));
      if (odd.length) wrong.push(`${read.key} looks for ${odd.join(", ")}, which the assistant never says: snake_case`);
    }
    expect(wrong).toEqual([]);
  }, 120000);

  test("asked in somebody else's name, the name goes nowhere", async () => {
    const wrong = [];
    // One opened by its id takes the id it is given as its record's, and finds no such record.
    const opened = (key) => (contractOf[key].required || []).includes("id");
    for (const read of reads.filter((r) => !r.schema && !opened(r.key))) {
      const { err } = await ask(read.key, Object.fromEntries(IN_THE_NAME_OF.map((k) => [k, SOMEBODY_ELSE])), asker(ME, false));
      if (broke(err)) wrong.push(`${read.key}: ${broke(err)}`);
      const reached = sent.some(([, params]) => JSON.stringify(params).includes(SOMEBODY_ELSE));
      if (reached && !NARROWED_TO_A_PERSON[read.key]) wrong.push(`${read.key} looks for the person the question names: callerId(caller)`);
    }
    expect(wrong).toEqual([]);
  }, 120000);

  describe("somebody else's own things are theirs alone", () => {
    const OWN = {
      my_notifications: {}, my_unread_count: {}, list_mail_thread: {}, client_mail_timeline: { client_id: a.client }, list_saved_reports: {}, dashboard_tiles: {},
    };
    test.each(Object.entries(OWN))("%s", async (key, facts) => {
      const [none, some] = [await data(key, facts, asker(ME, false)), await data(key, facts, asker(SOMEBODY_ELSE, false))];
      expect(JSON.stringify(none)).not.toContain(SECRET);
      expect(some).not.toEqual(none);
      if (key !== "my_unread_count") expect(JSON.stringify(some)).toContain(SECRET);
      for (const name of ["user_id", "owner_user_id", "viewer_id"]) {
        const { out } = await ask(key, { ...facts, [name]: SOMEBODY_ELSE }, asker(ME, false));
        expect(JSON.stringify(out ? out.data : null)).not.toContain(SECRET);
        if (out) expect(JSON.parse(JSON.stringify(out.data))).toEqual(none);
      }
    });
  });

  describe("the ones that were repaired give the answer of their page", () => {
    /** A page's figures, and the assistant's: beside its own, it says what they cover. */
    const onItsPage = async (path) => {
      const res = await request(app).get(path);
      if (res.status !== 200) throw new Error(`${path} answered ${res.status}: ${JSON.stringify(res.body)}`);
      return res.body.data;
    };
    const figures = (got) => (got && !Array.isArray(got) ? { ...got, covers: undefined } : got);

    test.each(Object.entries(LIKE_ITS_PAGE))("%s", async (key, of) => {
      const answers = [];
      for (const s of [a, b]) {
        const [facts, path] = of(s);
        const page = await onItsPage(path);
        const answer = figures(await data(key, facts));
        expect(answer).toEqual(figures(page));
        answers.push(answer);
      }
      expect(answers[1]).not.toEqual(answers[0]);
    });

    test("one company's result is not everybody's, and the answer says whose it is", async () => {
      const one = await data("get_income_statement", { entity_id: a.entity });
      const all = await data("get_income_statement", {});
      expect(one.covers).toContain("Zanzibar 1");
      expect(one.covers).not.toContain("Zanzibar 2");
      expect(all.covers).toMatch(/^all \d+ companies together/);
      expect(all.result).not.toEqual(one.result);
    });

    test("not told which, it is told where to look, and what is there is what it needs", async () => {
      for (const [key, fact, list, record] of [
        ["list_applicants", "vacancy_id", "list_vacancies", a.vacancy],
        ["list_tax_codes", "jurisdiction_id", "list_tax_jurisdictions", a.place],
        ["list_outbound_lines", "outbound_order_id", "list_outbound", a.order],
      ]) {
        const { err } = await ask(key);
        expect(err).toMatchObject({ code: "WHICH_ONE", status: 422 });
        expect(err.message).toContain(`Read ${list} first.`);
        const { rows } = rowsOf(await data(list));
        const named = rows.find((r) => r[fact] === record);
        expect(named).toBeTruthy();
        expect(rowsOf(await data(key, { [fact]: named[fact] })).rows).toHaveLength(1);
      }
    });
  });

  describe("what a card is offered to choose from", () => {
    const { options } = require("../../src/modules/ai/assistant/assistant.service");
    // The table a deployment fills from the same manifests.
    beforeAll(() => syncCatalogue(c), 60000);
    /** Every list a card's field chooses from: which list, and the fields it is asked with. */
    const lists = () => {
      const catalogue = buildCatalogue();
      const found = new Map();
      const look = (meta) => Object.values(meta).forEach((m) => {
        if (m.ref) found.set(m.ref, m.of || []);
        if (m.item_fields) look(m.item_fields);
      });
      for (const t of catalogue) if (t.is_write && t.payload_schema) look(buildFieldMeta(t.payload_schema, choicesFrom(catalogue)));
      return [...found];
    };

    test("the records of the one the card is about, by name: this vacancy's applicants and not another's", async () => {
      const ofOne = {
        list_applicants: (s) => [{ vacancy_id: s.vacancy }, { value: s.applicant, label: expect.stringContaining("Zanzibar Applicant") }],
        list_tax_codes: (s) => [{ jurisdiction_id: s.place }, { value: expect.any(String), label: expect.stringContaining("ZZVAT") }],
        list_outbound_lines: (s) => [{ outbound_order_id: s.order }, { value: expect.any(String), label: expect.stringContaining("Zanzibar Goods") }],
      };
      expect(lists().filter(([, of]) => of.length).map(([ref]) => ref).sort()).toEqual(Object.keys(ofOne).sort());
      for (const [ref, of] of Object.entries(ofOne)) {
        const answers = [];
        for (const s of [a, b]) {
          const [record, choice] = of(s);
          const { out, err } = await asked((db) => options(db, { user: asker(), ref, of: record }));
          expect(err).toBeUndefined();
          expect(out).toEqual([choice]);
          answers.push(out[0].value);
        }
        expect(answers[0]).not.toBe(answers[1]);
      }
    });

    test("nothing, for somebody who may not open the list, but for those every form chooses from", async () => {
      const everybodys = Object.values(PICK_LISTS).map((spec) => spec.read);
      const wrong = [];
      for (const { action_key: key, required_permission: right, is_write: write } of buildCatalogue()) {
        if (write) continue;
        const { out, err } = await asked((db) => options(db, { user: asker(ME, false), ref: key, of: { jurisdiction_id: a.place } }));
        // What is open to anybody signed in cuts its own answer to them.
        const theirs = right === SIGNED_IN || everybodys.includes(key);
        if (theirs ? broke(err) : !err || err.code !== "AI_ACTION_FORBIDDEN") wrong.push(`${key}: ${broke(err) || (out && `${out.length} choices`) || err.code}`);
      }
      expect(wrong).toEqual([]);
    }, 120000);

    test("a colleague by name and nothing more, where the right to the users is not held", async () => {
      const { out } = await asked((db) => options(db, { user: asker(ME, false), ref: "list_users", q: "Zanzibar" }));
      expect(out).toEqual(expect.arrayContaining([{ value: SOMEBODY_ELSE, label: "Zanzibar Else" }, { value: ME, label: "Zanzibar Asker" }]));
      expect(JSON.stringify(out)).not.toContain("@");
    });
  });
});
