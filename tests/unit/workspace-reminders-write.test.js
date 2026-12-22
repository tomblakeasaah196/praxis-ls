/**
 * writeReminders — the several-reminders write path (13890).
 *
 * What must hold, tested against a scripted client rather than a tenant:
 *
 *   - the old set is SOFT-DELETED before the new rows land (a replaced slot
 *     does not stack a duplicate alarm);
 *   - one INSERT per row, ordinals 1..n, absolute rows with
 *     reminder_minutes NULL; an "every occurrence" row is written twice, the
 *     template and this occurrence's own;
 *   - a relative row is then given its ring time from its owner's date,
 *     because the sweep reads only remind_at;
 *   - the 3-row cap is enforced before any statement reaches the client;
 *   - an empty list is the explicit "clear them all";
 *   - the parent's legacy columns are re-projected so an older reader sees
 *     the same promise the first row makes.
 *
 * The transaction probe lands on our recorder harmlessly (it is how
 * atomically() learns the connection is already open).
 */
"use strict";

const service = require("../../src/modules/dashboard/workspace/tasks.service");
const repo = require("../../src/modules/dashboard/workspace/tasks.repo");

function mockClient() {
  const statements = [];
  return {
    statements,
    query: async (sql, params = []) => {
      statements.push({ sql, params });
      // The sync-projection SELECT answers the one row it would compute:
      // the first reminder's values. The UPDATE it feeds is then asserted on.
      if (/SELECT\s+\(SELECT reminder_minutes/.test(sql)) {
        return { rows: [{ reminder_minutes: 60, remind_at: "2026-09-15T16:00:00.000Z" }] };
      }
      if (/INSERT INTO workspace_reminder/.test(sql)) {
        return { rows: [{ workspace_reminder_id: `wr-${statements.length}` }] };
      }
      return { rows: [], rowCount: 1 };
    },
  };
}

const inserts = (c) => c.statements.filter((s) => /INSERT INTO workspace_reminder/.test(s.sql));
const clearers = (c) =>
  c.statements.filter((s) => /UPDATE workspace_reminder\s+SET is_deleted = true/.test(s.sql));
const syncs = (c) =>
  c.statements.filter((s) => /SET reminder_minutes = \$2, remind_at = \$3/.test(s.sql));

describe("writeReminders — replacing, not stacking", () => {
  it("soft-deletes the previous set before writing the new one", async () => {
    const c = mockClient();
    await service.writeReminders(c, {
      ownerType: "task",
      ownerId: "t1",
      input: { reminders: [{ reminder_minutes: 60 }] },
      anchor: "2026-09-15T17:00:00Z",
      timeZone: "UTC",
      actor: { user_id: "u1" },
    });
    expect(clearers(c)).toHaveLength(1);
    expect(inserts(c)).toHaveLength(1);
    // The soft-delete ran FIRST in statement order — a stacked duplicate is
    // what the reordering was there to prevent, so order is the assertion.
    const firstWrite = c.statements.findIndex((s) => /workspace_reminder/.test(s.sql));
    expect(/UPDATE workspace_reminder/.test(c.statements[firstWrite].sql)).toBe(true);
    expect(clearers(c)[0].params).toEqual(["task", "t1"]);
  });

  it("writes an every-occurrence reminder as a template and this occurrence's own row, and an absolute one once", async () => {
    const c = mockClient();
    await service.writeReminders(c, {
      ownerType: "calendar_event",
      ownerId: "e1",
      input: {
        reminders: [
          { reminder_minutes: 60, email: true, scope: "series" },
          { remind_at: "2026-09-15T09:00:00Z" },
        ],
      },
      anchor: "2026-09-15T14:00:00Z",
      timeZone: "UTC",
      actor: { user_id: "u1" },
    });
    expect(inserts(c)).toHaveLength(3);
    const [first, own, second] = inserts(c);
    // owner_type, owner_id, reminder_minutes, remind_at, ordinal, label, email, scope, created_by, updated_by
    expect(first.params[0]).toBe("calendar_event");
    expect(first.params[1]).toBe("e1");
    expect(first.params[2]).toBe(60);
    expect(first.params[3]).toBeNull();
    expect(first.params[4]).toBe(1);
    expect(first.params[6]).toBe(true);
    expect(first.params[7]).toBe("series");
    expect(own.params.slice(2, 8)).toEqual([60, null, 1, null, true, "this"]);
    expect(second.params[2]).toBeNull();
    expect(second.params[3]).not.toBeNull();
    expect(second.params[4]).toBe(2);
    expect(second.params[6]).toBe(false);
    expect(second.params[7]).toBe("this");
  });

  it("enforces the cap before a single statement reaches the client", async () => {
    const c = mockClient();
    await expect(
      service.writeReminders(c, {
        ownerType: "task",
        ownerId: "t1",
        input: {
          reminders: [
            { reminder_minutes: 0 },
            { reminder_minutes: 15 },
            { reminder_minutes: 60 },
            { reminder_minutes: 1440 },
          ],
        },
        anchor: "2026-09-15T17:00:00Z",
        timeZone: "UTC",
      }),
    ).rejects.toThrow(/at most three/i);
    expect(c.statements).toHaveLength(0);
  });

  it("an empty list is a real clear — the previous set is soft-deleted, nothing inserted", async () => {
    const c = mockClient();
    const out = await service.writeReminders(c, {
      ownerType: "task",
      ownerId: "t1",
      input: { reminders: [] },
      anchor: null,
      timeZone: "UTC",
    });
    expect(out.cleared).toBe(true);
    expect(clearers(c)).toHaveLength(1);
    expect(inserts(c)).toHaveLength(0);
    // And the parent columns still re-project, so the old reader stops
    // seeing a badge for a reminder that no longer exists.
    expect(syncs(c)).toHaveLength(1);
  });

  it("re-projects the legacy pair from the first row — the older client reads one truth", async () => {
    const c = mockClient();
    await service.writeReminders(c, {
      ownerType: "task",
      ownerId: "t1",
      input: { reminders: [{ reminder_minutes: 60 }] },
      anchor: "2026-09-15T17:00:00Z",
      timeZone: "UTC",
    });
    expect(syncs(c)).toHaveLength(1);
    expect(syncs(c)[0].sql).toMatch(/UPDATE task/);
    expect(syncs(c)[0].params.slice(1, 3)).toEqual([60, "2026-09-15T16:00:00.000Z"]);
  });

  /**
   * The projection UPDATE is the last statement of every dialog save, and it
   * shipped comparing `owner_id` with the placeholder that carried
   * `reminder_minutes` (and `owner_type` with the one carrying the owner id).
   * Postgres refused the statement at parse time — `operator does not exist:
   * text = uuid` — so EVERY create and edit that named its reminders 500'd
   * after the task row was already in. A scripted client accepts any SQL, so
   * position-only assertions could not see it. This one reads what each
   * `$n` in the owner predicates is bound to, which is the thing that broke.
   */
  it("binds the owner predicates of the projection UPDATE to the owner, never to the projected values", async () => {
    for (const ownerType of ["task", "calendar_event"]) {
      const c = mockClient();
      const ownerId = `${ownerType}-owner-1`;
      await service.writeReminders(c, {
        ownerType,
        ownerId,
        input: { reminders: [{ reminder_minutes: 60 }] },
        anchor: "2026-09-15T17:00:00Z",
        timeZone: "UTC",
      });
      const [sync] = syncs(c);
      expect(sync.sql).toMatch(ownerType === "task" ? /UPDATE task\b/ : /UPDATE calendar_event\b/);
      const boundTo = (column) =>
        [...sync.sql.matchAll(new RegExp(`\\b${column} = \\$(\\d+)`, "g"))].map((m) => sync.params[Number(m[1]) - 1]);
      // Every `owner_id = $n` and the row predicate resolve to the owner's id…
      expect(boundTo("owner_id")).toEqual([ownerId]);
      expect(boundTo(ownerType === "task" ? "task_id" : "calendar_event_id")).toEqual([ownerId]);
      // …every `owner_type = $n` to the owner type…
      expect(boundTo("owner_type")).toEqual([ownerType]);
      // …and the projected pair keeps its own placeholders.
      expect(boundTo("reminder_minutes")).toEqual([60]);
      expect(boundTo("remind_at")).toEqual(["2026-09-15T16:00:00.000Z"]);
      // Nothing is bound twice under two meanings.
      expect(sync.params).toHaveLength(4);
    }
  });

  /** A record that exists: its date, and the reminder rows it carries. */
  function recordWith({ owner, rows }) {
    const c = mockClient();
    const { query } = c;
    c.query = async (sql, params) => {
      const out = await query(sql, params);
      if (/SELECT workspace_reminder_id, reminder_minutes, remind_at/.test(sql)) return { rows };
      if (/AS at, .*all_day FROM (task|calendar_event)/.test(sql)) return { rows: [owner] };
      return out;
    };
    return c;
  }
  const rung = (c) => c.statements.filter((s) => /SET remind_at = \$2, reminder_sent_at = NULL/.test(s.sql)).map((s) => s.params);
  const HOUR = 3600000;
  const inHours = (n) => new Date(Date.now() + n * HOUR);

  it("gives a minutes-before reminder the instant it rings at", async () => {
    const due = inHours(48);
    const c = recordWith({ owner: { at: due, all_day: false }, rows: [{ workspace_reminder_id: "wr", reminder_minutes: 60, remind_at: null }] });
    await service.writeReminders(c, {
      ownerType: "task", ownerId: "t1", input: { reminders: [{ reminder_minutes: 60 }] }, anchor: due.toISOString(), timeZone: "UTC",
    });
    expect(rung(c)).toEqual([["wr", new Date(due.getTime() - HOUR).toISOString()]]);
    // Before the parent's copy is taken, so the panel shows the same time.
    const order = c.statements.map((s) => s.sql);
    expect(order.findIndex((s) => /SET remind_at = \$2/.test(s))).toBeLessThan(order.findIndex((s) => /SET reminder_minutes = \$2/.test(s)));
  });

  it("a moved record moves its relative reminders, and never re-rings one at a chosen time that has gone", async () => {
    const start = inHours(72);
    const c = recordWith({
      owner: { at: start, all_day: false },
      rows: [
        { workspace_reminder_id: "relative", reminder_minutes: 30, remind_at: inHours(-5) },
        { workspace_reminder_id: "rang", reminder_minutes: null, remind_at: inHours(-5) },
        { workspace_reminder_id: "ahead", reminder_minutes: null, remind_at: inHours(5) },
      ],
    });
    await repo.rearmOwnerReminders(c, "calendar_event", "e1");
    expect(rung(c).map(([id]) => id)).toEqual(["relative", "ahead"]);
    expect(rung(c)[0][1]).toBe(new Date(start.getTime() - HOUR / 2).toISOString());
    expect(syncs(c)).toHaveLength(1);
  });

  it("a reminder whose moment has gone is written silent", async () => {
    const c = recordWith({ owner: { at: inHours(1), all_day: false }, rows: [{ workspace_reminder_id: "wr", reminder_minutes: 1440, remind_at: null }] });
    await repo.rearmOwnerReminders(c, "task", "t1");
    expect(rung(c)).toEqual([["wr", null]]);
  });

  it("one that rang keeps its stamp when its moment has gone, and rings again when it is ahead", async () => {
    const row = { workspace_reminder_id: "wr", reminder_minutes: 60, remind_at: inHours(-1), reminder_sent_at: inHours(-1) };
    const gone = recordWith({ owner: { at: inHours(0.5), all_day: false }, rows: [row] });
    await repo.rearmOwnerReminders(gone, "task", "t1");
    expect(rung(gone)).toEqual([]);
    const at = inHours(5);
    const again = recordWith({ owner: { at, all_day: false }, rows: [row] });
    await repo.rearmOwnerReminders(again, "task", "t1");
    expect(rung(again)).toEqual([["wr", new Date(at.getTime() - HOUR).toISOString()]]);
  });

  it("reopening a finished or cancelled task looks at its reminders again; other moves do not", async () => {
    const reads = async (from, to) => {
      const c = recordWith({ owner: { at: inHours(5), all_day: false }, rows: [{ workspace_reminder_id: "wr", reminder_minutes: 60, remind_at: inHours(4), reminder_sent_at: inHours(-1) }] });
      const { query } = c;
      c.query = async (sql, params) => {
        const out = await query(sql, params);
        return /SELECT t\.\*[\s\S]*FROM task t[\s\S]*WHERE t\.task_id = \$1/.test(sql)
          ? { rows: [{ task_id: "t1", title: "T", status: from, created_by: "u1", assigned_to: "u1" }] } : out;
      };
      await service.changeStatus(c, { user: { user_id: "u1" }, permission_scope: "all", audience: "mine" }, "t1", to, "mine");
      return rung(c).length;
    };
    expect(await reads("DONE", "TO_DO")).toBe(1);
    expect(await reads("CANCELLED", "IN_PROGRESS")).toBe(1);
    expect(await reads("TO_DO", "IN_PROGRESS")).toBe(0);
    expect(await reads("TO_DO", "DONE")).toBe(0);
    expect(await reads("DONE", "CANCELLED")).toBe(0);
  });

  it("the 13810 pair is still honoured as one row, so the older client still arms", async () => {
    const c = mockClient();
    await service.writeReminders(c, {
      ownerType: "task",
      ownerId: "t1",
      input: { reminder_minutes: 1440 },
      anchor: "2026-09-15T17:00:00Z",
      timeZone: "UTC",
    });
    expect(inserts(c)).toHaveLength(1);
    expect(inserts(c)[0].params[2]).toBe(1440);
    expect(inserts(c)[0].params[4]).toBe(1);
  });
});
