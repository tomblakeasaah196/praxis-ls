/**
 * The person card a tapped avatar opens (smartcomm.people.js, 10 Dec 2026).
 *
 * Pinned here:
 *   · work information only: nothing personal leaves the read, whatever the row holds;
 *   · away says THAT and UNTIL WHEN, never the leave type;
 *   · "hide last seen" is honoured;
 *   · either door (login or HR record) reaches the same card, and a bad key is a 404;
 *   · the reader's own card carries no "shared with you".
 */
"use strict";

jest.mock("../../src/shared/config/settings", () => ({
  getSetting: jest.fn(async () => "Africa/Douala"),
}));

const people = require("../../src/modules/smartcomm/smartcomm.people");

const ROW = {
  user_id: "11111111-1111-4111-8111-111111111111",
  login_email: "tim.login@example.test",
  employee_id: "22222222-2222-4222-8222-222222222222",
  entity_id: null,
  full_name: "Timothee Massomba",
  avatar_ref: "/media/avatars/tim.webp",
  job_title: "Operations Lead",
  department: "OPS",
  department_name: "Operations",
  branch_name: "Douala Branch",
  email: "tim@example.test",
  phone_mobile: "+237 600 000 001",
  phone_desk: null,
  place_of_work: "Port of Douala",
  hired_on: new Date("2023-10-01T00:00:00Z"),
  expected_start_time: "08:00:00",
  expected_end_time: "17:00",
  manager_employee_id: "33333333-3333-4333-8333-333333333333",
  manager_user_id: null,
  manager_name: "Amina Ndongo",
  presence_hidden: false,
  last_seen_at: new Date("2026-12-10T08:00:00Z"),
  // Things a careless SELECT * would carry. None may reach the card.
  base_salary: 950000,
  personal_email: "tim.home@example.test",
  phone_whatsapp: "+237 699 999 999",
  date_of_birth: "1990-01-01",
  residence_address: "Bonapriso",
};

describe("shapeCard", () => {
  it("carries work information and nothing personal", () => {
    const card = people.shapeCard(ROW, { timeZone: "Africa/Douala" });
    expect(card).toMatchObject({
      full_name: "Timothee Massomba",
      job_title: "Operations Lead",
      department: "Operations",
      branch: "Douala Branch",
      place_of_work: "Port of Douala",
      email: "tim@example.test",
      phone_mobile: "+237 600 000 001",
      hired_on: "2023-10-01",
      time_zone: "Africa/Douala",
      working_hours: { start: "08:00", end: "17:00" },
      manager: { full_name: "Amina Ndongo", user_id: null },
      last_seen_at: "2026-12-10T08:00:00.000Z",
    });
    const json = JSON.stringify(card);
    for (const secret of ["950000", "tim.home@", "699 999", "1990-01-01", "Bonapriso"]) {
      expect(json).not.toContain(secret);
    }
  });

  it("honours hide last seen", () => {
    const card = people.shapeCard({ ...ROW, presence_hidden: true }, {});
    expect(card.presence_hidden).toBe(true);
    expect(card.last_seen_at).toBeNull();
  });

  it("a login with no HR record shows the login's email and no time zone", () => {
    const card = people.shapeCard({ user_id: ROW.user_id, login_email: "x@example.test", full_name: "Guest" }, {});
    expect(card.email).toBe("x@example.test");
    expect(card.time_zone).toBeNull();
    expect(card.employee_id).toBeNull();
  });
});

/** A fake connection that answers each query by what it reads. */
function fakeClient({ row = ROW, leave = null } = {}) {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      if (/FROM app_user u LEFT JOIN employee|FROM employee e\s+LEFT JOIN LATERAL/.test(sql)) return { rows: row ? [row] : [] };
      if (/FROM working_calendar/.test(sql)) return { rows: [{ timezone: "Africa/Douala" }] };
      if (/FROM leave_request/.test(sql)) return { rows: leave ? [leave] : [] };
      if (/count\(\*\) OVER/.test(sql)) return { rows: [{ group_id: "g1", name: "Ops", total: "3" }] };
      if (/g.kind = 'DIRECT'/.test(sql)) return { rows: [{ group_id: "g-direct" }] };
      if (/md.media_id, md.width/.test(sql)) return { rows: [{ media_id: "m1", width: 4, height: 3 }] };
      if (/AS photos/.test(sql)) return { rows: [{ photos: 4, files: 1 }] };
      return { rows: [] };
    },
  };
}

describe("personCard", () => {
  const now = new Date("2026-12-10T12:00:00Z");

  it("says the person is on leave until when, and never which leave", async () => {
    const client = fakeClient({
      leave: { kind: "leave", starts_on: "2026-12-08", ends_on: "2026-12-20", leave_type: "Sick leave" },
    });
    const card = await people.personCard(client, { userId: ROW.user_id, viewerId: "v", now });
    expect(card.away).toEqual({ kind: "leave", starts_on: "2026-12-08", ends_on: "2026-12-20", current: true });
    expect(JSON.stringify(card)).not.toMatch(/sick/i);
    const leaveSql = client.calls.find((c) => /FROM leave_request/.test(c.sql));
    expect(leaveSql.sql).toMatch(/'APPROVED','TAKEN'/);
    expect(leaveSql.sql).toMatch(/salary_advance/);
    expect(leaveSql.params[1]).toBe("2026-12-10");
  });

  it("an upcoming mission is not current", async () => {
    const card = await people.personCard(
      fakeClient({ leave: { kind: "mission", starts_on: "2026-12-15", ends_on: "2026-12-18" } }),
      { userId: ROW.user_id, viewerId: "v", now },
    );
    expect(card.away).toMatchObject({ kind: "mission", current: false });
  });

  it("carries what the reader shares with the person", async () => {
    const card = await people.personCard(fakeClient(), { userId: ROW.user_id, viewerId: "v", now });
    expect(card.shared).toEqual({
      groups: [{ group_id: "g1", name: "Ops" }],
      group_count: 3,
      direct_group_id: "g-direct",
      photos: [{ media_id: "m1", width: 4, height: 3 }],
      photo_count: 4,
      file_count: 1,
    });
  });

  it("the reader's own card shares nothing with itself", async () => {
    const card = await people.personCard(fakeClient(), { userId: ROW.user_id, viewerId: ROW.user_id, now });
    expect(card.shared).toBeNull();
  });

  it("reaches the same card by HR record", async () => {
    const client = fakeClient();
    const card = await people.personCard(client, { employeeId: ROW.employee_id, viewerId: "v", now });
    expect(card.full_name).toBe("Timothee Massomba");
    expect(client.calls[0].sql).toMatch(/e\.status <> 'TERMINATED'/);
    expect(client.calls[0].params).toEqual([ROW.employee_id]);
  });

  it("reads presence from LIVE by name, so the chart's TEST connection finds it", async () => {
    const client = fakeClient();
    await people.personCard(client, { employeeId: ROW.employee_id, now });
    expect(client.calls[0].sql).toMatch(/LEFT JOIN live\.comms_user_presence/);
  });

  it("answers what the two share apart, and nothing for no login or the reader's own", async () => {
    const client = fakeClient();
    expect(await people.sharedPart(client, { viewerId: "v", userId: null })).toBeNull();
    expect(await people.sharedPart(client, { viewerId: ROW.user_id, userId: ROW.user_id })).toBeNull();
    expect(client.calls).toHaveLength(0);
    expect(await people.sharedPart(client, { viewerId: "v", userId: ROW.user_id })).toMatchObject({ direct_group_id: "g-direct" });
  });

  it("is a 404 for an unknown person or a key that is not an id", async () => {
    await expect(people.personCard(fakeClient({ row: null }), { userId: ROW.user_id, now })).rejects.toMatchObject({
      status: 404,
    });
    await expect(people.personCard(fakeClient(), { userId: "nope", now })).rejects.toMatchObject({ status: 404 });
  });
});
