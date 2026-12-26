"use strict";
/**
 * The rule of the attendance bonus, and who may be confirmed (PPL-04).
 *
 * Pinned here: off until somebody turns it on, and not before both marks and
 * the amount are set; both marks count, each as it is shown; nobody but the CEO
 * confirms their own bonus; and what the validator takes. The
 * days, the pay line and the payroll are the integration test's
 * (attendance-bonus.test.js beside it).
 */
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(async () => null),
  audit: jest.fn(async () => null),
  resolveActorId: jest.fn(async () => null),
}));
const mockStore = new Map();
jest.mock("../../src/shared/config/settings", () => ({
  getSetting: jest.fn(async (_c, section, key, fallback) => (mockStore.has(`${section}.${key}`) ? mockStore.get(`${section}.${key}`) : fallback)),
  putSetting: jest.fn(async (_c, { section, key, value }) => mockStore.set(`${section}.${key}`, value)),
}));
const mockPeople = { list: [] };
jest.mock("../../src/modules/hr/attendance/attendance.service", () => ({ analytics: jest.fn(async () => ({ byEmployee: mockPeople.list, truncated: false })) }));

const { emitEvent, audit } = require("../../src/shared/events/emit");
const { putSetting } = require("../../src/shared/config/settings");
const bonus = require("../../src/modules/hr/attendance/attendance.bonus");
const repo = require("../../src/modules/hr/attendance/attendance.repo");
const earningRepo = require("../../src/modules/hr/payroll/earning.repo");
const validator = require("../../src/modules/hr/attendance/attendance.validator");

const ME = "11111111-1111-4111-8111-111111111111";
const ADA = "22222222-2222-4222-8222-222222222222";
const actor = { user_id: "u-me", employee_id: ME };
const RULE = { enabled: true, attendance_pct: 95, punctuality_pct: 90, amount: 20000 };
const db = { query: jest.fn(async () => ({ rows: [{ now: new Date("2027-01-04T09:00:00Z") }] })) };
const person = (id, attendance, punctuality) => ({
  employee_id: id, employee_name: id === ME ? "Me" : "Ada", department: null, owed_attended_days: 20, owed_settled_days: 21, present_days: 19, attended_days: 20,
  attendance_pct: attendance, punctuality_pct: punctuality,
});
const refused = (p) => p.then(() => null, (e) => e.code);

beforeEach(() => {
  mockStore.clear();
  mockPeople.list = [person(ME, 100, 100), person(ADA, 100, 100)];
  jest.clearAllMocks();
  jest.spyOn(repo, "bonusPeople").mockImplementation(async (_c, ids) => ids.map((employee_id) => ({ employee_id, entity_id: "e-1", left_month: null, country: "CM" })));
  jest.spyOn(earningRepo, "bySourceRefs").mockResolvedValue({});
  jest.spyOn(earningRepo, "nextPayMonth").mockResolvedValue("2026-12");
  jest.spyOn(earningRepo, "upsertFromSource").mockImplementation(async (_c, e) => e);
});
afterEach(() => jest.restoreAllMocks());

describe("the rule", () => {
  test("is off, with nothing set, for a company that never touched it", async () => {
    expect(await bonus.rule({})).toEqual({ enabled: false, attendance_pct: null, punctuality_pct: null, amount: null });
  });

  test("cannot be turned on before both marks and the amount are set", async () => {
    expect(await refused(bonus.setRule({}, { enabled: true, actor }))).toBe("BONUS_RULE_INCOMPLETE");
    expect(await refused(bonus.setRule({}, { enabled: true, attendance_pct: 95, amount: 20000, actor }))).toBe("BONUS_RULE_INCOMPLETE");
    expect(putSetting).not.toHaveBeenCalled();
  });

  test("a change keeps what it left out, and is audited with what it replaced", async () => {
    await bonus.setRule({}, { ...RULE, actor });
    expect(await bonus.setRule({}, { amount: 25000, actor })).toEqual({ ...RULE, amount: 25000 });
    expect(audit).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ action: "attendance.bonus_rule_changed", before: RULE, after: { ...RULE, amount: 25000 } }));
    expect(emitEvent).toHaveBeenCalledTimes(2);
  });
});

describe("both marks", () => {
  test.each([
    [95, 90, true],
    [94.9, 100, false],
    [100, 89.9, false],
    [null, null, false],
    [100, null, false],
  ])("%s%% attended and %s%% on time: %s", (attendance_pct, punctuality_pct, reached) => {
    expect(bonus.reachedBoth(RULE, { attendance_pct, punctuality_pct })).toBe(reached);
  });
});

describe("confirming", () => {
  beforeEach(() => mockStore.set("hr.attendance_bonus", RULE));

  test("nobody confirms their own bonus", async () => {
    const state = await bonus.month(db, { month: "2026-12", actor });
    expect(state.people.map((p) => p.blocked)).toEqual(["OWN", null]);
    expect(await refused(bonus.confirm(db, { month: "2026-12", employee_ids: [ME, ADA], actor }))).toBe("SELF_APPROVAL");
    expect(earningRepo.upsertFromSource).not.toHaveBeenCalled();
  });

  test("the CEO may, as everywhere, and the audit log says so", async () => {
    await bonus.confirm(db, { month: "2026-12", employee_ids: [ME], actor: { ...actor, is_ceo: true } });
    expect(earningRepo.upsertFromSource).toHaveBeenCalledTimes(1);
    expect(audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: "approval.ceo_override", isSensitive: true }));
  });

  test("December goes on December's payroll although it is confirmed in January", async () => {
    await bonus.confirm(db, { month: "2026-12", employee_ids: [ADA], actor });
    expect(earningRepo.nextPayMonth).toHaveBeenCalledWith(db, "e-1", "2026-12-01");
    expect(earningRepo.upsertFromSource).toHaveBeenCalledWith(db, expect.objectContaining({ period_code: "2026-12", kind: "BONUS", label: "Attendance bonus, December 2026", amount: 20000, source_ref: `attendance_bonus:${ADA}:2026-12` }));
  });

  test("an older month goes on the first payroll from last month on", async () => {
    await bonus.month(db, { month: "2026-08", actor });
    expect(earningRepo.nextPayMonth).toHaveBeenCalledWith(db, "e-1", "2026-12-01");
  });

  test("somebody who left before that payroll cannot be confirmed", async () => {
    repo.bonusPeople.mockResolvedValue([{ employee_id: ADA, entity_id: "e-1", left_month: "2026-11", country: "CM" }]);
    mockPeople.list = [person(ADA, 100, 100)];
    expect(await refused(bonus.confirm(db, { month: "2026-12", employee_ids: [ADA], actor }))).toBe("NO_PAYROLL_LEFT");
  });

  test("a month that has not started has no list", async () => {
    expect(await refused(bonus.month(db, { month: "2027-02", actor }))).toBe("MONTH_NOT_STARTED");
  });
});

describe("what the validator takes", () => {
  const ok = (name, body) => validator.schemas[name].safeParse(body).success;
  test("marks from 1 to 100, a whole amount above nothing, a real month, and at least one name", () => {
    expect(ok("bonusRule", RULE)).toBe(true);
    expect(ok("bonusRule", { attendance_pct: 101 })).toBe(false);
    expect(ok("bonusRule", { punctuality_pct: 0 })).toBe(false);
    expect(ok("bonusRule", { amount: 0 })).toBe(false);
    expect(ok("bonusMonth", { month: "2026-13" })).toBe(false);
    expect(ok("bonusConfirm", { month: "2026-12", employee_ids: [] })).toBe(false);
    expect(ok("bonusConfirm", { month: "2026-12", employee_ids: [ADA] })).toBe(true);
  });
});
