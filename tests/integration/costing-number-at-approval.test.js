"use strict";

/**
 * A costing gets its number when it is approved, like every other paper (owner,
 * 31/12/2026, D1), against a REAL Postgres. Until then it is named by who it is
 * for: "Draft costing for Baobab". A number once given is kept for life.
 *
 * Everything happens inside one transaction that is rolled back. Runs only with
 * DATABASE_URL (search_path = the tenant schema) and TEST_ENTITY_ID, as CI's
 * `migrations` job sets them; skipped otherwise, like every suite here.
 */

const { nested } = require("./helpers/nested-transaction");
const approvalChain = require("./helpers/approval-chain");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("a costing's number is given at its approval (real Postgres)", () => {
  const ENTITY = process.env.TEST_ENTITY_ID;
  const tag = `${Date.now()}`.slice(-7);
  const CLIENT = `Baobab ${tag}`;
  let pool;
  let raw;
  let c;
  let costings;
  let officer;
  let boss;
  let client;
  const { chainOn, answer } = approvalChain(() => c, () => boss);

  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const ref = (id) => `costing:${id}`;
  const move = (id, to, actor = officer, extra = {}) => costings.setStatus(c, { id, to, actor, ...extra });
  const numberOf = async (id) => (await one("SELECT doc_number FROM costing WHERE costing_id = $1", [id])).doc_number;
  const haulage = (price) => [{ label: "Haulage", qty: 1, unit_cost: price, is_disbursement: false }];
  const given = async () =>
    Number((await one("SELECT COALESCE(sum(seq), 0) AS n FROM doc_sequence WHERE module_key LIKE 'MOD-46%'")).n);
  let files = 0;

  async function isolated(fn) {
    await raw.query("SAVEPOINT one_case");
    try {
      await fn();
    } finally {
      await raw.query("ROLLBACK TO SAVEPOINT one_case");
    }
  }

  async function priced() {
    files += 1;
    const { dossier_id: file } = await one(
      "INSERT INTO dossier (ref, client_id, entity_id, status) VALUES ($1, $2, $3, 'OPEN') RETURNING dossier_id",
      [`NA-${tag}-${files}`, client, ENTITY],
    );
    return (await costings.createDraft(c, { data: { dossier_id: file, lines: haulage(500000) }, actor: officer })).costing_id;
  }
  const bells = async (person, id) =>
    (await c.query("SELECT event_type_key, title, body FROM notification WHERE user_id = $1 AND entity_ref = $2 ORDER BY created_at, notification_id", [person.user_id, ref(id)])).rows;

  beforeAll(async () => {
    require("../../src/shared/db/pg-date-types").applyDateTypeParsers();
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    c = nested(raw);
    costings = require("../../src/modules/costing/costing/costing.service");
    // Approving on the sheet is signing: tests/unit/signing-proof.test.js pins the check itself.
    jest.spyOn(require("../../src/modules/vault/document_signature/signing-proof.service"), "settle")
      .mockResolvedValue({ assurance: "AES_PASSKEY", otpChallengeId: null, passkeyCredentialId: "integration-test" });
    await raw.query("UPDATE workflow SET is_active = false");
    const person = async (who, role = null) => {
      const { user_id } = await one(
        "INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, $2, 'x', 'ACTIVE') RETURNING user_id",
        [`${who}.${tag}@example.test`, `${who} ${tag}`],
      );
      if (role) await c.query("INSERT INTO user_role (user_id, role_id) SELECT $1, role_id FROM role WHERE code = $2", [user_id, role]);
      return { user_id };
    };
    officer = await person("officer", "OPERATIONS");
    boss = await person("approver");
    client = (await one("INSERT INTO client_master (name) VALUES ($1) RETURNING client_id", [CLIENT])).client_id;
  }, 60000);

  afterAll(async () => {
    jest.restoreAllMocks();
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });

  test("none while it is priced, sent, sent back and sent again; one at approval", () => isolated(async () => {
    const before = await given();
    const id = await priced();
    await move(id, "SUBMIT_APPROVAL");
    expect(await numberOf(id)).toBeNull();
    await move(id, "REJECT", boss, { reason: "Last year's rate." });
    await move(id, "SUBMIT_APPROVAL");
    expect(await numberOf(id)).toBeNull();
    // Nothing was taken out of the series for a paper that was refused.
    expect(await given()).toBe(before);

    const row = await move(id, "APPROVE", boss);
    expect(row.doc_number).toMatch(/CST/);
    expect(await numberOf(id)).toBe(row.doc_number);
    expect(await given()).toBe(before + 1);
    // What the approver signed says the number it was given.
    const { content_payload: signed } = await one(
      "SELECT content_payload FROM document_signature WHERE entity_ref = $1 AND sign_reason = 'APPROVED_DISPATCH' AND revoked_at IS NULL", [ref(id)],
    );
    expect(signed.number).toBe(row.doc_number);
  }));

  test("approved by its chain, it is numbered the same way", () => isolated(async () => {
    await chainOn("costing.submitted");
    const id = await priced();
    await move(id, "SUBMIT_APPROVAL");
    expect(await numberOf(id)).toBeNull();
    await answer(ref(id), "approve");
    expect(await numberOf(id)).toMatch(/CST/);
  }));

  test("a number already given stays: unlocked, sent back, approved again", () => isolated(async () => {
    const id = await priced();
    await move(id, "SUBMIT_APPROVAL");
    const { doc_number: number } = await move(id, "APPROVE", boss);
    await costings.unlockTransition(c, { id, action: "REQUEST_UNLOCK", reason: "The carrier changed its rate", actor: officer });
    await costings.unlockTransition(c, { id, action: "UNLOCK", actor: boss });
    expect(await numberOf(id)).toBe(number);
    await move(id, "SUBMIT_APPROVAL");
    await move(id, "REJECT", boss, { reason: "Not yet." });
    await move(id, "SUBMIT_APPROVAL");
    const before = await given();
    expect((await move(id, "APPROVE", boss)).doc_number).toBe(number);
    expect(await given()).toBe(before);
    // Numbered at its submission, before this rule: the same.
    const old = await priced();
    await c.query("UPDATE costing SET doc_number = $2 WHERE costing_id = $1", [old, `OLD-${tag}`]);
    await move(old, "SUBMIT_APPROVAL");
    expect((await move(old, "APPROVE", boss)).doc_number).toBe(`OLD-${tag}`);
  }));

  test("a new version keeps the number", () => isolated(async () => {
    const id = await priced();
    await move(id, "SUBMIT_APPROVAL");
    const { doc_number: number } = await move(id, "APPROVE", boss);
    const [line] = (await costings.get(c, id)).lines;
    await require("../../src/modules/costing/costing/costing.version").propose(c, {
      costingId: id, lines: [{ ...haulage(550000)[0], costing_line_id: line.costing_line_id }], reason: "The rate moved", actor: officer,
    });
    expect((await move(id, "APPROVE", boss)).doc_number).toBe(number);
    expect(await numberOf(id)).toBe(number);
  }));

  test("until then it is named by who it is for, never by a piece of its id", () => isolated(async () => {
    // Asked of a role the approver holds, so that they are told.
    await chainOn("costing.submitted");
    const { role_id: role } = await one("INSERT INTO role (code, name) VALUES ($1, $2) RETURNING role_id", [`APPROVES_${tag}`, `Approves ${tag}`]);
    await c.query("INSERT INTO user_role (user_id, role_id) VALUES ($1, $2)", [boss.user_id, role]);
    await c.query("UPDATE workflow_step SET role_id = $1 WHERE workflow_id = (SELECT workflow_id FROM workflow WHERE is_active)", [role]);
    const id = await priced();
    await move(id, "SUBMIT_APPROVAL");
    const file = `NA-${tag}-${files}`;
    const [asked] = (await bells(boss, id)).filter((b) => b.event_type_key === "approval.pending");
    expect(asked.body).toContain(`Draft costing for ${CLIENT}, ${file} is awaiting your approval`);

    await costings.nudge(c, { id, actor: officer });
    const nudged = (await bells(boss, id)).find((b) => b.event_type_key === "costing.nudged");
    expect(nudged.title).toBe(`Draft costing for ${CLIENT} is waiting for your approval`);

    // Its email.
    const { read } = require("../../src/shared/notifications/mail/records");
    const { compose } = require("../../src/shared/notifications/mail/compose");
    const record = await read(c, ref(id));
    const mail = (lang) => compose({ alert: { title: "Approval needed", body: "", eventTypeKey: "approval.pending", entityRef: ref(id), category: "approvals", about: {}, record }, lang });
    expect(mail("en").subject).toContain(`Draft costing for ${CLIENT}`);
    expect(mail("fr").subject).toContain(`Chiffrage en brouillon pour ${CLIENT}`);

    // The list, the search and the paper.
    expect((await costings.list(c, { q: CLIENT, limit: 50 })).find((r) => r.costing_id === id)).toMatchObject({ doc_number: null, client_name: CLIENT });
    const found = await require("../../src/modules/costing/costing/costing.search").search(c, { folded: file.toLowerCase(), limit: 5 });
    expect(found[0]).toMatchObject({ id, ref: null, title: `Draft costing for ${CLIENT}`, title_fr: `Chiffrage en brouillon pour ${CLIENT}` });
    // And the audit log, in both languages.
    const { labelsFor } = require("../../src/modules/security/audit_ledger/entity-label");
    const logged = await labelsFor({ tenantDb: (fn) => fn(c), identityDb: (fn) => fn(c) }, [ref(id)]);
    expect(logged.get(ref(id))).toMatchObject({ label: expect.stringContaining(`Draft costing for ${CLIENT}`), label_fr: expect.stringContaining(`Chiffrage en brouillon pour ${CLIENT}`) });
    const { data: paper } = await require("../../src/modules/documents/template/template.service").loadRecord(c, "COSTING", id);
    expect(paper).toMatchObject({ draft: true, number: null });

    await answer(ref(id), "approve");
    // The chain answers whoever asked before the costing takes its number, so the client names it there too.
    const told = (await bells(officer, id)).find((b) => b.event_type_key === "approval.approved");
    expect(told.body).toContain(CLIENT);
    expect((await read(c, ref(id))).row.ref).toBe(await numberOf(id));
    expect((await costings.get(c, id)).doc_number).toBe(await numberOf(id));
  }));
});
