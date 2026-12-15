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

/**
 * Owner decision D4 (15/12/2026): whoever may edit chains keeps editing them;
 * the screen is told who can actually decide, and a saved step nobody but the
 * CEO could answer is written into the Audit Log line as a warning.
 */
describe("who can decide a chain's steps (D4)", () => {
  const repo = require("../../src/modules/workflow/workflow.repo");
  const service = require("../../src/modules/workflow/workflow.service");

  beforeEach(() => {
    jest.spyOn(repo, "approvingRoles").mockResolvedValue({
      ceo: ["r-ceo"],
      byModule: new Map([["MOD-17", ["r-pay"]]]),
    });
    jest.spyOn(repo, "capabilitiesHeld").mockResolvedValue(["VALIDATOR"]);
  });
  afterEach(() => jest.restoreAllMocks());

  it("lists the CEO and the roles with approve for each chain, and every role where the step's role decides", async () => {
    jest.spyOn(repo, "approvalChains").mockResolvedValue([
      { event_type_key: "payroll.submitted", module_key: "MOD-17", steps: [] },
      { event_type_key: "client.change_requested", module_key: "MOD-03", steps: [] },
      { event_type_key: "po.issued", module_key: "MOD-60", steps: [] },
    ]);
    const out = await service.approvalChains({});
    expect(out[0].decider_role_ids.sort()).toEqual(["r-ceo", "r-pay"]);
    expect(out[1].decider_role_ids).toBeNull();
    expect(out[2].decider_role_ids).toEqual(["r-ceo"]);
    expect(out[0].capabilities_held).toEqual(["VALIDATOR"]);
  });

  it("names the steps only the CEO could answer, and leaves line manager steps alone", async () => {
    jest.spyOn(repo, "moduleOfWorkflow").mockResolvedValue("MOD-17");
    const warnings = await service.undecidableSteps({}, "w1", [
      { step_seq: 1, approver_kind: "LINE_MANAGER", role_id: null },
      { step_seq: 2, approver_kind: "ROLE", role_id: "r-fin" },
      { step_seq: 3, approver_kind: "ROLE", role_id: "r-pay" },
      { step_seq: 4, approver_kind: "ROLE", role_id: "r-ceo", capability_code: "APPROVER" },
    ]);
    expect(warnings).toEqual([
      { step_seq: 2, role_id: "r-fin", reason: "role has no approve on MOD-17" },
      { step_seq: 4, capability_code: "APPROVER", reason: "nobody holds APPROVER" },
    ]);
  });

  it("a master-data chain's role always decides, so its steps carry no warning", async () => {
    jest.spyOn(repo, "moduleOfWorkflow").mockResolvedValue("MOD-03");
    const warnings = await service.undecidableSteps({}, "w1", [
      { step_seq: 1, approver_kind: "ROLE", role_id: "r-fin" },
    ]);
    expect(warnings).toEqual([]);
  });
});

/**
 * Control chapter A-11 (15/12/2026): in TEST the step warning read TEST's own
 * roles and grants, whose ids differ from LIVE's, so every step warned, the
 * CEO's included. Identity is always LIVE, so both reads name `live.`.
 */
describe("who can decide is read from LIVE, in TEST too (A-11)", () => {
  const realRepo = jest.requireActual("../../src/modules/workflow/workflow.repo");
  it("reads roles, grants and authorities from the live schema", async () => {
    const sql = [];
    const client = { query: jest.fn(async (q) => { sql.push(q); return { rows: [] }; }) };
    await realRepo.approvingRoles(client);
    await realRepo.capabilitiesHeld(client);
    const all = sql.join("\n");
    expect(all).toMatch(/FROM live\.permission p JOIN live\.role r/);
    expect(all).toMatch(/FROM live\.role WHERE code = 'CEO'/);
    expect(all).toMatch(/FROM live\.user_capability/);
    expect(all).not.toMatch(/FROM (permission|role|user_capability)\b/);
  });
});
