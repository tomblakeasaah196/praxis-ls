"use strict";

/**
 * 15570: a requester's justification is CHECKED by Finance before it posts.
 *
 * My Requests (#937) let the person who spent an overhead cash advance justify
 * it themselves, and justifying posts: the expense is debited and the advance
 * cleared. Now the requester only submits (what each line spent, with a
 * receipt per line), Finance confirms (which is the old posting) or sends it
 * back, and the person confirming is never the requester, the submitter or the
 * holder. This file pins those rules, the budget-line check that came with
 * them, and the Finance queue's "To Check" tab.
 *
 * DB-free: the services run against a stub client that answers by table.
 */

const ME = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const FIN = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const CR = "cccccccc-cccc-cccc-cccc-cccccccccccc";
const ADV = "dddddddd-dddd-dddd-dddd-dddddddddddd";
const LINE = "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee";
const DOC = "ffffffff-ffff-ffff-ffff-ffffffffffff";
const COSTING = "11111111-1111-1111-1111-111111111111";

jest.mock("../../src/modules/finance/journal_entry/journal_entry.service", () => ({
  buildAndInsert: jest.fn(), post: jest.fn(), reverse: jest.fn(),
}));
jest.mock("../../src/services/documents/document.service", () => ({ capture: jest.fn() }));
jest.mock("../../src/services/documents/numbering.service", () => ({ allocate: jest.fn() }));
jest.mock("../../src/services/workflow/executor", () => ({ start: jest.fn() }));
jest.mock("../../src/services/workflow/decisions", () => ({ settle: jest.fn() }));
jest.mock("../../src/services/workflow/pending-guard", () => ({ assertNoPendingChain: jest.fn() }));
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(), audit: jest.fn(), resolveActorId: jest.fn(async (_c, id) => id || null),
}));
jest.mock("../../src/config/logger", () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() } }));

const service = require("../../src/modules/costing/cash_request/cash_request.service");
const repo = require("../../src/modules/costing/cash_request/cash_request.repo");
const journal = require("../../src/modules/finance/journal_entry/journal_entry.service");

/**
 * A client that answers each query from the first table whose pattern matches
 * its SQL, and records every call. Unmatched queries (settings, audit) get no
 * rows, which the services read as "use the default".
 */
function routed(routes) {
  const calls = [];
  return {
    calls,
    query: async (text, params) => {
      calls.push({ text: String(text), params });
      for (const [re, rows] of routes) {
        if (re.test(String(text))) return { rows: typeof rows === "function" ? rows(params) : rows };
      }
      return { rows: [] };
    },
  };
}

const request = (over = {}) => ({
  cash_request_id: CR, status: "DISBURSED", requested_by: ME, regie_advance_id: ADV,
  dossier_id: null, justification_submitted_at: null, justification_submitted_by: null, ...over,
});
const advance = { regie_advance_id: ADV, holder_user_id: ME, amount: 100, justified_amount: 0, returned_amount: 0 };

function client({ cr = request(), lines = [], docs = [], pendingClaims = 0 } = {}) {
  return routed([
    [/^UPDATE cash_request\b/, (p) => [{ ...cr, updated: p }]],
    [/FROM cash_request_line/, lines],
    [/UPDATE cash_request_line/, (p) => [lines.find((l) => l.cash_request_line_id === p[0]) || lines[0]]],
    [/FROM cash_request WHERE/, [cr]],
    [/FROM regie_claim/, [{ t: pendingClaims }]],
    [/FROM regie_advance/, [advance]],
    [/FROM document_vault/, docs],
  ]);
}

beforeEach(() => jest.clearAllMocks());

describe("the requester submits; nothing posts", () => {
  const line = { cash_request_line_id: LINE, label: "Courier", budget_amount: 100, spent_amount: 100, proof_vault_id: null };

  test("a spent line on an overhead advance needs its receipt", async () => {
    const c = client({ lines: [line] });
    await expect(service.submitJustification(c, { id: CR, lines: [], actor: { user_id: ME } }))
      .rejects.toMatchObject({ code: "RECEIPT_REQUIRED" });
    expect(journal.buildAndInsert).not.toHaveBeenCalled();
  });

  test("a receipt filed against something else is refused", async () => {
    const c = client({ lines: [{ ...line, proof_vault_id: DOC }], docs: [{ doc_id: DOC, entity_ref: "cash_request:someone-else" }] });
    await expect(service.submitJustification(c, { id: CR, lines: [], actor: { user_id: ME } }))
      .rejects.toMatchObject({ code: "RECEIPT_NOT_THIS_REQUEST" });
  });

  test("an advance that does not net to zero waits for the unspent cash to be returned", async () => {
    const c = client({ lines: [{ ...line, spent_amount: 60, proof_vault_id: DOC }], docs: [{ doc_id: DOC, entity_ref: "cash_request:" + CR }] });
    await expect(service.submitJustification(c, { id: CR, lines: [], actor: { user_id: ME } }))
      .rejects.toMatchObject({ code: "ADVANCE_NOT_CLEARED" });
  });

  test("returned cash the holder already declared counts towards netting to zero", async () => {
    const c = client({
      lines: [{ ...line, spent_amount: 60, proof_vault_id: DOC }],
      docs: [{ doc_id: DOC, entity_ref: "cash_request:" + CR }],
      pendingClaims: 40,
    });
    await service.submitJustification(c, { id: CR, lines: [], actor: { user_id: ME } });
    const stamp = c.calls.find((q) => /^UPDATE cash_request\b/.test(q.text));
    expect(stamp.text).toMatch(/justification_submitted_at/);
    expect(stamp.params).toContain(ME);
    expect(journal.buildAndInsert).not.toHaveBeenCalled();
    expect(c.calls.some((q) => /status/.test(q.text) && /JUSTIFIED/.test(JSON.stringify(q.params)))).toBe(false);
  });

  test("a justification already with Finance cannot be submitted twice", async () => {
    const c = client({ cr: request({ justification_submitted_at: "2026-12-17T10:00:00Z" }) });
    await expect(service.submitJustification(c, { id: CR, lines: [], actor: { user_id: ME } }))
      .rejects.toMatchObject({ status: 409, code: "ALREADY_SUBMITTED" });
  });
});

describe("Finance confirms or sends back, and never for their own money", () => {
  const waiting = { justification_submitted_at: "2026-12-17T10:00:00Z", justification_submitted_by: ME };

  test("nothing waiting, nothing to confirm", async () => {
    await expect(service.confirmJustification(client(), { id: CR, actor: { user_id: FIN } }))
      .rejects.toMatchObject({ status: 409, code: "NOTHING_TO_CONFIRM" });
  });

  test.each([
    ["the requester", request({ ...waiting, requested_by: FIN, justification_submitted_by: ME })],
    ["the submitter", request({ ...waiting, requested_by: ME, justification_submitted_by: FIN })],
    ["the holder of the advance", request({ ...waiting, requested_by: "x", justification_submitted_by: "y" })],
  ])("%s cannot confirm or send it back", async (_who, cr) => {
    const holderIsFin = cr.requested_by === "x";
    const c = routed([
      [/FROM cash_request WHERE/, [cr]],
      [/FROM regie_advance/, [{ ...advance, holder_user_id: holderIsFin ? FIN : ME }]],
    ]);
    await expect(service.confirmJustification(c, { id: CR, actor: { user_id: FIN } }))
      .rejects.toMatchObject({ status: 403, code: "NOT_YOURS_TO_CONFIRM" });
    await expect(service.returnJustification(c, { id: CR, reason: "No", actor: { user_id: FIN } }))
      .rejects.toMatchObject({ status: 403, code: "NOT_YOURS_TO_CONFIRM" });
  });

  test("returned cash the holder declared is confirmed on the advance first", async () => {
    const c = client({ cr: request(waiting), pendingClaims: 40 });
    await expect(service.confirmJustification(c, { id: CR, actor: { user_id: FIN } }))
      .rejects.toMatchObject({ code: "CONFIRM_RETURN_FIRST" });
  });

  test("sending it back clears the stamp and keeps the reason for the requester", async () => {
    const c = client({ cr: request(waiting) });
    await service.returnJustification(c, { id: CR, reason: "The taxi receipt is missing", actor: { user_id: FIN } });
    const upd = c.calls.find((q) => /^UPDATE cash_request\b/.test(q.text));
    expect(upd.text).toMatch(/"justification_submitted_at" = \$\d/);
    expect(upd.params).toContain("The taxi receipt is missing");
    expect(upd.params).toContain(null);
  });
});

describe("a line draws only on its own request's costing", () => {
  test("a budget line from another costing is refused", async () => {
    const c = routed([[/FROM costing_line/, []]]);
    await expect(service.assertLinesOnCosting(c, COSTING, [{ costing_line_id: LINE }]))
      .rejects.toMatchObject({ code: "LINE_NOT_ON_COSTING" });
    expect(c.calls[0].params).toEqual([COSTING, [LINE]]);
  });

  test("a request with no costing cannot name a budget line at all", async () => {
    await expect(service.assertLinesOnCosting(routed([]), null, [{ costing_line_id: LINE }]))
      .rejects.toMatchObject({ code: "LINE_NOT_ON_COSTING" });
  });

  test("its own budget lines, and lines with none, pass", async () => {
    await expect(service.assertLinesOnCosting(routed([[/FROM costing_line/, [{ costing_line_id: LINE }]]]), COSTING, [{ costing_line_id: LINE }, { label: "Extra" }]))
      .resolves.toBeUndefined();
    await expect(service.assertLinesOnCosting(routed([]), null, [{ label: "Overhead" }])).resolves.toBeUndefined();
  });
});

describe("the Finance queue's To Check tab", () => {
  test("lists disbursed requests whose justification is waiting", async () => {
    const c = routed([]);
    await repo.list(c, { stage: "to-check" });
    expect(c.calls[0].text).toMatch(/cr\.justification_submitted_at IS NOT NULL/);
    expect(c.calls[0].params).toContainEqual(["DISBURSED", "CLOSED_SHORT"]);
  });

  test("is counted on the KPI strip", async () => {
    const c = routed([[/FROM cash_request/, [{ to_check: 3 }]]]);
    expect((await repo.kpis(c, {})).to_check).toBe(3);
  });
});
