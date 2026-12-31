"use strict";
/**
 * The assignee lookup (audit item 44).
 *
 * The Tasks dialog's assignee picker and the Analytics employee filter used to
 * search `/employees`, the employee master, which is MOD-02 and answered 403 to
 * Operations: the people who hand work out could not pick anybody to hand it
 * to. `GET /workspace/tasks/assignees` is the narrow read that replaces it:
 *
 *   · gated on MOD-00A `view`, the grant every workspace user holds, and on
 *     nothing from HR;
 *   · ACTIVE logins only (a task is assigned to a login, and one that cannot
 *     sign in would never see it);
 *   · the id and the display name, and nothing else of the person.
 */
const express = require("express");
const request = require("supertest");

const ME = "11111111-1111-1111-1111-111111111111";

jest.mock("../../src/middleware/auth", () => ({
  authMiddleware: (req, _res, next) => {
    req.user = { user_id: "11111111-1111-1111-1111-111111111111", role_ids: ["r1"] };
    next();
  },
}));
// The caller's grants travel in a header, checked the way rbac.js checks them.
jest.mock("../../src/middleware/rbac", () => {
  const { AppError } = jest.requireActual("../../src/utils/errors");
  const held = (req) => String(req.headers["x-grants"] || "").split(",").filter(Boolean);
  return {
    requirePermission: (mod, action) => (req, _res, next) =>
      held(req).includes(`${mod}:${action}`)
        ? next()
        : next(new AppError("PERMISSION_DENIED", `No permission for ${mod}.${action}`, 403)),
    requireAnyPermission: (specs) => (req, _res, next) =>
      specs.some(([m, a]) => held(req).includes(`${m}:${a}`))
        ? next()
        : next(new AppError("PERMISSION_DENIED", "No permission", 403)),
    readPermissions: async (req, specs) => specs.map(([m, a]) => held(req).includes(`${m}:${a}`)),
  };
});

const { router } = require("../../src/modules/dashboard/workspace/workspace.routes");
const repo = require("../../src/modules/dashboard/workspace/tasks.repo");
const service = require("../../src/modules/dashboard/workspace/tasks.service");
const { errorHandler } = require("../../src/middleware/error-handler");

/** What a real `app_user` row carries, more than the lookup may let out. */
const ROWS = [
  {
    user_id: "22222222-2222-2222-2222-222222222222",
    full_name: "Awa Ndiaye",
    email: "awa@example.test",
    status: "ACTIVE",
    password_hash: "x",
    role_ids: ["r9"],
  },
];

function app(calls) {
  const a = express();
  a.use(express.json());
  a.use((req, _res, next) => {
    const client = {
      query: async (sql, params = []) => {
        calls.push({ sql, params });
        return { rows: /FROM app_user u/.test(sql) ? ROWS : [], rowCount: 0 };
      },
    };
    req.tenantDb = (fn) => fn(client);
    req.identityDb = (fn) => fn(client);
    next();
  });
  a.use(router);
  a.use(errorHandler);
  return a;
}

afterEach(() => jest.restoreAllMocks());

describe("GET /tasks/assignees: the route", () => {
  it("is refused without MOD-00A view", async () => {
    const calls = [];
    const res = await request(app(calls)).get("/tasks/assignees").set("x-grants", "MOD-02:view");
    expect(res.status).toBe(403);
    expect(calls).toEqual([]);
  });

  it("answers with MOD-00A view alone, no HR grant", async () => {
    const calls = [];
    const res = await request(app(calls)).get("/tasks/assignees?q=awa").set("x-grants", "MOD-00A:view");
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([{ user_id: "22222222-2222-2222-2222-222222222222", full_name: "Awa Ndiaye" }]);
  });

  it("is declared before /tasks/:id, so it is not read as a task id", () => {
    const fs = require("fs");
    const path = require("path");
    const src = fs.readFileSync(
      path.join(__dirname, "../../src/modules/dashboard/workspace/workspace.routes.js"),
      "utf8",
    );
    expect(src).toMatch(/tasks\.get\("\/assignees", can\("view"\), v\.assigneeQuery, t\.listAssignees\)/);
    expect(src.indexOf('tasks.get("/assignees"')).toBeLessThan(src.indexOf('tasks.get("/:id"'));
  });

  it("refuses a filter it does not honour, like every strict query here", async () => {
    const res = await request(app([])).get("/tasks/assignees?department=ops").set("x-grants", "MOD-00A:view");
    expect(res.status).toBe(422);
  });
});

describe("repo.listAssignees: active logins, id and name only", () => {
  function client() {
    const calls = [];
    return {
      calls,
      query: async (sql, params = []) => {
        calls.push({ sql, params });
        return { rows: ROWS };
      },
    };
  }

  it("reads ACTIVE users only", async () => {
    const c = client();
    await repo.listAssignees(c, {});
    expect(c.calls[0].sql).toMatch(/FROM app_user u/);
    expect(c.calls[0].sql).toMatch(/u\.status = 'ACTIVE'/);
  });

  it("selects the id and the name and nothing else", async () => {
    const c = client();
    const out = await repo.listAssignees(c, {});
    const select = c.calls[0].sql.slice(c.calls[0].sql.indexOf("SELECT"), c.calls[0].sql.indexOf("FROM"));
    expect(select.replace(/\s+/g, " ").trim()).toBe("SELECT u.user_id, u.full_name");
    // And the row it hands back carries only those two, even if the driver
    // returned more.
    expect(out).toEqual([{ user_id: "22222222-2222-2222-2222-222222222222", full_name: "Awa Ndiaye" }]);
  });

  it("narrows by name with the typed words escaped", async () => {
    const c = client();
    await repo.listAssignees(c, { q: "100%_a", limit: 20, offset: 0 });
    expect(c.calls[0].sql).toMatch(/u\.full_name ILIKE \$3/);
    expect(c.calls[0].params).toEqual([20, 0, "%100\\%\\_a%"]);
  });
});

describe("service.listAssignees: a page, never a roster", () => {
  it("defaults to 20 and caps an asked-for limit at a page and the next name", async () => {
    const spy = jest.spyOn(repo, "listAssignees").mockResolvedValue([]);
    await service.listAssignees({}, {});
    expect(spy).toHaveBeenLastCalledWith({}, { q: null, limit: 20, offset: 0 });
    await service.listAssignees({}, { q: "  awa ", limit: 200, offset: 10 });
    expect(spy).toHaveBeenLastCalledWith({}, { q: "awa", limit: service.ASSIGNEE_LIMIT_MAX, offset: 10 });
    expect(service.ASSIGNEE_LIMIT_MAX).toBe(51);
  });

  it("is the same read the AI uses to name an assignee", async () => {
    const manifest = require("../../src/modules/dashboard/workspace/workspace.ai");
    const read = manifest.reads.find((r) => r.key === "find_assignees");
    expect(read.permission).toEqual({ module: "MOD-00A", action: "view" });
    const spy = jest.spyOn(service, "listAssignees").mockResolvedValue([]);
    await read.service({}, { q: "awa" }, { user_id: ME });
    expect(spy).toHaveBeenCalledWith({}, { q: "awa", limit: undefined, offset: undefined });
  });
});
