"use strict";
/**
 * Control, Approvals opens for whoever has a decision to take (APP-52).
 *
 * A company names an accountant as the first step of its payment requests. The
 * accountant may approve a payment request (MOD-49) and has nothing to do with
 * users and roles, and the queue used to ask for exactly that (MOD-67 view): the
 * one page that lists what waits for them refused them. The rows were already
 * narrowed to what the reader can answer, so the queue now asks for a session,
 * and the menus ask `decides`. The chains and the event types still ask MOD-67.
 */
const ACCOUNTANT = { user_id: "00000000-0000-4000-8000-000000000001", role_ids: ["00000000-0000-4000-8000-0000000000aa"], is_ceo: false };
const GRANTS = { "MOD-49": { can_read: true, can_approve: true } };

jest.mock("../../src/middleware/auth", () => ({
  authMiddleware: (req, _res, next) => next(),
}));
jest.mock("../../src/shared/db/identity-schema", () => ({ identityPrefix: async () => "live." }));
const mockGrantsOf = jest.fn();
jest.mock("../../src/shared/cache/identity-cache", () => ({
  ...jest.requireActual("../../src/shared/cache/identity-cache"),
  getGrants: async (_c, { module }) => { const g = mockGrantsOf()[module]; return g ? [g] : []; },
  getApprovableModules: async () => Object.entries(mockGrantsOf()).filter(([, g]) => g.can_approve).map(([m]) => m),
  getDecisionGrants: async () => Object.entries(mockGrantsOf()).filter(([, g]) => g.can_approve).map(([m]) => `${m}:approve`),
}));

require("../../src/shared/http/async-safe");
const express = require("express");
const request = require("supertest");
const repo = require("../../src/modules/workflow/workflow.repo");

/** A database that answers the queue with one row and records what it was asked. */
function db({ yes = false } = {}) {
  const asked = [];
  return {
    asked,
    async query(sql, params) {
      asked.push({ sql, params });
      if (/AS decides/.test(sql)) return { rows: [{ decides: yes }] };
      if (/FROM approval_task at/.test(sql)) return { rows: [{ approval_task_id: "t1", entity_ref: "cash_request:1", module_key: "MOD-49", status: "PENDING" }] };
      return { rows: [] };
    },
  };
}

function app(user, client) {
  const { router } = require("../../src/modules/workflow/workflow.routes");
  const a = express();
  a.use(express.json());
  a.use((req, _res, next) => {
    req.user = user;
    req.tenantDb = (fn) => fn(client);
    req.identityDb = (fn) => fn(client);
    next();
  });
  a.use(router);
  a.use((err, _req, res, _next) => res.status(err.status || err.statusCode || 500).json({ code: err.code, message: err.message }));
  return a;
}

beforeEach(() => mockGrantsOf.mockReturnValue(GRANTS));

describe("an accountant who may approve payment requests and nothing in Security", () => {
  test("opens the queue, and it is asked for their own tasks only", async () => {
    const client = db();
    const res = await request(app(ACCOUNTANT, client)).get("/approvals?status=PENDING");
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    const { sql, params } = client.asked.find((q) => /FROM approval_task at/.test(q.sql));
    // Their roles, their modules, themselves: the narrowing is in the statement.
    expect(params).toContainEqual(ACCOUNTANT.role_ids);
    expect(params).toContainEqual(["MOD-49"]);
    expect(params).toContain(ACCOUNTANT.user_id);
    expect(sql).toMatch(/at\.assigned_user_id IS NULL OR at\.assigned_user_id = \$\d+::uuid/);
  });

  test.each(["/approval-chains", "/event-types", "/workflows", "/workflows/w1", "/workflows/w1/steps", "/workflows/w1/versions"])(
    "is still refused %s: who decides what is administration",
    async (path) => {
      const res = await request(app(ACCOUNTANT, db())).get(path);
      expect(res.status).toBe(403);
    },
  );
});

describe("who has a decision to take", () => {
  const viewer = (over = {}) => ({ isCeo: false, userId: ACCOUNTANT.user_id, roleIds: ACCOUNTANT.role_ids, moduleKeys: [], grants: [], ...over });

  test("the CEO, and whoever may approve on any register, without asking the database", async () => {
    const client = db();
    expect(await repo.decides(client, { isCeo: true })).toBe(true);
    expect(await repo.decides(client, viewer({ moduleKeys: ["MOD-49"] }))).toBe(true);
    expect(client.asked).toEqual([]);
  });

  test("anybody else is looked up: named on a task, a line manager, a role a chain names, or another grant that decides", async () => {
    const client = db({ yes: true });
    expect(await repo.decides(client, viewer({ grants: ["MOD-52:create"] }))).toBe(true);
    const { sql, params } = client.asked[0];
    expect(sql).toMatch(/assigned_user_id = \$1/);
    expect(sql).toMatch(/reports_to/);
    expect(sql).toMatch(/LINE_MANAGER/);
    expect(sql).toMatch(/decide_action/);
    expect(params).toEqual([ACCOUNTANT.user_id, ACCOUNTANT.role_ids, expect.arrayContaining(["MOD-03"]), ["MOD-52:create"]]);
  });

  test("somebody with nothing to decide has nothing", async () => {
    expect(await repo.decides(db(), viewer())).toBe(false);
  });
});

describe("the count on the home page is the count of the list", () => {
  test("both ask for the same rows", async () => {
    const viewer = { isCeo: false, userId: ACCOUNTANT.user_id, roleIds: ACCOUNTANT.role_ids, moduleKeys: ["MOD-49"], grants: ["MOD-49:approve", "MOD-52:create"] };
    const client = db();
    await repo.listApprovals(client, { status: "PENDING" }, viewer);
    const [list] = client.asked;
    const count = repo.pendingCount(viewer);
    // The same conditions, each on its own parameters.
    const conditions = ({ sql, params }) =>
      sql.slice(sql.indexOf("AND (at.assigned_user_id")).split(/ORDER BY|$/)[0].replace(/\$(\d+)/g, (_m, n) => JSON.stringify(params[n - 1])).replace(/\s+/g, " ").trim();
    expect(conditions(count)).toBe(conditions(list));
  });
});
