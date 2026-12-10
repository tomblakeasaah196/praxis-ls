"use strict";
/**
 * The Approval Chains API (tracker WF-01..WF-09, APR-01, APR-04, APR-05).
 */
const { schemas } = require("../../src/modules/workflow/workflow.validator");

describe("a step needs only who decides it (WF-05)", () => {
  it("a line manager step needs no role and no capability", () => {
    const r = schemas.addStep.safeParse({ step_kind: "APPROVE", approver_kind: "LINE_MANAGER" });
    expect(r.success).toBe(true);
  });
  it("a role step without a role is refused, with the reason on role_id", () => {
    const r = schemas.addStep.safeParse({ step_kind: "APPROVE", approver_kind: "ROLE" });
    expect(r.success).toBe(false);
    expect(r.error.flatten().fieldErrors.role_id).toBeTruthy();
  });
  it("a role step with a role and no capability is accepted", () => {
    const r = schemas.addStep.safeParse({ step_kind: "APPROVE", role_id: "6f1e1c3a-1d2b-4c5e-9f00-112233445566" });
    expect(r.success).toBe(true);
    expect(r.data.approver_kind).toBe("ROLE");
  });
  it("an upper amount below the lower one is refused", () => {
    const r = schemas.addStep.safeParse({
      step_kind: "APPROVE", approver_kind: "LINE_MANAGER", min_amount_xaf: 500, max_amount_xaf: 100,
    });
    expect(r.success).toBe(false);
  });
  it("the whole list is validated step by step", () => {
    const r = schemas.replaceSteps.safeParse({
      steps: [
        { step_kind: "APPROVE", approver_kind: "LINE_MANAGER" },
        { step_kind: "APPROVE", approver_kind: "ROLE" },
      ],
    });
    expect(r.success).toBe(false);
  });
});

describe("a rejection always says why", () => {
  it("is refused without a reason", () => {
    expect(schemas.actApproval.safeParse({ action: "reject" }).success).toBe(false);
    expect(schemas.actApproval.safeParse({ action: "reject", note: "  " }).success).toBe(false);
    expect(schemas.aiActApproval.safeParse({
      action: "reject", approval_task_id: "6f1e1c3a-1d2b-4c5e-9f00-112233445566",
    }).success).toBe(false);
  });
  it("is accepted with one, and an approval needs none", () => {
    expect(schemas.actApproval.safeParse({ action: "reject", note: "Wrong supplier" }).success).toBe(true);
    expect(schemas.actApproval.safeParse({ action: "approve" }).success).toBe(true);
    expect(schemas.actApproval.safeParse({ action: "approve", ceo_override: true }).success).toBe(true);
  });
});

describe("the per-task permission lets the named line manager answer (WF-01)", () => {
  const { requireApprovalPermission } = require("../../src/modules/workflow/approval-permission");
  const identityCache = require("../../src/shared/cache/identity-cache");

  function req(task, user) {
    return {
      params: { id: "t1" },
      user,
      tenantDb: async (fn) => fn({ query: async () => ({ rows: task ? [task] : [] }) }),
      identityDb: async (fn) => fn({}),
    };
  }

  it("passes the person the chain named, without the module's approve grant", async () => {
    const spy = jest.spyOn(identityCache, "getGrants").mockResolvedValue([]);
    const next = jest.fn();
    await requireApprovalPermission()(
      req({ module_key: "MOD-15", assigned_user_id: "u-mgr" }, { user_id: "u-mgr", role_ids: [] }),
      {},
      next,
    );
    expect(next).toHaveBeenCalledWith();
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("still refuses someone else without the grant", async () => {
    const spy = jest.spyOn(identityCache, "getGrants").mockResolvedValue([]);
    await expect(
      requireApprovalPermission()(
        req({ module_key: "MOD-15", assigned_user_id: "u-mgr" }, { user_id: "u-other", role_ids: [] }),
        {},
        jest.fn(),
      ),
    ).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    spy.mockRestore();
  });
});

describe("HR's direct leave decision follows maker-checker (APR-04)", () => {
  jest.resetModules();
  const repo = require("../../src/modules/hr/leave_allowance/leave_allowance.repo");
  const notificationRepo = require("../../src/modules/notification/notification.repo");
  const service = require("../../src/modules/hr/leave_allowance/leave_allowance.service");

  const REQUEST = {
    leave_request_id: "lr-1", employee_id: "e-ann", status: "REQUESTED", kind: "mission", leave_type_id: null,
  };
  function client() {
    const audits = [];
    return {
      audits,
      query: async (sql, params) => {
        const s = String(sql);
        if (/INSERT INTO immutable_ledger|audit/i.test(s)) audits.push(params);
        if (/approval_task/.test(s)) return { rows: [] };
        return { rows: [] };
      },
    };
  }
  beforeEach(() => {
    jest.spyOn(repo, "findById").mockResolvedValue({ ...REQUEST });
    jest.spyOn(repo, "update").mockImplementation(async (_c, _id, patch) => ({ ...REQUEST, ...patch }));
  });
  afterEach(() => jest.restoreAllMocks());

  it("refuses the person who raised it", async () => {
    jest.spyOn(notificationRepo, "requesterFor").mockResolvedValue("u-hr");
    await expect(
      service.decide(client(), { id: "lr-1", status: "APPROVED", actor: { user_id: "u-hr", employee_id: "e-hr" } }),
    ).rejects.toMatchObject({ code: "SELF_APPROVAL" });
  });

  it("refuses the employee deciding their own leave", async () => {
    jest.spyOn(notificationRepo, "requesterFor").mockResolvedValue("u-hr");
    await expect(
      service.decide(client(), { id: "lr-1", status: "APPROVED", actor: { user_id: "u-ann", employee_id: "e-ann" } }),
    ).rejects.toMatchObject({ code: "SELF_APPROVAL", message: expect.stringMatching(/your own leave/) });
  });

  it("lets someone else decide", async () => {
    jest.spyOn(notificationRepo, "requesterFor").mockResolvedValue("u-ann");
    const row = await service.decide(client(), {
      id: "lr-1", status: "APPROVED", actor: { user_id: "u-hr", employee_id: "e-hr" },
    });
    expect(row.status).toBe("APPROVED");
  });

  it("lets the CEO decide their own, and logs it", async () => {
    jest.spyOn(notificationRepo, "requesterFor").mockResolvedValue("u-ceo");
    const emit = require("../../src/shared/events/emit");
    const audit = jest.spyOn(emit, "audit").mockResolvedValue(undefined);
    const row = await service.decide(client(), {
      id: "lr-1", status: "APPROVED", actor: { user_id: "u-ceo", employee_id: "e-ceo", is_ceo: true },
    });
    expect(row.status).toBe("APPROVED");
    expect(audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: "approval.ceo_override" }));
  });

  it("is not applied again when the chain decides (the engine already did)", async () => {
    jest.spyOn(notificationRepo, "requesterFor").mockResolvedValue("u-hr");
    const row = await service.decide(client(), {
      id: "lr-1", status: "APPROVED", viaChain: true, actor: { user_id: "u-hr" },
    });
    expect(row.status).toBe("APPROVED");
  });
});
