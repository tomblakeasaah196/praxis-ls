"use strict";

/**
 * What the loan suites share: a company of their own with every month of 2026
 * open, two banks and a cash box, the people who record and approve, and a loan
 * filled in as the form sends it. One transaction, rolled back at the end.
 */
const { nested } = require("../../helpers/nested-transaction");
const approvalChain = require("./approval-chain");

const PASS = { assurance: "AES_PASSKEY", otpChallengeId: null, passkeyCredentialId: "integration-test" };

module.exports = function loanCase() {
  const t = { ENTITY: null, today: "2026-02-15" };
  let pool;
  const tag = `${Date.now()}`.slice(-7) + Math.floor(Math.random() * 1000);
  const one = async (sql, params = []) => (await t.c.query(sql, params)).rows[0];
  const chain = approvalChain(() => t.c, () => t.boss);

  async function setUp() {
    require("../../../src/shared/db/pg-date-types").applyDateTypeParsers();
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    t.raw = await pool.connect();
    await t.raw.query("BEGIN");
    t.c = nested(t.raw);
    const at = (p) => require(`../../../src/modules/${p}`);
    t.loans = at("finance/debt/debt.service");
    t.requests = at("costing/cash_request/cash_request.service");
    t.numbering = require("../../../src/services/documents/numbering.service");
    jest.spyOn(at("vault/document_signature/signing-proof.service"), "settle").mockResolvedValue(PASS);
    // The day the suite runs changes nothing.
    jest.spyOn(t.numbering, "companyToday").mockImplementation(async () => t.today);
    // The payment requests' own chains are other suites' subject; the loan's stays.
    await t.raw.query("UPDATE workflow w SET is_active = false FROM event_type et WHERE et.event_type_id = w.event_type_id AND et.key <> 'debt.engaged'");

    t.ENTITY = (await one("INSERT INTO corporate_entity (code, legal_name, country_code) VALUES ($1, $2, 'CM') RETURNING entity_id", [`L${tag}`, `Example Transit ${tag}`])).entity_id;
    await t.c.query("INSERT INTO journal (code, name, entity_id) SELECT v.code, v.name, $1 FROM (VALUES ('BQ', 'Banque'), ('OD', 'Operations diverses'), ('CA', 'Caisse')) v(code, name) ON CONFLICT DO NOTHING", [t.ENTITY]);
    await t.c.query(
      `INSERT INTO accounting_period (entity_id, code, starts_on, ends_on, status)
       SELECT $1, to_char(m, 'YYYY-MM'), m::date, (m + interval '1 month - 1 day')::date, 'OPEN'
         FROM generate_series('2026-01-01'::date, '2026-12-01'::date, interval '1 month') m`, [t.ENTITY]);

    const person = async (who) => one("INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, $2, 'x', 'ACTIVE') RETURNING user_id", [`${who}.${tag}@example.test`, `${who} ${tag}`]);
    t.clerk = await person("clerk");
    t.boss = await person("boss");
    // Who asks works for this company: an office payment request takes its number there.
    const { employee_id: clerk } = await one("INSERT INTO employee (full_name, entity_id) VALUES ($1, $2) RETURNING employee_id", [`Clerk ${tag}`, t.ENTITY]);
    await t.c.query("UPDATE app_user SET employee_id = $2 WHERE user_id = $1", [t.clerk.user_id, clerk]);
    // Nobody pays what they approved (D4).
    t.payer = await person("payer");
    t.reminded = await person("reminded");
    const category = async (code) => (await one("SELECT treasury_category_id FROM treasury_category WHERE code = $1", [code])).treasury_category_id;
    const treasury = at("master/treasury_account/treasury_account.service");
    const account = async (code, label, currency, opening) => treasury.create(t.c, {
      entityId: t.ENTITY, categoryId: await category(code), actor: t.clerk, label: `${label} ${tag}`, currency, opening_balance: opening, opening_date: "2026-01-01",
      ...(code === "BANK" ? {} : { float_limit: 100000000, custodian_user_id: t.boss.user_id }),
    });
    t.openAccount = account;
    t.bank = await account("BANK", "Bank in francs", "XAF", 50000000);
    t.euros = await account("BANK", "Bank in euros", "EUR", 100000);
  }

  async function tearDown() {
    jest.restoreAllMocks();
    if (t.raw) {
      await t.raw.query("ROLLBACK");
      t.raw.release();
    }
    if (pool) await pool.end();
  }

  /** Fire the ledger's deferred checks now, as a commit would. */
  async function checkLedger() {
    await t.c.query("SET CONSTRAINTS ALL IMMEDIATE");
    await t.c.query("SET CONSTRAINTS ALL DEFERRED");
  }

  /** Each test leaves nothing behind for the next, and every entry it made balances. */
  const isolated = (fn) => async () => {
    await t.raw.query("SAVEPOINT one_case");
    t.today = "2026-02-15"; // before the first month of a loan of 31 January is over
    try {
      await fn();
      await checkLedger();
    } finally {
      await t.raw.query("ROLLBACK TO SAVEPOINT one_case");
    }
  };

  /** A refusal ends the transaction it happens in: this puts the case back where it was. */
  async function refused(attempt, expected) {
    await t.raw.query("SAVEPOINT refused");
    await expect(attempt()).rejects.toMatchObject(expected);
    await t.raw.query("ROLLBACK TO SAVEPOINT refused");
  }

  /** The lines of an entry: account, amount in its currency (debits positive), francs. */
  async function legs(entryId) {
    const { rows } = await t.c.query(
      "SELECT account_code, debit - credit AS own, debit_base - credit_base AS base FROM journal_line WHERE entry_id = $1 ORDER BY line_no", [entryId]);
    return rows.map((r) => [r.account_code.trim(), Number(r.own), Number(r.base)]);
  }

  /** What an account holds, debits positive: in its currency, and in francs. */
  async function holds(code) {
    const r = await one(
      `SELECT COALESCE(SUM(jl.debit - jl.credit), 0) AS own, COALESCE(SUM(jl.debit_base - jl.credit_base), 0) AS base
         FROM journal_line jl JOIN journal_entry je USING (entry_id) WHERE je.status = 'validated' AND jl.account_code = $1`, [code]);
    return [Number(r.own), Number(r.base)];
  }

  /** A loan as the form sends it, parsed as the API parses it. */
  const form = (over = {}) => {
    const { financing } = require("@praxis/shared");
    const party = over.party_id ? null : { kind: "BANK", name: `Example Bank ${tag}` };
    return financing.create.parse({
      entity_id: t.ENTITY, direction: "BORROWED", facility: "TERM_LOAN", party, principal: 12000000, currency: "XAF",
      interest_method: "SIMPLE", interest_rate: 12, rate_period: "YEAR", plan: "EQUAL", started_on: "2026-01-31", due_on: "2027-01-31",
      remind: { user_ids: [t.reminded.user_id], reminders: financing.DEFAULT_REMINDERS }, ...over,
    });
  };

  const record = (over) => t.loans.create(t.c, { data: form(over), actor: t.clerk });
  const approved = async (id) => {
    await chain.answer(`debt_engagement:${id}`, "approve");
    return t.loans.get(t.c, id);
  };
  const received = (id, data = {}) => t.loans.receive(t.c, { id, actor: t.boss, data: { received_on: "2026-01-31", treasury_account_id: t.bank.treasury_account_id, ...data } });
  /** Recorded, approved, and its money in. */
  const running = async (over, data) => received((await approved((await record(over)).debt_engagement_id)).debt_engagement_id, data);

  /** A payment request approved, then paid. */
  const approveRequest = async (id) => {
    await t.requests.transition(t.c, { id, to: "VALIDATED", actor: t.boss });
    await t.requests.transition(t.c, { id, to: "APPROVED", actor: t.boss });
  };
  const payRequest = async (id, { on, from = t.bank } = {}) => {
    await approveRequest(id);
    return t.requests.disburse(t.c, { id, entryDate: on, treasuryAccountId: from.treasury_account_id, actor: t.payer });
  };

  /** A penalty (`addPenalty`) or a new rate (`changeRate`), recorded by one person and approved by another. */
  const agreed = async (act, id, data) => {
    const { changes } = await t.loans[act](t.c, { id, actor: t.clerk, data });
    return t.loans.approveChange(t.c, { id, changeId: changes.find((x) => x.status === "PENDING").debt_change_id, actor: t.boss });
  };

  return Object.assign(t, { agreed, one, tag, account: (...a) => t.openAccount(...a), setUp, tearDown, isolated, refused, legs, holds, checkLedger, form, record, approved, received, running, approveRequest, payRequest, ...chain });
};
