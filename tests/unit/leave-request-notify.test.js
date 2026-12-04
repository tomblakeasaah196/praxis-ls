"use strict";
/**
 * B-07 (meeting 03/12/2026): a leave request reaches HR the moment it is made,
 * by name and dates, including HR people the approval chain does not name, and
 * nobody twice.
 */

jest.mock("../../src/modules/notification/notification.repo");
jest.mock("../../src/modules/notification/notification.service");

const notifRepo = require("../../src/modules/notification/notification.repo");
const notifService = require("../../src/modules/notification/notification.service");
const { tellHr, describe: line, dmy } = require("../../src/modules/hr/leave_allowance/leave-request-notify");

const ROW = {
  leave_request_id: "lr-1",
  employee_id: "e-1",
  days: "3",
  starts_on: "2026-12-08",
  ends_on: "2026-12-10",
};

function db({ chain = [], name = "Ama Nkeng" } = {}) {
  return {
    query: jest.fn(async (sql) => {
      if (/FROM approval_task/.test(sql)) return { rows: chain.map((user_id) => ({ user_id })) };
      if (/FROM employee/.test(sql)) return { rows: name ? [{ full_name: name }] : [] };
      throw new Error(`unexpected query ${sql}`);
    }),
  };
}

beforeEach(() => {
  notifRepo.recipientsWithPermission.mockReset();
  notifService.notifyMany.mockReset().mockImplementation(async (_c, ids) => ids.length);
});

describe("tellHr", () => {
  it("tells everyone who can decide leave, at once, by name and dates", async () => {
    notifRepo.recipientsWithPermission.mockResolvedValue(["hr-officer", "hr-manager"]);
    const sent = await tellHr(db(), { row: ROW, typeName: "Annual leave", actor: { user_id: "ama" } });
    expect(sent).toBe(2);
    expect(notifRepo.recipientsWithPermission).toHaveBeenCalledWith(expect.anything(), "MOD-15", "approve");
    const [, ids, n] = notifService.notifyMany.mock.calls[0];
    expect(ids).toEqual(["hr-officer", "hr-manager"]);
    expect(n).toMatchObject({
      title: "New leave request",
      body: "Ama Nkeng asked for 3 days of Annual leave, 08/12/2026 to 10/12/2026.",
      entityRef: "leave_allowance:lr-1",
    });
  });

  it("does not tell the people the approval chain has just told, nor the requester", async () => {
    notifRepo.recipientsWithPermission.mockResolvedValue(["ama", "hr-officer", "hr-manager"]);
    await tellHr(db({ chain: ["hr-manager"] }), { row: ROW, typeName: "Annual leave", actor: { user_id: "ama" } });
    expect(notifService.notifyMany.mock.calls[0][1]).toEqual(["hr-officer"]);
  });

  it("sends nothing when everyone has already been told", async () => {
    notifRepo.recipientsWithPermission.mockResolvedValue(["hr-manager"]);
    expect(await tellHr(db({ chain: ["hr-manager"] }), { row: ROW, actor: {} })).toBe(0);
    expect(notifService.notifyMany).not.toHaveBeenCalled();
  });

  it("never fails the request it reports", async () => {
    notifRepo.recipientsWithPermission.mockRejectedValue(new Error("db down"));
    await expect(tellHr(db(), { row: ROW, actor: {} })).resolves.toBe(0);
  });
});

describe("the line HR reads", () => {
  it("is day-first and names a single day plainly", () => {
    expect(dmy("2026-07-03")).toBe("03/07/2026");
    expect(line({ employeeName: "Kofi", days: 1, typeName: "Sick leave", startsOn: "2026-12-08", endsOn: "2026-12-08" }))
      .toBe("Kofi asked for 1 day of Sick leave, on 08/12/2026.");
    expect(line({ employeeName: null, days: 2.5, typeName: null, startsOn: "2026-12-08", endsOn: "2026-12-10" }))
      .toBe("An employee asked for 2.5 days of leave, 08/12/2026 to 10/12/2026.");
  });

  it("contains no dash (CLAUDE.md rule six)", () => {
    const out = line({ employeeName: "Ama", days: 3, typeName: "Annual leave", startsOn: "2026-12-08", endsOn: "2026-12-10" });
    expect(out).not.toMatch(/[–—]/);
  });
});

describe("tellCancelled", () => {
  const { tellCancelled, describeCancelled } = require("../../src/modules/hr/leave_allowance/leave-request-notify");

  function cancelDb({ users = ["u-emp"], name = "Ama Nkeng" } = {}) {
    return {
      query: jest.fn(async (sql) => {
        if (/FROM employee/.test(sql)) return { rows: [{ full_name: name, user_ids: users }] };
        throw new Error(`unexpected query ${sql}`);
      }),
    };
  }
  const ARGS = { row: ROW, typeName: "Annual leave", returned: 3, balance: 9, note: "Plans changed", actor: { user_id: "hr-1" } };

  it("says what happened to the days, with the note", () => {
    expect(describeCancelled({ typeName: "Annual leave", startsOn: "2026-12-07", endsOn: "2026-12-08", returned: 2, balance: 6, note: "Plans changed" }))
      .toBe("Your Annual leave, 07/12/2026 to 08/12/2026, was cancelled. 2 days returned, balance 6 days. Note: Plans changed");
  });

  it("tells the employee and HR, and not the person who did it", async () => {
    notifRepo.recipientsWithPermission.mockResolvedValue(["hr-1", "hr-2", "u-emp"]);
    const told = await tellCancelled(cancelDb(), ARGS);
    expect(told).toBe(2);
    const calls = notifService.notifyMany.mock.calls;
    expect(calls[0][1]).toEqual(["u-emp"]);
    expect(calls[0][2].title).toBe("Your leave was cancelled");
    expect(calls[0][2].url).toBe("/workspace/my-hr?tab=leave");
    expect(calls[1][1]).toEqual(["hr-2"]);
    expect(calls[1][2].body).toContain("Plans changed");
  });

  it("never fails the cancellation", async () => {
    notifRepo.recipientsWithPermission.mockRejectedValue(new Error("down"));
    await expect(tellCancelled(cancelDb(), ARGS)).resolves.toBe(0);
  });
});
