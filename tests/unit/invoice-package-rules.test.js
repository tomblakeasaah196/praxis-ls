"use strict";

/**
 * The tick-back of an invoice's supporting bills (BIL-05; owner, 28/12/2026),
 * without a database: what the bills of each charge must come to, what is ticked
 * before anybody looks, and what was approved.
 */

const rules = require("../../src/modules/finance/invoice_package/invoice_package.rules");

const CARRIER = "11111111-1111-4111-8111-111111111111"; // paid for the client
const DUTIES = "22222222-2222-4222-8222-222222222222"; // paid for the client
const FEE = "33333333-3333-4333-8333-333333333333"; // our own service

const line = (item, amount, over = {}) => ({ line_no: 1, dictionary_item_id: item, label: "Charge", line_ht: String(amount), is_disbursement: item !== FEE, ...over });
/** A document as the reconciliation sheet offers it. */
const onSheet = (doc, item, over = {}) => ({
  doc_id: doc, dictionary_item_id: item, costing_line_id: `line-${item}`, original_name: `${doc}.pdf`, storage_path: `v/${doc}`, content_hash: `h-${doc}`,
  amount: null, actual_ttc: null, note: null, ...over,
});
const decided = (doc, item, over = {}) => ({ ...onSheet(doc, item), included: true, amount: null, note: null, source: "SHEET", ...over });
const back = ({ lines, sheet = [], ...rest }) => rules.tickBack({ lines, offered: rules.fromSheet(sheet), stored: [], used: new Map(), untouched: true, ours: () => false, ...rest });
const stateOf = (view, item) => view.charges.find((c) => c.dictionary_item_id === item).state;

describe("what a document is worth", () => {
  test("alone on its line, it proves what the line really cost", () => {
    expect(rules.fromSheet([onSheet("a", CARRIER, { actual_ttc: "90000" })])).toEqual([expect.objectContaining({ amount: 90000, source: "SHEET" })]);
  });
  test("two on one line and no amount typed: nobody guesses", () => {
    const rows = [onSheet("a", CARRIER, { actual_ttc: "90000" }), onSheet("b", CARRIER, { actual_ttc: "90000" })];
    expect(rules.fromSheet(rows).map((o) => o.amount)).toEqual([null, null]);
  });
  test("each with the amount Operations typed", () => {
    const rows = [onSheet("a", CARRIER, { amount: "60000", actual_ttc: "90000" }), onSheet("b", CARRIER, { amount: "30000", actual_ttc: "90000" })];
    expect(rules.fromSheet(rows).map((o) => o.amount)).toEqual([60000, 30000]);
  });
  test("a sheet kept in another currency is read in francs", () => {
    expect(rules.fromSheet([onSheet("a", CARRIER, { amount: "100" })], { rate: 655.957 })[0].amount).toBe(65596);
  });
  test("one receipt on two lines of one charge is worth both", () => {
    const rows = [onSheet("a", CARRIER, { amount: "40000" }), onSheet("a", CARRIER, { amount: "50000", costing_line_id: "other" })];
    expect(rules.fromSheet(rows)).toEqual([expect.objectContaining({ doc_id: "a", amount: 90000 })]);
  });
});

describe("where a charge stands", () => {
  test("a rebate: the bill of 90,000 proves the 90,000 billed", () => {
    const view = back({ lines: [line(CARRIER, 90000)], sheet: [onSheet("a", CARRIER, { actual_ttc: "90000" })] });
    expect(stateOf(view, CARRIER)).toBe("MATCHED");
    expect(rules.blockersOf(view)).toEqual([]);
  });
  test("several bills on one charge, and one charge on two lines, are added up", () => {
    const view = back({
      lines: [line(CARRIER, 60000), line(CARRIER, 40000, { line_no: 2 })],
      sheet: [onSheet("a", CARRIER, { amount: "75000" }), onSheet("b", CARRIER, { amount: "25000" })],
    });
    expect(view.charges).toHaveLength(1);
    expect(view.charges[0]).toMatchObject({ billed: 100000, covered: 100000, line_nos: [1, 2], state: "MATCHED" });
  });
  test("another amount stops the invoice, and a written reason does not open it", () => {
    const facts = { lines: [line(CARRIER, 100000)], sheet: [onSheet("a", CARRIER, { actual_ttc: "90000" })], reasons: [{ dictionary_item_id: CARRIER, reason: "The client agreed to it." }] };
    expect(stateOf(back(facts), CARRIER)).toBe("MISMATCH");
    expect(rules.blockersOf(back(facts))).toEqual([expect.objectContaining({ code: "MISMATCH", billed: 100000, covered: 90000 })]);
    // Issued before bills were checked, it can no longer be corrected.
    expect(stateOf(back({ ...facts, forgiving: true }), CARRIER)).toBe("EXPLAINED");
  });
  test("less than a franc apart is the same amount; one franc is not", () => {
    const at = (cost) => stateOf(back({ lines: [line(CARRIER, "90000.40")], sheet: [onSheet("a", CARRIER, { amount: cost })] }), CARRIER);
    expect(at("90000")).toBe("MATCHED");
    expect(at("89999")).toBe("MISMATCH");
  });
  test("a bill with no amount is asked for it", () => {
    const view = back({ lines: [line(CARRIER, 90000)], sheet: [onSheet("a", CARRIER), onSheet("b", CARRIER)] });
    expect(stateOf(view, CARRIER)).toBe("AMOUNT_MISSING");
  });
  test("no bill stops it until somebody writes why", () => {
    const lines = [line(DUTIES, 400000)];
    expect(stateOf(back({ lines }), DUTIES)).toBe("NO_BILL");
    expect(stateOf(back({ lines, reasons: [{ dictionary_item_id: DUTIES, reason: "  " }] }), DUTIES)).toBe("NO_BILL");
    expect(stateOf(back({ lines, reasons: [{ dictionary_item_id: DUTIES, reason: "Paid at a counter that gives no receipt." }] }), DUTIES)).toBe("EXPLAINED");
  });
  test("our own service needs none, whatever stands behind it, and neither does a charge billed at nothing", () => {
    const view = back({ lines: [line(FEE, 150000), line(DUTIES, 0, { line_no: 2 })], sheet: [onSheet("broker", FEE, { actual_ttc: "35000" })] });
    expect([stateOf(view, FEE), stateOf(view, DUTIES)]).toEqual(["NOT_NEEDED", "NOT_NEEDED"]);
  });
});

describe("what is ticked before anybody looks", () => {
  const lines = [line(CARRIER, 90000), line(FEE, 150000, { line_no: 2 })];
  const sheet = [onSheet("carrier", CARRIER, { actual_ttc: "90000" }), onSheet("broker", FEE, { actual_ttc: "35000" }), onSheet("elsewhere", DUTIES, { actual_ttc: "10" })];
  const ticks = (view) => rules.ticked(view).map((b) => b.doc_id);

  test("the bills of what the client repays, never our own costs nor a cost this invoice does not bill", () => {
    const view = back({ lines, sheet });
    expect(ticks(view)).toEqual(["carrier"]);
    expect(view.others.map((b) => b.doc_id)).toEqual(["elsewhere"]);
  });
  test("our own paper cannot be ticked, even when somebody ticked it", () => {
    const view = back({ lines, sheet, stored: [decided("carrier", CARRIER, { amount: 90000 })], untouched: false, ours: (r) => r.doc_id === "carrier" });
    expect(view.charges[0].bills[0]).toMatchObject({ state: "OURS", included: false });
  });
  test("what another invoice already used is not offered twice", () => {
    const used = new Map([[rules.keyOf(CARRIER, "carrier"), 90000]]);
    expect(ticks(back({ lines, sheet, used }))).toEqual([]);
    const half = back({ lines: [line(CARRIER, 60000)], sheet, used: new Map([[rules.keyOf(CARRIER, "carrier"), 30000]]) });
    expect(half.charges[0]).toMatchObject({ covered: 60000, state: "MATCHED" });
  });
  test("once somebody decided, a paper added to the file later joins nothing by itself", () => {
    const view = back({ lines, sheet: [...sheet, onSheet("late", CARRIER, { amount: "5" })], stored: [decided("carrier", CARRIER, { amount: 90000 })], untouched: false });
    expect(ticks(view)).toEqual(["carrier"]);
  });
});

describe("a file that cannot go", () => {
  const lines = [line(CARRIER, 90000)];
  const sheet = (over) => [onSheet("a", CARRIER, { actual_ttc: "90000", ...over })];

  test.each([
    ["never arrived", { storage_path: "pending://x" }, new Map(), "FILE_MISSING"],
    ["was removed from the library", { trashed_at: "2026-12-01" }, new Map(), "FILE_REMOVED"],
    ["is damaged", {}, new Map([["a", "UNREADABLE"]]), "FILE_UNREADABLE"],
    ["asks for a password", {}, new Map([["a", "PROTECTED"]]), "FILE_PROTECTED"],
  ])("one that %s is named", (_what, over, files, code) => {
    // Somebody ticked it: a missing file is never ticked by itself.
    const view = back({ lines, sheet: sheet(over), stored: [decided("a", CARRIER, { amount: 90000, ...over })], untouched: false });
    expect(rules.blockersOf(view, files)).toContainEqual({ code, doc_id: "a", file_name: "a.pdf" });
  });
  test("one that opens, or was not opened yet, is not accused", () => {
    const view = back({ lines, sheet: sheet() });
    expect(rules.blockersOf(view, new Map([["a", "OK"]]))).toEqual([]);
    expect(rules.blockersOf(view)).toEqual([]);
  });
});

describe("what was approved", () => {
  const lines = [line(CARRIER, 90000)];
  const as = (over = {}) => rules.printOf(back({ lines, sheet: [onSheet("a", CARRIER)], stored: [decided("a", CARRIER, { amount: 90000, ...over })], untouched: false }));
  const said = as();

  test("is the same documents, amounts and notes", () => {
    expect(as()).toBe(said);
    for (const over of [{ note: "Slip of the second visit" }, { amount: 89000 }, { included: false }]) expect(as(over)).not.toBe(said);
  });
  test("is those very bytes: another file under the same name is another package", () => {
    const other = rules.printOf(back({ lines, sheet: [onSheet("a", CARRIER, { content_hash: "changed" })], stored: [decided("a", CARRIER, { amount: 90000, content_hash: "changed" })], untouched: false }));
    expect(other).not.toBe(said);
  });

  test.each([
    ["DRAFT", null, said, "DRAFT"],
    ["SUBMITTED_FOR_APPROVAL", { approval_state: "WITH_INVOICE", submitted_print: said }, said, "WITH_INVOICE"],
    ["APPROVED_LOCKED", null, said, "TO_APPROVE"],
    ["APPROVED_LOCKED", { approval_state: "WITH_INVOICE", submitted_print: said }, said, "APPROVED"],
    ["APPROVED_LOCKED", { approval_state: "WITH_INVOICE", submitted_print: said }, "changed since", "TO_APPROVE"],
    ["APPROVED_LOCKED", { approval_state: "PENDING", submitted_print: said }, said, "PENDING"],
    ["APPROVED_LOCKED", { approval_state: "REJECTED", submitted_print: said, approved_print: null }, said, "REJECTED"],
    ["APPROVED_LOCKED", { approval_state: "REJECTED", submitted_print: "sent back", approved_print: said }, said, "APPROVED"],
    ["CANCELLED", { approval_state: "WITH_INVOICE", submitted_print: said }, said, "CLOSED"],
  ])("an invoice %s with %j stands where it should", (status, pkg, print, stage) => {
    const posted = status === "APPROVED_LOCKED" ? require("../../src/shared/finance/invoice-owed.sql").POSTED_STATUSES[0] : status;
    expect(rules.stageOf(posted, pkg, print)).toBe(stage);
  });
});
