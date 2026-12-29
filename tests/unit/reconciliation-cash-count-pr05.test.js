"use strict";

const service = require("../../src/modules/master/reconciliation/reconciliation.service");
const repo = require("../../src/modules/master/reconciliation/reconciliation.repo");

describe("Cash counts PR-05 controls and hardening", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe("Cash-capability guard (Audit #25)", () => {
    test("rejects physical cash count for non-cash accounts (BANK without custodian)", async () => {
      const mockClient = { query: jest.fn() };
      jest.spyOn(repo, "accountContext").mockResolvedValue({
        treasury_account_id: "t-bank",
        category_code: "BANK",
        requires_custodian: false,
        reconciliation_mode: "BANK_STATEMENT",
      });

      await expect(
        service.recordCashCount(mockClient, {
          treasuryAccountId: "t-bank",
          countedTotal: 1000,
          actor: { user_id: "u1" },
        }),
      ).rejects.toThrow(/Cash counts only apply to cash and petty-cash accounts/);
    });

    test("accepts cash count for cash-capable account (category PETTY_CASH)", async () => {
      const mockClient = {
        query: jest.fn().mockImplementation((sql) => {
          if (sql === "BEGIN" || sql === "COMMIT") return { rows: [] };
          return { rows: [] };
        }),
      };
      jest.spyOn(repo, "accountContext").mockResolvedValue({
        treasury_account_id: "t-cash",
        category_code: "PETTY_CASH",
        requires_custodian: true,
        reconciliation_mode: "CASH_COUNT",
        entity_id: "e1",
        coa_code: "571101",
        currency: "XAF",
      });
      jest.spyOn(repo, "ledgerBalanceAsAt").mockResolvedValue(1000);
      jest.spyOn(repo, "insertCashCount").mockResolvedValue({
        cash_count_id: "cc-1",
        treasury_account_id: "t-cash",
        counted_total: 1000,
        status: "DRAFT",
      });

      const res = await service.recordCashCount(mockClient, {
        treasuryAccountId: "t-cash",
        countedTotal: 1000,
        actor: { user_id: "u1" },
      });
      expect(res.cash_count_id).toBe("cc-1");
    });
  });

  describe("Designated custodian attestation (Audit #27)", () => {
    test("rejects attestation if actor is not the designated custodian", async () => {
      const mockClient = {
        query: jest.fn().mockImplementation((sql, params) => {
          if (sql.includes("SELECT user_id FROM app_user")) {
            return { rows: [{ user_id: params[0] }] };
          }
          return { rows: [] };
        }),
      };
      jest.spyOn(repo, "getCashCount").mockResolvedValue({
        cash_count_id: "cc-1",
        treasury_account_id: "t-cash",
        status: "DRAFT",
        counted_total: 1000,
        ledger_balance: 1000,
        currency: "XAF",
      });
      jest.spyOn(repo, "accountContext").mockResolvedValue({
        treasury_account_id: "t-cash",
        custodian_user_id: "custodian-uuid",
      });

      await expect(
        service.attestCashCount(mockClient, {
          cashCountId: "cc-1",
          actor: { user_id: "other-user-uuid" },
        }),
      ).rejects.toThrow(/Only the designated custodian can attest/);
    });

    test("allows attestation if actor matches designated custodian", async () => {
      const mockClient = {
        query: jest.fn().mockImplementation((sql, params) => {
          if (sql === "BEGIN" || sql === "COMMIT") return { rows: [] };
          if (sql.includes("SELECT user_id FROM app_user")) {
            return { rows: [{ user_id: params[0] }] };
          }
          return { rows: [] };
        }),
      };
      jest.spyOn(repo, "getCashCount").mockResolvedValue({
        cash_count_id: "cc-1",
        treasury_account_id: "t-cash",
        status: "DRAFT",
        counted_total: 1000,
        ledger_balance: 1000,
        currency: "XAF",
      });
      jest.spyOn(repo, "accountContext").mockResolvedValue({
        treasury_account_id: "t-cash",
        custodian_user_id: "custodian-uuid",
      });
      jest.spyOn(repo, "updateCashCount").mockResolvedValue({
        cash_count_id: "cc-1",
        status: "ATTESTED",
        custodian_user_id: "custodian-uuid",
      });

      const res = await service.attestCashCount(mockClient, {
        cashCountId: "cc-1",
        actor: { user_id: "custodian-uuid" },
      });
      expect(res.status).toBe("ATTESTED");
    });
  });

  describe("Cash-count approval & variance adjustment (Audit #28)", () => {
    // What an approval moves, and nothing else: its number and its signature
    // are pinned on a real database (approver-signs-books.test.js).
    beforeEach(() => {
      jest.spyOn(require("../../src/modules/vault/document_signature/approver-signs"), "confirm").mockResolvedValue(null);
      jest.spyOn(require("../../src/services/documents/numbering.service"), "allocate").mockResolvedValue({ number: "RAP-0001", seq: 1, year: 2026 });
    });

    test("requires ATTESTED status before approval", async () => {
      const mockClient = { query: jest.fn() };
      jest.spyOn(repo, "getCashCount").mockResolvedValue({
        cash_count_id: "cc-1",
        status: "DRAFT",
      });

      await expect(
        service.approveCashCount(mockClient, {
          cashCountId: "cc-1",
          actor: { user_id: "u1" },
        }),
      ).rejects.toThrow(/Cash count must be attested before approval/);
    });

    /** A count of 900 against 1 000 (short) or 1 100 (over), attested, on a box whose leaf is 571101. */
    function attested(difference) {
      jest.spyOn(repo, "getCashCount").mockResolvedValue({
        cash_count_id: "cc-1",
        treasury_account_id: "t1",
        entity_id: "e1",
        counted_on: "2026-05-01",
        status: "ATTESTED",
        counted_total: "900.00",
        ledger_balance: String(900 - difference),
        difference: String(difference),
        currency: "XAF",
        variance_reason: difference < 0 ? "Shortfall observed" : "Surplus observed",
      });
      jest.spyOn(repo, "accountContext").mockResolvedValue({
        treasury_account_id: "t1", label: "Head-office cash box", coa_code: "571101", entity_id: "e1", currency: "XAF",
      });
      jest.spyOn(repo, "updateCashCount").mockImplementation((client, id, patch) => ({ cash_count_id: id, ...patch }));
    }
    const mockClient = () => ({
      query: jest.fn(async (sql) => ({ rows: /FROM cash_count WHERE .* FOR UPDATE/.test(String(sql)) ? [{ status: "ATTESTED", doc_number: null }] : [] })),
    });

    // 15550: the short cash left the box, so it leaves the books the one way
    // money may: a payment request recorded after the fact, never a draft
    // entry that credits the box (which the one-exit trigger refuses).
    test("a short count raises a payment request recorded after the fact, and posts nothing itself", async () => {
      attested(-100);
      const cashRequests = require("../../src/modules/costing/cash_request/cash_request.service");
      const journal = require("../../src/modules/finance/journal_entry/journal_entry.service");
      const loss = jest.spyOn(cashRequests, "recordLoss").mockResolvedValue({ cash_request_id: "cr-short" });
      const post = jest.spyOn(journal, "buildAndInsert");
      const client = mockClient();

      const res = await service.approveCashCount(client, { cashCountId: "cc-1", proposeAdjustment: true, actor: { user_id: "u1" } });

      expect(res.status).toBe("APPROVED_LOCKED");
      expect(res.shortfall_request_id).toBe("cr-short");
      expect(res.adjustment_entry_id).toBeNull();
      expect(loss).toHaveBeenCalledWith(client, expect.objectContaining({
        sourceKind: "CASH_COUNT", sourceId: "cc-1", treasuryAccountId: "t1", amount: 100,
        paidOn: "2026-05-01", settleAccount: "658", inTransaction: true,
      }));
      expect(post).not.toHaveBeenCalled();
      // Nothing written by hand to the ledger.
      expect(client.query.mock.calls.some(([sql]) => /INSERT INTO journal_/.test(String(sql)))).toBe(false);
    });

    test("an over count is money in: Dr the box / Cr 758, validated with the approval", async () => {
      attested(100);
      const journal = require("../../src/modules/finance/journal_entry/journal_entry.service");
      const regie = require("../../src/modules/costing/regie/regie.service");
      jest.spyOn(regie, "policy").mockResolvedValue({ journals: { issue: "BQ" } });
      const post = jest.spyOn(journal, "buildAndInsert").mockResolvedValue({ entry: { entry_id: "entry-adj-1" } });

      const res = await service.approveCashCount(mockClient(), { cashCountId: "cc-1", proposeAdjustment: true, actor: { user_id: "u1" } });

      expect(res.status).toBe("APPROVED_LOCKED");
      expect(res.adjustment_entry_id).toBe("entry-adj-1");
      expect(res.shortfall_request_id).toBeNull();
      const input = post.mock.calls[0][1];
      expect(input).toMatchObject({ validate: true, sourceDocRef: "cash_count:cc-1", entryDate: "2026-05-01" });
      expect(input.lines.map((l) => [l.account_code, l.debit, l.credit])).toEqual([["571101", 100, 0], ["758", 0, 100]]);
    });
  });

  describe("Cancellation & same-day recount (Audit #29)", () => {
    test("cancels a draft or attested cash count", async () => {
      const mockClient = {
        query: jest.fn().mockImplementation((sql) => {
          if (sql === "BEGIN" || sql === "COMMIT") return { rows: [] };
          return { rows: [] };
        }),
      };
      jest.spyOn(repo, "getCashCount").mockResolvedValue({
        cash_count_id: "cc-1",
        status: "DRAFT",
        variance_reason: null,
      });
      jest.spyOn(repo, "updateCashCount").mockImplementation((client, id, patch) => ({
        cash_count_id: id,
        ...patch,
      }));

      const res = await service.cancelCashCount(mockClient, {
        cashCountId: "cc-1",
        reason: "Count miskeyed, recount needed",
        actor: { user_id: "u1" },
      });

      expect(res.status).toBe("CANCELLED");
      expect(res.variance_reason).toContain("Count miskeyed");
    });

    test("refuses to cancel an APPROVED_LOCKED cash count", async () => {
      const mockClient = { query: jest.fn() };
      jest.spyOn(repo, "getCashCount").mockResolvedValue({
        cash_count_id: "cc-1",
        status: "APPROVED_LOCKED",
      });

      await expect(
        service.cancelCashCount(mockClient, {
          cashCountId: "cc-1",
          reason: "Too late",
          actor: { user_id: "u1" },
        }),
      ).rejects.toThrow(/Cannot cancel an approved and locked cash count/);
    });
  });
});
