/**
 * The first day and the last one (employees.lifecycle, 15640).
 *
 * What HR relies on: a new hire is Pending until the start date and Active from
 * it whatever the caller sent; End Employment does everything now or nothing
 * yet, never half; the days of a suspension are dated, because payroll pays the
 * days before it; and somebody Pending can be given a contract while somebody
 * who left is refused in words that say why.
 */
"use strict";

const mockEmit = jest.fn();
const mockAudit = jest.fn();
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: (...a) => mockEmit(...a),
  audit: (...a) => mockAudit(...a),
  resolveActorId: jest.fn().mockResolvedValue("hr-1"),
}));
jest.mock("../../src/modules/master/employees/employees.papers.service", () => ({ syncQuietly: jest.fn() }));
jest.mock("../../src/modules/dashboard/workspace/workspace.time", () => ({ timezoneOf: jest.fn(async () => "Africa/Douala") }));
const mockContractStatus = jest.fn();
jest.mock("../../src/modules/hr/hr_contract/hr_contract.service", () => ({ setStatus: (...a) => mockContractStatus(...a) }));
const mockUserStatus = jest.fn();
jest.mock("../../src/modules/security/app_user/app_user.service", () => ({ setStatus: (...a) => mockUserStatus(...a) }));
const mockRoleCodes = jest.fn();
const mockCeos = jest.fn();
jest.mock("../../src/modules/security/app_user/app_user.repo", () => ({
  roleCodes: (...a) => mockRoleCodes(...a), countActiveCeos: (...a) => mockCeos(...a),
}));

const repo = require("../../src/modules/master/employees/employees.repo");
const lifecycle = require("../../src/modules/master/employees/employees.lifecycle");
const service = require("../../src/modules/master/employees/employees.service");
const { employeeLeaving } = require("@praxis/shared");

const ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const HR = { user_id: "hr-1", employee_id: "hr-emp" };
const TODAY = "2026-12-22";
const client = { query: jest.fn(async () => ({ rows: [] })) };

let person;
const spies = {};
beforeEach(() => {
  jest.restoreAllMocks();
  jest.useFakeTimers({ now: new Date("2026-12-22T09:00:00Z"), doNotFake: ["nextTick", "setImmediate"] });
  [mockEmit, mockAudit, mockContractStatus, mockUserStatus].forEach((m) => m.mockReset());
  mockRoleCodes.mockReset().mockResolvedValue(["STAFF"]);
  mockCeos.mockReset().mockResolvedValue(2);
  client.query = jest.fn(async (sql) => { if (/^SAVEPOINT/.test(sql)) throw new Error("no transaction"); return { rows: [] }; });
  person = { employee_id: ID, full_name: "Ada N.", status: "ACTIVE", is_active: true, hired_on: "2024-01-08", terminated_on: null };
  jest.spyOn(repo, "getBare").mockImplementation(async () => ({ ...person }));
  spies.update = jest.spyOn(repo, "update").mockImplementation(async (_c, _id, f) => (person = { ...person, ...f }));
  spies.open = jest.spyOn(repo, "openSuspension").mockResolvedValue({});
  spies.close = jest.spyOn(repo, "closeSuspension").mockResolvedValue({});
  jest.spyOn(repo, "inSandbox").mockResolvedValue(false);
  jest.spyOn(repo, "accountsFor").mockResolvedValue([{ user_id: "u1", email: "a@example.com", status: "ACTIVE" }, { user_id: "u2", status: "SUSPENDED" }]);
  jest.spyOn(repo, "openContracts").mockResolvedValue([{ hr_contract_id: "k1", status: "SIGNED" }]);
});
afterEach(() => jest.useRealTimers());

const leave = (data, actor = HR) => lifecycle.endEmployment(client, { id: ID, actor, data: { reason: "RESIGNATION", ...data } });

describe("the status of a new record follows the start date", () => {
  test.each([
    [{ hired_on: "2027-01-04" }, "PENDING"],
    [{ hired_on: "2027-01-04", status: "ACTIVE" }, "PENDING"],
    [{ hired_on: TODAY, status: "PENDING" }, "ACTIVE"],
    [{ hired_on: "2024-01-08" }, "ACTIVE"],
    [{ hired_on: null }, "PENDING"],
    [{ hired_on: null, status: "ACTIVE" }, "ACTIVE"],
  ])("%j is %s", (row, status) => expect(lifecycle.statusOnCreate(row, TODAY)).toBe(status));

  test("moving the start date moves the status with it", () => {
    const pending = { status: "PENDING", hired_on: "2027-01-04" };
    expect(lifecycle.statusOnStartDate(pending, TODAY, TODAY)).toBe("ACTIVE");
    expect(lifecycle.statusOnStartDate(pending, "2027-02-01", TODAY)).toBeNull();
    expect(lifecycle.statusOnStartDate({ status: "ACTIVE", hired_on: "2024-01-08" }, "2027-01-04", TODAY)).toBe("PENDING");
    // An untouched date never moves anybody: HR may have activated early.
    expect(lifecycle.statusOnStartDate({ status: "ACTIVE", hired_on: "2027-01-04" }, "2027-01-04", TODAY)).toBeNull();
  });
});

describe("End Employment", () => {
  test("a last day of today: the person, the contract and the login, together", async () => {
    const out = await leave({ last_day: TODAY });
    expect(out).toMatchObject({ when: "now", logins_closed: 1, contracts_ended: 1 });
    expect(person).toMatchObject({ status: "TERMINATED", terminated_on: TODAY, termination_reason: "RESIGNATION" });
    expect(mockContractStatus).toHaveBeenCalledWith(client, expect.objectContaining({ id: "k1", status: "ENDED", ended_on: TODAY }));
    expect(mockUserStatus).toHaveBeenCalledTimes(1);
    expect(mockUserStatus).toHaveBeenCalledWith(client, expect.objectContaining({ id: "u1", status: "SUSPENDED" }));
    expect(mockEmit.mock.calls[0][1]).toMatchObject({ eventTypeKey: "employee.left" });
  });

  test("a later last day changes nothing but the record", async () => {
    const out = await leave({ last_day: "2026-12-31", close_login: false });
    expect(out.when).toBe("scheduled");
    expect(person).toMatchObject({ status: "ACTIVE", terminated_on: "2026-12-31", leaving_close_login: false, leaving_end_contract: true });
    expect(mockContractStatus).not.toHaveBeenCalled();
    expect(mockUserStatus).not.toHaveBeenCalled();
  });

  test("unticked boxes are left alone", async () => {
    await leave({ last_day: TODAY, close_login: false, end_contract: false });
    expect(mockContractStatus).not.toHaveBeenCalled();
    expect(mockUserStatus).not.toHaveBeenCalled();
  });

  test("a contract that cannot be ended leaves the person where they were", async () => {
    mockContractStatus.mockRejectedValue(new Error("no"));
    await expect(leave({ last_day: TODAY })).rejects.toThrow("no");
    expect(client.query).toHaveBeenCalledWith("ROLLBACK");
    expect(client.query).not.toHaveBeenCalledWith("COMMIT");
  });

  test("your own employment, and a last day before the first, are refused", async () => {
    await expect(leave({ last_day: TODAY }, { user_id: "x", employee_id: ID })).rejects.toMatchObject({ code: "OWN_EMPLOYMENT" });
    await expect(leave({ last_day: "2023-12-31" })).rejects.toMatchObject({ code: "BEFORE_START_DATE", message: expect.stringContaining("08/01/2024") });
    expect(spies.update).not.toHaveBeenCalled();
  });

  test("a CEO's login: only a CEO closes it, and never the last one", async () => {
    mockRoleCodes.mockResolvedValue(["CEO"]);
    await expect(leave({ last_day: TODAY })).rejects.toMatchObject({ code: "PRIVILEGED_TARGET" });
    mockCeos.mockResolvedValue(1);
    await expect(leave({ last_day: TODAY }, { ...HR, is_ceo: true })).rejects.toMatchObject({ code: "LAST_CEO" });
    expect(spies.update).not.toHaveBeenCalled();
    await expect(leave({ last_day: TODAY, close_login: false })).resolves.toMatchObject({ when: "now" });
  });

  test("TEST holds a copy of the logins and closes none", async () => {
    repo.inSandbox.mockResolvedValue(true);
    expect(await leave({ last_day: TODAY })).toMatchObject({ logins_closed: 0, contracts_ended: 1 });
    expect(mockUserStatus).not.toHaveBeenCalled();
  });

  test("correcting the last day of a leaver does not count them as leaving twice", async () => {
    person = { ...person, status: "TERMINATED", is_active: false, terminated_on: "2026-12-10" };
    await leave({ last_day: "2026-12-12" });
    expect(person.terminated_on).toBe("2026-12-12");
    expect(mockEmit.mock.calls[0][1].eventTypeKey).toBe("employee.updated");
    await expect(leave({ last_day: "2027-01-15" })).rejects.toMatchObject({ code: "ALREADY_LEFT" });
  });

  test("staying after all clears the departure", async () => {
    person = { ...person, terminated_on: "2026-12-31", termination_reason: "RESIGNATION", leaving_close_login: true };
    await lifecycle.cancelDeparture(client, { id: ID, actor: HR });
    expect(person).toMatchObject({ status: "ACTIVE", terminated_on: null, termination_reason: null, leaving_close_login: false });
  });
});

describe("the days of a suspension are dated", () => {
  test("suspended from today, back at work today", async () => {
    await service.setActive(client, { id: ID, is_active: false, actor: HR });
    expect(spies.open).toHaveBeenCalledWith(client, { employeeId: ID, startsOn: TODAY });
    person = { ...person, status: "SUSPENDED", is_active: false };
    await service.setActive(client, { id: ID, is_active: true, actor: HR });
    expect(spies.close).toHaveBeenCalledWith(client, { employeeId: ID, endsOn: "2026-12-21" });
  });

  test("leaving while suspended closes it on the last day", async () => {
    person = { ...person, status: "SUSPENDED", is_active: false };
    await leave({ last_day: "2026-12-20" });
    expect(spies.close).toHaveBeenCalledWith(client, { employeeId: ID, endsOn: "2026-12-20" });
  });

  test("a suspension during the notice keeps the last day; coming back from a departure clears it", async () => {
    person = { ...person, terminated_on: "2026-12-31" };
    await service.setStatus(client, { id: ID, status: "SUSPENDED", actor: HR });
    expect(person.terminated_on).toBe("2026-12-31");
    person = { ...person, status: "TERMINATED" };
    await service.setStatus(client, { id: ID, status: "ACTIVE", actor: HR });
    expect(person.terminated_on).toBeNull();
  });
});

describe("every morning", () => {
  test("finishes the departures that are due and starts whoever starts today", async () => {
    person = { ...person, terminated_on: "2026-12-21", leaving_recorded_at: new Date(), leaving_close_login: true, leaving_end_contract: true };
    jest.spyOn(repo, "departuresDue").mockResolvedValue([{ ...person }]);
    jest.spyOn(repo, "startsDue").mockResolvedValue([]);
    expect(await lifecycle.morning(client)).toMatchObject({ left: 1, started: 0, failed: 0 });
    expect(repo.departuresDue).toHaveBeenCalledWith(client, TODAY);
    expect(person.status).toBe("TERMINATED");
    expect(mockUserStatus).toHaveBeenCalledTimes(1);

    person = { ...person, status: "PENDING", terminated_on: null };
    repo.departuresDue.mockResolvedValue([]);
    repo.startsDue.mockResolvedValue([{ employee_id: ID }]);
    expect(await lifecycle.morning(client)).toMatchObject({ left: 0, started: 1 });
    expect(person.status).toBe("ACTIVE");
    expect(mockEmit.mock.calls.at(-1)[1]).toMatchObject({ eventTypeKey: "employee.started" });
  });

  test("the last CEO leaves with the login still open, and one failure stops nobody else", async () => {
    mockRoleCodes.mockResolvedValue(["CEO"]);
    mockCeos.mockResolvedValue(1);
    person = { ...person, terminated_on: "2026-12-21", leaving_close_login: true };
    jest.spyOn(repo, "departuresDue").mockResolvedValue([{ ...person }]);
    jest.spyOn(repo, "startsDue").mockResolvedValue([{ employee_id: "x1" }, { employee_id: "x2" }]);
    const set = jest.spyOn(service, "setStatus").mockRejectedValueOnce(new Error("one")).mockResolvedValueOnce({});
    expect(await lifecycle.morning(client)).toMatchObject({ left: 1, logins_left_open: 1, started: 1, failed: 1 });
    expect(set).toHaveBeenCalledTimes(2);
    expect(mockUserStatus).not.toHaveBeenCalled();
  });
});

describe("who may be given a contract", () => {
  const ask = (e, kind) => {
    person = { ...person, ...e };
    return service.assertCanHaveContract(client, ID, { kind });
  };
  test("somebody who starts next month may, before the first day", async () => {
    await expect(ask({ status: "PENDING", is_active: false, hired_on: "2027-01-04" })).resolves.toBeTruthy();
  });
  test("a leaver may have a termination letter or a certificate, and nothing else", async () => {
    const gone = { status: "TERMINATED", is_active: false, terminated_on: "2026-12-10" };
    await expect(ask(gone)).rejects.toMatchObject({ code: "EMPLOYEE_LEFT", message: expect.stringContaining("left on 10/12/2026") });
    await expect(ask(gone, "TERMINATION")).resolves.toBeTruthy();
    await expect(ask(gone, "CONFIRMATION")).resolves.toBeTruthy();
    await expect(ask({ status: "SUSPENDED" })).rejects.toMatchObject({ code: "EMPLOYEE_SUSPENDED" });
  });
});

test("the reasons a request may carry are the ones the page offers", () => {
  expect(employeeLeaving.endEmployment.safeParse({ last_day: TODAY, reason: "DISMISSAL" }).data).toMatchObject({ close_login: true, end_contract: true });
  expect(employeeLeaving.endEmployment.safeParse({ last_day: TODAY, reason: "BORED" }).success).toBe(false);
  expect(employeeLeaving.endEmployment.safeParse({ reason: "DISMISSAL" }).success).toBe(false);
});
