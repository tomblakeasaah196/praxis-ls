/**
 * Compliance Flags: the Staff tab and the full recheck (owner, 15/12/2026).
 *
 *   1. One flag per employee paper that needs somebody (missing, requested,
 *      sent back, to check, expiring, expired), so one paper can be waived and
 *      the next kept. A waived paper reads Not Required and counts as done.
 *   2. Run Checks, and the same run each morning, rechecks every client,
 *      supplier and employee: before, their flags only moved when somebody
 *      opened or changed the record, so the screen could read 0 while papers
 *      were missing.
 *   3. Staff flags name an employee, so a reader who cannot open Employees
 *      sees neither the cards nor the count, and cannot waive one by id.
 */
"use strict";

jest.mock("../../src/modules/master/employees/employees.papers.repo");
jest.mock("../../src/modules/vault/compliance_flag/compliance_flag.repo");
jest.mock("../../src/modules/vault/compliance_flag/compliance_request.repo");
jest.mock("../../src/modules/master/compliance/compliance.service", () => ({ sync: jest.fn() }));
jest.mock("../../src/shared/events/emit", () => ({
  audit: jest.fn(async () => {}),
  emitEvent: jest.fn(async () => {}),
  resolveActorId: jest.fn(async (_c, id) => id || null),
}));

const rules = require("../../src/modules/master/employees/employees.papers.rules");
const papersRepo = require("../../src/modules/master/employees/employees.papers.repo");
const papers = require("../../src/modules/master/employees/employees.papers.service");
const labels = require("../../src/modules/vault/compliance_flag/compliance_flag.labels");
const flagRepo = require("../../src/modules/vault/compliance_flag/compliance_flag.repo");
const requestRepo = require("../../src/modules/vault/compliance_flag/compliance_request.repo");
const partyCompliance = require("../../src/modules/master/compliance/compliance.service");
const flags = require("../../src/modules/vault/compliance_flag/compliance_flag.service");

const TODAY = "2026-12-15";
const ID_CARD = { document_type_id: "t-id", code: "EMP_ID_CARD", name: "ID card", is_active: true, is_required: true, employee_scope: "ALL", requires_expiry: true };
const LICENCE = { document_type_id: "t-dl", code: "EMP_DRIVING_LICENCE", name: "Driving licence", is_active: true, is_required: true, employee_scope: "DRIVERS", requires_expiry: true };
const TYPES = [ID_CARD, LICENCE];
const DRIVER = { employee_id: "e-1", full_name: "Jean Mbarga", status: "ACTIVE", is_driver: true, papers_state: null };
const doc = (over) => ({ document_id: "d-1", document_type_id: "t-id", is_active: true, verification_status: "VERIFIED", source: "HR", created_at: "2026-01-01T00:00:00Z", expires_on: "2030-01-01", ...over });

const fakeClient = () => ({ query: jest.fn(async () => ({ rows: [] })) });

beforeEach(() => {
  jest.clearAllMocks();
});

describe("one flag per paper that needs somebody", () => {
  const flagsOf = (input) => rules.flagsFor(rules.evaluate({ employee: DRIVER, types: TYPES, today: TODAY, ...input }), { today: TODAY });

  test("each must-have paper's status raises its own rule, carrying the document type", () => {
    const out = flagsOf({ documents: [doc({ expires_on: "2026-12-27" })] });
    expect(out).toEqual([
      { rule_key: "staff.doc_expiring", severity: "WARN", document_type_id: "t-id", message: "ID card expires in 12d" },
      { rule_key: "staff.doc_missing", severity: "WARN", document_type_id: "t-dl", message: "Missing Driving licence" },
    ]);
  });

  test("an expired paper is RED, one waiting for HR is INFO", () => {
    expect(flagsOf({ documents: [doc({ expires_on: "2026-01-01" })] })[0]).toEqual(expect.objectContaining({ rule_key: "staff.doc_expired", severity: "RED" }));
    expect(flagsOf({ documents: [doc({ source: "EMPLOYEE", verification_status: "PENDING" })] })[0]).toEqual(
      expect.objectContaining({ rule_key: "staff.doc_to_check", severity: "INFO", message: "ID card awaiting check" }),
    );
  });

  test("a paper sent outside the list still asks HR to look at it", () => {
    const CV = { document_type_id: "t-cv", name: "CV", is_active: true, is_required: false };
    const out = rules.flagsFor(rules.evaluate({
      employee: { ...DRIVER, is_driver: false }, types: [ID_CARD, CV], today: TODAY,
      documents: [doc(), doc({ document_id: "d-2", document_type_id: "t-cv", source: "EMPLOYEE", verification_status: "PENDING", expires_on: null })],
    }), { today: TODAY });
    expect(out).toEqual([{ rule_key: "staff.doc_to_check", severity: "INFO", document_type_id: "t-cv", message: "CV awaiting check" }]);
  });

  test("a waived paper reads WAIVED, raises nothing and counts as done", () => {
    const result = rules.evaluate({
      employee: DRIVER, types: TYPES, today: TODAY, documents: [doc()],
      waivers: [{ rule_key: "staff.doc_missing", document_type_id: "t-dl" }],
    });
    expect(result.items.find((i) => i.document_type_id === "t-dl").status).toBe("WAIVED");
    expect(result.state).toBe("COMPLETE");
    expect(rules.flagsFor(result, { today: TODAY })).toEqual([]);
  });

  test("the waiver covers that problem only: the paper arriving to check raises again", () => {
    const result = rules.evaluate({
      employee: DRIVER, types: TYPES, today: TODAY,
      documents: [doc(), doc({ document_id: "d-2", document_type_id: "t-dl", source: "EMPLOYEE", verification_status: "PENDING" })],
      waivers: [{ rule_key: "staff.doc_missing", document_type_id: "t-dl" }],
    });
    expect(rules.flagsFor(result, { today: TODAY })).toEqual([expect.objectContaining({ rule_key: "staff.doc_to_check", document_type_id: "t-dl" })]);
  });

  test("somebody who has left raises nothing, so their flags close", () => {
    expect(flagsOf({ employee: { ...DRIVER, status: "TERMINATED" } })).toEqual([]);
  });
});

describe("the flags follow every recompute", () => {
  // The recompute reads the real clock, so this card expires in eleven days
  // whenever the test runs, one day on from the "12d" its open flag still says.
  // Written as 26 December 2026, it had expired on the 27th.
  const inElevenDays = () => new Date(Date.now() + 11 * 86400000).toISOString().slice(0, 10);

  beforeEach(() => {
    papersRepo.employeeTypes.mockResolvedValue(TYPES);
    papersRepo.people.mockResolvedValue([DRIVER]);
    papersRepo.allDocuments.mockResolvedValue([doc({ employee_id: "e-1", expires_on: inElevenDays() })]);
    papersRepo.allOpenRequests.mockResolvedValue([]);
    papersRepo.staffWaivers.mockResolvedValue([]);
  });

  test("new problems are raised, a sentence that moved is refreshed in place, a fixed one closes", async () => {
    papersRepo.openStaffFlags.mockResolvedValue([
      { flag_id: "f-exp", entity_ref: "employee:e-1", rule_key: "staff.doc_expiring", document_type_id: "t-id", severity: "WARN", message: "ID card expires in 12d" },
      { flag_id: "f-old", entity_ref: "employee:e-1", rule_key: "staff.doc_to_check", document_type_id: "t-id", severity: "INFO", message: "ID card awaiting check" },
    ]);
    await papers.syncAll(fakeClient());
    expect(papersRepo.resolveFlags).toHaveBeenCalledWith(expect.anything(), ["f-old"]);
    expect(papersRepo.updateStaffFlag).toHaveBeenCalledWith(expect.anything(), "f-exp", expect.objectContaining({ message: expect.stringMatching(/^ID card expires in \d+d$/) }));
    expect(papersRepo.insertStaffFlag).toHaveBeenCalledWith(expect.anything(), "employee:e-1", expect.objectContaining({ rule_key: "staff.doc_missing", document_type_id: "t-dl" }));
  });

  test("the flags of somebody no longer on the roster close", async () => {
    papersRepo.people.mockResolvedValue([]);
    papersRepo.openStaffFlags.mockResolvedValue([
      { flag_id: "f-gone", entity_ref: "employee:e-9", rule_key: "staff.doc_missing", document_type_id: "t-id", severity: "WARN", message: "Missing ID card" },
    ]);
    await papers.syncAll(fakeClient());
    expect(papersRepo.resolveFlags).toHaveBeenLastCalledWith(expect.anything(), ["f-gone"]);
  });
});

describe("a staff flag in words, on its own tab", () => {
  test("titled by the paper, under Staff, fixed on the employee's Documents tab", () => {
    expect(labels.present({ rule_key: "staff.doc_missing", message: "Missing Driving licence" })).toEqual(
      expect.objectContaining({ title: "Driving licence", problem: "Missing", area: "staff", tab: "Documents" }),
    );
    expect(labels.present({ rule_key: "staff.doc_expiring", message: "ID card expires in 3d" }).problem).toBe("Expires in 3 days");
    expect(labels.present({ rule_key: "staff.doc_rejected", message: "ID card sent back" }).title).toBe("ID card");
    expect(labels.rulesInArea("staff")).toHaveLength(6);
  });
});

describe("Run Checks rechecks everyone", () => {
  beforeEach(() => {
    flagRepo.scan.mockResolvedValue([]);
    flagRepo.liveWaiversByRule.mockResolvedValue([]);
    flagRepo.partyIds.mockImplementation(async (_c, kind) => (kind === "client" ? ["c-1", "c-2"] : ["s-1"]));
    flagRepo.closeGoneParties.mockResolvedValue(4);
    papersRepo.employeeTypes.mockResolvedValue(TYPES);
    papersRepo.people.mockResolvedValue([DRIVER]);
    papersRepo.allDocuments.mockResolvedValue([]);
    papersRepo.allOpenRequests.mockResolvedValue([]);
    papersRepo.staffWaivers.mockResolvedValue([]);
    papersRepo.openStaffFlags.mockResolvedValue([]);
  });

  test("every client, supplier and employee, and a record that fails is counted, not fatal", async () => {
    partyCompliance.sync.mockImplementation(async (_c, { partyId }) => {
      if (partyId === "c-2") throw new Error("bad record");
      return {};
    });
    const client = fakeClient();
    const out = await flags.run(client, {});
    expect(partyCompliance.sync).toHaveBeenCalledTimes(3);
    // An archived or deleted party's flags close: nothing else ever rechecks it (16/12/2026).
    expect(flagRepo.closeGoneParties).toHaveBeenCalledTimes(1);
    expect(out.rechecked).toEqual({ parties: 2, party_failures: 1, parties_gone: 4, employees: 1 });
    const sql = client.query.mock.calls.map((c) => c[0]);
    expect(sql).toContain("ROLLBACK TO SAVEPOINT party_recheck");
    expect(sql[sql.length - 1]).toBe("COMMIT");
  });

  test("naming rules runs only those rules", async () => {
    const out = await flags.run(fakeClient(), { rules: ["procurement.unmatched"] });
    expect(partyCompliance.sync).not.toHaveBeenCalled();
    expect(out.rechecked).toBeNull();
  });
});

describe("staff flags are for people who may open Employees", () => {
  beforeEach(() => {
    flagRepo.boardGroups.mockResolvedValue({ rows: [], total: 0 });
    flagRepo.boardFlags.mockResolvedValue([]);
    flagRepo.documentTypes.mockResolvedValue([]);
    flagRepo.describeRefs.mockResolvedValue({});
    flagRepo.openCountsByRule.mockResolvedValue([
      { rule_key: "staff.doc_missing", n: 4 },
      { rule_key: "party.doc_missing", n: 2 },
    ]);
    requestRepo.openRequestsFor.mockResolvedValue([]);
    requestRepo.pendingReceivedFor.mockResolvedValue([]);
    requestRepo.portalSubmittedFor.mockResolvedValue({});
  });

  test("with access: a Staff count and nothing hidden", async () => {
    const out = await flags.board(fakeClient(), {}, { canSeeStaff: true });
    expect(out.counts).toEqual(expect.objectContaining({ all: 6, staff: 4, documents: 2 }));
    expect(flagRepo.boardGroups).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ hideRuleKeys: null }));
  });

  test("without: the staff rules are filtered in SQL, and no Staff count is sent", async () => {
    const out = await flags.board(fakeClient(), {}, { canSeeStaff: false });
    expect(out.counts.staff).toBeUndefined();
    expect(out.counts.all).toBe(2);
    expect(out.can_see_staff).toBe(false);
    expect(flagRepo.boardGroups).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ hideRuleKeys: labels.rulesInArea("staff") }));
  });

  test("and a staff flag cannot be waived by its id", async () => {
    flagRepo.flagById.mockResolvedValue({ flag_id: "f-1", entity_ref: "employee:e-1", rule_key: "staff.doc_missing", resolved_at: null });
    await expect(flags.waive(fakeClient(), { id: "f-1", reason: "Not needed", canSeeStaff: false })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
