"use strict";
/** final_invoice lifecycle (BUILD_CONVENTIONS): draft → submit → auto-post (number + capture). */
jest.mock(
  "../../src/modules/finance/journal_entry/journal_entry.service",
  () => ({
    buildAndInsert: jest
      .fn()
      .mockResolvedValue({ entry: { entry_id: "je1" }, lines: [] }),
    // Which days the books can take is proven in tests/integration/invoice-date.test.js.
    openPeriodFor: jest.fn().mockResolvedValue({ period_id: "p1" }),
  }),
);
jest.mock("../../src/services/accounting/determination", () => ({
  withoutCharge: () => [],
  resolve: jest.fn().mockResolvedValue({
    lines: [
      { account_code: "41110007", debit: 1192500, credit: 0 },
      { account_code: "7061", debit: 0, credit: 1000000 },
    ],
    totals: {
      subtotal_ht: 1000000,
      disbursement_total: 0,
      tax_total: 192500,
      total: 1192500,
    },
  }),
}));
jest.mock("../../src/services/documents/numbering.service", () => ({
  allocate: jest
    .fn()
    .mockResolvedValue({ number: "SMLS-INV-2026-0001", seq: 1, year: 2026 }),
  companyToday: jest.fn().mockResolvedValue("2026-12-15"),
}));
jest.mock("../../src/services/documents/document.service", () => ({
  capture: jest.fn().mockResolvedValue({ doc_id: "d1" }),
}));
jest.mock("../../src/services/workflow/executor", () => ({
  start: jest.fn().mockResolvedValue({ autoApproved: true }),
}));
// Which account a party has, and that balances close on it, is proven on a real
// ledger (tests/integration/party-own-accounts.test.js).
jest.mock("../../src/modules/master/party-accounting.service", () => ({
  ownAccount: jest.fn().mockResolvedValue("41110007"),
  settlingAccount: jest.fn().mockResolvedValue("41910007"),
}));
// Its reconciliation settled and its bills complete: both are proven on a real
// database (tests/integration/invoice-package.test.js).
jest.mock("../../src/modules/costing/dossier_reconciliation/dossier_reconciliation.service", () => ({
  invoiceGateFor: jest.fn().mockResolvedValue({ status: "SETTLED" }),
}));
jest.mock("../../src/modules/finance/invoice_package/invoice_package.service", () => ({
  assertReady: jest.fn().mockResolvedValue(),
  submitWithInvoice: jest.fn().mockResolvedValue(),
}));
jest.mock("../../src/shared/events/emit", () => ({
  resolveActorId: async (c, id) => id || null,
  emitEvent: jest.fn().mockResolvedValue(),
  audit: jest.fn().mockResolvedValue(),
}));

const numbering = require("../../src/services/documents/numbering.service");
const documents = require("../../src/services/documents/document.service");
const executor = require("../../src/services/workflow/executor");
const determination = require("../../src/services/accounting/determination");
const journalEntry = require("../../src/modules/finance/journal_entry/journal_entry.service");
const partyAccounting = require("../../src/modules/master/party-accounting.service");
const onApproved = require("../../src/services/workflow/on-approved");
const { audit } = require("../../src/shared/events/emit");
const service = require("../../src/modules/finance/final_invoice/final_invoice.service");

// Minimal stateful fake client around a single invoice + its lines.
// `advances` are the client's open ones, `days` what the client has to pay.
function fakeClient(initial, { advances = [], days = null, accounts = [] } = {}) {
  const st = { invoice: initial || null, lines: [], applied: [], kept: [] };
  return {
    st,
    query: async (sql, params = []) => {
      const s = sql.replace(/\s+/g, " ").trim();
      if (/^BEGIN|^COMMIT|^ROLLBACK/.test(s)) return { rows: [] };
      if (/^INSERT INTO invoice \(/.test(s)) {
        st.invoice = {
          invoice_id: "inv1",
          entity_id: "e1",
          client_id: null,
          dossier_id: null,
          status: "DRAFT",
          type: "FINAL",
        };
        return { rows: [st.invoice] };
      }
      if (/^INSERT INTO invoice_line/.test(s)) {
        st.lines.push({
          invoice_line_id: "l" + st.lines.length,
          line_ht: params[params.length - 2],
          is_disbursement: false,
        });
        return { rows: [{}] };
      }
      if (/^DELETE FROM invoice_line/.test(s)) {
        st.lines = [];
        return { rows: [] };
      }
      // The line read joins dictionary_ref for the container type (0663), so it
      // is no longer a bare `SELECT *` — match on the FROM clause instead.
      if (/^SELECT .* FROM invoice_line/.test(s))
        return {
          rows: st.lines.length
            ? st.lines
            : [
                {
                  dictionary_item_id: "i1",
                  line_ht: 1000000,
                  is_disbursement: false,
                },
              ],
        };
      // PERF S20 quoted every identifier in query-helpers.getById, so this
      // arrives as `WHERE "invoice_id" = $1`. The regex matched the unquoted
      // form only and this fake returns {rows: []} for anything unmatched —
      // which is precisely TC-Q3's complaint about these fakes, seen from the
      // inside: a query-shape change becomes "Invoice not found".
      // `i.*, c.name AS client_name` is the read behind the page: getNamed.
      if (/^SELECT (\*|i\.\*, c\.name AS client_name) FROM invoice (i .*)?WHERE "?(i\.)?invoice_id"?/.test(s))
        return { rows: st.invoice ? [st.invoice] : [] };
      if (/^UPDATE invoice SET /.test(s)) {
        // Every column the update names, whatever their order.
        for (const [, column, at] of s.matchAll(/"?(\w+)"? = \$(\d+)/g))
          if (column !== "invoice_id") st.invoice = { ...st.invoice, [column]: params[Number(at) - 1] };
        return { rows: [st.invoice] };
      }
      if (/FROM advance a WHERE/.test(s)) return { rows: advances };
      // The file is held while its deposits are taken (deposits-follow-the-money).
      if (/^SELECT 1 FROM dossier_visible WHERE dossier_id = \$1 FOR NO KEY UPDATE/.test(s)) return { rows: [{}] };
      // The company that bills and its accounts: which one an invoice keeps is
      // proven in tests/integration/invoice-bank-account.test.js.
      if (/^SELECT \* FROM corporate_entity WHERE entity_id = \$1/.test(s)) return { rows: [{ entity_id: params[0], legal_name: "Tenant SARL" }] };
      if (/^SELECT \* FROM treasury_account WHERE entity_id = \$1/.test(s)) return { rows: accounts };
      if (/^UPDATE advance SET applied_amount/.test(s)) {
        st.applied.push([params[0], params[1]]);
        return { rows: [] };
      }
      // Each deposit taken off stays beside the invoice, which lists it (BIL-02).
      if (/^INSERT INTO invoice_advance \(invoice_id, advance_id, amount, service_amount, vat_amount\)/.test(s)) {
        st.kept.push(params);
        return { rows: [] };
      }
      // Sales accounts are followed file by file (0640 assert_line_valid).
      if (/^SELECT 1 FROM chart_of_accounts WHERE code = ANY\(\$1\) AND requires_analytic/.test(s))
        return { rows: params[0].some((code) => code.startsWith("70")) ? [{}] : [] };
      if (/^SELECT payment_terms_days FROM client_master/.test(s)) return { rows: [{ payment_terms_days: days }] };
      // The client's tax number: on record (E2E-84 has its own suite).
      if (/^SELECT cm\.client_id, .* AS niu, .* FROM client_master cm JOIN corporate_entity/.test(s)) return { rows: [{ client_id: params[0], niu: "M012345678901X" }] };
      if (/^SELECT .* FROM quotation WHERE \(quotation_id = \$2 OR dossier_id = \$1\)/.test(s)) return { rows: [] };
      // Which of the charges are retired: none (shared/finance/retired-charges).
      if (/^SELECT .* FROM dictionary_item di WHERE di.dictionary_item_id = ANY.* AND NOT di.is_active/.test(s)) return { rows: [] };
      // The charges the lines name, as the Financial Dictionary has them.
      if (/^SELECT .* FROM dictionary_item d WHERE d\.dictionary_item_id = ANY/.test(s))
        return { rows: params[0].map((id) => ({ dictionary_item_id: id, code: id, label_en: `Charge ${id}`, direction: "REVENUE", is_disbursement: false, is_billable: true })) };

      /**
       * §2.7 — the pricing guard asks the tenant what its policy is
       * (finance.invoice_pricing.source / .unit_price_tolerance) before it
       * looks at any lines. No row means "unset", so the service's declared
       * defaults apply — QUOTATION_WHEN_PRESENT.
       *
       * That is exactly the case under test: these fixtures carry
       * `dossier_id: null`, so there is no accepted quotation to reconcile
       * against and the guard correctly stands aside. Modelled here rather
       * than caught by the catch-all, as the note below asks.
       */
      if (/^SELECT value FROM setting/.test(s)) return { rows: [] };
      // The VAT of each line (shared/finance/line-vat): the company's standard
      // rate, no charge with a rule of its own, no line naming a code. Which
      // one a line keeps is proven in tests/integration/quotation-rate-and-vat.
      if (/^WITH day AS .* FROM entity_tax_registration/.test(s))
        return { rows: [{ registrations: 0, registered: 0, regime: null, tax_code_id: "vat", code: "TVA_STD", rate_percent: "19.2500" }] };
      if (/^SELECT di\.dictionary_item_id, svat\./.test(s) || /FROM tax_code t LEFT JOIN LATERAL/.test(s)) return { rows: [] };
      // No credit note freed money of a receipt on this file (INV-54). What one
      // frees is proven in tests/integration/receipts-follow-the-money.
      if (/^WITH refunds AS .* AS waiting FROM freed JOIN payment_receipt r ON/.test(s)) return { rows: [] };
      // An invoice is in francs, which have no cents (E2E-83).
      if (/^SELECT decimals FROM currency WHERE code = \$1$/.test(s)) return { rows: [{ decimals: 0 }] };

      /**
       * TC-Q3 — THROW on unrecognised SQL. Do not return `{ rows: [] }`.
       *
       * This line used to be `return { rows: [] }`, which made the fake
       * incapable of noticing anything: a wrong WHERE clause, a dropped
       * tenant/entity filter, a changed column list, or a query that was never
       * issued at all, each arrived as "no rows" and the test carried on to
       * assert something else. The comment eleven lines above is the proof — a
       * real query-shape change (S20's identifier quoting) turned into "Invoice
       * not found", and the fake said nothing.
       *
       * An empty result is a LEGITIMATE ANSWER to some queries and a SILENT
       * FAILURE for the rest, and a catch-all cannot tell them apart. So the
       * catch-all is gone: every query this service issues must be matched
       * above, and adding one to the service means adding it here. That is the
       * cost, and it is the point — it is what makes the fake disagree with a
       * change instead of absorbing it.
       *
       * Adapted from tests/unit/wms-inventory.test.js, where writing a strict
       * fake caught two genuine mismatches during authoring. This is still a
       * fake and still cannot prove the SQL is CORRECT — only a real database
       * does that (TC-C6, and the integration job now runs one). What it can do
       * is stop being confidently wrong.
       */
      throw new Error(
        `Unmatched SQL in fakeClient — the fake does not model this query, so any assertion after it is meaningless.\n` +
          `If final_invoice.service issues this legitimately, add a branch for it above.\n\n  ${s.slice(0, 300)}`,
      );
    },
  };
}

beforeEach(() => jest.clearAllMocks());

describe("final invoice lifecycle", () => {
  it("creates a DRAFT (no GL, no number)", async () => {
    const c = fakeClient(null);
    const inv = await service.createDraft(c, {
      entityId: "e1",
      lines: [{ dictionary_item_id: "i1", amount: 1000000 }],
      actor: {},
    });
    expect(inv.status).toBe("DRAFT");
    expect(numbering.allocate).not.toHaveBeenCalled();
  });

  const DRAFT = { invoice_id: "inv1", entity_id: "e1", client_id: "c1", dossier_id: "f1", status: "DRAFT", type: "FINAL" };

  it("submit with no workflow auto-posts: numbers + captures the document", async () => {
    const c = fakeClient({ ...DRAFT });
    c.st.lines = [
      { dictionary_item_id: "i1", line_ht: 1000000, is_disbursement: false },
    ];
    const r = await service.submit(c, {
      invoiceId: "inv1",
      entryDate: "2026-02-01",
      sourceDocRef: "vault:doc",
      actor: {},
    });
    expect(executor.start).toHaveBeenCalled();
    expect(numbering.allocate).toHaveBeenCalledWith(
      c,
      expect.objectContaining({ moduleKey: "MOD-51", entityId: "e1" }),
    );
    expect(documents.capture).toHaveBeenCalledWith(
      c,
      expect.objectContaining({
        entityRef: "invoice:inv1",
        docType: "FINAL_INVOICE",
      }),
    );
    expect(r.posted.doc_number).toBe("SMLS-INV-2026-0001");
    expect(r.invoice.status).toBe("POSTED_LOCKED");
  });

  it("asks for the file's reconciliation and the supporting bills before anything else is written", async () => {
    const gate = require("../../src/modules/costing/dossier_reconciliation/dossier_reconciliation.service").invoiceGateFor;
    const bills = require("../../src/modules/finance/invoice_package/invoice_package.service");
    for (const refusing of [gate, bills.assertReady, bills.submitWithInvoice]) {
      const c = fakeClient({ ...DRAFT });
      refusing.mockRejectedValueOnce(Object.assign(new Error("not yet"), { code: "NOT_YET" }));
      await expect(service.submit(c, { invoiceId: "inv1", entryDate: "2026-12-15", actor: {} })).rejects.toMatchObject({ code: "NOT_YET" });
    }
    expect(gate).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ dossierId: "f1" }));
    expect(executor.start).not.toHaveBeenCalled();
    expect(numbering.allocate).not.toHaveBeenCalled();
  });

  it("posts to the client's own account, and is dated and due with the number it takes (E2E-77, E2E-78)", async () => {
    const c = fakeClient({ ...DRAFT }, { days: 30 });
    const r = await service.submit(c, { invoiceId: "inv1", entryDate: "2026-12-15", actor: {} });
    expect(partyAccounting.ownAccount).toHaveBeenCalledWith(c, { kind: "client", partyId: "c1" });
    expect(determination.resolve).toHaveBeenLastCalledWith(c, expect.objectContaining({ counterpartAccount: "41110007" }));
    // The invoice is the document its entry was made from, unless another is named.
    expect(journalEntry.buildAndInsert).toHaveBeenCalledWith(c, expect.objectContaining({ sourceDocRef: "invoice:inv1" }));
    expect(r.invoice).toMatchObject({ issued_on: "2026-12-15", payment_due_on: "2027-01-14", advance_applied: 0 });
  });

  it("keeps the account it asks to be paid into, or that there was none", async () => {
    const accounts = [{ treasury_account_id: "t1", kind: "BANK", currency: "XAF", bank_name: "Example Bank", account_number: "1", is_active: true, is_primary: true }];
    const kept = async (over) => (await service.submit(fakeClient({ ...DRAFT }, over), { invoiceId: "inv1", entryDate: "2026-12-15", actor: {} })).invoice.pay_to_account;
    expect(await kept({ accounts })).toEqual({ account: expect.objectContaining({ bank_name: "Example Bank", account_number: "1" }) });
    expect(await kept({ accounts: [{ ...accounts[0], is_active: false }] })).toEqual({ account: null });
  });

  it("leaves the due date empty when nobody agreed one", async () => {
    const c = fakeClient({ ...DRAFT });
    const r = await service.submit(c, { invoiceId: "inv1", entryDate: "2026-12-15", actor: {} });
    expect(r.invoice.payment_due_on).toBeNull();
  });

  it("deducts the client's advance from the account that holds it, and keeps what it deducted", async () => {
    const c = fakeClient({ ...DRAFT }, { advances: [{ advance_id: "a1", amount: "200000.00", applied_amount: "0.00", entry_id: "je-adv" }] });
    const r = await service.submit(c, { invoiceId: "inv1", entryDate: "2026-12-15", actor: {} });
    expect(partyAccounting.settlingAccount).toHaveBeenCalledWith(c, { kind: "client", partyId: "c1", entryId: "je-adv", mirror: "ADVANCE" });
    const entry = journalEntry.buildAndInsert.mock.calls.map(([, o]) => o).find((o) => /customer advance/.test(o.description));
    expect(entry.lines).toEqual([
      { account_code: "41910007", debit: 200000, credit: 0, dossier_id: "f1" },
      { account_code: "41110007", debit: 0, credit: 200000, dossier_id: "f1" },
    ]);
    expect(c.st.applied).toEqual([["a1", 200000]]);
    expect(c.st.kept).toEqual([["inv1", "a1", 200000, 0, 0]]);
    expect(r.invoice.advance_applied).toBe(200000);
  });

  it("refuses an incomplete invoice before anybody is asked to approve it", async () => {
    for (const [over, missing, words] of [
      [{ client_id: null }, ["client_id"], /has no client\. Edit the draft/],
      [{ dossier_id: null }, ["dossier_id"], /has no operations file\. Every invoice is recorded on the file it is for/],
      [{ client_id: null, dossier_id: null }, ["client_id", "dossier_id"], /no client and no operations file/],
    ]) {
      const c = fakeClient({ ...DRAFT, ...over });
      const err = await service.submit(c, { invoiceId: "inv1", entryDate: "2026-12-15", actor: {} }).catch((e) => e);
      expect(err).toMatchObject({ code: "INVOICE_INCOMPLETE", status: 422, details: { missing } });
      expect(err.message).toMatch(words);
    }
    expect(executor.start).not.toHaveBeenCalled();
    expect(journalEntry.buildAndInsert).not.toHaveBeenCalled();
  });

  it("goes back to its author as a draft when the approval is refused", async () => {
    const c = fakeClient({ ...DRAFT, status: "SUBMITTED_FOR_APPROVAL" });
    await onApproved.dispatchReject(c, "invoice:inv1", { user_id: "boss" });
    expect(c.st.invoice.status).toBe("DRAFT");
    expect(audit).toHaveBeenCalledWith(c, expect.objectContaining({ action: "invoice.rejected", entityRef: "invoice:inv1" }));
    // A posted one stays posted, whatever arrives late.
    c.st.invoice.status = "POSTED_LOCKED";
    await onApproved.dispatchReject(c, "invoice:inv1", { user_id: "boss" });
    expect(c.st.invoice.status).toBe("POSTED_LOCKED");
  });

  it("is decided and posted as one, so a refused posting leaves it waiting for approval", () => {
    expect(onApproved.isAtomic("invoice:inv1")).toBe(true);
  });

  it("rejects editing a locked invoice", async () => {
    const c = fakeClient({
      invoice_id: "inv1",
      status: "POSTED_LOCKED",
      type: "FINAL",
    });
    await expect(
      service.updateDraft(c, { invoiceId: "inv1", patch: {}, actor: {} }),
    ).rejects.toThrow(/DRAFT/);
  });
});
