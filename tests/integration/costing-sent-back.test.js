"use strict";

/**
 * A costing its approver sends back is corrected and sent again, against a REAL
 * Postgres.
 *
 * A rejection used to end the costing: no screen could open it again, its
 * request stayed "Being Priced", and Sales could not ask for another. Now it
 * returns to Draft with the reason, and the request says so. It is numbered at
 * its approval (costing-number-at-approval.test.js), so it has no number yet.
 *
 * Everything happens inside one transaction that is rolled back. Runs only with
 * DATABASE_URL (search_path = the tenant schema) and TEST_ENTITY_ID, as CI's
 * `migrations` job sets them; skipped otherwise, like every suite here.
 */

const { nested } = require("./helpers/nested-transaction");
const approvalChain = require("./helpers/approval-chain");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("a costing sent back by its approver (real Postgres)", () => {
  const ENTITY = process.env.TEST_ENTITY_ID;
  const tag = `${Date.now()}`.slice(-7);
  const WHY = "The haulage is last year's rate. Use 350,000.";

  let pool;
  let raw;
  let c;
  let costings;
  let asks;
  let officer;
  let seller;
  let boss;
  let colleague;
  let company;
  let service;

  const { chainOn, waiting, answer } = approvalChain(() => c, () => boss);
  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const ref = (id) => `costing:${id}`;
  const papers = () => require("../../src/modules/vault/document_signature/signed_paper.service");

  /** The approver's own signature on it. A seal that fails is only logged, so it is asked for here. */
  const approval = async (id) =>
    (await c.query("SELECT signer_user_id, assurance_level FROM document_signature WHERE entity_ref = $1 AND sign_reason = 'APPROVED_DISPATCH' AND revoked_at IS NULL", [ref(id)])).rows;

  /** Each test leaves nothing behind for the next. */
  async function isolated(fn) {
    await raw.query("SAVEPOINT one_case");
    try {
      await fn();
    } finally {
      await raw.query("ROLLBACK TO SAVEPOINT one_case");
    }
  }

  /** A refusal ends the transaction it happens in: this puts the case back where it was. */
  async function refused(attempt, expected) {
    await raw.query("SAVEPOINT refused");
    await expect(attempt()).rejects.toMatchObject(expected);
    await raw.query("ROLLBACK TO SAVEPOINT refused");
  }

  const haulage = (price) => [{ label: "Haulage", qty: 1, unit_cost: price, is_disbursement: false }];
  const move = (id, to, actor = officer, extra = {}) => costings.setStatus(c, { id, to, actor, ...extra });
  const sheet = (id) => costings.get(c, id);
  /** Its row in the costing list, when the list shows only those sent back. */
  const toCorrect = async (id) => (await costings.list(c, { status: "SENT_BACK", limit: 200 })).find((r) => r.costing_id === id);

  /** One transaction has one clock, so what is done so far moves an hour back. */
  async function anHourLater(id, ask = null) {
    await c.query("UPDATE approval_task SET created_at = created_at - interval '1 hour', acted_at = acted_at - interval '1 hour' WHERE entity_ref = $1", [ref(id)]);
    if (ask) await c.query("UPDATE costing_request SET created_at = created_at - interval '1 hour' WHERE costing_request_id = $1", [ask]);
  }
  /** The approver sends it back, and time passes. */
  async function sendBack(id, why) {
    await answer(ref(id), "reject", why);
    await anHourLater(id);
  }

  /** A company asks for a price, and Sales ask Operations for it. */
  async function askedRequest() {
    const { quote_request_id: request } = await one(
      `INSERT INTO quote_request (lead_id, service_type_id, title, stage, public_ref)
       VALUES ($1, $2, 'Two pallets', 'NEW', $3) RETURNING quote_request_id`,
      [company, service, `SQ-${tag}-${Math.random().toString(36).slice(2, 7)}`],
    );
    return { request, ask: await askFor(request) };
  }
  const askFor = (request) => asks.create(c, {
    data: { quote_request_id: request, assigned_to: officer.user_id, due_at: new Date(Date.now() + 48 * 3600e3).toISOString() },
    actor: seller,
  });

  /** Asked for, priced at 500,000 and waiting for approval. */
  async function submitted() {
    const { request, ask } = await askedRequest();
    const { costing_id: id } = await asks.start(c, { id: ask.costing_request_id, actor: officer });
    await costings.updateDraft(c, { id, lines: haulage(500000), actor: officer });
    await move(id, "SUBMIT_APPROVAL");
    return { id, request, ask: ask.costing_request_id };
  }

  beforeAll(async () => {
    require("../../src/shared/db/pg-date-types").applyDateTypeParsers();
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    c = nested(raw);
    costings = require("../../src/modules/costing/costing/costing.service");
    asks = require("../../src/modules/costing/costing_request/costing_request.service");
    // Approving on the sheet is signing: tests/unit/signing-proof.test.js pins
    // the check itself.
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
    colleague = await person("colleague", "OPERATIONS");
    seller = await person("seller", "SALES");
    boss = await person("approver");
    service = (await one("INSERT INTO service_type (key, name_en, name_fr) VALUES ($1, 'Haulage', 'Transport routier') RETURNING service_type_id", [`HAULAGE_${tag}`])).service_type_id;
    company = (await one("INSERT INTO lead (company_name, entity_id) VALUES ($1, $2) RETURNING lead_id", [`Prospect ${tag}`, ENTITY])).lead_id;
  }, 60000);

  afterAll(async () => {
    jest.restoreAllMocks();
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });

  test("corrected, sent again and approved: a number at the end, and the Trail keeps the rejection with its reason", () => isolated(async () => {
    await chainOn("costing.submitted");
    const { id, ask } = await submitted();

    // Whoever submitted it sealed it: that is not a signed costing yet (SIG-01).
    expect(await papers().facts(c, "COSTING", id)).toMatchObject({ signed: true, version: 1 });
    await sendBack(id, WHY);
    expect(await papers().facts(c, "COSTING", id)).toMatchObject({ signed: false, version: 1, earlier: [] });
    const back = await sheet(id);
    expect(back).toMatchObject({
      status: "DRAFT", doc_number: null, correctable: true,
      sent_back: { reason: WHY, by_name: `approver ${tag}` },
      returns: [{ reason: WHY, by_name: `approver ${tag}` }],
    });
    expect((await toCorrect(id)).sent_back_at).toBeTruthy();
    // Whoever follows the request reads who sent it back and why, from that same decision (E2E-112).
    const said = { costing_sent_back_reason: WHY, costing_sent_back_by_name: `approver ${tag}` };
    expect(await asks.detail(c, ask)).toMatchObject({ costing_sent_back_at: expect.anything(), ...said });
    expect((await asks.forLead(c, company)).find((r) => r.costing_request_id === ask)).toMatchObject(said);
    // Nothing is left to approve: a draft is submitted first.
    expect(await waiting(ref(id))).toBeUndefined();
    await refused(() => move(id, "APPROVE", boss), { code: "LOCKED", status: 422 });

    const [line] = back.lines;
    await costings.updateDraft(c, { id, lines: [{ ...haulage(350000)[0], costing_line_id: line.costing_line_id }], actor: officer });
    await move(id, "SUBMIT_APPROVAL");
    const again = await sheet(id);
    expect(again).toMatchObject({ status: "SUBMITTED_FOR_APPROVAL", doc_number: null, correctable: false, sent_back: null });
    expect(again.returns).toHaveLength(1);
    expect(await toCorrect(id)).toBeUndefined();
    expect(await asks.detail(c, ask)).toMatchObject({ costing_sent_back_at: null, costing_sent_back_reason: null, costing_sent_back_by_name: null });

    await answer(ref(id), "approve");
    // Decided on the Approvals list: the chain asks for no fingerprint, so it is signed on their session.
    expect(await approval(id)).toEqual([{ signer_user_id: boss.user_id, assurance_level: "SES" }]);
    const approved = await sheet(id);
    expect(approved).toMatchObject({ status: "APPROVED_LOCKED", doc_number: expect.any(String), sent_back: null, returns: [{ reason: WHY }], approved_by_name: `approver ${tag}` });
    expect(Number(approved.total_ht)).toBe(350000);
    expect(await asks.markPriced(c, { id: ask, actor: officer })).toMatchObject({ status: "PRICED" });

    // Approved, then unlocked: what comes next is Version 2.
    await costings.unlockTransition(c, { id, action: "REQUEST_UNLOCK", reason: "The carrier changed its rate", actor: officer });
    await costings.unlockTransition(c, { id, action: "UNLOCK", actor: boss });
    expect(await papers().facts(c, "COSTING", id)).toMatchObject({ signed: false, version: 2, earlier: [{ version_no: 1 }] });
  }));

  /* ── Sent again: what the approver reads the second time (CST-39) ───────── */

  const line = (label, price, more = {}) => ({ label, qty: 1, unit_cost: price, is_disbursement: false, ...more });
  const REFUSED = [line("Haulage", 500000), line("Escort", 20000), line("Port dues", 100000, { is_disbursement: true })];
  /** A costing of these lines, refused with its reason and back in its author's hands. */
  async function refusedOnce(lines = REFUSED) {
    const { id } = await submitted();
    await move(id, "REJECT", boss, { reason: "Not these lines." });
    await anHourLater(id);
    await costings.updateDraft(c, { id, lines, patch: { remarks: "Two trucks" }, actor: officer });
    await move(id, "SUBMIT_APPROVAL");
    await move(id, "REJECT", boss, { reason: WHY });
    return id;
  }
  /** What the Review window is given of it. */
  const inReview = (id) => require("../../src/modules/workflow/approval-changes").correctedOf(c, ref(id));

  test("sent again, it says what changed since it was refused, why it was, and both totals", () => isolated(async () => {
    const id = await refusedOnce();
    // While it is corrected, nobody is asked anything.
    expect((await sheet(id)).since_refusal).toBeNull();
    await costings.updateDraft(c, {
      id, actor: officer,
      lines: [line("Haulage", 350000), line("Port dues", 100000, { is_disbursement: true, upstream_vat_rate_percent: 19.25 }), line("Toll", 15000)],
    });
    await move(id, "SUBMIT_APPROVAL");

    const { since_refusal: since } = await sheet(id);
    expect(since).toMatchObject({
      reason: WHY, by_name: `approver ${tag}`, at: expect.anything(), has_changes: true,
      // The planned cost: what is paid for the client counts with its supplier's VAT.
      total: { from: 620000, to: 484250 },
      currency: "XAF", was_currency: null, rate: null, remarks: false, unchanged_count: 0,
      added: [{ label: "Toll", amount: 15000 }],
      removed: [{ label: "Escort", amount: 20000 }],
    });
    expect(since.changed.map((l) => [l.label, l.was.amount, l.is.amount, l.was.supplier_vat, l.is.supplier_vat])).toEqual([
      ["Haulage", 500000, 350000, 0, 0],
      ["Port dues", 100000, 100000, 0, 19250],
    ]);
    // The Review window reads the same one.
    expect(await inReview(id)).toEqual(since);

    // Decided, there is nothing left to compare.
    await move(id, "APPROVE", boss);
    expect((await sheet(id)).since_refusal).toBeNull();
    expect(await inReview(id)).toBeNull();
    // Nor does a correction after the approval go back to what was refused before it.
    await costings.unlockTransition(c, { id, action: "REQUEST_UNLOCK", reason: "The carrier changed its rate", actor: officer });
    await costings.unlockTransition(c, { id, action: "UNLOCK", actor: boss });
    await move(id, "SUBMIT_APPROVAL");
    expect((await sheet(id)).since_refusal).toBeNull();
  }));

  test("sent again without a change, it says so; the remarks alone are one", () => isolated(async () => {
    const id = await refusedOnce();
    await raw.query("SAVEPOINT as_it_was");
    await costings.updateDraft(c, { id, lines: REFUSED, actor: officer });
    await move(id, "SUBMIT_APPROVAL");
    expect((await sheet(id)).since_refusal).toMatchObject({ reason: WHY, has_changes: false, total: { from: 620000, to: 620000 }, added: [], changed: [], removed: [], unchanged_count: 3 });
    await raw.query("ROLLBACK TO SAVEPOINT as_it_was");
    await costings.updateDraft(c, { id, patch: { remarks: "Two trucks, as the client asked" }, actor: officer });
    await move(id, "SUBMIT_APPROVAL");
    expect((await sheet(id)).since_refusal).toMatchObject({ has_changes: true, remarks: true, changed: [] });
  }));

  test("one refused before it was kept says nothing, and a sheet that cannot be kept is refused all the same", () => isolated(async () => {
    const versions = require("../../src/modules/costing/costing/costing.version.repo");
    const { id } = await submitted();
    const keep = jest.spyOn(versions, "insert").mockImplementation((client) => client.query("SELECT 1 / 0"));
    try {
      await move(id, "REJECT", boss, { reason: WHY });
      expect(keep).toHaveBeenCalled();
    } finally {
      keep.mockRestore();
    }
    expect(await sheet(id)).toMatchObject({ status: "DRAFT", sent_back: { reason: WHY } });
    await costings.updateDraft(c, { id, lines: haulage(350000), actor: officer });
    await move(id, "SUBMIT_APPROVAL");
    expect((await sheet(id)).since_refusal).toBeNull();
    expect(await inReview(id)).toBeNull();
  }));

  test("one decision is one bell: in person for whoever submitted, as news for a colleague", () => isolated(async () => {
    await chainOn("costing.submitted");
    const { id } = await submitted();
    const bells = async (person, like) =>
      (await c.query("SELECT event_type_key, body FROM notification WHERE user_id = $1 AND entity_ref = $2 AND event_type_key LIKE $3", [person.user_id, ref(id), like])).rows;

    await sendBack(id, WHY);
    expect(await bells(officer, "approval.rejected")).toEqual([
      { event_type_key: "approval.rejected", body: expect.stringMatching(/Use 350,000\. Correct it and submit it again\.$/) },
    ]);

    await move(id, "SUBMIT_APPROVAL");
    await answer(ref(id), "approve");
    expect((await bells(officer, "%.approved")).map((b) => b.event_type_key)).toEqual(["approval.approved"]);
    expect((await bells(colleague, "%.approved")).map((b) => b.event_type_key)).toEqual(["costing.approved"]);
  }));

  test("sent back twice: both are kept, and the sheet asks for the last one", () => isolated(async () => {
    await chainOn("costing.submitted");
    const { id, ask } = await submitted();
    await sendBack(id, WHY);
    await move(id, "SUBMIT_APPROVAL");
    await sendBack(id, "Add the toll.");
    const back = await sheet(id);
    expect(back).toMatchObject({ status: "DRAFT", doc_number: null, sent_back: { reason: "Add the toll." } });
    expect(back.returns.map((r) => r.reason)).toEqual([WHY, "Add the toll."]);
    expect((await asks.detail(c, ask)).costing_sent_back_reason).toBe("Add the toll.");
  }));

  test("with no chain it is sent back from the sheet, which asks why", () => isolated(async () => {
    const { id } = await submitted();
    await refused(() => move(id, "REJECT", boss), { code: "REASON_REQUIRED", status: 422 });
    expect((await sheet(id)).status).toBe("SUBMITTED_FOR_APPROVAL");

    await move(id, "REJECT", boss, { reason: WHY });
    await anHourLater(id);
    expect(await sheet(id)).toMatchObject({ status: "DRAFT", doc_number: null, sent_back: { reason: WHY, by_name: `approver ${tag}` } });
    // Whoever submitted it is told, with the reason.
    const told = await one("SELECT body FROM notification WHERE user_id = $1 AND entity_ref = $2 ORDER BY created_at DESC LIMIT 1", [officer.user_id, ref(id)]);
    expect(told.body).toContain("Use 350,000");
    await move(id, "SUBMIT_APPROVAL");
    await move(id, "APPROVE", boss);
    expect(await sheet(id)).toMatchObject({ status: "APPROVED_LOCKED", doc_number: expect.any(String), returns: [{ reason: WHY }] });
    // Signed with their fingerprint, on what the sheet says once it is approved (SIG-01).
    expect(await approval(id)).toEqual([{ signer_user_id: boss.user_id, assurance_level: "AES_PASSKEY" }]);
  }));

  test("the payment request window knows it came back, until it is submitted again", () => isolated(async () => {
    const { id } = await submitted();
    const { client_id: client } = await one("INSERT INTO client_master (name) VALUES ($1) RETURNING client_id", [`Client ${tag}`]);
    const { dossier_id: file } = await one("INSERT INTO dossier (ref, entity_id, client_id, status) VALUES ($1, $2, $3, 'OPEN') RETURNING dossier_id", [`SB-${tag}`, ENTITY, client]);
    await c.query("UPDATE costing SET dossier_id = $2 WHERE costing_id = $1", [id, file]);
    const window = async () => (await costings.gate(c, { dossierId: file })).costing;
    expect(await window()).toMatchObject({ status: "SUBMITTED_FOR_APPROVAL", sent_back_at: null });
    await move(id, "REJECT", boss, { reason: WHY });
    expect(await window()).toMatchObject({ status: "DRAFT", sent_back_at: expect.anything() });
    await anHourLater(id);
    await move(id, "SUBMIT_APPROVAL");
    expect(await window()).toMatchObject({ status: "SUBMITTED_FOR_APPROVAL", sent_back_at: null });
  }));

  test("who prepares a costing and approves it too submits it, then approves it", () => isolated(async () => {
    const { request, ask } = await askedRequest();
    const start = async (askId) => {
      const { costing_id: id } = await asks.start(c, { id: askId, actor: boss });
      await costings.updateDraft(c, { id, lines: haulage(500000), actor: boss });
      return id;
    };
    const id = await start(ask.costing_request_id);
    await move(id, "SUBMIT_APPROVAL", boss);
    await move(id, "APPROVE", boss);
    expect((await sheet(id)).status).toBe("APPROVED_LOCKED");
    expect(request).toBeTruthy();

    // The same two steps where a chain decides, as the CEO confirms it there.
    await chainOn("costing.submitted");
    const second = await start((await askedRequest()).ask.costing_request_id);
    await move(second, "SUBMIT_APPROVAL", boss);
    const { approval_task_id: approvalTaskId } = await waiting(ref(second));
    await require("../../src/modules/workflow/workflow.service")
      .actApproval(c, { approvalTaskId, action: "approve", ceoOverride: true, actor: { ...boss, is_ceo: true } });
    expect((await sheet(second)).status).toBe("APPROVED_LOCKED");
  }));

  test("an approver who corrects one and submits it cannot approve it alone", () => isolated(async () => {
    await chainOn("costing.submitted");
    const { id } = await submitted();
    await sendBack(id, WHY);
    await costings.updateDraft(c, { id, lines: haulage(350000), actor: boss });
    await move(id, "SUBMIT_APPROVAL", boss);
    const { approval_task_id: approvalTaskId, requested_by: askedBy } = await waiting(ref(id));
    expect(askedBy).toBe(boss.user_id);
    const approve = (who, more = {}) => require("../../src/modules/workflow/workflow.service")
      .actApproval(c, { approvalTaskId, action: "approve", actor: who, ...more });
    await refused(() => approve(boss), { code: "SELF_APPROVAL", status: 403 });
    // Nor may the first author approve what a colleague submitted for them.
    await refused(() => approve(officer), { code: "SELF_APPROVAL", status: 403 });
    // The CEO is asked to confirm it, then decides.
    const ceo = { ...boss, is_ceo: true };
    await refused(() => approve(ceo), { code: "CEO_OVERRIDE_CONFIRM", status: 409 });
    await approve(ceo, { ceoOverride: true });
    expect((await sheet(id)).status).toBe("APPROVED_LOCKED");
  }));

  test("Sales ask again while it is corrected: told so, and nothing new is made", () => isolated(async () => {
    await chainOn("costing.submitted");
    const { id, request } = await submitted();
    const asked = async () => (await one("SELECT count(*)::int AS n FROM costing_request WHERE quote_request_id = $1", [request])).n;
    await refused(() => askFor(request), { code: "COSTING_REQUEST_EXISTS", message: "A costing is already asked for on this request." });
    await sendBack(id, WHY);
    await refused(() => askFor(request), {
      code: "COSTING_REQUEST_EXISTS",
      message: "A costing is already asked for on this request. An approver sent it back, and Operations are correcting it.",
    });
    expect(await asked()).toBe(1);
    // Sales read the same on the company's own request.
    expect((await asks.forLead(c, company)).find((r) => r.quote_request_id === request).costing_sent_back_at).toBeTruthy();
  }));

  test("Sales withdraw it: the task closes, the costing says so, and asking again takes the same sheet up", () => isolated(async () => {
    await chainOn("costing.submitted");
    const { id, request, ask } = await submitted();
    await sendBack(id, WHY);
    const { task_id: task } = await one("SELECT task_id FROM costing_request WHERE costing_request_id = $1", [ask]);
    expect(await asks.cancel(c, { id: ask, actor: seller })).toMatchObject({ status: "CANCELLED" });
    expect((await one("SELECT status FROM task WHERE task_id = $1", [task])).status).toBe("CANCELLED");
    const left = await sheet(id);
    expect(left.costing_request).toMatchObject({ status: "CANCELLED", request_stage: expect.not.stringMatching(/WON|LOST/) });
    expect(left.costing_request.cancelled_at).toBeTruthy();

    await anHourLater(id, ask);
    const next = await askFor(request);
    const taken = await asks.start(c, { id: next.costing_request_id, actor: officer });
    expect(taken.costing_id).toBe(id);
    expect(await sheet(id)).toMatchObject({ doc_number: null, sent_back: { reason: WHY }, costing_request: { status: "IN_PROGRESS" } });
  }));

  test("one refused before this rule opens again, unless another costing has replaced it", () => isolated(async () => {
    const { client_id: client } = await one("INSERT INTO client_master (name) VALUES ($1) RETURNING client_id", [`Client ${tag}`]);
    const { dossier_id: file } = await one("INSERT INTO dossier (ref, client_id, entity_id) VALUES ($1, $2, $3) RETURNING dossier_id", [`SB-${tag}`, client, ENTITY]);
    const created = await costings.createDraft(c, { data: { dossier_id: file, lines: haulage(500000) }, actor: officer });
    const id = created.costing_id;
    await move(id, "SUBMIT_APPROVAL");
    // As a rejection left it: the decision taken, and the costing closed. It was numbered at its submission then.
    const number = `OLD-${tag}`;
    await c.query("UPDATE costing SET doc_number = $2 WHERE costing_id = $1", [id, number]);
    await c.query("UPDATE approval_task SET status = 'REJECTED', acted_by = $2, acted_at = now(), note = $3 WHERE entity_ref = $1", [ref(id), boss.user_id, WHY]);
    await c.query("UPDATE costing SET status = 'REJECTED' WHERE costing_id = $1", [id]);
    await anHourLater(id);

    expect(await sheet(id)).toMatchObject({ correctable: true, sent_back: { reason: WHY } });
    expect(await toCorrect(id)).toBeTruthy();

    // Another one has taken its place: it stays closed, and names that one.
    await raw.query("SAVEPOINT replaced");
    const { costing_id: newer } = await costings.createDraft(c, { data: { dossier_id: file, lines: haulage(350000) }, actor: officer });
    expect(await sheet(id)).toMatchObject({ correctable: false, sent_back: null, returns: [{ reason: WHY }] });
    expect(await toCorrect(id)).toBeUndefined();
    for (const attempt of [
      () => costings.updateDraft(c, { id, lines: haulage(1), actor: officer }),
      () => move(id, "SUBMIT_APPROVAL"),
    ]) await refused(attempt, { code: "COSTING_EXISTS", status: 409, details: { costing_id: newer } });
    await raw.query("ROLLBACK TO SAVEPOINT replaced");

    await costings.updateDraft(c, { id, lines: haulage(350000), actor: officer });
    expect(await sheet(id)).toMatchObject({ status: "DRAFT", doc_number: number });
    await move(id, "SUBMIT_APPROVAL");
    await move(id, "APPROVE", boss);
    expect(await sheet(id)).toMatchObject({ status: "APPROVED_LOCKED", doc_number: number, returns: [{ reason: WHY }] });
  }));
});
