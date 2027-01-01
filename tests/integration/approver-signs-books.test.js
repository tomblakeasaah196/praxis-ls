"use strict";

/**
 * The papers of our own books are signed by whoever approves them (SIG-08):
 * the bank reconciliation, the cash count, and a file's reconciliation once
 * Finance settles it. No chain stands behind them: each is approved on its own
 * screen, by somebody who did not prepare it.
 *
 * One transaction, rolled back. Needs DATABASE_URL and TEST_ENTITY_ID.
 */

const { clientPapers } = require("./helpers/client-papers");
const lastApprover = require("./helpers/last-approver");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;
const dayFirst = (iso) => iso.split("-").reverse().join("/");

d("our own books are signed by who approves them (real Postgres)", () => {
  const bench = clientPapers();
  const { isolated, one, tag, ENTITY, today } = bench;
  const boss = lastApprover(() => c, bench);
  const { assertCode, confirms, hasCode, printed, refused, signed } = boss;
  let c;
  let ops;
  let books;
  let sheet;
  let bank;
  let till;
  let charge;

  const off = () => c.query("UPDATE feature_state SET state = 'off' WHERE feature_key = 'signatures'");
  /** What the Library holds of one paper, whatever name it was filed under. */
  const files = async (...refs) => (await c.query("SELECT doc_id, entity_ref, sealed_at IS NOT NULL AS sealed, replaced_at IS NOT NULL AS replaced FROM document_vault WHERE entity_ref = ANY($1) ORDER BY replaced_at IS NULL, created_at", [refs])).rows;

  beforeAll(async () => {
    ({ c } = await bench.open());
    const at = (p) => require(`../../src/modules/${p}`);
    books = at("master/reconciliation/reconciliation.service");
    sheet = at("costing/dossier_reconciliation/dossier_reconciliation.service");
    jest.spyOn(at("notification/notification.service"), "notify").mockResolvedValue({ sent: true });
    await boss.hired();
    ops = await boss.colleague("ops");

    const account = async (code, extra) => at("master/treasury_account/treasury_account.service").create(c, {
      entityId: ENTITY, categoryId: (await one("SELECT treasury_category_id FROM treasury_category WHERE code = $1", [code])).treasury_category_id,
      actor: ops, label: `Books ${code} ${tag}`, currency: "XAF", opening_date: today, ...extra,
    });
    bank = await account("BANK", { opening_balance: 0 });
    till = await account("PETTY_CASH", { opening_balance: 0, float_limit: 200000, custodian_user_id: ops.user_id });
    ({ dictionary_item_id: charge } = await one(
      `INSERT INTO dictionary_item (code, label_en, label_fr, direction, category, subcategory, unit_of_measure, is_disbursement, is_billable, is_active, currency)
       VALUES ($1, 'Gate pass', 'Laissez-passer', 'EXPENSE', 'service', 'DOCUMENTATION', 'UNIT', false, false, true, 'XAF') RETURNING dictionary_item_id`, [`#B${tag}`]));
    await c.query("INSERT INTO posting_rule (dictionary_item_id, applies_context, debit_account, credit_account, is_disbursement) VALUES ($1, 'purchase', '6051', '4011', false)", [charge]);
  }, 60000);
  afterAll(bench.close);

  const built = async () => (await books.buildReconciliation(c, { treasuryAccountId: bank.treasury_account_id, periodStart: today, periodEnd: today, actor: ops })).reconciliation.reconciliation_id;
  const counted = async () => {
    const { cash_count_id: id } = await books.recordCashCount(c, { treasuryAccountId: till.treasury_account_id, countedOn: today, denominations: [], countedTotal: 0, actor: ops });
    await books.attestCashCount(c, { cashCountId: id, actor: ops });
    return id;
  };

  test("a bank reconciliation, on the number it goes by", isolated(async () => {
    const id = await built();
    const approve = async (password) => books.approveReconciliation(c, { reconciliationId: id, actor: boss.person, ...(await confirms(password)) });
    expect(hasCode(await printed("BANK_RECONCILIATION", id))).toBe(false);
    await refused(() => approve(null), { code: "SIGNING_PROOF_REQUIRED", details: { doc_type: "BANK_RECONCILIATION", entity_ref: `bank_reconciliation:${id}` } });
    expect((await books.getReconciliation(c, id)).status).toBe("DRAFT");

    expect(await approve()).toMatchObject({ status: "APPROVED_LOCKED", signed: true });
    const { doc_number: number } = await books.getReconciliation(c, id);
    expect(number).toBeTruthy();
    // The check page is public: neither the account nor who prepared it is on it.
    const { said } = await assertCode("BANK_RECONCILIATION", id);
    expect(said).toEqual({ number, period_start: dayFirst(today), period_end: dayFirst(today), ledger_balance: "0 XAF", statement_balance: "0 XAF" });
  }));

  test("a working copy printed before the approval gives way to the signed file", isolated(async () => {
    const id = await built();
    await books.renderReconciliationDocument(c, { reconciliationId: id, actor: ops });
    // Printed under the name the Library used before.
    await c.query("UPDATE document_vault SET entity_ref = $1 WHERE entity_ref = $2", [`reconciliation:${id}`, `bank_reconciliation:${id}`]);
    await books.approveReconciliation(c, { reconciliationId: id, actor: boss.person, ...(await confirms()) });
    const { document } = await books.renderReconciliationDocument(c, { reconciliationId: id, actor: ops });
    const again = (await books.renderReconciliationDocument(c, { reconciliationId: id, actor: ops })).document;
    expect(await files(`reconciliation:${id}`, `bank_reconciliation:${id}`)).toEqual([{ doc_id: document.doc_id, entity_ref: `bank_reconciliation:${id}`, sealed: true, replaced: false }]);
    expect([again.doc_id, again.content_hash]).toEqual([document.doc_id, document.content_hash]);
    expect(document.buffer).toBeUndefined();
  }));

  test("a cash count", isolated(async () => {
    const id = await counted();
    const approve = async (password) => books.approveCashCount(c, { cashCountId: id, actor: boss.person, ...(await confirms(password)) });
    expect(hasCode(await printed("CASH_COUNT_SHEET", id))).toBe(false);
    await refused(() => approve(null), { code: "SIGNING_PROOF_REQUIRED" });
    expect(await approve()).toMatchObject({ status: "APPROVED_LOCKED", signed: true });
    const { said } = await assertCode("CASH_COUNT_SHEET", id);
    expect(said).toEqual({ number: expect.any(String), counted_on: dayFirst(today), counted_total: "0 XAF", ledger_balance: "0 XAF", difference: "0 XAF" });
    const { document, doc_number: number } = await books.renderCashCountDocument(c, { cashCountId: id, actor: ops });
    expect(number).toBe(said.number);
    expect(await files(`cash_count:${id}`, `cash_count_sheet:${id}`)).toEqual([{ doc_id: document.doc_id, entity_ref: `cash_count_sheet:${id}`, sealed: true, replaced: false }]);
  }));

  describe("a file's reconciliation", () => {
    /** A file with one charge, spent as budgeted, on Finance's desk. */
    async function submitted() {
      const { client_id: clientId } = await one(
        "INSERT INTO client_master (name, legal_name, name_norm, ref, registration_status) VALUES ($1, $1, lower($1), $2, 'DRAFT') RETURNING client_id", [`Example Imports ${tag}`, `B-${tag}`]);
      const { dossier_id: dossierId } = await one("INSERT INTO dossier (ref, entity_id, client_id, status) VALUES ($1, $2, $3, 'OPEN') RETURNING dossier_id", [`B-${tag}`, ENTITY, clientId]);
      const costing = await require("../../src/modules/costing/costing/costing.service").createDraft(c, {
        data: { dossier_id: dossierId, currency: "XAF", lines: [{ dictionary_item_id: charge, label: "Gate pass", qty: 1, unit_cost: 30000, is_disbursement: false }] }, actor: ops,
      });
      await c.query("UPDATE costing SET status = 'APPROVED_LOCKED' WHERE costing_id = $1", [costing.costing_id]);
      const [line] = (await sheet.sheetFor(c, { dossierId })).lines;
      // The cost is on the file already: a file nothing was paid for is not reconciled.
      await c.query("INSERT INTO cost_entry (dossier_id, dictionary_item_id, category, amount, costing_line_id, spent_on) VALUES ($1, $2, 'service', 30000, $3, $4)", [dossierId, charge, line.costing_line_id, today]);
      const { reconciliation_id: id } = await sheet.patchLine(c, { dossierId, costingLineId: line.costing_line_id, fields: { actual_ttc: 30000, spent_on: today }, actor: ops });
      await sheet.submit(c, { dossierId, actor: ops });
      return { dossierId, id };
    }
    const settle = async (dossierId, password) => sheet.settle(c, { dossierId, actor: boss.person, ...(await confirms(password)) });

    test("is signed by Finance when it is settled, and again after it was opened", isolated(async () => {
      const { dossierId, id } = await submitted();
      const ref = `reconciliation_statement:${id}`;
      expect(hasCode(await printed("RECONCILIATION_STATEMENT", id))).toBe(false);
      await refused(() => settle(dossierId, null), { code: "SIGNING_PROOF_REQUIRED", details: { doc_type: "RECONCILIATION_STATEMENT" } });

      const settled = await settle(dossierId);
      expect(settled.status).toBe("SETTLED");
      const first = await assertCode("RECONCILIATION_STATEMENT", id);
      expect(first.said).toEqual({ number: `REC-B-${tag}-r1`, dossier_ref: `B-${tag}`, actual_total: "30 000 XAF", returned_total: "0 XAF" });
      // The settlement keeps the file that was signed.
      const [filed] = await files(ref);
      expect(filed).toMatchObject({ sealed: true, doc_id: settled.settlements[0].statement_doc_id });

      // More cash went out: a new round. The old paper stays as it was signed, and says it was replaced.
      await sheet.reopen(c, { dossierId, reason: "The budget was amended", actor: ops });
      expect(await signed(ref)).toEqual([expect.objectContaining({ status: "REPLACED" })]);
      expect(hasCode(await printed("RECONCILIATION_STATEMENT", id))).toBe(false);
      await sheet.submit(c, { dossierId, actor: ops });
      const again = await settle(dossierId);
      expect(await files(ref)).toEqual([{ ...filed, replaced: true }, expect.objectContaining({ sealed: true, replaced: false, doc_id: again.settlements[0].statement_doc_id })]);
    }));

    test("is settled as before in a company that does not sign in the app", isolated(async () => {
      await off();
      const { dossierId, id } = await submitted();
      expect((await settle(dossierId, null)).status).toBe("SETTLED");
      expect(await signed(`reconciliation_statement:${id}`)).toEqual([]);
      expect(await files(`reconciliation_statement:${id}:rev1`)).toHaveLength(1);
    }));
  });

  test("a company that does not sign in the app approves as before", isolated(async () => {
    await off();
    const [recon, count] = [await built(), await counted()];
    const bare = { actor: boss.person, proof: null };
    expect((await books.approveReconciliation(c, { reconciliationId: recon, ...bare })).status).toBe("APPROVED_LOCKED");
    expect((await books.approveCashCount(c, { cashCountId: count, ...bare })).status).toBe("APPROVED_LOCKED");
    expect([await signed(`bank_reconciliation:${recon}`), await signed(`cash_count_sheet:${count}`)]).toEqual([[], []]);
    expect(hasCode(await printed("BANK_RECONCILIATION", recon))).toBe(false);
  }));
});
