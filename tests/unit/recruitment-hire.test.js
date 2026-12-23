/**
 * Hiring a candidate, and the role they are hired for (Empower QA HIR-03, 11,
 * 12, 13, 14, 15, 30, 34, 37, 42, 45).
 */
"use strict";

const mockRepo = {
  cfg: { table: "vacancy", pk: "vacancy_id" },
  lockApplicant: jest.fn(), getApplicant: jest.fn(), updateApplicant: jest.fn(), findById: jest.fn(), update: jest.fn(),
  create: jest.fn(), listHiringEntities: jest.fn(), soleEntity: jest.fn(), getEntity: jest.fn(),
  applicantOnVacancy: jest.fn(), insertApplicant: jest.fn(),
};
const mockEmployees = { create: jest.fn(), update: jest.fn() };
const mockPapers = { syncQuietly: jest.fn() };
const mockOnboarding = { raiseForEmployee: jest.fn() };
const mockOnboardingRepo = { checklistForEmployee: jest.fn() };
const mockLog = jest.fn();

jest.mock("../../src/modules/hr/vacancy/vacancy.repo", () => mockRepo);
jest.mock("../../src/modules/master/employees/employees.service", () => mockEmployees);
jest.mock("../../src/modules/master/employees/employees.papers.service", () => mockPapers);
jest.mock("../../src/modules/hr/onboarding/onboarding.service", () => mockOnboarding);
jest.mock("../../src/modules/hr/onboarding/onboarding.repo", () => mockOnboardingRepo);
jest.mock("../../src/modules/hr/candidate/candidate.activity", () => ({ log: (...a) => mockLog(...a), STAGE_WORD: {} }));
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(), audit: jest.fn(), resolveActorId: jest.fn(async (_c, id) => id || null),
}));
jest.mock("../../src/modules/dashboard/workspace/workspace.time", () => ({ timezoneOf: jest.fn(async () => "Africa/Douala") }));

const service = require("../../src/modules/hr/vacancy/vacancy.service");

const actor = { user_id: "u-1" };
const ROLE = {
  vacancy_id: "v-1", title: "Driver", department: "Fleet", scope_id: "s-1", entity_id: "e-1", probation_months: 3, status: "OPEN",
};
const ANN = {
  applicant_id: "a-1", vacancy_id: "v-1", full_name: "Ann Test", email: "ann@example.com", phone: "+237 600 000 000",
  address: "Bonanjo", status: "INTERVIEWED", employee_id: null,
};

/** A connection that knows whether a transaction is open, and keeps the words. */
function connection({ employee = null } = {}) {
  const said = [];
  let open = false;
  return {
    said,
    query: jest.fn(async (sql) => {
      const s = String(sql);
      if (/^SAVEPOINT/.test(s) && !open) throw new Error("no transaction");
      if (s === "BEGIN") open = true;
      if (s === "COMMIT" || s === "ROLLBACK") open = false;
      if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(s)) said.push(s);
      if (/FROM employee e/.test(s)) return { rows: employee ? [employee] : [] };
      return { rows: [] };
    }),
  };
}

const hire = (client, more = {}) =>
  service.setApplicantStatus(client, { vacancyId: "v-1", applicantId: "a-1", status: "HIRED", startsOn: "2020-01-06", actor, ...more });

beforeEach(() => {
  jest.clearAllMocks();
  mockRepo.lockApplicant.mockResolvedValue(ANN);
  mockRepo.updateApplicant.mockImplementation(async (_c, _id, patch) => ({ ...ANN, ...patch }));
  mockRepo.findById.mockResolvedValue(ROLE);
  mockRepo.update.mockImplementation(async (_c, id, patch) => ({ ...ROLE, vacancy_id: id, ...patch }));
  mockRepo.create.mockImplementation(async (_c, data) => ({ vacancy_id: "v-new", ...data }));
  mockRepo.listHiringEntities.mockResolvedValue([{ entity_id: "e-1" }]);
  mockRepo.soleEntity.mockResolvedValue({ entity_id: "e-1", default_currency: "XAF" });
  mockRepo.getEntity.mockImplementation(async (_c, id) => ({ entity_id: id, default_currency: "USD" }));
  mockRepo.applicantOnVacancy.mockResolvedValue(null);
  mockRepo.insertApplicant.mockImplementation(async (_c, data) => ({ applicant_id: "a-new", ...data }));
  mockEmployees.create.mockImplementation(async (_c, { data }) => ({ employee_id: "emp-1", staff_no: "SL-014", ...data }));
  mockEmployees.update.mockImplementation(async (_c, { id, patch }) => ({ employee_id: id, staff_no: "SL-014", ...patch }));
  mockOnboardingRepo.checklistForEmployee.mockResolvedValue(null);
  mockOnboarding.raiseForEmployee.mockResolvedValue({ onboarding_checklist_id: "c-1" });
});

describe("the employee a hire creates", () => {
  test("carries the company, the contacts and the start date, through the employees service", async () => {
    const out = await hire(connection(), { employmentType: "CDI" });
    expect(mockEmployees.create).toHaveBeenCalledTimes(1);
    expect(mockEmployees.create.mock.calls[0][1].data).toMatchObject({
      full_name: "Ann Test", job_title: "Driver", department: "Fleet", scope_id: "s-1", entity_id: "e-1",
      hired_on: "2020-01-06", status: "ACTIVE", personal_email: "ann@example.com", phone_mobile: "+237 600 000 000",
      residence_address: "Bonanjo", employment_type: "CDI", probation_months: 3,
    });
    expect(out).toMatchObject({
      status: "HIRED", provisioned_employee_id: "emp-1", employee_staff_no: "SL-014", employee_reused: false, onboarding_checklist_id: "c-1",
    });
    expect(mockRepo.updateApplicant).toHaveBeenCalledWith(expect.anything(), "a-1", { employee_id: "emp-1" });
  });

  test("is Pending until the start date comes", async () => {
    await hire(connection(), { startsOn: "2099-01-05" });
    expect(mockEmployees.create.mock.calls[0][1].data).toMatchObject({ hired_on: "2099-01-05", status: "PENDING" });
  });

  test("is refused without a start date, and nothing is kept", async () => {
    const c = connection();
    await expect(hire(c, { startsOn: null })).rejects.toMatchObject({ code: "START_DATE_REQUIRED", status: 422 });
    expect(mockEmployees.create).not.toHaveBeenCalled();
    expect(c.said).toEqual(["BEGIN", "ROLLBACK"]);
  });

  test("asks which company when the role has none and there are several", async () => {
    mockRepo.findById.mockResolvedValue({ ...ROLE, entity_id: null });
    mockRepo.listHiringEntities.mockResolvedValue([{ entity_id: "e-1" }, { entity_id: "e-2" }]);
    await expect(hire(connection())).rejects.toMatchObject({ code: "COMPANY_REQUIRED" });
    await hire(connection(), { entityId: "e-2" });
    expect(mockEmployees.create.mock.calls[0][1].data.entity_id).toBe("e-2");
  });

  test("an open application takes the title from the dialog", async () => {
    mockRepo.lockApplicant.mockResolvedValue({ ...ANN, vacancy_id: null });
    mockRepo.updateApplicant.mockImplementation(async (_c, _id, patch) => ({ ...ANN, vacancy_id: null, ...patch }));
    await hire(connection(), { vacancyId: null, jobTitle: "Clerk" });
    expect(mockEmployees.create.mock.calls[0][1].data).toMatchObject({ job_title: "Clerk", entity_id: "e-1" });
  });
});

describe("one candidate, one employee", () => {
  const OLD = { employee_id: "emp-9", staff_no: "SL-009", status: "ACTIVE", hired_on: "2026-01-05", full_name: "Ann Test" };

  test("a second hire reuses the record and does not move a date already worked from", async () => {
    mockRepo.lockApplicant.mockResolvedValue({ ...ANN, employee_id: "emp-9" });
    const out = await hire(connection({ employee: OLD }));
    expect(mockEmployees.create).not.toHaveBeenCalled();
    expect(mockEmployees.update).not.toHaveBeenCalled();
    expect(out).toMatchObject({ provisioned_employee_id: "emp-9", employee_reused: true, employee_staff_no: "SL-009" });
  });

  test("somebody who has not started takes the new start date", async () => {
    await hire(connection({ employee: { ...OLD, status: "PENDING" } }), { startsOn: "2099-02-02" });
    expect(mockEmployees.create).not.toHaveBeenCalled();
    expect(mockEmployees.update.mock.calls[0][1]).toMatchObject({ id: "emp-9", patch: { hired_on: "2099-02-02" } });
  });

  test("the look-up needs the same name beside the same email", async () => {
    const c = connection();
    await hire(c);
    const [sql, params] = c.query.mock.calls.find(([s]) => /FROM employee e/.test(s));
    expect(sql).toMatch(/lower\(btrim\(e\.full_name\)\)/);
    expect(params).toEqual([null, "ann@example.com", "Ann Test"]);
  });

  test("saving Hired again does nothing", async () => {
    mockRepo.lockApplicant.mockResolvedValue({ ...ANN, status: "HIRED" });
    await hire(connection());
    expect(mockEmployees.create).not.toHaveBeenCalled();
  });
});

describe("one transaction", () => {
  test("a failure after the status leaves nothing behind", async () => {
    mockEmployees.create.mockRejectedValue(new Error("no"));
    const c = connection();
    await expect(hire(c)).rejects.toThrow("no");
    expect(c.said).toEqual(["BEGIN", "ROLLBACK"]);
    expect(mockPapers.syncQuietly).not.toHaveBeenCalled();
  });

  test("the papers are checked once the hire is safe", async () => {
    const c = connection();
    mockPapers.syncQuietly.mockImplementation(async () => { c.said.push("papers"); });
    await hire(c);
    expect(c.said).toEqual(["BEGIN", "COMMIT", "papers"]);
  });
});

describe("the onboarding checklist", () => {
  test("no template switched on: hired, and the answer says there is no checklist", async () => {
    mockOnboarding.raiseForEmployee.mockResolvedValue(null);
    expect((await hire(connection())).onboarding_checklist_id).toBeNull();
  });

  test("a checklist they already have is the one named", async () => {
    mockOnboardingRepo.checklistForEmployee.mockResolvedValue({ onboarding_checklist_id: "c-old" });
    expect((await hire(connection())).onboarding_checklist_id).toBe("c-old");
    expect(mockOnboarding.raiseForEmployee).not.toHaveBeenCalled();
  });
});

describe("a role", () => {
  test("starts as a draft with the only company, whatever was asked", async () => {
    const row = await service.create(connection(), { data: { title: "Driver", status: "OPEN" }, actor });
    expect(row).toMatchObject({ status: "DRAFT", entity_id: "e-1", salary_currency: "XAF" });
  });

  test("asks which company when there are several", async () => {
    mockRepo.soleEntity.mockResolvedValue(null);
    mockRepo.listHiringEntities.mockResolvedValue([{ entity_id: "e-1" }, { entity_id: "e-2" }]);
    await expect(service.create({}, { data: { title: "Driver" }, actor })).rejects.toMatchObject({ code: "COMPANY_REQUIRED", status: 422 });
  });

  test("a PATCH obeys the same moves as the button", async () => {
    mockRepo.findById.mockResolvedValue({ ...ROLE, status: "CLOSED" });
    await expect(service.update(connection(), { id: "v-1", patch: { status: "OPEN" }, actor }))
      .rejects.toMatchObject({ code: "INVALID_TRANSITION", message: expect.stringContaining("Create a new role") });
    expect(mockRepo.update).not.toHaveBeenCalled();
  });

  test("a refused move is told in words, with no code and no arrow", async () => {
    mockRepo.findById.mockResolvedValue({ ...ROLE, status: "DRAFT" });
    const err = await service.setStatus({}, { id: "v-1", status: "CLOSED", actor }).catch((e) => e);
    expect(err.message).toBe("This role is a draft. Open it first.");
    expect(err.message).not.toMatch(/[A-Z]{4,}|→/);
  });
});

describe("putting somebody forward", () => {
  test("a person already on the role by email or by source comes back as the row they are on", async () => {
    mockRepo.getApplicant.mockResolvedValue({ ...ANN, applicant_id: "a-0", vacancy_id: "v-0" });
    mockRepo.applicantOnVacancy.mockResolvedValue({ ...ANN });
    const row = await service.considerForVacancy({}, { vacancyId: "v-1", applicantId: "a-0", actor });
    expect(row).toMatchObject({ applicant_id: "a-1", already_on_vacancy: true });
    expect(mockRepo.insertApplicant).not.toHaveBeenCalled();
  });

  test("nobody is added to a closed role", async () => {
    mockRepo.findById.mockResolvedValue({ ...ROLE, status: "CLOSED" });
    await expect(service.addApplicant({}, { vacancyId: "v-1", data: { full_name: "Ann" }, actor }))
      .rejects.toMatchObject({ code: "VACANCY_CLOSED", status: 422 });
    expect(mockRepo.insertApplicant).not.toHaveBeenCalled();
  });

  test("adding the same email by hand is refused; the careers page is told nothing", async () => {
    mockRepo.applicantOnVacancy.mockResolvedValue({ ...ANN });
    await expect(service.addApplicant({}, { vacancyId: "v-1", data: { full_name: "Ann", email: ANN.email }, actor }))
      .rejects.toMatchObject({ code: "ALREADY_ON_VACANCY", status: 409 });
    await service.addApplicant({}, { vacancyId: "v-1", data: { full_name: "Ann", email: ANN.email }, actor: { user_id: null } });
    expect(mockRepo.insertApplicant).toHaveBeenCalledTimes(1);
  });

  test("a closed role says to create a new one", async () => {
    mockRepo.findById.mockResolvedValue({ ...ROLE, status: "CLOSED" });
    await expect(service.considerForVacancy({}, { vacancyId: "v-1", applicantId: "a-0", actor }))
      .rejects.toMatchObject({ message: "This role is closed. Create a new role, or choose another one." });
  });
});
