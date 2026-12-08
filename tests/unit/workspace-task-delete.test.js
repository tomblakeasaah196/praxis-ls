/**
 * Deleting a task (D1, 08/12/2026, and audit item 30).
 *
 *   · THE CREATOR MAY DELETE IT; anyone else needs MOD-00A delete. The route
 *     is guarded with `edit` so a creator without the grant reaches the
 *     service, and the service refuses everyone else with the same 403 the
 *     route guard used to give.
 *   · A DELETED PARENT'S CHILDREN STAY, as standalone tasks: their
 *     `parent_task_id` is cleared in the same transaction as the delete.
 */
"use strict";

const repo = require("../../src/modules/dashboard/workspace/tasks.repo");
const service = require("../../src/modules/dashboard/workspace/tasks.service");

const ME = "11111111-1111-1111-1111-111111111111";
const OTHER = "22222222-2222-2222-2222-222222222222";

function mockClient() {
  const calls = [];
  return {
    calls,
    query: async (sql, params = []) => {
      calls.push({ sql, params });
      return { rows: [], rowCount: 0 };
    },
  };
}

const ctx = (over = {}) => ({
  user: { user_id: ME, display_name: "Ada" },
  permission_scope: "all",
  scope_ids: null,
  audience: "all",
  ...over,
});

const task = (over = {}) => ({
  task_id: "t1",
  title: "Chase the BL",
  status: "TO_DO",
  created_by: OTHER,
  assigned_to: ME,
  parent_task_id: null,
  is_personal: false,
  ...over,
});

function stubRead(row) {
  jest.spyOn(repo, "findTask").mockResolvedValue(row);
  for (const fn of [
    "listSubtasks", "listWatchers", "listDependencies", "listChildTasks",
    "listReminders", "listBlockages",
  ]) {
    jest.spyOn(repo, fn).mockResolvedValue([]);
  }
  jest.spyOn(repo, "activeBlockageFor").mockResolvedValue(null);
}

afterEach(() => jest.restoreAllMocks());

describe("assertCanDeleteTask: the creator, or the delete grant", () => {
  it("lets the creator through without the grant", () => {
    expect(() => service.assertCanDeleteTask(task({ created_by: ME }), ctx())).not.toThrow();
  });

  it("lets a holder of MOD-00A delete through on someone else's task", () => {
    expect(() => service.assertCanDeleteTask(task(), ctx({ can_delete: true }))).not.toThrow();
  });

  it("refuses anyone else with the route guard's 403", () => {
    let err;
    try {
      service.assertCanDeleteTask(task(), ctx({ can_delete: false }));
    } catch (e) {
      err = e;
    }
    expect(err).toBeDefined();
    expect(err.statusCode || err.status).toBe(403);
    expect(err.message).toBe("No permission for MOD-00A.delete");
  });
});

describe("deleteTask", () => {
  it("a creator without the delete grant deletes their own task", async () => {
    stubRead(task({ created_by: ME }));
    const del = jest.spyOn(repo, "softDeleteTask").mockResolvedValue(true);
    jest.spyOn(repo, "detachChildren").mockResolvedValue([]);
    const out = await service.deleteTask(mockClient(), ctx({ can_delete: false }), "t1");
    expect(del).toHaveBeenCalledWith(expect.anything(), "t1");
    expect(out.deleted).toBe(true);
  });

  it("an assignee who did not write it and lacks the grant is refused, and nothing is deleted", async () => {
    stubRead(task());
    const del = jest.spyOn(repo, "softDeleteTask").mockResolvedValue(true);
    await expect(service.deleteTask(mockClient(), ctx({ can_delete: false }), "t1")).rejects.toMatchObject({
      message: "No permission for MOD-00A.delete",
    });
    expect(del).not.toHaveBeenCalled();
  });

  it("deleting a parent makes its children standalone", async () => {
    stubRead(task({ created_by: ME }));
    jest.spyOn(repo, "softDeleteTask").mockResolvedValue(true);
    const detach = jest.spyOn(repo, "detachChildren").mockResolvedValue(["c1", "c2"]);
    const out = await service.deleteTask(mockClient(), ctx(), "t1");
    expect(detach).toHaveBeenCalledWith(expect.anything(), "t1");
    expect(out.detached_children).toBe(2);
  });

  it("deleting a child does not look for children of its own", async () => {
    stubRead(task({ created_by: ME, parent_task_id: "p1" }));
    jest.spyOn(repo, "findTask").mockImplementation(async (_c, id) =>
      id === "p1" ? task({ task_id: "p1", created_by: ME }) : task({ created_by: ME, parent_task_id: "p1" }),
    );
    jest.spyOn(repo, "softDeleteTask").mockResolvedValue(true);
    const detach = jest.spyOn(repo, "detachChildren").mockResolvedValue([]);
    await service.deleteTask(mockClient(), ctx(), "t1");
    expect(detach).not.toHaveBeenCalled();
  });
});

describe("repo.detachChildren", () => {
  it("clears parent_task_id on the live children of that parent only", async () => {
    const client = mockClient();
    await repo.detachChildren(client, "p1");
    const { sql, params } = client.calls[0];
    expect(sql).toContain("SET parent_task_id = NULL");
    expect(sql).toContain("WHERE parent_task_id = $1 AND is_deleted = false");
    expect(params).toEqual(["p1"]);
  });
});

describe("the route lets a creator reach the check", () => {
  it("DELETE /tasks/:id is guarded with edit, not delete", () => {
    const fs = require("fs");
    const path = require("path");
    const src = fs.readFileSync(
      path.join(__dirname, "../../src/modules/dashboard/workspace/workspace.routes.js"),
      "utf8",
    );
    expect(src).toMatch(/tasks\.delete\("\/:id", can\("edit"\), t\.deleteTask\)/);
  });
});
