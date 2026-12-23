"use strict";
/**
 * The steps of a contract (People & HR review, 22/12/2026).
 *
 *   PEO-09  a refused Issue takes no number
 *   PEO-10  only a draft is deleted, and a contract has one renewal at a time
 *   PEO-12  the signing link closes when the contract is signed or ended
 *   PEO-19  the status moves by its own steps, never by an edit
 *   PEO-34  a start more than two years away is refused
 *   PEO-40  the first contract starts on the day the staff file gives
 */

const mockAssertCanHaveContract = jest.fn();
jest.mock("../../src/modules/master/employees/employees.service", () => ({
  assertCanHaveContract: (...a) => mockAssertCanHaveContract(...a),
}));
jest.mock("../../src/modules/master/employees/employees.lifecycle", () => ({ localToday: async () => "2026-12-22" }));
const mockEmit = jest.fn();
const mockAudit = jest.fn();
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: (...a) => mockEmit(...a), audit: (...a) => mockAudit(...a), resolveActorId: jest.fn(async () => "u1"),
}));

const repo = require("../../src/modules/hr/hr_contract/hr_contract.repo");
const service = require("../../src/modules/hr/hr_contract/hr_contract.service");
const sending = require("../../src/modules/hr/hr_contract/hr_contract.send");
const engine = require("../../src/modules/hr/hr_contract/hr_contract.engine");
const numbering = require("../../src/services/documents/numbering.service");
const { AppError } = require("../../src/utils/errors");

/** A connection that records its statements. SAVEPOINT is refused outside BEGIN, as Postgres does. */
function connection() {
  const sql = [];
  let open = false;
  return {
    sql,
    query: async (text, params) => {
      const t = String(text);
      sql.push(t);
      if (t === "BEGIN") open = true;
      if (t === "COMMIT" || t === "ROLLBACK") open = false;
      if (/^SAVEPOINT/.test(t) && !open) throw Object.assign(new Error("no transaction"), { code: "25P01" });
      return { rows: [], rowCount: 1, params };
    },
  };
}

const DRAFT = {
  hr_contract_id: "c1", employee_id: "e1", entity_id: "ent1", kind: "EMPLOYMENT", status: "DRAFT",
  effective_on: "2027-01-04", end_on: null, gross_salary: null, fields: {},
};
const actor = { user_id: "u1" };
let update;
let links;

beforeEach(() => {
  mockAssertCanHaveContract.mockResolvedValue(true);
  update = jest.spyOn(repo, "update").mockImplementation(async (_c, id, patch) => ({ ...DRAFT, hr_contract_id: id, ...patch }));
  links = jest.spyOn(sending, "voidOpenRequests").mockResolvedValue(0);
  jest.spyOn(repo, "lockOne").mockResolvedValue({ hr_contract_id: "c1" });
  jest.spyOn(repo, "openRenewalOf").mockResolvedValue(null);
  jest.spyOn(repo, "templateFor").mockResolvedValue(null);
});
afterEach(() => { jest.restoreAllMocks(); mockEmit.mockReset(); mockAudit.mockReset(); });

const frozen = (fields = {}) => ({ fields, fields_frozen_at: "2026-12-22T09:00:00Z", clauses: [], acceptance: "", body_md: "", title: "T", language: "en" });

describe("issuing", () => {
  it("takes no number when the contract is refused", async () => {
    jest.spyOn(repo, "findById").mockResolvedValue(DRAFT);
    jest.spyOn(engine, "freeze").mockRejectedValue(new AppError("CONTRACT_INCOMPLETE", "Not yet", 422));
    const number = jest.spyOn(numbering, "allocate");
    const c = connection();
    await expect(service.setStatus(c, { id: "c1", status: "ISSUED", actor })).rejects.toMatchObject({ code: "CONTRACT_INCOMPLETE" });
    expect(number).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    expect(c.sql).toContain("ROLLBACK");
  });

  it("freezes, takes the number and saves in one transaction", async () => {
    jest.spyOn(repo, "findById").mockResolvedValue(DRAFT);
    jest.spyOn(engine, "freeze").mockResolvedValue(frozen({}));
    jest.spyOn(numbering, "allocate").mockResolvedValue({ number: "CTR-2027-0001" });
    const c = connection();
    await service.setStatus(c, { id: "c1", status: "ISSUED", actor });
    expect(update.mock.calls[0][2]).toMatchObject({ status: "ISSUED", doc_number: "CTR-2027-0001" });
    expect(c.sql[c.sql.length - 1]).toBe("COMMIT");
  });

  it("keeps the salary and probation it read from the staff file, for the register and the watcher", async () => {
    jest.spyOn(repo, "findById").mockResolvedValue(DRAFT);
    jest.spyOn(engine, "freeze").mockResolvedValue(frozen({ gross_salary: 300000, probation: { amount: 3, unit: "months" } }));
    jest.spyOn(numbering, "allocate").mockResolvedValue({ number: "n" });
    await service.setStatus(connection(), { id: "c1", status: "ISSUED", actor });
    expect(update.mock.calls[0][2]).toMatchObject({ gross_salary: 300000, probation_months: 3, probation_ends_on: "2027-04-04" });
  });

  it("leaves what was typed on the contract as typed", async () => {
    jest.spyOn(repo, "findById").mockResolvedValue({ ...DRAFT, gross_salary: "450000", probation_days: 60 });
    jest.spyOn(engine, "freeze").mockResolvedValue(frozen({ gross_salary: 450000, probation: { amount: 60, unit: "days" } }));
    jest.spyOn(numbering, "allocate").mockResolvedValue({ number: "n" });
    await service.setStatus(connection(), { id: "c1", status: "ISSUED", actor });
    const patch = update.mock.calls[0][2];
    expect(patch).not.toHaveProperty("gross_salary");
    expect(patch).not.toHaveProperty("probation_months");
  });
});

describe("the signing link follows the contract", () => {
  it("closes when the contract ends, and when it is marked signed", async () => {
    jest.spyOn(repo, "findById").mockResolvedValue({ ...DRAFT, status: "ISSUED" });
    await service.setStatus(connection(), { id: "c1", status: "ENDED", actor });
    expect(links).toHaveBeenLastCalledWith(expect.anything(), "c1", expect.objectContaining({ reason: "The contract has ended." }));
    await service.setStatus(connection(), { id: "c1", status: "SIGNED", actor });
    expect(links).toHaveBeenLastCalledWith(expect.anything(), "c1", expect.objectContaining({ reason: "The contract is signed." }));
  });

  it("closes the renewed contract's link too", async () => {
    jest.spyOn(repo, "findById").mockImplementation(async (_c, id) => (id === "old"
      ? { ...DRAFT, hr_contract_id: "old", status: "ISSUED" }
      : { ...DRAFT, status: "ISSUED", renews_contract_id: "old" }));
    await service.setStatus(connection(), { id: "c1", status: "SIGNED", actor });
    expect(links.mock.calls.map((x) => x[1])).toEqual(["c1", "old"]);
    expect(update).toHaveBeenCalledWith(expect.anything(), "old", { status: "ENDED", ended_on: "2027-01-03" });
  });

  it("stays open while the contract is only issued", async () => {
    jest.spyOn(repo, "findById").mockResolvedValue(DRAFT);
    jest.spyOn(engine, "freeze").mockResolvedValue(frozen({}));
    jest.spyOn(numbering, "allocate").mockResolvedValue({ number: "n" });
    await service.setStatus(connection(), { id: "c1", status: "ISSUED", actor });
    expect(links).not.toHaveBeenCalled();
  });
});

describe("the status moves by its own steps", () => {
  it("an edit cannot change it", async () => {
    jest.spyOn(repo, "findById").mockResolvedValue({ ...DRAFT, status: "SIGNED" });
    await expect(service.update(connection(), { id: "c1", patch: { status: "DRAFT" }, actor })).rejects.toMatchObject({ code: "CONTRACT_STATUS_BY_STEP", status: 422 });
    expect(update).not.toHaveBeenCalled();
  });

  it("an edit that sends the status back unchanged still saves", async () => {
    jest.spyOn(repo, "findById").mockResolvedValue(DRAFT);
    await service.update(connection(), { id: "c1", patch: { status: "DRAFT", place_of_work: "Douala" }, actor });
    expect(update.mock.calls[0][2]).toEqual({ place_of_work: "Douala" });
  });

  it("a new contract is a draft, whatever is asked", async () => {
    await expect(service.create(connection(), { data: { kind: "EMPLOYMENT", status: "SIGNED" }, actor })).rejects.toMatchObject({ code: "CONTRACT_STATUS_BY_STEP" });
  });
});

describe("deleting", () => {
  it("deletes a draft", async () => {
    jest.spyOn(repo, "findById").mockResolvedValue(DRAFT);
    const c = connection();
    await expect(service.archive(c, { id: "c1", actor })).resolves.toMatchObject({ deleted: true });
    expect(c.sql.some((s) => /DELETE FROM hr_contract/.test(s))).toBe(true);
  });

  it.each(["ISSUED", "SIGNED", "ENDED"])("refuses a contract that is %s", async (status) => {
    jest.spyOn(repo, "findById").mockResolvedValue({ ...DRAFT, status });
    const c = connection();
    await expect(service.archive(c, { id: "c1", actor })).rejects.toMatchObject({ code: "CONTRACT_NOT_DRAFT" });
    expect(c.sql.some((s) => /DELETE/.test(s))).toBe(false);
  });
});

describe("renewing twice", () => {
  it("opens the renewal that is already there", async () => {
    jest.spyOn(repo, "findById").mockResolvedValue({ ...DRAFT, status: "SIGNED" });
    repo.openRenewalOf.mockResolvedValue({ ...DRAFT, hr_contract_id: "c2", renews_contract_id: "c1" });
    const made = jest.spyOn(repo, "create");
    const out = await service.renew(connection(), { id: "c1", actor });
    expect(out).toMatchObject({ hr_contract_id: "c2", already_renewed: true });
    expect(made).not.toHaveBeenCalled();
  });
});

describe("the start date", () => {
  beforeEach(() => {
    jest.spyOn(repo, "create").mockImplementation(async (_c, row) => ({ hr_contract_id: "new", ...row }));
    jest.spyOn(repo, "entityFacts").mockResolvedValue({ default_language: "en" });
    jest.spyOn(repo, "employeeFacts").mockResolvedValue({ entity_id: "ent1", hired_on: "2027-01-11" });
    jest.spyOn(repo, "hasAny").mockResolvedValue(false);
  });
  const create = (data) => service.create(connection(), { data: { employee_id: "e1", kind: "EMPLOYMENT", ...data }, actor });

  it("comes from the staff file for a first contract", async () => {
    expect((await create({ probation_months: 3 })).effective_on).toBe("2027-01-11");
    expect((await create({ probation_months: 3 })).probation_ends_on).toBe("2027-04-11");
  });

  it("is left to HR once the person has had one, and when it was typed", async () => {
    repo.hasAny.mockResolvedValue(true);
    expect((await create({})).effective_on).toBeUndefined();
    expect((await create({ effective_on: "2027-02-01" })).effective_on).toBe("2027-02-01");
  });

  it("is refused more than two years away, on a new contract and on a draft", async () => {
    await expect(create({ effective_on: "2066-08-15" })).rejects.toMatchObject({ code: "CONTRACT_START_TOO_FAR", message: expect.stringContaining("15/08/2066") });
    jest.spyOn(repo, "findById").mockResolvedValue(DRAFT);
    await expect(service.update(connection(), { id: "c1", patch: { effective_on: "2066-08-15" }, actor })).rejects.toMatchObject({ code: "CONTRACT_START_TOO_FAR" });
    expect((await create({ effective_on: "2028-12-22" })).effective_on).toBe("2028-12-22");
  });

  it("does not stop an old draft's other fields from being saved", async () => {
    jest.spyOn(repo, "findById").mockResolvedValue({ ...DRAFT, effective_on: "2066-08-15" });
    await expect(service.update(connection(), { id: "c1", patch: { effective_on: "2066-08-15", place_of_work: "Kribi" }, actor })).resolves.toBeTruthy();
  });
});
