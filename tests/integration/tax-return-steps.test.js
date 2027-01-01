"use strict";

/**
 * A tax return that is filed or paid stays as it was sent (owner, 01/01/2027).
 *
 * Working out the same return again put it back to Computed whatever had become
 * of it: one the tax office had received lost its approval, and could be filed a
 * second time with another amount. A filed or paid one now refuses. An approved
 * one asks first, because its approval is lost. One whose payment is asked for
 * refuses until that request is stopped: it would still pay the old amount. And
 * nobody files a return that nobody approved. Against REAL Postgres, in one
 * transaction that is rolled back.
 * Needs DATABASE_URL and TEST_ENTITY_ID.
 */

const { clientPapers } = require("./helpers/client-papers");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("the steps of a tax return (real Postgres)", () => {
  const taxes = require("../../src/modules/finance/tax_declaration/tax_declaration.service");
  const taxRows = require("../../src/modules/finance/tax_declaration/tax_declaration.repo");
  const requests = require("../../src/modules/costing/cash_request/cash_request.service");
  const cashRequests = require("../../src/modules/costing/cash_request/cash_request.repo");
  const journal = require("../../src/modules/finance/journal_entry/journal_entry.service");
  const today = new Date().toISOString().slice(0, 10);
  const bench = clientPapers();
  const { isolated, one, actor, ENTITY } = bench;
  let c;
  let bank;

  beforeAll(async () => {
    ({ c, bank } = await bench.open());
    // How an approver signs is the signing suites' subject.
    jest.spyOn(require("../../src/modules/vault/document_signature/signing-proof.service"), "settle")
      .mockResolvedValue({ assurance: "AES_PASSKEY", otpChallengeId: null, passkeyCredentialId: "integration-test" });
  }, 60000);
  afterAll(bench.close);

  const PERIOD = "2031-07";
  const workOut = (over = {}) => taxes.fileDeclaration(c, { entityId: ENTITY, kind: "TVA", periodCode: PERIOD, from: `${PERIOD}-01`, to: `${PERIOD}-31`, actor, ...over });
  const read = (id) => one("SELECT status, amount_due::float AS amount_due, filed_ref FROM tax_declaration WHERE tax_declaration_id = $1", [id]);
  const waiting = async (id) => Number((await one("SELECT count(*) AS n FROM approval_task WHERE entity_ref = $1 AND status = 'PENDING'", [`tax_declaration:${id}`])).n);
  const made = async (entityId = ENTITY) => Number((await one("SELECT count(*) AS n FROM tax_declaration WHERE entity_id IS NOT DISTINCT FROM $1 AND kind = 'TVA' AND period_code = $2", [entityId, PERIOD])).n);
  async function at(status) {
    const { tax_declaration_id: id } = await workOut();
    if (status === "COMPUTED") return id;
    await taxes.approveDeclaration(c, { id, actor });
    if (status === "FILED" || status === "PAID") await taxes.submitDeclaration(c, { id, filedRef: "REF-1", actor });
    if (status === "PAID") await c.query("UPDATE tax_declaration SET status = 'PAID', paid_on = CURRENT_DATE WHERE tax_declaration_id = $1", [id]);
    return id;
  }

  test("one that waits for its approval is worked out again as often as needed, and waits once", isolated(async () => {
    const id = await at("COMPUTED");
    expect((await workOut()).tax_declaration_id).toBe(id);
    expect([await made(), await waiting(id)]).toEqual([1, 1]);
  }));

  test.each(["FILED", "PAID"])("one that is %s is refused, with the reason, and stays as it is", (status) => isolated(async () => {
    const id = await at(status);
    const before = await read(id);
    const no = { code: "RETURN_CLOSED", status: 409, message: expect.stringMatching(status === "PAID" ? /already paid/ : /already filed/) };
    await expect(workOut()).rejects.toMatchObject(no);
    // Not even by somebody who would let its approval go.
    await expect(workOut({ loseApproval: true })).rejects.toMatchObject(no);
    expect(await read(id)).toEqual(before);
    expect([await made(), await waiting(id)]).toEqual([1, 0]);
  })());

  test("one that is approved asks first, and then waits for its approval again", isolated(async () => {
    const id = await at("APPROVED");
    await expect(workOut()).rejects.toMatchObject({ code: "APPROVAL_LOST", status: 409, details: { kind: "TVA", period_code: PERIOD } });
    expect(await read(id)).toMatchObject({ status: "APPROVED" });
    expect((await workOut({ loseApproval: true })).tax_declaration_id).toBe(id);
    expect(await read(id)).toMatchObject({ status: "COMPUTED" });
    expect(await waiting(id)).toBe(1);
  }));

  /** Approved, for an amount, and its payment asked for; `as` is how far that request went. */
  async function beingPaid(as) {
    const id = await at("APPROVED");
    await c.query("UPDATE tax_declaration SET amount_due = 500000 WHERE tax_declaration_id = $1", [id]);
    const { cash_request_id: request } = await requests.requestPayment(c, { sourceKind: "TAX", sourceId: id, actor });
    const go = (to, over = {}) => requests.transition(c, { id: request, to, actor, ...over });
    if (as === "DRAFT") await c.query("UPDATE cash_request SET status = 'DRAFT' WHERE cash_request_id = $1", [request]);
    if (["VALIDATED", "APPROVED", "PARTIALLY_DISBURSED"].includes(as)) await go("VALIDATED");
    if (["APPROVED", "PARTIALLY_DISBURSED"].includes(as)) await go("APPROVED");
    if (as === "PARTIALLY_DISBURSED") {
      await journal.buildAndInsert(c, {
        journalCode: "OD", entityId: ENTITY, entryDate: today, description: "Money to pay with", sourceDocRef: "opening", source: "SYSTEM_RULE", validate: true, actor,
        lines: [{ account_code: bank.coa_code, debit: 300000, credit: 0 }, { account_code: "4471", debit: 0, credit: 300000 }],
      });
      await requests.disburse(c, { id: request, amount: 200000, entryDate: today, treasuryAccountId: bank.treasury_account_id, actor });
    }
    const { doc_number: number, status } = await one("SELECT doc_number, status FROM cash_request WHERE cash_request_id = $1", [request]);
    expect(status).toBe(as);
    return { id, request, number, go };
  }

  test.each(["DRAFT", "SUBMITTED", "VALIDATED", "APPROVED", "PARTIALLY_DISBURSED"])("one whose payment request is %s is refused, and named by that request", (as) => isolated(async () => {
    const { id, request, number } = await beingPaid(as);
    const before = await read(id);
    const message = {
      APPROVED: `This return is being paid with payment request ${number}. Reject that request first.`,
      PARTIALLY_DISBURSED: `This return is being paid with payment request ${number}, and part of it is paid already. Settle that request at what was paid first.`,
    }[as] || "This return is being paid with a payment request that has no number yet. Reject that request first.";
    const no = { code: "RETURN_BEING_PAID", status: 409, message, details: { cash_request_id: request } };
    await expect(workOut()).rejects.toMatchObject(no);
    // Not even by somebody who would let its approval go: the request would still pay the old amount.
    await expect(workOut({ loseApproval: true })).rejects.toMatchObject(no);
    expect(await read(id)).toEqual(before);
    expect(await waiting(id)).toBe(0);
  })());

  test("once that request is refused, it asks as before", isolated(async () => {
    const { id, go } = await beingPaid("APPROVED");
    await go("REJECTED", { reason: "The return was wrong" });
    await expect(workOut()).rejects.toMatchObject({ code: "APPROVAL_LOST" });
    expect((await workOut({ loseApproval: true })).tax_declaration_id).toBe(id);
    expect(await read(id)).toMatchObject({ status: "COMPUTED" });
  }));

  test("once it is settled at what was paid, nothing more is paid from it, and it asks as before", isolated(async () => {
    const { id, request } = await beingPaid("PARTIALLY_DISBURSED");
    await requests.closeBalance(c, { id: request, reason: "The return was wrong", actor });
    await expect(workOut()).rejects.toMatchObject({ code: "APPROVAL_LOST" });
    expect((await workOut({ loseApproval: true })).tax_declaration_id).toBe(id);
  }));

  test("one that went back to Computed while its payment was asked for is refused too", isolated(async () => {
    const { id } = await beingPaid("SUBMITTED");
    await c.query("UPDATE tax_declaration SET status = 'COMPUTED' WHERE tax_declaration_id = $1", [id]);
    await expect(workOut()).rejects.toMatchObject({ code: "RETURN_BEING_PAID" });
  }));

  test("somebody who asks for its payment at the same moment goes first, and is not overtaken", isolated(async () => {
    const { Client } = require("pg");
    const other = new Client({ connectionString: process.env.DATABASE_URL });
    await other.connect();
    try {
      // Made without the app, which would hold its tax and period from here on.
      await c.query("INSERT INTO tax_declaration (entity_id, kind, period_code, status, amount_due) VALUES ($1, 'TVA', $2, 'APPROVED', 500000)", [ENTITY, PERIOD]);
      await other.query("BEGIN");
      await cashRequests.holdSource(other, taxRows.moneyOf({ kind: "TVA", period_code: PERIOD }));
      await c.query("SET LOCAL lock_timeout = '200ms'");
      await expect(workOut({ loseApproval: true })).rejects.toMatchObject({ code: "55P03" });
    } finally {
      await other.query("ROLLBACK");
      await other.end();
    }
  }));

  test("one for every company together is one return too", isolated(async () => {
    // Made before a return had to name its company.
    await c.query("INSERT INTO tax_declaration (kind, period_code, status) VALUES ('TVA', $1, 'FILED')", [PERIOD]);
    await expect(workOut({ entityId: null })).rejects.toMatchObject({ code: "RETURN_CLOSED" });
    expect(await made(null)).toBe(1);
  }));

  /**
   * A company's own return held the figures of every company, and one made
   * without typing its days held the whole of the books (found 01/01/2027).
   */
  describe("what it holds", () => {
    const month = today.slice(0, 7);
    let second;
    const due = async (entityId, periodCode, over = {}) => Number((await taxes.fileDeclaration(c, { entityId, kind: "TVA", periodCode, actor, ...over })).amount_due);
    /** VAT collected today by each of two companies. */
    async function collected(first, other) {
      ({ entity_id: second } = await one("INSERT INTO corporate_entity (code, legal_name, country_code) VALUES ('TAX2', 'Second Company', 'TD') RETURNING entity_id"));
      await c.query("INSERT INTO journal (code, name, entity_id) VALUES ('OD', 'Operations diverses', $1) ON CONFLICT DO NOTHING", [second]);
      await c.query("INSERT INTO accounting_period (entity_id, code, starts_on, ends_on, status) VALUES ($1, $2, date_trunc('month', $3::date), date_trunc('month', $3::date) + interval '1 month - 1 day', 'OPEN') ON CONFLICT DO NOTHING", [second, month, today]);
      const { code: vat } = await one("SELECT code FROM chart_of_accounts WHERE code LIKE '443%' AND is_postable AND is_active ORDER BY code LIMIT 1");
      for (const [entityId, amount] of [[ENTITY, first], [second, other]]) {
        await journal.buildAndInsert(c, {
          journalCode: "OD", entityId, entryDate: today, description: "VAT collected", sourceDocRef: "vat", source: "SYSTEM_RULE", validate: true, actor,
          lines: [{ account_code: bank.coa_code, debit: amount, credit: 0 }, { account_code: vat, debit: 0, credit: amount }],
        });
      }
    }

    test("the figures of its own company, and of no other", isolated(async () => {
      const before = (await taxes.vatReturn(c, { entityId: ENTITY, from: `${month}-01`, to: today })).net;
      await collected(1000, 700);
      expect(await due(second, month)).toBe(700);
      expect(await due(ENTITY, month)).toBe(Math.max(before + 1000, 0));
    }));

    test("and of its own period when no day is typed, a month or a year", isolated(async () => {
      await collected(1000, 700);
      expect(await due(second, "2031-02")).toBe(0);
      expect(await due(second, "2031")).toBe(0);
      expect(await due(second, today.slice(0, 4))).toBe(700);
      // The days that are typed come first.
      expect(await due(second, "2031-03", { from: today, to: today })).toBe(700);
      const { days } = await one("SELECT computed_dataset->'period' AS days FROM tax_declaration WHERE entity_id = $1 AND period_code = '2031-02'", [second]);
      expect(days).toMatchObject({ from: "2031-02-01", to: "2031-02-28" });
    }));
  });

  test("nobody files one that nobody approved", isolated(async () => {
    const id = await at("COMPUTED");
    await expect(taxes.submitDeclaration(c, { id, filedRef: "REF-2", actor })).rejects.toMatchObject({ code: "RETURN_NOT_APPROVED", status: 409 });
    expect(await read(id)).toMatchObject({ status: "COMPUTED", filed_ref: null });
    expect(await waiting(id)).toBe(1);
  }));
});
