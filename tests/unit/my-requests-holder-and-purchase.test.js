"use strict";

/**
 * My Requests (TRX-72, TRX-73): the services behind a cash advance holder's own
 * actions and a requester's own purchase requests. The routes are ungated (see
 * my-requests-self-scope.test.js), so these rules are the whole of the access
 * control: someone else's advance or request answers 404, a holder can DECLARE
 * a receipt or returned cash (15570) but never write off, what they declare
 * posts only when someone else confirms it, and a purchase request is always
 * raised in the session's name.
 *
 * DB-free. The services' own repos run against a stub client; everything they
 * would post or notify through is mocked.
 */

const ME = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const OTHER = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const ADV = "cccccccc-cccc-cccc-cccc-cccccccccccc";

jest.mock("../../src/modules/finance/journal_entry/journal_entry.service", () => ({
  buildAndInsert: jest.fn(), post: jest.fn(), reverse: jest.fn(),
}));
jest.mock("../../src/services/documents/document.service", () => ({ capture: jest.fn() }));
jest.mock("../../src/services/documents/numbering.service", () => ({ allocate: jest.fn(), companyToday: async () => "2026-12-10" }));
jest.mock("../../src/services/workflow/executor", () => ({ start: jest.fn() }));
jest.mock("../../src/services/workflow/decisions", () => ({ settle: jest.fn() }));
jest.mock("../../src/services/workflow/pending-guard", () => ({ assertNoPendingChain: jest.fn() }));
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(), audit: jest.fn(), resolveActorId: jest.fn(async (_c, id) => id || null),
}));
jest.mock("../../src/config/logger", () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() } }));

/** A client whose every query answers `rows`, recording what it was asked. */
function stub(rows = []) {
  const calls = [];
  return {
    calls,
    query: async (text, params) => {
      calls.push({ text, params });
      return { rows };
    },
  };
}

describe("a cash advance holder's own actions", () => {
  const regie = require("../../src/modules/costing/regie/regie.service");

  test("someone else's advance is not found", async () => {
    const c = stub([{ regie_advance_id: ADV, holder_user_id: OTHER, state: "ISSUED" }]);
    await expect(regie.mineGet(c, ME, ADV)).rejects.toMatchObject({ status: 404 });
    await expect(regie.mineClaim(c, ME, { advanceId: ADV, kind: "CASH_RETURN", amount: 1, treasuryAccountId: ADV })).rejects.toMatchObject({ status: 404 });
  });

  test("no session is never a holder", async () => {
    const c = stub([{ regie_advance_id: ADV, holder_user_id: null }]);
    await expect(regie.assertHolder(c, null, ADV)).rejects.toMatchObject({ status: 404 });
  });

  test("my advance is mine", async () => {
    const c = stub([{ regie_advance_id: ADV, holder_user_id: ME, state: "ISSUED" }]);
    await expect(regie.assertHolder(c, ME, ADV)).resolves.toMatchObject({ regie_advance_id: ADV });
  });

  test("a holder cannot write their own advance off", async () => {
    const c = stub([{ regie_advance_id: ADV, holder_user_id: ME, state: "QUERIED" }]);
    await expect(
      regie.mineClaim(c, ME, { advanceId: ADV, kind: "WRITE_OFF", amount: 10 }),
    ).rejects.toMatchObject({ status: 403, code: "NOT_YOURS_TO_DECIDE" });
  });

  test("the receipt upload is refused for an advance that is not mine, before any file is stored", async () => {
    const c = stub([{ regie_advance_id: ADV, holder_user_id: OTHER }]);
    await expect(
      regie.mineProof(c, ME, { advanceId: ADV, file: { buffer: Buffer.from("x") } }),
    ).rejects.toMatchObject({ status: 404 });
    expect(c.calls).toHaveLength(1);
  });

  test("a declaration posts nothing: it is inserted as a claim, and no retirement or entry is written", async () => {
    const ej = require("../../src/modules/finance/journal_entry/journal_entry.service");
    const rows = [{
      regie_advance_id: ADV, holder_user_id: ME, state: "ISSUED", amount: 100, justified_amount: 0, returned_amount: 0, t: 0,
      treasury_account_id: ADV, coa_code: "5711", kind: "CASH", is_active: true, label: "Till",
    }];
    const c = stub(rows);
    await regie.mineClaim(c, ME, { advanceId: ADV, kind: "CASH_RETURN", amount: 40, treasuryAccountId: ADV, actor: { user_id: ME } });
    expect(c.calls.some((q) => /INSERT INTO "?regie_claim"?/i.test(q.text))).toBe(true);
    expect(c.calls.some((q) => /regie_retirement/i.test(q.text) && /INSERT/i.test(q.text))).toBe(false);
    expect(ej.buildAndInsert).not.toHaveBeenCalled();
  });

  test("a holder cannot declare more than is left once their earlier declarations count", async () => {
    const c = stub([{ regie_advance_id: ADV, holder_user_id: ME, state: "ISSUED", amount: 100, justified_amount: 0, returned_amount: 0, t: 70 }]);
    await expect(
      regie.mineClaim(c, ME, { advanceId: ADV, kind: "CASH_RETURN", amount: 40, treasuryAccountId: ADV }),
    ).rejects.toMatchObject({ code: "OVER_CLAIMED" });
  });

  test("a receipt needs its document", async () => {
    const c = stub([{ regie_advance_id: ADV, holder_user_id: ME, state: "ISSUED", amount: 100, justified_amount: 0, returned_amount: 0, t: 0 }]);
    await expect(
      regie.mineClaim(c, ME, { advanceId: ADV, kind: "RECEIPT", amount: 10, dossierId: OTHER }),
    ).rejects.toMatchObject({ code: "RECEIPT_REQUIRED" });
  });

  test("the holder, and whoever declared it, cannot decide their own declaration; a decided one stays decided", async () => {
    const claim = { regie_claim_id: OTHER, regie_advance_id: ADV, status: "PENDING", submitted_by: OTHER, holder_user_id: ME };
    await expect(regie.returnClaim(stub([claim]), { claimId: OTHER, reason: "No", actor: { user_id: ME } }))
      .rejects.toMatchObject({ status: 403, code: "NOT_YOURS_TO_CONFIRM" });
    await expect(regie.returnClaim(stub([claim]), { claimId: OTHER, reason: "No", actor: { user_id: OTHER } }))
      .rejects.toMatchObject({ status: 403, code: "NOT_YOURS_TO_CONFIRM" });
    await expect(regie.returnClaim(stub([{ ...claim, status: "CONFIRMED" }]), { claimId: OTHER, reason: "No", actor: { user_id: ADV } }))
      .rejects.toMatchObject({ status: 409, code: "CLAIM_DECIDED" });
    const c = stub([claim]);
    await regie.returnClaim(c, { claimId: OTHER, reason: "Wrong box", actor: { user_id: ADV } });
    const upd = c.calls.find((q) => /UPDATE regie_claim/.test(q.text));
    expect(upd.params.slice(1, 4)).toEqual(["RETURNED", ADV, "Wrong box"]);
  });

  test("the cash boxes offered are open cash boxes with a ledger account, and no balance", async () => {
    const c = stub([]);
    await regie.cashBoxes(c);
    const sql = c.calls[0].text;
    expect(sql).toMatch(/kind = 'CASH'/);
    expect(sql).toMatch(/coa_code IS NOT NULL/);
    expect(sql).not.toMatch(/balance/i);
  });
});

describe("my purchase requests", () => {
  const pr = require("../../src/modules/procurement/purchase_request/purchase_request.service");

  test("someone else's request is not found", async () => {
    const c = stub([{ pr_id: ADV, requested_by: OTHER, status: "DRAFT" }]);
    await expect(pr.getMine(c, ME, ADV)).rejects.toMatchObject({ status: 404 });
    await expect(pr.submitMine(c, { id: ADV, actor: { user_id: ME } })).rejects.toMatchObject({ status: 404 });
  });

  test("my list is filtered by the session's user", async () => {
    const c = stub([]);
    await pr.listMine(c, ME, { requested_by: OTHER });
    expect(c.calls[0].text).toMatch(/pr\.requested_by = \$3/);
    expect(c.calls[0].params[2]).toBe(ME);
    expect(c.calls[0].params).not.toContain(OTHER);
  });

  test("no session lists nothing", async () => {
    const c = stub([{ pr_id: ADV }]);
    await expect(pr.listMine(c, null)).resolves.toEqual([]);
    expect(c.calls).toHaveLength(0);
  });

  test("a request I raise is raised in my name", async () => {
    const c = stub([{ pr_id: ADV, requested_by: ME, status: "DRAFT" }]);
    await pr.createMine(c, { justification: "Toner", actor: { user_id: ME } });
    const insert = c.calls.find((q) => /INSERT INTO "?purchase_request"?\b/i.test(q.text));
    expect(insert).toBeDefined();
    expect(insert.params).toContain(ME);
  });

  test("no session cannot raise one", async () => {
    expect(() => pr.createMine(stub(), { actor: {} })).toThrow(/Sign in/);
  });
});
