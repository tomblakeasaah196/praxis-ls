"use strict";
/**
 * Control audit A-02 (15/12/2026): an approval must not be recorded while the
 * thing approved fails. A handler that opens no raw transaction of its own is
 * registered atomic, so the decision and the change commit together.
 */
jest.mock("../../src/config/redis", () => ({ getClient: () => ({ call: jest.fn() }) }));

const onApproved = require("../../src/services/workflow/on-approved");

describe("handlers that commit with the approval (A-02)", () => {
  beforeAll(() => {
    require("../../src/modules/hr/leave_allowance/leave_allowance.service");
    require("../../src/modules/hr/payroll/payroll.service");
    require("../../src/modules/master/_shared/change-request.service");
  });

  it.each(["leave_allowance", "payroll_run", "party_change"])("%s is decided and applied in one transaction", (prefix) => {
    expect(onApproved.isAtomic(`${prefix}:00000000-0000-0000-0000-000000000001`)).toBe(true);
  });

  it("a leave refused on approval leaves the decision undone", async () => {
    const workflow = require("../../src/modules/workflow/workflow.service");
    const executor = require("../../src/services/workflow/executor");
    const leave = require("../../src/modules/hr/leave_allowance/leave_allowance.service");
    const { AppError } = require("../../src/utils/errors");
    const sql = [];
    const client = {
      query: jest.fn(async (q) => {
        // A pooled connection outside a transaction refuses a savepoint (25P01).
        if (/^SAVEPOINT praxis_tx_probe/.test(q) && !sql.includes("BEGIN")) throw new Error("25P01");
        sql.push(String(q).trim().split(/\s+/)[0].toUpperCase());
        if (/SELECT entity_ref FROM approval_task/.test(q)) return { rows: [{ entity_ref: "leave_allowance:l1" }] };
        return { rows: [] };
      }),
    };
    jest.spyOn(executor, "act").mockResolvedValue({ completed: true, approved: true, entityRef: "leave_allowance:l1" });
    jest.spyOn(leave, "decide").mockRejectedValue(new AppError("LEAVE_BALANCE", "Not enough days left", 422));
    await expect(workflow.actApproval(client, { approvalTaskId: "t1", action: "approve", actor: { user_id: "u1" } }))
      .rejects.toThrow("Not enough days left");
    expect(sql).toContain("BEGIN");
    expect(sql).toContain("ROLLBACK");
    expect(sql).not.toContain("COMMIT");
  });
});
