/**
 * tasks.repo — the SQL it BUILDS, checked without a database.
 *
 * There is no Postgres in every environment this runs in, and a repo that can
 * only be exercised against a live tenant is a repo whose SQL is read once and
 * trusted forever. So this suite captures each statement at the moment it is
 * handed to the driver and checks the property that is both mechanical and
 * fatal: that `$n` placeholders and the parameter array agree.
 *
 * That is the failure mode dynamic WHERE-building actually produces. A filter
 * added to the clause list but not to the params array gives Postgres a `$4`
 * with three parameters, which is a 42P02 at runtime — and it only happens on
 * the combination of filters nobody tried, which is why it survives review.
 *
 * A `COUNT(*) OVER()` alias, a stray `RETURNING s.*`, a doubled keyword: those
 * are also caught here, because the statement is asserted on as text.
 */
"use strict";

const repo = require("../../src/modules/dashboard/workspace/tasks.repo");

/** Records every statement instead of running it, and returns no rows. */
function mockClient(rows = []) {
  const calls = [];
  return {
    calls,
    query: async (sql, params = []) => {
      calls.push({ sql, params });
      return { rows, rowCount: rows.length };
    },
  };
}

/** Highest `$n` referenced by a statement. */
function maxPlaceholder(sql) {
  let max = 0;
  for (const m of sql.matchAll(/\$(\d+)/g)) max = Math.max(max, Number(m[1]));
  return max;
}

/** Every `$n` referenced, so a skipped number is visible. */
function placeholders(sql) {
  return [
    ...new Set([...sql.matchAll(/\$(\d+)/g)].map((m) => Number(m[1]))),
  ].sort((a, b) => a - b);
}

/**
 * Assert a statement's placeholders are exactly 1..params.length.
 *
 * BOTH directions are hard errors on the server, which is why this is exact
 * rather than a bound:
 *
 *   · a placeholder with no parameter — `$4` with three values — is SQLSTATE
 *     42P02, "there is no parameter $4";
 *   · a parameter the statement never mentions is NOT ignored. Postgres infers
 *     a parameter's type from its use, so a bound value with no `$n` has no
 *     type to infer and the statement is refused with SQLSTATE 42P18, "could
 *     not determine data type of parameter $2". That is what took the whole
 *     Analytics dashboard down: the burn-down's opening read carried the
 *     window's `to` and the timezone in its array without referencing them.
 *
 * So the assertion is `max === params.length` as well as "no gaps": the old
 * `max <= params.length` is satisfied by a statement that binds $1, $4 and $5.
 */
function expectBound({ sql, params }) {
  expect(placeholders(sql)).toEqual(params.map((_, i) => i + 1));
  expect(maxPlaceholder(sql)).toBe(params.length);
}

describe("tasks.repo — placeholders match parameters", () => {
  it("listTasks with no filters", async () => {
    const c = mockClient();
    await repo.listTasks(c, {
      audience: "mine",
      userId: "u1",
      limit: 50,
      offset: 0,
    });
    expect(c.calls).toHaveLength(1);
    expectBound(c.calls[0]);
  });

  it("listTasks with every filter at once", async () => {
    const c = mockClient();
    await repo.listTasks(c, {
      audience: "team",
      userId: "u1",
      scopeIds: ["s1", "s2"],
      personalOnly: true,
      status: "TO_DO",
      assignedTo: "u2",
      q: "invoice",
      entity: { entity_type: "costing", entity_id: "e1" },
      limit: 25,
      offset: 50,
    });
    const { sql, params } = c.calls[0];
    expectBound(c.calls[0]);
    // The whole point of the exercise: every filter reached the WHERE, and
    // LIMIT/OFFSET kept the $1/$2 slots the shared page() contract uses.
    expect(params[0]).toBe(25);
    expect(params[1]).toBe(50);
    expect(sql).toMatch(/t\.status = \$/);
    expect(sql).toMatch(/t\.assigned_to = \$/);
    expect(sql).toMatch(/t\.title ILIKE \$/);
    expect(sql).toMatch(/t\.entity_type = \$/);
    expect(sql).toMatch(/scope_id = ANY\(\$\d+::uuid\[\]\)/);
  });

  it("listTasks asks for the total in the same query, not a second one", async () => {
    const c = mockClient();
    await repo.listTasks(c, { audience: "mine", userId: "u1" });
    expect(c.calls).toHaveLength(1);
    expect(c.calls[0].sql).toMatch(/COUNT\(\*\) OVER\(\) AS _total/);
  });

  it("boardTasks excludes CANCELLED in SQL rather than in the client", async () => {
    const c = mockClient();
    await repo.boardTasks(c, { audience: "all", userId: "u1" });
    expect(c.calls[0].sql).toMatch(/t\.status <> 'CANCELLED'/);
    expectBound(c.calls[0]);
  });

  it("boardTasks under 'mine' keeps a task the caller CREATED", async () => {
    // The board the kanban draws is audience 'mine' with personalOnly layered
    // on — the exact bundle behind "I made a task and it never showed on the
    // board". A created task (created_by = me) must survive both clauses.
    const c = mockClient([
      { status: "TO_DO", task_id: "t1", created_by: "u1" },
    ]);
    const { board } = await repo.boardTasks(c, {
      audience: "mine",
      userId: "u1",
      personalOnly: true,
    });
    expectBound(c.calls[0]);
    expect(c.calls[0].sql).toMatch(/t\.created_by = \$1/);
    expect(board.TO_DO).toHaveLength(1);
  });

  it("boardTasks under 'mine' keeps a task ASSIGNED to the caller", async () => {
    // The assignee side of the same rule: assign a task to a colleague and it
    // has to land on THEIR board, which is also 'mine' + personalOnly. This is
    // what makes "assign it so it shows on their dashboard" true.
    const c = mockClient([
      { status: "IN_PROGRESS", task_id: "t2", assigned_to: "u1" },
    ]);
    const { board } = await repo.boardTasks(c, {
      audience: "mine",
      userId: "u1",
      personalOnly: true,
    });
    expectBound(c.calls[0]);
    expect(c.calls[0].sql).toMatch(/t\.assigned_to = \$1/);
    expect(board.IN_PROGRESS).toHaveLength(1);
  });

  it("boardTasks groups only the four real columns", async () => {
    const c = mockClient([
      { status: "TO_DO", task_id: "1" },
      { status: "DONE", task_id: "2" },
      { status: "WIBBLE", task_id: "3" }, // a value the CHECK should forbid
    ]);
    const { board } = await repo.boardTasks(c, { audience: "all", userId: "u1" });
    expect(Object.keys(board).sort()).toEqual([
      "DONE",
      "IN_PROGRESS",
      "IN_REVIEW",
      "TO_DO",
    ]);
    expect(board.TO_DO).toHaveLength(1);
    // An impossible status is dropped, not filed under a phantom column.
    expect(board.TO_DO[0].task_id).toBe("1");
  });

  it("insertTask binds one parameter per column", async () => {
    const c = mockClient([{ task_id: "t1" }]);
    await repo.insertTask(c, {
      title: "x",
      description: "d",
      status: "TO_DO",
      priority: "HIGH",
      assigned_to: "u1",
      created_by: "u2",
      due_at: "2026-09-15T16:00:00Z",
      parent_task_id: null,
      entity_type: "costing",
      entity_id: "e1",
      is_personal: true,
      scope_id: "s1",
      // 13920's operations-file link. Counted here like every other column:
      // the whole point of this test is that adding one to the INSERT without
      // adding its parameter is a runtime 42P18 nothing else catches.
      dossier_id: "d1",
      milestone_instance_id: "m1",
    });
    const { sql, params } = c.calls[0];
    expectBound(c.calls[0]);
    expect(sql.match(/\$\d+/g)).toHaveLength(19);
    expect(params).toHaveLength(19);
  });

  it("updateTask never touches a reminder column; re-arm has its own statement", async () => {
    // 13890 moved the armed-set to workspace_reminder: the parent's UPDATE
    // must not carry reminder_sent_at at all, and re-arming after a moved due
    // date is a deliberate, named call against the rows — not a side effect of
    // writing the parent.
    const plain = mockClient([{ task_id: "t1" }]);
    await repo.updateTask(plain, "t1", { title: "new" });
    expect(plain.calls[0].sql).not.toMatch(/reminder_sent_at/);
    expect(plain.calls[0].sql).not.toMatch(/reminder_minutes/);
    expectBound(plain.calls[0]);

    // With no reminder on the task there is nothing to arm, and its columns
    // are left alone. A series template is never picked up: it does not ring.
    const rearm = mockClient();
    await repo.rearmOwnerReminders(rearm, "task", "t1");
    expect(rearm.calls).toHaveLength(1);
    expect(rearm.calls[0].sql).toMatch(/scope = 'this' OR reminder_minutes IS NULL/);
    expect(rearm.calls[0].params).toEqual(["task", "t1"]);
  });

  it("updateTask stamps completed_at on the way in and clears it on the way out", async () => {
    const done = mockClient([{ task_id: "t1" }]);
    await repo.updateTask(done, "t1", { status: "DONE" });
    expect(done.calls[0].sql).toMatch(/completed_at = now\(\)/);

    const reopened = mockClient([{ task_id: "t1" }]);
    await repo.updateTask(reopened, "t1", { status: "IN_PROGRESS" });
    expect(reopened.calls[0].sql).toMatch(/completed_at = NULL/);
  });

  it("updateTask with nothing to change issues no UPDATE", async () => {
    const c = mockClient([{ task_id: "t1" }]);
    await repo.updateTask(c, "t1", {});
    // Re-reading the row is fine; issuing `UPDATE task SET , updated_at=…` is
    // not, and an empty patch is reachable from a client that sends {}.
    // (Trimmed because the select is a template literal and starts with a
    // newline, which a `/^SELECT/` anchor cannot see past.)
    expect(c.calls[0].sql.trim()).toMatch(/^SELECT/);
    expect(c.calls.some((call) => /\bUPDATE task\b/.test(call.sql))).toBe(
      false,
    );
  });

  it("insertSubtask binds a step's four columns, deadline included", async () => {
    const c = mockClient([{ task_subtask_id: "s1" }]);
    await repo.insertSubtask(c, {
      task_id: "t1",
      title: "step",
      display_order: 2,
      due_at: "2026-09-20T16:00:00Z",
    });
    const { sql, params } = c.calls[0];
    expectBound(c.calls[0]);
    expect(sql).toMatch(
      /INSERT INTO task_subtask \(task_id, title, display_order, due_at\)/,
    );
    expect(params).toEqual(["t1", "step", 2, "2026-09-20T16:00:00Z"]);
  });

  it("updateSubtask ticks a step done, stamping completed_at in the same UPDATE", async () => {
    const c = mockClient([{ task_subtask_id: "s1", is_done: true }]);
    await repo.updateSubtask(c, "t1", "s1", { is_done: true });
    const { sql, params } = c.calls[0];
    expectBound(c.calls[0]);
    expect(sql).toMatch(/^UPDATE task_subtask/);
    expect(sql).toMatch(
      /completed_at = CASE WHEN \$1 THEN now\(\) ELSE NULL END/,
    );
    expect(sql).toMatch(/RETURNING \*/);
    expect(sql).not.toMatch(/RETURNING \* FROM/);
    expect(params).toEqual([true, "s1", "t1"]);
  });

  it("updateSubtask moves a step's deadline without touching its done flag", async () => {
    const c = mockClient([{ task_subtask_id: "s1" }]);
    await repo.updateSubtask(c, "t1", "s1", { due_at: "2026-09-20T17:00:00Z" });
    const { sql, params } = c.calls[0];
    expectBound(c.calls[0]);
    expect(sql).toMatch(/due_at = \$1/);
    expect(sql).not.toMatch(/completed_at/);
    expect(params).toEqual(["2026-09-20T17:00:00Z", "s1", "t1"]);
  });

  it("updateSubtask with an empty patch re-reads rather than issuing UPDATE", async () => {
    const c = mockClient([{ task_subtask_id: "s1" }]);
    await repo.updateSubtask(c, "t1", "s1", {});
    expect(c.calls[0].sql.trim()).toMatch(/^SELECT/);
    expectBound(c.calls[0]);
    expect(c.calls[0].sql).toMatch(/task_id = \$2/);
    expect(c.calls[0].params).toEqual(["s1", "t1"]);
    expect(
      c.calls.some((call) => /\bUPDATE task_subtask\b/.test(call.sql)),
    ).toBe(false);
  });

  /*
   * A step is addressed THROUGH its task. The service authorises the task in
   * the URL; the step id rides under it. Checking the owner on the row the
   * UPDATE returned — the old shape — refused the request only after the write
   * had landed, and the request's connection is not a transaction, so anyone
   * who could see one task could tick, re-date or delete a step on any other.
   */
  it("updateSubtask and deleteSubtask put the owning task in the WHERE", async () => {
    const upd = mockClient([]);
    await repo.updateSubtask(upd, "t1", "s1", { is_done: true });
    expect(upd.calls[0].sql).toMatch(/WHERE task_subtask_id = \$2 AND task_id = \$3/);
    expectBound(upd.calls[0]);

    const del = mockClient([]);
    await repo.deleteSubtask(del, "t1", "s1");
    expect(del.calls[0].sql).toMatch(/^DELETE FROM task_subtask WHERE task_subtask_id = \$1 AND task_id = \$2/);
    expect(del.calls[0].params).toEqual(["s1", "t1"]);
  });

  it("subtasksInRange joins the parent so task visibility hides its steps", async () => {
    const c = mockClient([]);
    await repo.subtasksInRange(c, {
      from: "2026-09-01",
      to: "2026-10-01",
      visibility: { audience: "mine", userId: "u1", personalOnly: true },
    });
    const { sql } = c.calls[0];
    expectBound(c.calls[0]);
    expect(sql).toMatch(/JOIN task t ON t\.task_id = s\.task_id/);
    expect(sql).toMatch(/s\.due_at >= \$1 AND s\.due_at < \$2/);
    // the visibility predicate is written against the parent alias
    expect(sql).toMatch(/t\.assigned_to = \$3 OR \(t\.created_by = \$3 AND t\.auto_kind IS NULL\)/);
  });

  it("findEventClashes uses the overlap test and can exclude one event", async () => {
    const c = mockClient([]);
    await repo.findEventClashes(c, {
      location: "Lekki showroom",
      start_at: "2026-09-15T10:00:00Z",
      end_at: "2026-09-15T11:00:00Z",
      excludeId: "e9",
    });
    const { sql } = c.calls[0];
    expectBound(c.calls[0]);
    // existing.start < new.end AND existing.end > new.start
    expect(sql).toMatch(/e\.start_at < \$3 AND e\.end_at > \$2/);
    expect(sql).toMatch(/calendar_event_id <> \$4/);
    // A room nobody booked cannot clash over that room.
    expect(sql).toMatch(/e\.location IS NOT NULL/);
  });

  it("listEvents uses a half-open overlap so multi-day events show on every day", async () => {
    const c = mockClient([]);
    await repo.listEvents(c, {
      from: "2026-09-01",
      to: "2026-10-01",
      mine: true,
      userId: "u1",
    });
    const { sql } = c.calls[0];
    expectBound(c.calls[0]);
    expect(sql).toMatch(/e\.start_at < \$2/);
    expect(sql).toMatch(/e\.end_at >= \$1/);
  });

  it("event visibility includes invited users and scoped team rows", async () => {
    const c = mockClient([]);
    await repo.listEventsWindow(c, {
      from: "2026-09-01",
      to: "2026-10-01",
      visibility: {
        audience: "team",
        permissionScope: "scoped",
        userId: "u1",
        scopeIds: ["s1"],
      },
    });
    const { sql, params } = c.calls[0];
    expectBound(c.calls[0]);
    expect(sql).toMatch(/calendar_participant pv/);
    expect(sql).toMatch(/e\.scope_id IS NULL/);
    expect(sql).toMatch(/e\.scope_id = ANY\(\$4::uuid\[\]\)/);
    expect(params).toEqual(["2026-09-01", "2026-10-01", "u1", ["s1"], 500]);
  });

  it("day task and subtask segments exclude finished work and expose a cap", async () => {
    const c = mockClient([{ _total: "201", task_id: "t1" }]);
    const out = await repo.dayTasks(c, {
      from: "2026-09-01",
      to: "2026-10-01",
      visibility: { audience: "mine", userId: "u1", personalOnly: true },
      limit: 200,
    });
    expect(c.calls).toHaveLength(2);
    expect(c.calls[0].sql).toMatch(/status NOT IN \('DONE','CANCELLED'\)/);
    expect(c.calls.some((call) => /t\.due_at < \$1/.test(call.sql))).toBe(true);
    // BOTH segments, and this is the assertion that was missing: the overdue
    // segment is bounded by `from` alone, so carrying the window's `to` in its
    // parameter array left `$2` referenced nowhere — 42P18 on the server, and
    // `/workspace/day` answered 500 for as long as it was like that.
    expectBound(c.calls[0]);
    expectBound(c.calls[1]);
    expect(out.truncated).toBe(true);
  });

  it("day subtask segments bind only the bounds they read", async () => {
    const c = mockClient([{ _total: "201", task_subtask_id: "s1" }]);
    await repo.daySubtasks(c, {
      from: "2026-09-01",
      to: "2026-10-01",
      visibility: { audience: "mine", userId: "u1", personalOnly: true },
      limit: 200,
    });
    expect(c.calls).toHaveLength(2);
    expectBound(c.calls[0]);
    expectBound(c.calls[1]);
  });

  it("dueTaskReminders reads only armed rows and skips finished work", async () => {
    const c = mockClient([]);
    await repo.dueTaskReminders(c, "2026-09-15T12:00:00Z", 200);
    const { sql } = c.calls[0];
    expectBound(c.calls[0]);
    expect(sql).toMatch(/remind_at <= \$1/);
    expect(sql).toMatch(/reminder_sent_at IS NULL/);
    expect(sql).toMatch(/status NOT IN \('DONE','CANCELLED'\)/);
    expect(sql).toMatch(/LIMIT \$2/);
  });

  it("dueEventReminders gathers participants in the same round trip", async () => {
    const c = mockClient([]);
    await repo.dueEventReminders(c, "2026-09-15T12:00:00Z", 200);
    const { sql } = c.calls[0];
    expectBound(c.calls[0]);
    expect(sql).toMatch(/array_agg\(DISTINCT p\.user_id\)/);
    // GROUP BY pins the reminder row AND its event, so a fan-out row per
    // participant does not multiply the sweep's armed set.
    expect(sql).toMatch(/GROUP BY r\.workspace_reminder_id, e\.calendar_event_id/);
  });

  it("never interpolates a caller's value into SQL", async () => {
    const c = mockClient();
    await repo.listTasks(c, {
      audience: "mine",
      userId: "u1",
      q: "'; DROP TABLE task; --",
    });
    // The search term must arrive as a parameter, not inside the statement.
    expect(c.calls[0].sql).not.toMatch(/DROP TABLE/);
    expect(c.calls[0].params).toContain("%'; DROP TABLE task; --%");
  });

  it("a sort key off the allow-list's own keys falls back rather than landing in SQL", async () => {
    // `TASK_ORDER["constructor"]` is Object's constructor — truthy — and its
    // source text used to be interpolated into the ORDER BY. The HTTP
    // validator enumerates `sort`; the AI read path passes it raw.
    for (const sort of ["constructor", "__proto__", "toString", "due_asc; DROP TABLE task"]) {
      const c = mockClient();
      await repo.listTasks(c, { audience: "mine", userId: "u1", sort });
      expect(c.calls[0].sql).toMatch(/ORDER BY \(t\.due_at IS NULL\), t\.due_at ASC NULLS LAST/);
      expect(c.calls[0].sql).not.toMatch(/native code|DROP TABLE|\[object/);
    }
  });
});

describe("tasks.repo — the visibility predicate", () => {
  it("'mine' is the caller's own or their creator's, on one placeholder", async () => {
    const { sql, params } = repo.visibleWhere({
      audience: "mine",
      userId: "u1",
    });
    expect(params).toEqual(["u1"]);
    expect(sql.join(" ")).toMatch(/assigned_to = \$1 OR \(t\.created_by = \$1 AND t\.auto_kind IS NULL\)/);
  });

  it("'mine' holds a task asked of the caller's team until somebody has it, and none given out in the caller's name", () => {
    const sql = repo.visibleWhere({ audience: "mine", userId: "u1", scopeIds: null }).sql.join(" ");
    // The head of the company is the author of every automatic task: their board is not all of them.
    expect(sql).toMatch(/t\.created_by = \$1 AND t\.auto_kind IS NULL/);
    expect(sql).toMatch(/t\.assigned_to IS NULL AND t\.auto_kind IS NOT NULL\s+AND EXISTS \(SELECT 1 FROM task_offer o WHERE o\.task_id = t\.task_id AND o\.user_id = \$1\)/);
  });

  it("'mine' with the board's personal filter still shows the caller's own", () => {
    // The board never asks for 'mine' alone — it always adds personalOnly. The
    // two clauses together must not cancel out and hide a row the caller made
    // or was handed, which would be an empty board for someone who has tasks.
    const { sql, params } = repo.visibleWhere({
      audience: "mine",
      userId: "u1",
      personalOnly: true,
    });
    const joined = sql.join(" AND ");
    expect(joined).toMatch(/t\.assigned_to = \$1 OR \(t\.created_by = \$1 AND t\.auto_kind IS NULL\)/);
    expect(joined).toMatch(
      /t\.is_personal = false OR t\.created_by = \$2 OR t\.assigned_to = \$2/,
    );
    expect(params).toEqual(["u1", "u1"]);
  });

  it("'team' adds the scope closure but keeps unscoped rows visible", async () => {
    const { sql, params } = repo.visibleWhere({
      audience: "team",
      userId: "u1",
      scopeIds: ["s1"],
    });
    expect(params).toEqual(["u1", ["s1"]]);
    const joined = sql.join(" ");
    expect(joined).toMatch(
      /t\.scope_id IS NULL OR t\.scope_id = ANY\(\$2::uuid\[\]\)/,
    );
  });

  it("'team' with no closure degrades to 'mine' rather than to the tenant", async () => {
    // The dangerous default would be "no scopes means no filter". Showing
    // less is the smaller lie for a surface labelled "my team".
    const { sql, params } = repo.visibleWhere({
      audience: "team",
      userId: "u1",
      scopeIds: null,
    });
    expect(params).toEqual(["u1"]);
    expect(sql.join(" ")).not.toMatch(/scope_id/);
  });

  it("'all' adds no predicate at all", async () => {
    const { sql, params } = repo.visibleWhere({
      audience: "all",
      userId: "u1",
    });
    expect(sql).toEqual([]);
    expect(params).toEqual([]);
  });

  it("hides a personal task from everyone but its creator and assignee", async () => {
    const { sql } = repo.visibleWhere({
      audience: "all",
      userId: "u1",
      personalOnly: true,
    });
    expect(sql.join(" ")).toMatch(
      /t\.is_personal = false OR t\.created_by = \$1 OR t\.assigned_to = \$1/,
    );
  });

  it("FAILS CLOSED with no caller — nothing, never the tenant", () => {
    // Every branch keys on the user. With none, the predicate used to be
    // EMPTY: a "mine" read with a missing id returned every task in the
    // tenant, personal ones included.
    for (const audience of ["mine", "team", "all", undefined]) {
      const { sql, params } = repo.visibleWhere({ audience, userId: null, personalOnly: true });
      expect(sql).toEqual(["FALSE"]);
      expect(params).toEqual([]);
    }
  });

  it("an audience nobody resolved is the caller's own work, not the tenant", () => {
    // Only "team" and "all" widen. A typo or an undefined audience reaching
    // the repo must read as "mine" rather than as "no filter at all".
    for (const audience of [undefined, "everyone", ""]) {
      const { sql, params } = repo.visibleWhere({ audience, userId: "u1" });
      expect(sql.join(" ")).toMatch(/t\.assigned_to = \$1 OR \(t\.created_by = \$1 AND t\.auto_kind IS NULL\)/);
      expect(params).toEqual(["u1"]);
    }
  });

  it("numbers its placeholders from where the caller left off", async () => {
    // A caller that already used $1..$3 must not collide with the predicate.
    const { sql, params, next } = repo.visibleWhere(
      { audience: "mine", userId: "u1" },
      4,
    );
    expect(sql.join(" ")).toMatch(/\$4/);
    expect(sql.join(" ")).not.toMatch(/\$1\b/);
    expect(params).toEqual(["u1"]);
    expect(next).toBe(5);
  });
});
