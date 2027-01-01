"use strict";

/**
 * A costing's own page says whose answer it waits for, and whether whoever reads
 * it may give it (D8, 31/12/2026), against a REAL Postgres. It used to say only
 * that a chain decides, and sent the approver to the Approvals list.
 *
 * Everything happens inside one transaction that is rolled back. Runs only with
 * DATABASE_URL (search_path = the tenant schema) and TEST_ENTITY_ID, as CI's
 * `migrations` job sets them; skipped otherwise, like every suite here.
 */

const { nested } = require("./helpers/nested-transaction");
const approvalChain = require("./helpers/approval-chain");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("a costing is answered on its own page (real Postgres)", () => {
  const tag = `${Date.now()}`.slice(-7);
  let pool;
  let raw;
  let c;
  let costings;
  let controller;
  let officer;
  let boss;
  let file;
  const { chainOn, waiting, answer } = approvalChain(() => c, () => boss);

  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const ref = (id) => `costing:${id}`;
  const ceo = () => ({ ...boss, is_ceo: true, role_ids: [] });
  const reader = () => ({ ...officer, is_ceo: false, role_ids: [] });

  async function isolated(fn) {
    await raw.query("SAVEPOINT one_case");
    try {
      await fn();
    } finally {
      await raw.query("ROLLBACK TO SAVEPOINT one_case");
    }
  }
  /** What the page answers this reader. */
  function page(id, user) {
    const db = (fn) => fn(c);
    return new Promise((resolve, reject) => {
      controller.get({ user, params: { id }, query: {}, tenantDb: db, identityDb: db }, { json: ({ data }) => resolve(data) }, reject);
    });
  }
  async function priced() {
    const { costing_id: id } = await costings.createDraft(c, {
      data: { dossier_id: file, lines: [{ label: "Haulage", qty: 1, unit_cost: 500000, is_disbursement: false }] }, actor: officer,
    });
    return id;
  }
  const move = (id, to, actor = officer) => costings.setStatus(c, { id, to, actor });

  beforeAll(async () => {
    require("../../src/shared/db/pg-date-types").applyDateTypeParsers();
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    c = nested(raw);
    costings = require("../../src/modules/costing/costing/costing.service");
    controller = require("../../src/modules/costing/costing/costing.controller");
    // Approving on the sheet is signing: tests/unit/signing-proof.test.js pins the check itself.
    jest.spyOn(require("../../src/modules/vault/document_signature/signing-proof.service"), "settle")
      .mockResolvedValue({ assurance: "AES_PASSKEY", otpChallengeId: null, passkeyCredentialId: "integration-test" });
    await raw.query("UPDATE workflow SET is_active = false");
    const person = async (who) => one(
      "INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, $2, 'x', 'ACTIVE') RETURNING user_id",
      [`${who}.${tag}@example.test`, `${who} ${tag}`],
    );
    officer = await person("officer");
    boss = await person("approver");
    const { client_id: client } = await one("INSERT INTO client_master (name) VALUES ($1) RETURNING client_id", [`Baobab ${tag}`]);
    file = (await one("INSERT INTO dossier (ref, client_id, entity_id, status) VALUES ($1, $2, $3, 'OPEN') RETURNING dossier_id", [`NP-${tag}`, client, process.env.TEST_ENTITY_ID])).dossier_id;
  }, 60000);

  afterAll(async () => {
    jest.restoreAllMocks();
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });

  test("on a chain it names the step that waits, and who may answer it there", () => isolated(async () => {
    await chainOn("costing.submitted");
    const id = await priced();
    expect((await page(id, ceo())).approval).toBeNull();
    await move(id, "SUBMIT_APPROVAL");
    const { approval_task_id: task } = await waiting(ref(id));
    expect((await page(id, ceo())).approval).toMatchObject({ approval_task_id: task, decision: "approve", on_record: false, may_decide: true, can_override: false });
    // Whoever submitted it reads whose turn it is, and has no answer to give.
    expect((await page(id, reader())).approval).toMatchObject({ approval_task_id: task, may_decide: false });
    await answer(ref(id), "approve");
    expect(await page(id, ceo())).toMatchObject({ status: "APPROVED_LOCKED", approval: null });
  }));

  test("with no chain it says the costing is decided on the page itself", () => isolated(async () => {
    const id = await priced();
    await move(id, "SUBMIT_APPROVAL");
    expect((await page(id, ceo())).approval).toMatchObject({ on_record: true });
    await move(id, "APPROVE", boss);
    expect((await page(id, ceo())).approval).toBeNull();
  }));

  test("a request to open it again waits on its page too, until it is answered", () => isolated(async () => {
    const id = await priced();
    await move(id, "SUBMIT_APPROVAL");
    await move(id, "APPROVE", boss);
    await costings.unlockTransition(c, { id, action: "REQUEST_UNLOCK", reason: "The carrier changed its rate", actor: officer });
    expect(await page(id, ceo())).toMatchObject({ status: "UNLOCK_REQUESTED", approval: { on_record: true } });
    await costings.unlockTransition(c, { id, action: "DENY_UNLOCK", actor: boss });
    expect(await page(id, ceo())).toMatchObject({ status: "APPROVED_LOCKED", approval: null });
  }));
});
