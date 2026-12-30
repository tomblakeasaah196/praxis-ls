"use strict";
/**
 * Clock-in return contract (PR1).
 *
 * ── WHY THIS FILE EXISTS ────────────────────────────────────────────────────
 *
 * `location_status` on the punch response was written as
 * `locationStatus({ ...row, location_source })` — shorthand for an identifier
 * that no scope in the function declared. Under "use strict" that is a
 * ReferenceError on EVERY clock-in, not an edge case, and the suite did not
 * notice: nothing in `tests/` had ever called `clockIn`. The endpoint people
 * are paid through was reachable only through the linter.
 *
 * That is the same failure the comment above `repo.create` in the service
 * already describes ("threw on EVERY clock-in — the endpoint had never once
 * worked"), reintroduced on the same line of the same function. A comment
 * recording a bug does not prevent it; a test that calls the function does.
 *
 * So this asserts the whole contract of the returned punch, not merely that the
 * call does not throw.
 */

const repo = require("../../src/modules/hr/attendance/attendance.repo");
const { getSetting } = require("../../src/shared/config/settings");

jest.mock("../../src/modules/hr/attendance/attendance.repo", () => ({
  // makeService reads cfg at construction to build __entityMeta.
  cfg: { table: "attendance_log", pk: "attendance_id", activeColumn: null },
  employeeIdForUser: jest.fn(),
  openForEmployee: jest.fn(async () => null),
  entityForEmployee: jest.fn(async () => "entity-1"),
  activeSitesForEntity: jest.fn(async () => []),
  upsertDevice: jest.fn(),
  create: jest.fn(),
  update: jest.fn(),
  findById: jest.fn(),
  lastForEmployee: jest.fn(async () => null),
  schedulesFor: jest.fn(async () => []),
  findByClientRef: jest.fn(async () => null),
  employeeForClock: jest.fn(async () => ({ employee_id: "emp-1", entity_id: null, work_schedule: null })),
  getDevice: jest.fn(async () => null),
  deviceForEmployee: jest.fn(async () => null),
}));
jest.mock("../../src/modules/hr/attendance/attendance.reconcile", () => ({
  reconcileDate: jest.fn(async () => ({})),
  timezoneOf: jest.fn(async () => "Africa/Douala"),
  chargesEnabled: jest.fn(async () => true),
  assertNotOwnDay: jest.fn(async () => undefined),
}));
jest.mock("../../src/modules/master/employees/employees.service", () => ({
  assertActive: jest.fn(async () => true),
}));
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(async () => null),
  audit: jest.fn(async () => null),
  resolveActorId: jest.fn(async () => null),
}));
jest.mock("../../src/shared/config/settings", () => ({ getSetting: jest.fn() }));
jest.mock("../../src/services/geoapify.service", () => ({
  reverseGeocode: jest.fn(async () => "Bonabéri, Douala"),
}));
jest.mock("../../src/modules/hr/attendance/attendance.query", () => ({
  upsertAutoQuery: jest.fn(async () => null),
}));
jest.mock("../../src/modules/hr/hr_discipline/hr_discipline.exemption", () => ({ exemptAmong: jest.fn(async () => new Map()) }));

const service = require("../../src/modules/hr/attendance/attendance.service");

/** Settings this path reads. Defaults chosen so nothing blocks the punch. */
function settings(overrides = {}) {
  const table = {
    geofence: "off",
    device_policy: "off",
    attendance_policy: null,
    timezone: "Africa/Douala",
    ...overrides,
  };
  getSetting.mockImplementation(async (_client, _scope, key, fallback) =>
    key in table ? table[key] : fallback,
  );
}

/** No lateness rule — keeps the auto-query branch out of this test's way. */
const client = { query: async () => ({ rows: [] }) };

beforeEach(() => {
  jest.clearAllMocks();
  settings();
});

describe("who is asked at the punch (22 Dec 2026)", () => {
  const { upsertAutoQuery } = require("../../src/modules/hr/attendance/attendance.query");
  const { exemptAmong } = require("../../src/modules/hr/hr_discipline/hr_discipline.exemption");
  const RULE = { hr_rule_id: "r1", kind: "LATENESS", effect: "DEDUCT_PCT_DAY", auto_query: true, tiers: [{ after_minutes: 60, deduction_pct: 10 }] };
  const emp = { employee_id: "emp-1", work_days: [0, 1, 2, 3, 4, 5, 6], expected_start_time: "08:00", grace_minutes: 0, entity_id: null, work_schedule: null };
  const db = { query: async (sql) => {
    if (/FROM hr_rule/.test(sql)) return { rows: [RULE] };
    return { rows: [] };
  } };
  /** In at `hhmm` Douala time on a Wednesday, due at 08:00. */
  const clockInAt = (utc, who = emp) => {
    repo.schedulesFor.mockResolvedValue([who]);
    repo.create.mockResolvedValue({ attendance_id: "a1", employee_id: "emp-1", clock_in_at: new Date(`2026-08-19T${utc}Z`), location_source: "none" });
    return service.clockIn(db, { employeeId: "emp-1" });
  };

  it("asks when the morning will cost something", async () => {
    await clockInAt("08:30:00"); // 09:30, ninety minutes late
    expect(upsertAutoQuery).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ employeeId: "emp-1", minutesLate: 90, timeZone: "Africa/Douala" }));
  });

  it("leaves a morning below every tier to the week", async () => {
    await clockInAt("07:20:00"); // twenty minutes late
    expect(upsertAutoQuery).not.toHaveBeenCalled();
  });

  it("counts from the start of the person's own week, not from the company's", async () => {
    settings({ attendance_policy: { work_start: "07:30", grace_minutes: 10 } });
    const days = ["MON", "TUE", "WED", "THU", "FRI"].map((day) => ({ day, worked: true, start: "09:00", end: "18:00" }));
    const own = { ...emp, work_days: null, expected_start_time: null, work_schedule: { days } };
    await clockInAt("08:05:00", own); // 09:05: ninety-five minutes after the company's start, five after hers
    expect(upsertAutoQuery).not.toHaveBeenCalled();
    await clockInAt("09:30:00", own); // 10:30
    expect(upsertAutoQuery).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ minutesLate: 90, expectedStart: "09:00" }));
  });

  it("never asks somebody exempt", async () => {
    exemptAmong.mockResolvedValueOnce(new Map([["emp-1", "HR"]]));
    await clockInAt("08:30:00");
    expect(upsertAutoQuery).not.toHaveBeenCalled();
  });
});

describe("clockIn", () => {
  it("returns the punch with a location_status (regression: undeclared location_source)", async () => {
    repo.create.mockResolvedValue({
      attendance_id: "att-1",
      clock_in_at: new Date("2026-08-19T07:30:00Z"),
      latitude: 4.05,
      longitude: 9.76,
      within_geofence: true,
      location_source: "gps",
    });

    const out = await service.clockIn(client, {
      employeeId: "emp-1",
      latitude: 4.05,
      longitude: 9.76,
      accuracy: 12,
    });

    expect(out.attendance_id).toBe("att-1");
    expect(out.location_status).toBe("on_site");
    expect(out.device_new).toBe(false);
  });

  it("stores gps as the source and keeps the location payload when a fix arrives", async () => {
    repo.create.mockResolvedValue({
      attendance_id: "att-2",
      clock_in_at: new Date(),
      latitude: 4.05,
      longitude: 9.76,
      within_geofence: null,
      location_source: "gps",
    });

    const out = await service.clockIn(client, { employeeId: "emp-1", latitude: 4.05, longitude: 9.76, accuracy: 8 });

    const written = repo.create.mock.calls[0][1];
    expect(written.location_source).toBe("gps");
    expect(written.location).toEqual({ lat: 4.05, lng: 9.76, accuracy: 8 });
    // Coordinates against no worksite is NOT a missing fix.
    expect(out.location_status).toBe("unfenced");
  });

  it("stores none — and no location payload — when the punch had no fix", async () => {
    repo.create.mockResolvedValue({
      attendance_id: "att-3",
      clock_in_at: new Date(),
      latitude: null,
      longitude: null,
      within_geofence: null,
      location_source: "none",
    });

    const out = await service.clockIn(client, { employeeId: "emp-1" });

    const written = repo.create.mock.calls[0][1];
    expect(written.location_source).toBe("none");
    expect(written.location).toBeNull();
    expect(out.location_status).toBe("no_gps");
  });

  it("refuses a second open shift rather than opening one", async () => {
    repo.openForEmployee.mockResolvedValueOnce({ attendance_id: "att-open" });
    await expect(service.clockIn(client, { employeeId: "emp-1" })).rejects.toMatchObject({
      code: "ALREADY_CLOCKED_IN",
      status: 409,
    });
    expect(repo.create).not.toHaveBeenCalled();
  });

  /*
   * 14403. These two tests used to read "blocks an off-site punch only under
   * the block policy" and asserted a 422 with no row written. That was the bug:
   * a person at work, refused, with nothing for a manager to look at. `block`
   * now holds the punch instead, and the reconciler does not pay it until a
   * manager approves.
   */
  it("holds an off-site punch under the block policy instead of refusing it", async () => {
    settings({ geofence: "block" });
    repo.activeSitesForEntity.mockResolvedValueOnce([
      { work_site_id: "site-1", latitude: 4.05, longitude: 9.76, radius_m: 100 },
    ]);
    repo.create.mockImplementation(async (_c, data) => ({ attendance_id: "att-held", ...data }));
    // ~1.6 km north of the site — outside a 100 m fence.
    const out = await service.clockIn(client, { employeeId: "emp-1", latitude: 4.065, longitude: 9.76 });

    const written = repo.create.mock.calls[0][1];
    expect(written.within_geofence).toBe(false);
    expect(written.review_status).toBe("PENDING");
    expect(written.review_reasons).toEqual(["off_site"]);
    expect(out.location_status).toBe("off_site");
  });

  it("flags but does not hold an off-site punch under warn", async () => {
    settings({ geofence: "warn" });
    repo.activeSitesForEntity.mockResolvedValueOnce([
      { work_site_id: "site-1", latitude: 4.05, longitude: 9.76, radius_m: 100 },
    ]);
    repo.create.mockImplementation(async (_c, data) => ({ attendance_id: "att-warn", ...data }));
    await service.clockIn(client, { employeeId: "emp-1", latitude: 4.065, longitude: 9.76 });

    const written = repo.create.mock.calls[0][1];
    expect(written.review_status).toBeNull();
    expect(written.review_reasons).toEqual(["off_site"]);
  });

  it("holds a punch from an unapproved device under block instead of refusing it", async () => {
    settings({ device_policy: "block" });
    repo.upsertDevice.mockResolvedValueOnce({ hr_device_id: "dev-1", status: "PENDING", inserted: true });
    repo.create.mockImplementation(async (_c, data) => ({ attendance_id: "att-dev", ...data }));
    const out = await service.clockIn(client, {
      employeeId: "emp-1",
      device: { fingerprint: "abcdefgh1234", location_permission: "granted" },
    });

    const written = repo.create.mock.calls[0][1];
    expect(written.review_status).toBe("PENDING");
    expect(written.review_reasons).toEqual(["device"]);
    expect(written.device_trusted).toBe(false);
    // The register still learns what the phone said about location.
    expect(repo.upsertDevice.mock.calls[0][1].locationPermission).toBe("granted");
    expect(out.device_new).toBe(true);
  });

  it("holds a punch with no device id under block, rather than refusing it", async () => {
    settings({ device_policy: "block" });
    repo.create.mockImplementation(async (_c, data) => ({ attendance_id: "att-nodev", ...data }));
    await service.clockIn(client, { employeeId: "emp-1" });
    const written = repo.create.mock.calls[0][1];
    expect(written.review_status).toBe("PENDING");
    expect(written.review_reasons).toEqual(["device"]);
  });

  it("records why the phone had no location, and only when it had none", async () => {
    repo.create.mockImplementation(async (_c, data) => ({ attendance_id: "att-why", ...data }));
    await service.clockIn(client, { employeeId: "emp-1", location_error: "denied" });
    expect(repo.create.mock.calls[0][1].location_error).toBe("denied");

    await service.clockIn(client, { employeeId: "emp-1", latitude: 4.05, longitude: 9.76, location_error: "timeout" });
    expect(repo.create.mock.calls[1][1].location_error).toBeNull();
  });

  it("keeps the tap time of a punch held offline, and marks it offline", async () => {
    repo.create.mockImplementation(async (_c, data) => ({ attendance_id: "att-off", ...data }));
    const tapped = new Date(Date.now() - 45 * 60_000).toISOString();
    await service.clockIn(client, { employeeId: "emp-1", tapped_at: tapped, client_ref: "6f1c3c0a-4b8e-4c55-9a51-1c2f6f0f3b11" });

    const written = repo.create.mock.calls[0][1];
    expect(written.clock_in_at.toISOString()).toBe(tapped);
    expect(written.punched_offline).toBe(true);
    expect(written.review_status).toBeNull();
    expect(written.client_ref).toBe("6f1c3c0a-4b8e-4c55-9a51-1c2f6f0f3b11");
  });

  it("holds, never refuses, an offline punch whose time does not add up", async () => {
    repo.create.mockImplementation(async (_c, data) => ({ attendance_id: "att-odd", ...data }));
    const tapped = new Date(Date.now() - 30 * 60 * 60_000).toISOString(); // 30 h old
    await service.clockIn(client, { employeeId: "emp-1", tapped_at: tapped });
    const written = repo.create.mock.calls[0][1];
    expect(written.review_status).toBe("PENDING");
    expect(written.review_reasons).toEqual(["offline_time"]);
  });

  it("answers a replayed offline clock-in with the shift it already opened", async () => {
    const ref = "6f1c3c0a-4b8e-4c55-9a51-1c2f6f0f3b11";
    repo.openForEmployee.mockResolvedValueOnce({ attendance_id: "att-open", client_ref: ref, location_source: "none" });
    const out = await service.clockIn(client, { employeeId: "emp-1", client_ref: ref });
    expect(out.attendance_id).toBe("att-open");
    expect(repo.create).not.toHaveBeenCalled();
});
});

describe("attachFix (14403)", () => {
  const actor = { user_id: "user-1" };
  beforeEach(() => {
    repo.employeeIdForUser.mockResolvedValue("emp-1");
    repo.update.mockImplementation(async (_c, _id, patch) => ({ attendance_id: "att-1", employee_id: "emp-1", ...patch }));
  });

  it("judges a reading that lands inside the window as if it came with the punch", async () => {
    settings({ geofence: "block" });
    repo.findByClientRef.mockResolvedValueOnce({
      attendance_id: "att-1", employee_id: "emp-1", clock_in_at: new Date(Date.now() - 8_000),
      location_source: "none", punched_offline: false, review_status: null, review_reasons: [],
    });
    repo.activeSitesForEntity.mockResolvedValueOnce([
      { work_site_id: "site-1", latitude: 4.05, longitude: 9.76, radius_m: 100 },
    ]);
    const out = await service.attachFix(client, {
      client_ref: "6f1c3c0a-4b8e-4c55-9a51-1c2f6f0f3b11", latitude: 4.065, longitude: 9.76, actor,
    });
    const patch = repo.update.mock.calls[0][2];
    expect(patch.location_source).toBe("gps");
    expect(patch.within_geofence).toBe(false);
    expect(patch.review_status).toBe("PENDING");
    expect(out.location_status).toBe("off_site");
  });

  it("labels a reading that lands after the window as late, and judges nothing with it", async () => {
    settings({ geofence: "block" });
    repo.findByClientRef.mockResolvedValueOnce({
      attendance_id: "att-1", employee_id: "emp-1", clock_in_at: new Date(Date.now() - 90_000),
      location_source: "none", punched_offline: false, review_status: null, review_reasons: [],
    });
    const out = await service.attachFix(client, {
      client_ref: "6f1c3c0a-4b8e-4c55-9a51-1c2f6f0f3b11", latitude: 4.065, longitude: 9.76, actor,
    });
    const patch = repo.update.mock.calls[0][2];
    expect(patch.location_source).toBe("late");
    expect(patch).not.toHaveProperty("within_geofence");
    expect(patch).not.toHaveProperty("review_status");
    expect(out.location_status).toBe("delayed_gps");
  });

  it("measures a live punch's delay on the server clock, not the phone's claim", async () => {
    repo.findByClientRef.mockResolvedValueOnce({
      attendance_id: "att-1", employee_id: "emp-1", clock_in_at: new Date(Date.now() - 90_000),
      location_source: "none", punched_offline: false, review_reasons: [],
    });
    await service.attachFix(client, {
      client_ref: "6f1c3c0a-4b8e-4c55-9a51-1c2f6f0f3b11", latitude: 4.05, longitude: 9.76,
      // Claims to have been taken one second after the tap. It arrived 90 s after.
      fix_at: new Date(Date.now() - 89_000).toISOString(),
      actor,
    });
    expect(repo.update.mock.calls[0][2].location_source).toBe("late");
  });

  it("leaves a punch that already has a location alone", async () => {
    repo.findByClientRef.mockResolvedValueOnce({
      attendance_id: "att-1", employee_id: "emp-1", clock_in_at: new Date(), location_source: "gps",
    });
    await service.attachFix(client, { client_ref: "6f1c3c0a-4b8e-4c55-9a51-1c2f6f0f3b11", latitude: 4, longitude: 9, actor });
    expect(repo.update).not.toHaveBeenCalled();
  });

  it("refuses somebody else's punch as not found", async () => {
    repo.findById.mockResolvedValueOnce({ attendance_id: "att-9", employee_id: "emp-other", clock_in_at: new Date() });
    await expect(
      service.attachFix(client, { attendance_id: "att-9", latitude: 4, longitude: 9, actor }),
    ).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
  });
});

describe("reviewPunch (14403)", () => {
  const reconcile = require("../../src/modules/hr/attendance/attendance.reconcile");
  const actor = { user_id: "mgr-1" };

  it("approves a held punch and brings that one person's day up to date at once", async () => {
    repo.findById.mockResolvedValueOnce({
      attendance_id: "att-1", employee_id: "emp-1", clock_in_at: new Date("2026-10-09T07:10:00Z"),
      review_status: "PENDING", review_reasons: ["off_site"],
    });
    repo.update.mockImplementation(async (_c, _id, patch) => ({
      attendance_id: "att-1", employee_id: "emp-1", clock_in_at: new Date("2026-10-09T07:10:00Z"), ...patch,
    }));
    const out = await service.reviewPunch(client, { id: "att-1", decision: "APPROVED", actor });
    expect(out.review_status).toBe("APPROVED");
    // Whether or not the day was written yet (TIM-34), and never the whole
    // company's (TIM-04): everyone still on their way was written Absent.
    expect(reconcile.reconcileDate).toHaveBeenCalledWith(client, { date: "2026-10-09", actor, employeeIds: ["emp-1"], quiet: true });
    expect(reconcile.assertNotOwnDay).toHaveBeenCalledWith(client, expect.objectContaining({ employeeId: "emp-1", actor }));
  });

  it("will not reject without a reason", async () => {
    await expect(
      service.reviewPunch(client, { id: "att-1", decision: "REJECTED", actor }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR", status: 422 });
  });

  it("will not decide a punch twice", async () => {
    repo.findById.mockResolvedValueOnce({ attendance_id: "att-1", review_status: "APPROVED" });
    await expect(
      service.reviewPunch(client, { id: "att-1", decision: "APPROVED", actor }),
    ).rejects.toMatchObject({ code: "NOT_PENDING", status: 409 });
  });
});

describe("me (14403, one shift a day)", () => {
  const actor = { user_id: "user-1" };

  it("tells the clock an unlinked user apart from an employee off shift", async () => {
    repo.employeeIdForUser.mockResolvedValueOnce(null);
    expect(await service.me(client, { actor: { user_id: "admin-1" } })).toMatchObject({ linked: false, open: null, done: null });

    repo.employeeIdForUser.mockResolvedValueOnce("emp-1");
    repo.openForEmployee.mockResolvedValueOnce(null);
    repo.lastForEmployee.mockResolvedValueOnce(null);
    const out = await service.me(client, { actor });
    expect(out).toMatchObject({ linked: true, open: null, done: null, undo_until: null });
    // A working day with no schedule anywhere is a plain eight hours.
    expect([480, null]).toContain(out.expected_minutes);
  });

  it("says whether THIS browser is on the caller's register, so the clock can ask its name first", async () => {
    repo.employeeIdForUser.mockResolvedValue("emp-1");
    repo.openForEmployee.mockResolvedValue(null);
    repo.lastForEmployee.mockResolvedValue(null);
    try {
      // No device id sent: nothing to answer, and the register is not read.
      expect((await service.me(client, { actor })).device).toBeNull();
      expect(repo.deviceForEmployee).not.toHaveBeenCalled();

      repo.deviceForEmployee.mockResolvedValueOnce(null);
      expect((await service.me(client, { actor, fingerprint: "abcdef0123456789" })).device).toEqual({
        known: false, hr_device_id: null, label: null, status: null,
      });
      expect(repo.deviceForEmployee).toHaveBeenLastCalledWith(client, "emp-1", "abcdef0123456789");

      repo.deviceForEmployee.mockResolvedValueOnce({ hr_device_id: "dev-1", label: "My phone", status: "PENDING" });
      expect((await service.me(client, { actor, fingerprint: "abcdef0123456789" })).device).toEqual({
        known: true, hr_device_id: "dev-1", label: "My phone", status: "PENDING",
      });
    } finally {
      repo.employeeIdForUser.mockReset();
      repo.openForEmployee.mockReset().mockResolvedValue(null);
      repo.lastForEmployee.mockReset().mockResolvedValue(null);
    }
  });

  it("reports today's finished shift, with the device's name, and the undo window while it lasts", async () => {
    repo.employeeIdForUser.mockResolvedValueOnce("emp-1");
    repo.openForEmployee.mockResolvedValueOnce(null);
    const outAt = new Date(Date.now() - 30_000);
    repo.lastForEmployee.mockResolvedValueOnce({
      attendance_id: "att-1", clock_in_at: new Date(Date.now() - 60_000), clock_out_at: outAt,
      hr_device_id: "dev-1", geo_label: "Bonabéri, Douala", location_source: "gps", latitude: 4, longitude: 9,
    });
    repo.getDevice.mockResolvedValueOnce({ hr_device_id: "dev-1", label: "Yard tablet" });
    const out = await service.me(client, { actor });
    expect(out.done).toMatchObject({ attendance_id: "att-1", device_label: "Yard tablet", geo_label: "Bonabéri, Douala" });
    expect(new Date(out.undo_until).getTime()).toBe(outAt.getTime() + 120_000);
  });

  it("offers Undo on a night shift that ended after midnight, and nothing once the window is over", async () => {
    // 02:00 in Douala, on a shift that began at 18:00 the day before.
    jest.useFakeTimers({ now: new Date("2026-10-16T01:00:30Z"), doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] });
    try {
      const night = { attendance_id: "att-1", clock_in_at: new Date("2026-10-15T17:00:00Z"), clock_out_at: new Date("2026-10-16T01:00:00Z") };
      for (let i = 0; i < 2; i += 1) {
        repo.employeeIdForUser.mockResolvedValueOnce("emp-1");
        repo.openForEmployee.mockResolvedValueOnce(null);
        repo.lastForEmployee.mockResolvedValueOnce(night);
      }
      const out = await service.me(client, { actor });
      expect(out.done).toMatchObject({ attendance_id: "att-1" });
      expect(out.undo_until).toBe("2026-10-16T01:02:00.000Z");
      jest.setSystemTime(new Date("2026-10-16T01:03:00Z"));
      expect(await service.me(client, { actor })).toMatchObject({ done: null, undo_until: null });
    } finally {
      jest.useRealTimers();
    }
  });

  it("refuses a second clock-in on a day already clocked out", async () => {
    // Midday in Douala, so "earlier today" is unambiguously today.
    jest.useFakeTimers({ now: new Date("2026-10-16T12:00:00Z"), doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] });
    try {
      repo.lastForEmployee.mockResolvedValueOnce({
        attendance_id: "att-1", clock_in_at: new Date("2026-10-16T07:00:00Z"), clock_out_at: new Date("2026-10-16T11:00:00Z"),
      });
      await expect(service.clockIn(client, { employeeId: "emp-1" })).rejects.toMatchObject({
        code: "SHIFT_DONE_TODAY", status: 409,
      });
      expect(repo.create).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it("starts a new day for somebody whose last shift began yesterday", async () => {
    repo.lastForEmployee.mockResolvedValueOnce({
      attendance_id: "att-0", clock_in_at: new Date(Date.now() - 30 * 3_600_000), clock_out_at: new Date(Date.now() - 20 * 3_600_000),
    });
    repo.create.mockImplementation(async (_c, data) => ({ attendance_id: "att-2", ...data }));
    await service.clockIn(client, { employeeId: "emp-1" });
    expect(repo.create).toHaveBeenCalled();
  });
});

describe("undoClockOut and reopen (two-minute undo, then a manager)", () => {
  const actor = { user_id: "user-1" };
  beforeEach(() => {
    repo.employeeIdForUser.mockResolvedValue("emp-1");
    repo.update.mockImplementation(async (_c, id, patch) => ({ attendance_id: id, employee_id: "emp-1", clock_in_at: new Date(), ...patch }));
  });

  it("takes back a clock-out inside two minutes", async () => {
    repo.lastForEmployee.mockResolvedValueOnce({ attendance_id: "att-1", employee_id: "emp-1", clock_out_at: new Date(Date.now() - 60_000) });
    const out = await service.undoClockOut(client, { actor });
    expect(repo.update.mock.calls[0][2]).toMatchObject({ clock_out_at: null, out_latitude: null });
    expect(out.clock_out_at).toBeNull();
  });

  it("refuses after the window, and says who can help", async () => {
    repo.lastForEmployee.mockResolvedValueOnce({ attendance_id: "att-1", clock_out_at: new Date(Date.now() - 5 * 60_000) });
    await expect(service.undoClockOut(client, { actor })).rejects.toMatchObject({ code: "UNDO_EXPIRED", status: 409 });
  });

  const reconcile = require("../../src/modules/hr/attendance/attendance.reconcile");
  const mgr = { user_id: "mgr-1" };
  const closed = { attendance_id: "att-1", employee_id: "emp-1", clock_in_at: new Date("2026-10-14T07:00:00Z"), clock_out_at: new Date("2026-10-14T09:00:00Z") };
  const keep = () => repo.update.mockImplementationOnce(async (_c, id, patch) => ({ ...closed, attendance_id: id, ...patch }));

  it("lets a manager set a shift of today running again, and settles that person's day only", async () => {
    repo.findById.mockResolvedValueOnce(closed);
    keep();
    const now = new Date("2026-10-14T10:00:00Z");
    await service.reopen(client, { id: "att-1", actor: mgr, now });
    // `reopened_at` is what stops the automatic clock-out undoing this within
    // the minute (TIM-05).
    expect(repo.update.mock.calls[0][2]).toMatchObject({ clock_out_at: null, auto_closed_at: null, reopened_at: now });
    expect(reconcile.reconcileDate).toHaveBeenCalledTimes(1);
    expect(reconcile.reconcileDate).toHaveBeenCalledWith(client, { date: "2026-10-14", actor: mgr, employeeIds: ["emp-1"], quiet: true });
    expect(reconcile.assertNotOwnDay).toHaveBeenCalledWith(client, expect.objectContaining({ employeeId: "emp-1", actor: mgr }));
  });

  it("asks for the time a shift of an earlier day ended, in words, rather than setting it running", async () => {
    repo.findById.mockResolvedValueOnce(closed);
    await expect(service.reopen(client, { id: "att-1", actor: mgr, now: new Date("2026-10-15T08:00:00Z") }))
      .rejects.toMatchObject({ code: "CLOCK_OUT_TIME_NEEDED", status: 422, message: "This shift was on 14/10/2026. Give the time it ended." });
    expect(repo.update).not.toHaveBeenCalled();
  });

  it("records the right time in place of a wrong one, even while another shift runs", async () => {
    repo.findById.mockResolvedValueOnce({ ...closed, auto_closed_at: new Date("2026-10-14T18:00:00Z") });
    keep();
    const out = await service.reopen(client, { id: "att-1", clock_out_at: "2026-10-14T17:30:00+01:00", actor: mgr, now: new Date("2026-10-15T08:00:00Z") });
    expect(out.clock_out_at.toISOString()).toBe("2026-10-14T16:30:00.000Z");
    expect(repo.update.mock.calls[0][2].auto_closed_at).toBeNull();
    expect(reconcile.reconcileDate).toHaveBeenCalledWith(client, expect.objectContaining({ date: "2026-10-14", employeeIds: ["emp-1"] }));
  });

  it.each([
    ["before the clock-in", "2026-10-14T06:00:00Z", "The shift must end after it began."],
    ["in the future", "2026-10-15T09:00:00Z", "The shift cannot end in the future."],
    ["more than a day later", "2026-10-15T07:30:00Z", "A shift cannot last more than 24 hours."],
  ])("refuses an end time %s", async (_name, clock_out_at, message) => {
    repo.findById.mockResolvedValueOnce(closed);
    await expect(service.reopen(client, { id: "att-1", clock_out_at, actor: mgr, now: new Date("2026-10-15T08:00:00Z") }))
      .rejects.toMatchObject({ code: "VALIDATION_ERROR", details: { clock_out_at: [message] } });
  });

  it("will not reopen while another shift is running", async () => {
    repo.findById.mockResolvedValueOnce({ attendance_id: "att-1", employee_id: "emp-1", clock_in_at: new Date(), clock_out_at: new Date() });
    repo.openForEmployee.mockResolvedValueOnce({ attendance_id: "att-2" });
    await expect(service.reopen(client, { id: "att-1", actor })).rejects.toMatchObject({ code: "ALREADY_CLOCKED_IN" });
  });
});

describe("expectedMinutes", () => {
  const calendar = require("../../src/modules/hr/attendance/attendance.calendar");
  it("reads the employee's own schedule first, then the entity calendar, then eight hours", () => {
    const friday = "2026-10-16";
    expect(calendar.expectedMinutes({
      isoDate: friday,
      schedule: { days: [{ day: "FRI", worked: true, start: "09:00", end: "17:30", mode: "ON_SITE" }] },
    }).minutes).toBe(510);
    expect(calendar.expectedMinutes({
      isoDate: friday,
      calendar: { days: [{ weekday: 5, opens_at: "08:00:00", closes_at: "16:00:00" }] },
    }).minutes).toBe(480);
    expect(calendar.expectedMinutes({ isoDate: friday }).minutes).toBe(480);
  });

  it("has no target on a day off or a holiday", () => {
    expect(calendar.expectedMinutes({
      isoDate: "2026-10-17",
      schedule: { days: [{ day: "FRI", worked: true, start: "09:00", end: "17:00", mode: "ON_SITE" }] },
    }).minutes).toBeNull();
    expect(calendar.expectedMinutes({ isoDate: "2026-10-16", isHoliday: true }).minutes).toBeNull();
    expect(calendar.expectedMinutes({ isoDate: "2026-10-16", isWorkingDay: false }).minutes).toBeNull();
  });

  it("wraps a night shift past midnight", () => {
    expect(calendar.minutesBetween("22:00", "06:00")).toBe(480);
  });
});

describe("clockIn after the clock reminders work (TIM-03 and the live day)", () => {
  const reconcile = require("../../src/modules/hr/attendance/attendance.reconcile");

  it("works the morning after an automatic clock-out: the closed shift no longer blocks it", async () => {
    // Yesterday's shift was closed by the system. It has a clock-out, so the
    // open lookup finds nothing, and the one-shift-a-day rule looks only at the
    // same local date. Before this, an unclosed shift answered ALREADY_CLOCKED_IN
    // until a manager closed it.
    repo.openForEmployee.mockResolvedValueOnce(null);
    repo.lastForEmployee.mockResolvedValueOnce({
      attendance_id: "att-yesterday",
      clock_in_at: new Date("2026-12-10T07:03:00Z"),
      clock_out_at: new Date("2026-12-10T16:41:00Z"),
      auto_closed_at: new Date("2026-12-10T18:00:20Z"),
    });
    repo.create.mockImplementation(async (_c, data) => ({ attendance_id: "att-today", ...data }));
    // Only the clock moves: timers, microtasks and the rest stay real.
    jest.useFakeTimers({
      now: new Date("2026-12-11T07:00:00Z"),
      doNotFake: ["nextTick", "setImmediate", "clearImmediate", "setTimeout", "clearTimeout", "setInterval", "clearInterval", "queueMicrotask", "performance"],
    });
    try {
      const out = await service.clockIn(client, { employeeId: "emp-1" });
      expect(out.attendance_id).toBe("att-today");
    } finally {
      jest.useRealTimers();
    }
  });

  it("brings that person's day up to date at the punch, for that person only, without a ledger line", async () => {
    repo.create.mockImplementation(async (_c, data) => ({ attendance_id: "att-live", ...data }));
    await service.clockIn(client, { employeeId: "emp-1" });
    expect(reconcile.reconcileDate).toHaveBeenCalledTimes(1);
    expect(reconcile.reconcileDate.mock.calls[0][1]).toMatchObject({ employeeIds: ["emp-1"], quiet: true });
  });

  it("leaves a punch held for review to the review", async () => {
    settings({ geofence: "block" });
    repo.activeSitesForEntity.mockResolvedValueOnce([
      { work_site_id: "site-1", latitude: 4.05, longitude: 9.76, radius_m: 100 },
    ]);
    repo.create.mockImplementation(async (_c, data) => ({ attendance_id: "att-held-2", ...data }));
    await service.clockIn(client, { employeeId: "emp-1", latitude: 4.065, longitude: 9.76 });
    expect(reconcile.reconcileDate).not.toHaveBeenCalled();
  });

  it("never fails the punch when the day cannot be refreshed", async () => {
    repo.create.mockImplementation(async (_c, data) => ({ attendance_id: "att-ok", ...data }));
    reconcile.reconcileDate.mockRejectedValueOnce(new Error("reconcile is down"));
    const out = await service.clockIn(client, { employeeId: "emp-1" });
    expect(out.attendance_id).toBe("att-ok");
  });
});

describe("me answers the reminder on a plain connection (fault of 10 Dec 2026)", () => {
  // GET /attendance/me runs OUTSIDE a transaction, and Postgres refuses a
  // SAVEPOINT there (25P01). The first version asked for one anyway, so the
  // reminder was null on every call and the window never drew. This client
  // refuses what Postgres refuses, unlike the `{ rows: [] }` one above.
  const plain = {
    query: async (sql) => {
      if (/^\s*(SAVEPOINT|RELEASE SAVEPOINT|ROLLBACK TO SAVEPOINT)/i.test(String(sql))) {
        throw Object.assign(new Error("SAVEPOINT can only be used in transaction blocks"), { code: "25P01" });
      }
      return { rows: [] };
    },
  };

  it("returns the reminder that is due instead of null", async () => {
    const reminders = require("../../src/modules/hr/attendance/attendance.reminders");
    const due = { kind: "CLOCK_IN", due_at: "2026-12-10T07:00:00.000Z", snooze_minutes: [], snoozed_until: null };
    const spy = jest.spyOn(reminders, "reminderFor").mockResolvedValue(due);
    repo.employeeIdForUser.mockResolvedValueOnce("emp-1");
    repo.openForEmployee.mockResolvedValueOnce(null);
    repo.lastForEmployee.mockResolvedValueOnce(null);
    try {
      const out = await service.me(plain, { actor: { user_id: "user-1" } });
      expect(out.reminder).toEqual(due);
      expect(spy).toHaveBeenCalledWith(plain, "emp-1");
    } finally {
      spy.mockRestore();
    }
  });
});
