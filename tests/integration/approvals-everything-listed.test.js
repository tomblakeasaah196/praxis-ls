"use strict";

/**
 * "Every approval must appear on the approval list. EVERY." (owner, 10/12/2026),
 * against a real schema.
 *
 *   - a decision a module takes on its own screen (decisions.open) is on the
 *     Approvals list AND under Awaiting Me, for exactly the holders of the
 *     grant that decides it, and for the one person it was given to by name;
 *   - its row says it is decided on the record, and the queue's Approve
 *     refuses it (DECIDE_ON_RECORD) rather than skipping the module's rules;
 *   - it never blocks the module's own route (the pending guard is for chains);
 *   - settle() takes it off both lists, and only it: a chain's task is the
 *     executor's;
 *   - neither list stops at fifty;
 *   - the 24-hour reminder and the 48-hour escalation each fire once.
 *
 * Everything runs in one transaction that is rolled back.
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant (search_path =
 * the tenant schema); self-skips otherwise, like every suite in this directory.
 */

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

d("Every approval is on the list", () => {
  let pool;
  let c;
  const decisions = require("../../src/services/workflow/decisions");
  const executor = require("../../src/services/workflow/executor");
  const { assertNoPendingChain } = require("../../src/services/workflow/pending-guard");
  const workflowRepo = require("../../src/modules/workflow/workflow.repo");
  const workspaceRepo = require("../../src/modules/dashboard/workspace/workspace.repo");
  const reminders = require("../../src/services/workflow/approval-reminders");
  const stamp = String(Date.now()).padStart(12, "0").slice(-12);
  const ref = (kind, n) => `${kind}:00000000-0000-4000-8000-${String(Number(stamp) + n).padStart(12, "0").slice(-12)}`;
  let someone; // a real, active user

  const pending = (viewer) => workflowRepo.listApprovals(c, { status: "PENDING" }, viewer);
  const awaiting = (viewer) => workspaceRepo.approvals(c, viewer);
  const has = (rows, entityRef) => rows.some((r) => r.entity_ref === entityRef);
  const stranger = "00000000-0000-4000-8000-00000000beef";

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    c = await pool.connect();
    await c.query("BEGIN");
    const { rows } = await c.query("SELECT user_id FROM app_user WHERE status = 'ACTIVE' ORDER BY created_at LIMIT 1");
    someone = rows[0] ? rows[0].user_id : null;
  });

  afterAll(async () => {
    if (c) {
      await c.query("ROLLBACK");
      c.release();
    }
    if (pool) await pool.end();
  });

  test("a module's own decision is listed for the holders of its grant, on both lists", async () => {
    const proof = ref("payment_proof", 1);
    const task = await decisions.open(c, {
      entityRef: proof, moduleKey: "MOD-52", action: "create", label: "Client payment proof",
      notify: false, url: "/billing/invoices?view=ageing",
    });
    expect(task.workflow_id).toBeNull();
    expect(task.decide_action).toBe("create");

    const holder = { userId: stranger, roleIds: [], moduleKeys: [], grants: ["MOD-52:create"] };
    const listed = (await pending(holder)).find((r) => r.entity_ref === proof);
    expect(listed).toMatchObject({ decided_on_record: true, workflow_name: "Client payment proof", open_url: "/billing/invoices?view=ageing" });
    expect(has(await awaiting(holder), proof)).toBe(true);

    // Approve on MOD-52 is not the grant that decides a proof.
    const approver = { userId: stranger, roleIds: [], moduleKeys: ["MOD-52"], grants: [] };
    expect(has(await pending(approver), proof)).toBe(false);
    expect(has(await awaiting(approver), proof)).toBe(false);
    // The CEO sees everything.
    expect(has(await pending({ isCeo: true }), proof)).toBe(true);
    expect(has(await awaiting({ isCeo: true }), proof)).toBe(true);
  });

  test("one given to a person by name is theirs on both lists, whatever their grants", async () => {
    if (!someone) return;
    const punch = ref("attendance", 2);
    await decisions.open(c, {
      entityRef: punch, moduleKey: "MOD-14", action: "edit", label: "Held punch",
      assignedUserId: someone, notify: false, url: "/hr/attendance",
    });
    const them = { userId: someone, roleIds: [], moduleKeys: [], grants: [] };
    expect(has(await pending(them), punch)).toBe(true);
    expect(has(await awaiting(them), punch)).toBe(true);
    const other = { userId: stranger, roleIds: [], moduleKeys: ["MOD-14"], grants: ["MOD-14:edit"] };
    expect(has(await pending(other), punch)).toBe(false);
    expect(has(await awaiting(other), punch)).toBe(false);
  });

  test("opening twice keeps one task; the queue refuses to decide it; the module's route is not blocked", async () => {
    const sim = ref("margin_simulation", 3);
    const a = await decisions.open(c, { entityRef: sim, moduleKey: "MOD-40", label: "Margin simulation", notify: false });
    const b = await decisions.open(c, { entityRef: sim, moduleKey: "MOD-40", label: "Margin simulation", notify: false });
    expect(b.approval_task_id).toBe(a.approval_task_id);

    await expect(executor.act(c, { approvalTaskId: a.approval_task_id, action: "approve", actor: {} }))
      .rejects.toMatchObject({ code: "DECIDE_ON_RECORD" });
    await expect(assertNoPendingChain(c, sim)).resolves.not.toThrow();
  });

  test("settle takes it off both lists, once", async () => {
    const sim = ref("margin_simulation", 3);
    const holder = { userId: stranger, roleIds: [], moduleKeys: ["MOD-40"], grants: [] };
    expect(has(await pending(holder), sim)).toBe(true);
    expect(await decisions.settle(c, sim, { approved: true, actor: {}, notifyRequester: false })).toBe(1);
    expect(await decisions.settle(c, sim, { approved: true, actor: {}, notifyRequester: false })).toBe(0);
    expect(has(await pending(holder), sim)).toBe(false);
    expect(has(await awaiting(holder), sim)).toBe(false);
  });

  test("settle never closes a chain's task", async () => {
    const pr = ref("purchase_request", 4);
    await c.query(
      "INSERT INTO approval_task (entity_ref, module_key, status, workflow_id) " +
        "SELECT $1, 'MOD-30', 'PENDING', workflow_id FROM workflow LIMIT 1",
      [pr],
    );
    const { rows } = await c.query("SELECT count(*)::int AS n FROM approval_task WHERE entity_ref = $1 AND status = 'PENDING'", [pr]);
    if (!rows[0].n) return; // no chain defined on this copy
    expect(await decisions.settle(c, pr, { approved: true, actor: {}, notifyRequester: false })).toBe(0);
  });

  test("APP-52: an accountant who may approve payment requests alone opens the queue and sees only their own tasks", async () => {
    const identityCache = require("../../src/shared/cache/identity-cache");
    const role = async (code) =>
      (await c.query("INSERT INTO role (code, name) VALUES ($1, $2) RETURNING role_id", [`${code}_${stamp}`, code])).rows[0].role_id;
    const accountant = await role("ACCT");
    const other = await role("OTHER");
    const reader = await role("READER");
    await c.query("INSERT INTO permission (role_id, module_key, can_read, can_approve) VALUES ($1, 'MOD-49', true, true), ($2, 'MOD-49', true, false)", [accountant, reader]);
    const as = async (roleId, userId = stranger) => ({
      userId, roleIds: [roleId],
      moduleKeys: await identityCache.getApprovableModules(c, [roleId]),
      grants: await identityCache.getDecisionGrants(c, [roleId]),
    });
    const waits = (entityRef, moduleKey, roleId) =>
      c.query("INSERT INTO approval_task (entity_ref, module_key, status, assigned_role_id) VALUES ($1, $2, 'PENDING', $3)", [entityRef, moduleKey, roleId]);
    await waits(ref("cash_request", 201), "MOD-49", accountant);
    await waits(ref("cash_request", 202), "MOD-49", other);
    await waits(ref("payroll_run", 203), "MOD-17", null);

    const them = await as(accountant);
    expect(await workflowRepo.decides(c, them)).toBe(true);
    const mine = (await pending(them)).map((r) => r.entity_ref);
    expect(mine).toContain(ref("cash_request", 201));
    expect(mine).not.toContain(ref("cash_request", 202));
    expect(mine).not.toContain(ref("payroll_run", 203));
    // The figure on the home page is the number of rows it opens.
    const { sql, params } = workflowRepo.pendingCount(them);
    expect((await c.query(sql, params)).rows[0].awaiting).toBe(mine.length);

    // Reading payment requests is not deciding them.
    expect(await workflowRepo.decides(c, await as(reader))).toBe(false);
    // ...until one is given to them by name, and it stays so once it is answered.
    if (!someone) return;
    await c.query("INSERT INTO approval_task (entity_ref, module_key, status, assigned_user_id) VALUES ($1, 'MOD-49', 'APPROVED', $2)", [ref("cash_request", 204), someone]);
    expect(await workflowRepo.decides(c, await as(reader, someone))).toBe(true);
  });

  test("the lists do not stop at fifty", async () => {
    for (let i = 0; i < 60; i += 1) {
      await decisions.open(c, { entityRef: ref("cash_count", 100 + i), moduleKey: "MOD-59", label: "Cash count", notify: false });
    }
    const holder = { userId: stranger, roleIds: [], moduleKeys: ["MOD-59"], grants: [] };
    const mine = (rows) => rows.filter((r) => r.entity_ref.startsWith("cash_count:00000000-0000-4000-8000-")).length;
    expect(mine(await pending(holder))).toBeGreaterThanOrEqual(60);
    expect(mine(await awaiting(holder))).toBeGreaterThanOrEqual(60);
  });

  test("the 24-hour reminder and the 48-hour escalation each fire once", async () => {
    const proof = ref("payment_proof", 1);
    // Only this test's approval is due: everything else is marked done.
    await c.query("UPDATE approval_task SET reminded_at = now(), escalated_at = now() WHERE status = 'PENDING' AND entity_ref <> $1", [proof]);
    await c.query("UPDATE approval_task SET created_at = now() - interval '49 hours' WHERE entity_ref = $1", [proof]);

    const first = await reminders.sweep(c);
    expect(first).toMatchObject({ reminded: 1, escalated: 1 });
    const second = await reminders.sweep(c);
    expect(second).toMatchObject({ reminded: 0, escalated: 0, notified: 0 });
    const { rows } = await c.query("SELECT reminded_at IS NOT NULL AS r, escalated_at IS NOT NULL AS e FROM approval_task WHERE entity_ref = $1", [proof]);
    expect(rows[0]).toEqual({ r: true, e: true });
  });
});
