"use strict";
/**
 * What an unusual clock-in does (hr.geofence, hr.device_policy).
 *
 * The clock read both settings from the start and no screen could write either,
 * so a company was told it could hold clock-ins and had no way to. Pinned here:
 * what an unset company answers, that one rule can be changed without touching
 * the other, that a change is audited and an unchanged choice writes nothing,
 * that what is saved is what the clock then reads, and what the validator takes.
 */
const { emitEvent, audit } = require("../../src/shared/events/emit");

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

const { putSetting } = require("../../src/shared/config/settings");
const service = require("../../src/modules/hr/attendance/attendance.service");
const validator = require("../../src/modules/hr/attendance/attendance.validator");

const actor = { user_id: "11111111-1111-4111-8111-111111111111" };

beforeEach(() => {
  mockStore.clear();
  jest.clearAllMocks();
});

describe("the clock-in rules", () => {
  test("a company that never chose flags off-site clock-ins and counts new devices", async () => {
    expect(await service.clockRules({})).toEqual({ away: "warn", device: "off" });
  });

  test("changing one leaves the other alone, and is audited", async () => {
    expect(await service.setClockRules({}, { device: "block", actor })).toEqual({ away: "warn", device: "block" });
    expect(putSetting).toHaveBeenCalledTimes(1);
    expect(putSetting.mock.calls[0][1]).toMatchObject({ section: "hr", key: "device_policy", value: { mode: "block" }, actor });
    expect(emitEvent).toHaveBeenCalledTimes(1);
    expect(audit.mock.calls[0][1]).toMatchObject({
      action: "attendance.clock_rules_changed",
      before: { away: "warn", device: "off" },
      after: { away: "warn", device: "block" },
    });
  });

  test("the choice it already has writes nothing", async () => {
    expect(await service.setClockRules({}, { away: "warn", actor })).toEqual({ away: "warn", device: "off" });
    expect(putSetting).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  test("a setting written by hand as a plain word still reads", async () => {
    mockStore.set("hr.geofence", "block");
    expect((await service.clockRules({})).away).toBe("block");
  });
});

describe("what the request may say", () => {
  const { clockRules } = validator.schemas;
  test("either rule, or both", () => {
    expect(clockRules.safeParse({ away: "block" }).success).toBe(true);
    expect(clockRules.safeParse({ away: "off", device: "warn" }).success).toBe(true);
  });
  test("not nothing, not another word, not another key", () => {
    expect(clockRules.safeParse({}).success).toBe(false);
    expect(clockRules.safeParse({ away: "refuse" }).success).toBe(false);
    expect(clockRules.safeParse({ away: "off", radius: 5 }).success).toBe(false);
  });
});
