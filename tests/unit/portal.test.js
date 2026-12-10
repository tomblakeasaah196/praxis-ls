"use strict";

// The grant rules without a database: the repo and the event writers are stubs.
jest.mock("../../src/modules/portal/portal.repo", () => ({
  insertAccess: jest.fn(async (_c, row) => ({ portal_access_id: "pa-1", ...row })),
  portalSetting: jest.fn(async () => null),
  countClientGrants: jest.fn(async () => 0),
}));
jest.mock("../../src/shared/events/emit", () => ({
  ...jest.requireActual("../../src/shared/events/emit"),
  emitEvent: jest.fn(async () => {}),
  audit: jest.fn(async () => {}),
}));

const repo = require("../../src/modules/portal/portal.repo");
const portal = require("../../src/modules/portal/portal.service");
const { isGrantUsable } = require("../../src/modules/portal/portal.rules");

describe("Portal access grant usability", () => {
  const now = Date.parse("2026-07-11");
  test("active + no expiry → usable", () => {
    expect(isGrantUsable({ is_active: true, expires_at: null }, now)).toBe(
      true,
    );
  });
  test("active + future expiry → usable; past expiry → not", () => {
    expect(
      isGrantUsable({ is_active: true, expires_at: "2026-12-31" }, now),
    ).toBe(true);
    expect(
      isGrantUsable({ is_active: true, expires_at: "2026-01-01" }, now),
    ).toBe(false);
  });
  test("inactive or missing → not usable", () => {
    expect(isGrantUsable({ is_active: false, expires_at: null }, now)).toBe(
      false,
    );
    expect(isGrantUsable(null, now)).toBe(false);
  });
});

describe("two portals: Client and Auditor (SET-19)", () => {
  beforeEach(() => repo.insertAccess.mockClear());
  const future = () => new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10);

  test("the Investor portal is gone", async () => {
    expect(portal.PORTALS).toEqual(["CLIENT", "AUDITOR"]);
    await expect(
      portal.grantAccess({}, { portal: "INVESTOR", subjectEmail: "i@example.com", expiresAt: future() }),
    ).rejects.toMatchObject({ code: "BAD_PORTAL" });
    expect(repo.insertAccess).not.toHaveBeenCalled();
  });

  test("an auditor's access always ends: no end date is refused", async () => {
    await expect(
      portal.grantAccess({}, { portal: "AUDITOR", subjectEmail: "a@example.com" }),
    ).rejects.toMatchObject({ code: "END_DATE_REQUIRED", status: 422 });
    expect(repo.insertAccess).not.toHaveBeenCalled();
  });

  test("an end date already passed is refused", async () => {
    await expect(
      portal.grantAccess({}, { portal: "AUDITOR", subjectEmail: "a@example.com", expiresAt: "2020-01-01" }),
    ).rejects.toMatchObject({ code: "END_DATE_PAST" });
  });

  test("a future end date grants it, never scoped to a client", async () => {
    const row = await portal.grantAccess({}, {
      portal: "AUDITOR", subjectEmail: "Auditor@Example.com", expiresAt: future(), clientId: "cl-1",
    });
    expect(row.portal).toBe("AUDITOR");
    expect(row.subject_email).toBe("auditor@example.com");
    expect(row.client_id).toBeNull();
    expect(row.expires_at).toBe(future());
  });
});
