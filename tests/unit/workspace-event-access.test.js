/**
 * Calendar events: who may delete, who is shown what, and who is reminded
 * (My Workspace audit, items 32 to 35 and 38).
 *
 *   - D1: the organiser deletes their own event whatever their role; anyone
 *     else needs MOD-00A delete AND the manager rule the other writes use;
 *   - the detail read says what THIS reader may do (`can_manage`,
 *     `can_delete`), so the dialog offers only what the server allows;
 *   - a clash with an event the caller cannot see is "Busy", with no title,
 *     and the clash copy names the button that books anyway;
 *   - removing a guest matches the event id as well as the guest's;
 *   - a guest who declined is not reminded, and "Coming up" opens the event.
 *
 * Scripted client, no tenant: the statements are the contract.
 */
"use strict";

const service = require("../../src/modules/dashboard/workspace/tasks.service");
const repo = require("../../src/modules/dashboard/workspace/tasks.repo");
const { sweep } = require("../../src/jobs/handlers/workspace-reminder");

const ORGANISER = "u-organiser";
const GUEST = "u-guest";
const MANAGER = "u-manager";

const EVENT = {
  calendar_event_id: "e1",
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
  { calendar_participant_id: "p-org", calendar_event_id: "e1", user_id: ORGANISER, is_organiser: true, response_status: "ACCEPTED" },
  { calendar_participant_id: "p-guest", calendar_event_id: "e1", user_id: GUEST, is_organiser: false, response_status: "INVITED" },
];

function mockClient({ event = EVENT, participants = PARTICIPANTS, clashes = [] } = {}) {
  const statements = [];
  return {
    statements,
    query: async (sql, params = []) => {
      statements.push({ sql, params });
      if (/SELECT value FROM setting/.test(sql)) return { rows: [], rowCount: 0 };
      if (/e\.location IS NOT NULL/.test(sql) && /e\.start_at < \$3/.test(sql)) return { rows: clashes };
      if (/FROM calendar_event e\s+LEFT JOIN person_seen c/.test(sql)) return { rows: event ? [event] : [] };
      if (/FROM calendar_participant p\s+LEFT JOIN person_seen u/.test(sql)) return { rows: participants };
      if (/DELETE FROM calendar_participant/.test(sql)) return { rows: [], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    },
  };
}

const as = (userId, over = {}) => ({
  user: { user_id: userId }, audience: "mine", permission_scope: "scoped", scope_ids: ["s1"], ...over,
});
const softDeletes = (c) => c.statements.filter((s) => /UPDATE calendar_event\s+SET is_deleted = true/.test(s.sql));

describe("deleting an event (D1)", () => {
  it("lets the organiser delete without the MOD-00A delete grant", async () => {
    const c = mockClient();
    await expect(service.deleteEvent(c, as(ORGANISER, { can_delete_events: false }), "e1")).resolves.toEqual({ deleted: true });
    expect(softDeletes(c)).toHaveLength(1);
  });

  it("refuses an invitee, grant or not, because they cannot manage the event", async () => {
    const c = mockClient();
    await expect(service.deleteEvent(c, as(GUEST, { can_delete_events: true }), "e1"))
      .rejects.toMatchObject({ code: "EVENT_FORBIDDEN", status: 403 });
    expect(softDeletes(c)).toHaveLength(0);
  });

  it("refuses a tenant-wide manager who lacks the delete grant", async () => {
    const c = mockClient();
    await expect(
      service.deleteEvent(c, as(MANAGER, { permission_scope: "all", scope_ids: null, audience: "all", can_delete_events: false }), "e1"),
    ).rejects.toMatchObject({ code: "EVENT_FORBIDDEN" });
  });

  it("lets a tenant-wide manager with the delete grant delete", async () => {
    const c = mockClient();
    await expect(
      service.deleteEvent(c, as(MANAGER, { permission_scope: "all", scope_ids: null, audience: "all", can_edit_events: true, can_delete_events: true }), "e1"),
    ).resolves.toEqual({ deleted: true });
  });

  it("answers 404, not 403, to someone who cannot even see it", async () => {
    const c = mockClient();
    await expect(service.deleteEvent(c, as("u-stranger", { can_delete_events: true }), "e1"))
      .rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("the detail read says what this reader may do", () => {
  it("the organiser may manage and delete", async () => {
    const out = await service.getEvent(mockClient(), as(ORGANISER), "e1");
    expect(out).toMatchObject({ can_manage: true, can_delete: true });
    expect(out.participants).toHaveLength(2);
  });

  it("an invitee may do neither, and still reads the guest list", async () => {
    const out = await service.getEvent(mockClient(), as(GUEST, { can_delete_events: true }), "e1");
    expect(out).toMatchObject({ can_manage: false, can_delete: false });
    expect(out.participants.map((p) => p.user_id)).toContain(GUEST);
  });
});

/*
 * Owner decision, 08/12/2026: changing an event, inviting to it and removing
 * a guest follow the delete rule. `requirePermission` gives
 * `permission_scope: "all"` to anybody with no scope assignment, so on a
 * workspace without organigramme scopes every invitee arrived "tenant-wide"
 * and got Edit Event, Save Changes, Invite and Remove on the organiser's
 * meeting. That is the case pinned first here.
 */
describe("who may manage an event: the organiser, or delete AND tenant-wide reach", () => {
  // An invitee on a workspace with no scopes, holding the routes' `edit`.
  const unscopedGuest = (over = {}) =>
    as(GUEST, { permission_scope: "all", scope_ids: null, can_edit_events: true, can_delete_events: false, ...over });
  const updates = (c) => c.statements.filter((s) => /UPDATE calendar_event\s+SET/.test(s.sql) && !/is_deleted = true/.test(s.sql));
  const inserts = (c) => c.statements.filter((s) => /INSERT INTO calendar_participant/.test(s.sql));
  const removals = (c) => c.statements.filter((s) => /DELETE FROM calendar_participant/.test(s.sql));

  it("an unscoped invitee reads the event but may not manage or delete it", async () => {
    const out = await service.getEvent(mockClient(), unscopedGuest(), "e1");
    expect(out).toMatchObject({ can_manage: false, can_delete: false });
  });

  it("an unscoped invitee is refused a change, an invite and a guest removal", async () => {
    const c = mockClient();
    await expect(service.updateEvent(c, unscopedGuest(), "e1", { title: "Mine now" }))
      .rejects.toMatchObject({ code: "EVENT_FORBIDDEN", status: 403 });
    await expect(service.addParticipant(c, unscopedGuest(), "e1", { user_id: "u-friend" }))
      .rejects.toMatchObject({ code: "EVENT_FORBIDDEN", status: 403 });
    await expect(service.removeParticipant(c, unscopedGuest(), "e1", "p-org"))
      .rejects.toMatchObject({ code: "EVENT_FORBIDDEN", status: 403 });
    expect(updates(c)).toHaveLength(0);
    expect(inserts(c)).toHaveLength(0);
    expect(removals(c)).toHaveLength(0);
  });

  it("an invitee still answers their own invitation, and only their own", async () => {
    const base = mockClient();
    const c = {
      statements: base.statements,
      query: async (sql, params = []) => (/UPDATE calendar_participant SET response_status/.test(sql)
        ? { rows: [{ ...PARTICIPANTS[1], response_status: params[1] }], rowCount: 1 }
        : base.query(sql, params)),
    };
    await expect(service.respondParticipant(c, unscopedGuest(), "e1", "p-guest", "ACCEPTED"))
      .resolves.toMatchObject({ user_id: GUEST, response_status: "ACCEPTED" });
    await expect(service.respondParticipant(c, unscopedGuest(), "e1", "p-org", "DECLINED"))
      .rejects.toMatchObject({ code: "PARTICIPANT_FORBIDDEN" });
  });

  it("a scoped holder of delete is not tenant-wide, so does not manage", async () => {
    const out = await service.getEvent(mockClient(), as(GUEST, { can_edit_events: true, can_delete_events: true }), "e1");
    expect(out).toMatchObject({ can_manage: false, can_delete: false });
  });

  it("a tenant-wide holder of delete without edit never manages", async () => {
    const out = await service.getEvent(
      mockClient(),
      as(MANAGER, { permission_scope: "all", scope_ids: null, audience: "all", can_edit_events: false, can_delete_events: true }),
      "e1",
    );
    expect(out).toMatchObject({ can_manage: false, can_delete: false });
  });

  it("a tenant-wide holder of edit and delete manages and deletes", async () => {
    const mgr = as(MANAGER, { permission_scope: "all", scope_ids: null, audience: "all", can_edit_events: true, can_delete_events: true });
    expect(await service.getEvent(mockClient(), mgr, "e1")).toMatchObject({ can_manage: true, can_delete: true });
    const c = mockClient();
    await expect(service.removeParticipant(c, mgr, "e1", "p-guest")).resolves.toEqual({ deleted: true });
    expect(removals(c)).toHaveLength(1);
  });

  it("the organiser manages whatever their delete grant, but not without edit", async () => {
    expect(await service.getEvent(mockClient(), as(ORGANISER, { can_edit_events: true, can_delete_events: false }), "e1"))
      .toMatchObject({ can_manage: true, can_delete: true });
    // The write routes are guarded with `edit`: offering Save would offer a 403.
    expect(await service.getEvent(mockClient(), as(ORGANISER, { can_edit_events: false }), "e1"))
      .toMatchObject({ can_manage: false, can_delete: false });
  });
});

describe("clashes", () => {
  const visible = {
    calendar_event_id: "e-mine", title: "My own booking", created_by: ORGANISER, scope_id: null,
    start_at: "2026-09-15T13:00:00.000Z", end_at: "2026-09-15T13:30:00.000Z", location: "Board room",
    participant_user_ids: [],
  };
  const hidden = {
    calendar_event_id: "e-theirs", title: "Board pay review", created_by: "u-other", scope_id: "s-elsewhere",
    start_at: "2026-09-15T13:30:00.000Z", end_at: "2026-09-15T14:30:00.000Z", location: "Board room",
    participant_user_ids: ["u-someone"],
  };

  it("shows an event the caller cannot see as Busy, with its time and no title", async () => {
    const c = mockClient({ clashes: [visible, hidden] });
    const err = await service
      .createEvent(c, as(ORGANISER), { title: "Another", location: "Board room", start_at: "2026-09-15T14:00", end_at: "2026-09-15T15:00" })
      .catch((e) => e);
    expect(err.code).toBe("CLASH_DETECTED");
    const rows = err.details.clashes;
    expect(rows[0]).toMatchObject({ calendar_event_id: "e-mine", title: "My own booking", busy: false });
    expect(rows[1]).toMatchObject({ calendar_event_id: null, title: null, busy: true, start_at: hidden.start_at });
    expect(JSON.stringify(rows)).not.toContain("Board pay review");
  });

  it("names the button that books anyway, not a second Save", async () => {
    const c = mockClient({ clashes: [visible] });
    const err = await service
      .updateEvent(c, as(ORGANISER), "e1", { location: "Board room", start_at: "2026-09-15T14:00", end_at: "2026-09-15T15:00" })
      .catch((e) => e);
    expect(err.message).toMatch(/Book it anyway/);
    expect(err.message).not.toMatch(/Save again/);
  });

  it("asks the repo for who owns each clashing row", async () => {
    const c = { calls: [], query: async (sql, params) => { c.calls.push({ sql, params }); return { rows: [] }; } };
    await repo.findEventClashes(c, { location: "Board room", start_at: "a", end_at: "b" });
    expect(c.calls[0].sql).toMatch(/e\.created_by, e\.scope_id/);
    expect(c.calls[0].sql).toMatch(/participant_user_ids/);
  });
});

describe("removing a guest", () => {
  it("deletes by the guest AND the event, so another event's guest is out of reach", async () => {
    const c = mockClient();
    await service.removeParticipant(c, as(ORGANISER), "e1", "p-guest");
    const del = c.statements.find((s) => /DELETE FROM calendar_participant/.test(s.sql));
    expect(del.sql).toMatch(/calendar_participant_id = \$1 AND calendar_event_id = \$2/);
    expect(del.params).toEqual(["p-guest", "e1"]);
  });

  it("answers Participant not found when the guest belongs to another event", async () => {
    const c = mockClient();
    c.query = (orig => async (sql, params) => {
      if (/DELETE FROM calendar_participant/.test(sql)) return { rows: [], rowCount: 0 };
      return orig(sql, params);
    })(c.query);
    await expect(service.removeParticipant(c, as(ORGANISER), "e1", "p-of-another-event"))
      .rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("event reminders", () => {
  it("leaves declined guests out of the recipients", async () => {
    const c = { calls: [], query: async (sql, params) => { c.calls.push({ sql, params }); return { rows: [] }; } };
    await repo.dueEventReminders(c, "2026-09-15T12:00:00Z", 200);
    expect(c.calls[0].sql).toMatch(/response_status <> 'DECLINED'/);
  });

  it("opens the event itself from Coming up, even when it links no record", async () => {
    const c = {
      query: async (sql) => {
        if (/owner_type = 'calendar_event'/.test(sql) && /reminder_sent_at IS NULL/.test(sql)) {
          return {
            rows: [{
              workspace_reminder_id: "wr1", calendar_event_id: "e1", title: "Client fitting",
              start_at: "2026-09-15T14:00:00Z", location: null, created_by: ORGANISER,
              participant_user_ids: [], entity_type: null, entity_id: null, email: false, ordinal: 1,
            }],
          };
        }
        return { rows: [], rowCount: 0 };
      },
    };
    const sent = [];
    await sweep(c, { notify: async (_c, n) => sent.push(n), timeZone: "UTC", now: new Date("2026-09-15T12:00:00Z") });
    expect(sent).toHaveLength(1);
    expect(sent[0].title).toBe("Coming up");
    expect(sent[0].url).toBe("/workspace/calendar?event=e1");
  });
});
