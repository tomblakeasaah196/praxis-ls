"use strict";
/**
 * Deleting through Praxis AI follows D1 exactly as the API does (audit item 32).
 *
 * D1 (08/12/2026): the creator of a task, or the organiser of an event, may
 * delete it; anyone else needs MOD-00A `delete`. Over HTTP the DELETE routes
 * are guarded with `edit` and the controller reads the real `delete` grant into
 * the service's ctx (`can_delete` for a task, `can_delete_events` for an
 * event). The AI manifest had no event delete and no task delete at all, and
 * its ctx carried neither grant. These tests pin the manifest to the route:
 *
 *   · both writes are declared `edit`, like their routes, with the write
 *     contract's `(c, p, actor)` wrapper and a confirmation;
 *   · the ctx they hand the service carries the caller's REAL delete grant;
 *   · the organiser and the creator may delete without the grant, anyone else
 *     is refused without it.
 */

const manifest = require("../../src/modules/dashboard/workspace/workspace.ai");
const service = require("../../src/modules/dashboard/workspace/tasks.service");
const repo = require("../../src/modules/dashboard/workspace/tasks.repo");
const identityCache = require("../../src/shared/cache/identity-cache");
const { paramCount, classifyWrites } = require("../../src/services/ai/write-contract");

const ORGANISER = "11111111-1111-1111-1111-111111111111";
const GUEST = "22222222-2222-2222-2222-222222222222";
const EVENT_ID = "33333333-3333-3333-3333-333333333333";
const TASK_ID = "44444444-4444-4444-4444-444444444444";

const EVENT = {
  calendar_event_id: EVENT_ID,
  title: "Client fitting",
  event_type: "meeting",
  location: "Board room",
  description: null,
  start_at: "2026-09-15T13:00:00.000Z",
  end_at: "2026-09-15T14:00:00.000Z",
  all_day: false,
  recurrence_rule: null,
  recurrence_series_id: null,
  created_by: ORGANISER,
  is_deleted: false,
  scope_id: null,
  entity_type: null,
  entity_id: null,
};

const PARTICIPANTS = [
  { calendar_participant_id: "p-org", calendar_event_id: EVENT_ID, user_id: ORGANISER, is_organiser: true, response_status: "ACCEPTED" },
  { calendar_participant_id: "p-guest", calendar_event_id: EVENT_ID, user_id: GUEST, is_organiser: false, response_status: "INVITED" },
];

function eventClient() {
  const statements = [];
  return {
    statements,
    query: async (sql, params = []) => {
      statements.push({ sql, params });
      if (/SELECT value FROM setting/.test(sql)) return { rows: [], rowCount: 0 };
      if (/FROM calendar_event e\s+LEFT JOIN person_seen c/.test(sql)) return { rows: [EVENT] };
      if (/FROM calendar_participant p\s+LEFT JOIN person_seen u/.test(sql)) return { rows: PARTICIPANTS };
      return { rows: [], rowCount: 1 };
    },
  };
}
const eventSoftDeletes = (c) => c.statements.filter((s) => /UPDATE calendar_event\s+SET is_deleted = true/.test(s.sql));

/** The full user the AI write adapter hands a manifest as its actor. */
const actor = (userId, over = {}) => ({ user_id: userId, role_ids: ["r-ops"], is_ceo: false, full_name: "Ada", ...over });

/** The caller's MOD-00A grant rows, as `identityCache.getGrants` returns them. */
function grants({ del }) {
  return jest.spyOn(identityCache, "getGrants").mockResolvedValue([
    { can_read: true, can_create: true, can_update: true, can_delete: del, can_approve: false },
  ]);
}

const write = (key) => manifest.writes.find((w) => w.key === key);
const read = (key) => manifest.reads.find((r) => r.key === key);

afterEach(() => jest.restoreAllMocks());

describe("the declarations match the routes", () => {
  it.each(["delete_task", "delete_calendar_event"])("%s is `edit`, confirmed, and follows the write contract", (key) => {
    const w = write(key);
    expect(w).toBeDefined();
    // `edit`, the routes' own guard: `delete` here would refuse the creator or
    // organiser the assistant path while the screen lets them.
    expect(w.permission).toEqual({ module: "MOD-00A", action: "edit" });
    expect(w.confirm).toBe(true);
    expect(paramCount(w.service)).toBeGreaterThanOrEqual(3);
    expect(classifyWrites([{ manifest }]).nonConforming).not.toContain(key);
  });

  it("names the record by its id, and refuses a payload without one", () => {
    expect(write("delete_task").schema.safeParse({ task_id: TASK_ID }).success).toBe(true);
    expect(write("delete_task").schema.safeParse({}).success).toBe(false);
    expect(write("delete_calendar_event").schema.safeParse({ event_id: EVENT_ID }).success).toBe(true);
    expect(write("delete_calendar_event").schema.safeParse({ event_id: "Client fitting" }).success).toBe(false);
  });
});

describe("the ctx carries the caller's real delete grant", () => {
  it("reads MOD-00A for the caller's roles, on the connection it was given", async () => {
    const spy = grants({ del: true });
    const del = jest.spyOn(service, "deleteEvent").mockResolvedValue({ deleted: true });
    const c = eventClient();
    await write("delete_calendar_event").service(c, { event_id: EVENT_ID }, actor(GUEST));
    expect(spy).toHaveBeenCalledWith(c, { role_ids: ["r-ops"], module: "MOD-00A" });
    expect(del.mock.calls[0][1]).toMatchObject({ can_delete: true, can_delete_events: true, audience: "mine" });
    expect(del.mock.calls[0][1].user).toMatchObject({ user_id: GUEST });
  });

  it("says no when the roles hold no delete", async () => {
    grants({ del: false });
    const del = jest.spyOn(service, "deleteTask").mockResolvedValue({ deleted: true });
    await write("delete_task").service(eventClient(), { task_id: TASK_ID }, actor(GUEST));
    expect(del.mock.calls[0][1]).toMatchObject({ can_delete: false, can_delete_events: false });
  });

  it("gives the CEO every grant without a lookup, as rbac.js does", async () => {
    const spy = grants({ del: false });
    const del = jest.spyOn(service, "deleteTask").mockResolvedValue({ deleted: true });
    await write("delete_task").service(eventClient(), { task_id: TASK_ID }, actor(GUEST, { is_ceo: true }));
    expect(spy).not.toHaveBeenCalled();
    expect(del.mock.calls[0][1]).toMatchObject({ can_delete: true });
  });

  it("lets a failed grant read fail, rather than read as a refusal", async () => {
    jest.spyOn(identityCache, "getGrants").mockRejectedValue(new Error("connection reset"));
    const del = jest.spyOn(service, "deleteTask");
    await expect(write("delete_task").service(eventClient(), { task_id: TASK_ID }, actor(GUEST)))
      .rejects.toThrow("connection reset");
    expect(del).not.toHaveBeenCalled();
  });

  it("the event read says can_delete from the same grant the screen's does", async () => {
    grants({ del: false });
    const asOrganiser = await read("get_my_event").service(eventClient(), { event_id: EVENT_ID }, { user_id: ORGANISER, role_ids: ["r-ops"] });
    expect(asOrganiser.can_delete).toBe(true);
    const asGuest = await read("get_my_event").service(eventClient(), { event_id: EVENT_ID }, { user_id: GUEST, role_ids: ["r-ops"] });
    expect(asGuest.can_delete).toBe(false);
  });
});

describe("delete_calendar_event: D1 through the assistant", () => {
  it("lets the organiser delete without the delete grant", async () => {
    grants({ del: false });
    const c = eventClient();
    const out = await write("delete_calendar_event").service(c, { event_id: EVENT_ID }, actor(ORGANISER));
    expect(out).toEqual({ entity_ref: `calendar_event:${EVENT_ID}`, data: { deleted: true } });
    expect(eventSoftDeletes(c)).toHaveLength(1);
  });

  it("refuses a guest who is not the organiser and lacks the grant, and deletes nothing", async () => {
    grants({ del: false });
    const c = eventClient();
    await expect(write("delete_calendar_event").service(c, { event_id: EVENT_ID }, actor(GUEST)))
      .rejects.toMatchObject({ code: "EVENT_FORBIDDEN", status: 403 });
    expect(eventSoftDeletes(c)).toHaveLength(0);
  });

  it("still refuses that guest WITH the grant: the assistant never has a manager's reach", async () => {
    grants({ del: true });
    const c = eventClient();
    await expect(write("delete_calendar_event").service(c, { event_id: EVENT_ID }, actor(GUEST)))
      .rejects.toMatchObject({ code: "EVENT_FORBIDDEN" });
    expect(eventSoftDeletes(c)).toHaveLength(0);
  });
});

/*
 * Owner decision, 08/12/2026: changing an event follows the delete rule. The
 * manifest's event ctx carries `can_edit_events` as well, so the event read
 * says `can_manage` exactly as the screen's does.
 */
describe("update_calendar_event: only the organiser, through the assistant", () => {
  const eventUpdates = (c) => c.statements.filter((s) => /UPDATE calendar_event\s+SET/.test(s.sql) && !/is_deleted = true/.test(s.sql));
  function grantsBoth() {
    return jest.spyOn(identityCache, "getGrants").mockResolvedValue([
      { can_read: true, can_create: true, can_update: true, can_delete: true, can_approve: false },
    ]);
  }

  it("refuses an invitee holding edit and delete, and changes nothing", async () => {
    grantsBoth();
    const c = eventClient();
    await expect(write("update_calendar_event").service(c, { event_id: EVENT_ID, title: "Mine now" }, actor(GUEST)))
      .rejects.toMatchObject({ code: "EVENT_FORBIDDEN", status: 403 });
    expect(eventUpdates(c)).toHaveLength(0);
  });

  it("the event read tells an invitee they may not manage it, and the organiser that they may", async () => {
    grantsBoth();
    const asGuest = await read("get_my_event").service(eventClient(), { event_id: EVENT_ID }, actor(GUEST));
    expect(asGuest).toMatchObject({ can_manage: false, can_delete: false });
    const asOrganiser = await read("get_my_event").service(eventClient(), { event_id: EVENT_ID }, actor(ORGANISER));
    expect(asOrganiser).toMatchObject({ can_manage: true, can_delete: true });
  });

  it("carries the caller's real edit grant into the ctx", async () => {
    jest.spyOn(identityCache, "getGrants").mockResolvedValue([{ can_read: true, can_update: false, can_delete: true }]);
    const upd = jest.spyOn(service, "updateEvent").mockResolvedValue({});
    await write("update_calendar_event").service(eventClient(), { event_id: EVENT_ID, title: "x" }, actor(ORGANISER));
    expect(upd.mock.calls[0][1]).toMatchObject({ can_edit_events: false, can_delete_events: true });
  });
});

describe("delete_task: D1 through the assistant", () => {
  const task = (over = {}) => ({
    task_id: TASK_ID,
    title: "Chase the BL",
    status: "TO_DO",
    created_by: ORGANISER,
    assigned_to: GUEST,
    parent_task_id: null,
    is_personal: false,
    ...over,
  });

  function stubTask(row) {
    jest.spyOn(repo, "findTask").mockResolvedValue(row);
    for (const fn of ["listSubtasks", "listWatchers", "listDependencies", "listChildTasks", "listReminders", "listBlockages"]) {
      jest.spyOn(repo, fn).mockResolvedValue([]);
    }
    jest.spyOn(repo, "activeBlockageFor").mockResolvedValue(null);
    jest.spyOn(repo, "detachChildren").mockResolvedValue([]);
    return jest.spyOn(repo, "softDeleteTask").mockResolvedValue(true);
  }

  it("lets the creator delete without the delete grant", async () => {
    grants({ del: false });
    const soft = stubTask(task());
    const out = await write("delete_task").service(eventClient(), { task_id: TASK_ID }, actor(ORGANISER));
    expect(soft).toHaveBeenCalledWith(expect.anything(), TASK_ID);
    expect(out.entity_ref).toBe(`task:${TASK_ID}`);
  });

  it("refuses the assignee who did not write it and lacks the grant", async () => {
    grants({ del: false });
    const soft = stubTask(task());
    await expect(write("delete_task").service(eventClient(), { task_id: TASK_ID }, actor(GUEST)))
      .rejects.toMatchObject({ message: "No permission for MOD-00A.delete" });
    expect(soft).not.toHaveBeenCalled();
  });

  it("lets that assignee delete once they hold the grant", async () => {
    grants({ del: true });
    const soft = stubTask(task());
    await write("delete_task").service(eventClient(), { task_id: TASK_ID }, actor(GUEST));
    expect(soft).toHaveBeenCalled();
  });
});
