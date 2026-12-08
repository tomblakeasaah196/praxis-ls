"use strict";
/**
 * An Analytics figure opens exactly the rows it counted (audit 08/12/2026,
 * item 45), and the burn-down ends where the Open figure stands (item 47).
 *
 * The tiles used to drill into `status=TO_DO` for "Open" (In Progress and In
 * Review were counted and not listed), no filter at all for "Blocked", and a
 * bare sort for "Overdue", so every number opened a different population from
 * the one it counted.
 *
 * WHAT IS PROVED, without a database: for each figure, the predicate the list
 * runs for the drill-down's parameters is the SAME SET of conditions, with the
 * same bound values, as the predicate the aggregate counted under. Two queries
 * over one table with one WHERE return one number: the count on the tile is
 * the `total` of the list it opens. Placeholders are replaced by the values
 * bound to them, so `$3` in one statement and `$7` in the other compare equal
 * when they carry the same instant.
 */

const repo = require("../../src/modules/dashboard/workspace/tasks.repo");
const service = require("../../src/modules/dashboard/workspace/tasks.service");
const controller = require("../../src/modules/dashboard/workspace/tasks.controller");
const { schemas } = require("../../src/modules/dashboard/workspace/tasks.validator");

const ME = "11111111-1111-1111-1111-111111111111";
const OTHER = "22222222-2222-2222-2222-222222222222";
const FILE = "33333333-3333-3333-3333-333333333333";
const FROM = "2026-11-08T23:00:00.000Z";
const TO = "2026-12-08T23:00:00.000Z";
const NOW = "2026-12-08T10:00:00.000Z";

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

/** The statement with every `$n` replaced by the value bound to it. */
function bind({ sql, params }) {
  return sql
    .replace(/\$(\d+)(::\w+(\[\])?)?/g, (_, n) => JSON.stringify(params[Number(n) - 1]))
    .replace(/\s+/g, " ")
    .replace(/\( /g, "(")
    .replace(/ \)/g, ")")
    .trim();
}

/** Split a condition on its top-level ANDs, ignoring those inside parentheses. */
function conjuncts(text) {
  const out = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === "(") depth += 1;
    else if (c === ")") depth -= 1;
    else if (depth === 0 && text.startsWith(" AND ", i)) {
      out.push(text.slice(start, i).trim());
      start = i + 5;
      i += 4;
    }
  }
  out.push(text.slice(start).trim());
  return out.filter(Boolean);
}

/** The text inside the parenthesis that opens at `open`. */
function balanced(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === "(") depth += 1;
    else if (text[i] === ")") {
      depth -= 1;
      if (depth === 0) return text.slice(open + 1, i);
    }
  }
  throw new Error("unbalanced");
}

/** The condition a `count(*) FILTER (WHERE …) AS <alias>` counts under. */
function filterOf(bound, alias) {
  const re = /count\(\*\) FILTER \(/g;
  let m;
  while ((m = re.exec(bound))) {
    const inner = balanced(bound, m.index + m[0].length - 1);
    const after = bound.slice(m.index + m[0].length - 1 + inner.length + 2, m.index + m[0].length + inner.length + 30);
    if (after.includes(`AS ${alias}`)) return inner.replace(/^WHERE /, "");
  }
  throw new Error(`no FILTER for ${alias}`);
}

/** The top-level WHERE of the statement: between `FROM task t … WHERE` and the next clause. */
function whereOf(bound) {
  const start = bound.indexOf(" WHERE t.is_deleted = false");
  const rest = bound.slice(start + " WHERE ".length);
  const end = rest.search(/ (GROUP BY|ORDER BY|LIMIT|\) aged|\) c$)/);
  return end === -1 ? rest : rest.slice(0, end);
}

const sorted = (xs) => [...xs].sort();

const visibility = { audience: "mine", userId: ME, scopeIds: null, personalOnly: true };
const pageFilters = { status: null, priority: "HIGH", assignedTo: null, scopeId: null, dossierId: FILE };

async function summaryCall(filters = pageFilters) {
  const client = mockClient();
  await repo.analyticsSummary(client, {
    visibility,
    filters: { from: FROM, to: TO, ...filters },
    nowIso: NOW,
  });
  return bind(client.calls[0]);
}

async function listWhere(extra, filters = pageFilters) {
  const client = mockClient();
  await repo.listTasks(client, {
    ...visibility,
    status: filters.status || undefined,
    priority: filters.priority || undefined,
    assignedTo: filters.assignedTo || undefined,
    dossierId: filters.dossierId || undefined,
    nowIso: NOW,
    ...extra,
  });
  return conjuncts(whereOf(bind(client.calls[0])));
}

describe("each headline figure opens the rows it counted", () => {
  const tiles = [
    { alias: "open_count", drill: { state: "open" } },
    { alias: "overdue_count", drill: { state: "overdue" } },
    { alias: "blocked_count", drill: { state: "blocked" } },
    { alias: "completed_count", drill: { state: "completed", completedFrom: FROM, completedTo: TO } },
  ];

  for (const { alias, drill } of tiles) {
    it(`${alias}: the list's predicate is the figure's, condition for condition`, async () => {
      const bound = await summaryCall();
      const counted = [...conjuncts(whereOf(bound)), ...conjuncts(filterOf(bound, alias))];
      const listed = await listWhere(drill);
      expect(sorted(listed)).toEqual(sorted(counted));
    });
  }

  it("holds with the page's own Status filter too (Open under In Progress is In Progress)", async () => {
    const filters = { ...pageFilters, status: "IN_PROGRESS" };
    const bound = await summaryCall(filters);
    const counted = [...conjuncts(whereOf(bound)), ...conjuncts(filterOf(bound, "open_count"))];
    expect(sorted(await listWhere({ state: "open" }, filters))).toEqual(sorted(counted));
  });
});

describe("each panel's Open opens the rows its row counted", () => {
  it("Overdue Aging's Open the List: the bands' population, and nothing else", async () => {
    const client = mockClient();
    await repo.analyticsOverdueAging(client, {
      visibility,
      filters: { from: FROM, to: TO, ...pageFilters },
      nowIso: NOW,
    });
    const bound = bind(client.calls[0]);
    const inner = bound.slice(bound.indexOf("FROM task t WHERE") + "FROM task t WHERE ".length, bound.indexOf(") aged"));
    expect(sorted(await listWhere({ state: "overdue" }))).toEqual(sorted(conjuncts(inner)));
  });

  it("Workload's Open for one person: their open work under the page's filters", async () => {
    const client = mockClient();
    const filters = { ...pageFilters, assignedTo: OTHER };
    await repo.analyticsWorkload(client, {
      visibility,
      filters: { from: FROM, to: TO, ...filters },
      nowIso: NOW,
    });
    const counted = conjuncts(whereOf(bind(client.calls[0])));
    expect(sorted(await listWhere({ state: "open" }, filters))).toEqual(sorted(counted));
  });
});

describe("the drill-down's parameters reach the SQL through the real handler", () => {
  function reqWith(query, client) {
    return { query, user: { user_id: ME }, permission_scope: "all", scope_ids: null, tenantDb: (fn) => fn(client) };
  }
  const res = () => {
    const r = { headers: {} };
    r.set = (k, v) => { r.headers[k] = v; return r; };
    r.status = () => r;
    r.json = () => r;
    r.end = () => r;
    return r;
  };

  it("the validator accepts every parameter a drill-down sends, and refuses a state it does not know", () => {
    const ok = schemas.taskListQuery.safeParse({
      state: "completed",
      completed_from: FROM,
      completed_to: TO,
      has_file: "true",
      sort: "due_asc",
    });
    expect(ok.success).toBe(true);
    expect(ok.data.has_file).toBe(true);
    expect(schemas.taskListQuery.safeParse({ state: "late" }).success).toBe(false);
  });

  it("state, the completion window and has_file are honoured, not dropped at the handler", async () => {
    const client = mockClient();
    let failure = null;
    await controller.listTasks(
      reqWith({ audience: "all", state: "completed", completed_from: FROM, completed_to: TO, has_file: true, limit: 50, offset: 0 }, client),
      res(),
      (err) => { failure = err; },
    );
    if (failure) throw failure;
    const list = client.calls.find((c) => /COUNT\(\*\) OVER\(\) AS _total/.test(c.sql));
    const where = bind(list);
    expect(where).toContain("t.status = 'DONE'");
    expect(where).toContain(`t.completed_at >= "${FROM}"`);
    expect(where).toContain(`t.completed_at < "${TO}"`);
    expect(where).toContain("t.dossier_id IS NOT NULL");
  });

  it("reads a bare completion day on the tenant's clock", async () => {
    const client = mockClient();
    await service.listTasks(client, { user: { user_id: ME }, permission_scope: null, scope_ids: null }, {
      state: "completed",
      completed_from: "2026-12-02",
    });
    const list = client.calls.find((c) => /COUNT\(\*\) OVER\(\) AS _total/.test(c.sql));
    // Douala is UTC+1, so its 2 December starts at 23:00Z on the 1st.
    expect(bind(list)).toContain('t.completed_at >= "2026-12-01T23:00:00.000Z"');
  });
});

describe("burn-down ends where the Open figure stands (item 47)", () => {
  async function burndown(filters = pageFilters) {
    const client = mockClient();
    await repo.analyticsBurndown(client, {
      visibility,
      filters: { from: FROM, to: TO, ...filters },
      timeZone: "Africa/Douala",
    });
    return client.calls.map(bind);
  }

  it("a cancelled task never enters the backlog: not opening it, not created into it", async () => {
    const [series, opening] = await burndown();
    const created = series.slice(series.indexOf("created AS"), series.indexOf("closed AS"));
    expect(created).toMatch(/status NOT IN \('DONE','CANCELLED'\)/);
    expect(opening).toMatch(/t\.status NOT IN \('DONE','CANCELLED'\)/);
  });

  /*
   * The arithmetic, row by row, as the three reads define it. Every task the
   * scope holds is one of these shapes; for each, (open at start) + (created
   * in the window) - (completed in the window) must be 1 exactly when the task
   * is open now, which is what the Open tile counts. A cancelled task counted
   * as created was +1 for ever: the line ended above the tile by the number of
   * tasks cancelled in the period.
   */
  it("the last Still Open equals the Open figure for every shape a task can have", () => {
    const from = Date.parse(FROM);
    const to = Date.parse(TO);
    const inWindow = (t) => t !== null && t >= from && t < to;
    const isOpen = (s) => s !== "DONE" && s !== "CANCELLED";
    // The three predicates exactly as the SQL above writes them.
    const openingRow = (t) =>
      t.created < from && (isOpen(t.status) || (t.status === "DONE" && t.completed !== null && t.completed >= from));
    const createdRow = (t) =>
      inWindow(t.created) && (isOpen(t.status) || (t.status === "DONE" && t.completed !== null));
    const closedRow = (t) => t.status === "DONE" && inWindow(t.completed);

    const before = from - 86400000;
    const during = from + 86400000;
    const shapes = [];
    for (const created of [before, during]) {
      for (const status of ["TO_DO", "IN_PROGRESS", "IN_REVIEW", "DONE", "CANCELLED"]) {
        for (const completed of status === "DONE" ? [before - 1, during + 1] : [null]) {
          if (completed !== null && completed < created) continue;
          shapes.push({ created, status, completed });
        }
      }
    }
    const series = service.burndownSeries({
      open_at_start: shapes.filter(openingRow).length,
      days: [{ day: "x", created: shapes.filter(createdRow).length, completed: shapes.filter(closedRow).length }],
    });
    const openTile = shapes.filter((t) => isOpen(t.status)).length;
    expect(series.days[series.days.length - 1].open).toBe(openTile);
  });

  it("every day of the period is a row, quiet days as zeros", async () => {
    for (const panel of ["analyticsThroughput", "analyticsBurndown"]) {
      const client = mockClient();
      await repo[panel](client, {
        visibility,
        filters: { from: FROM, to: TO, ...pageFilters },
        timeZone: "Africa/Douala",
        nowIso: NOW,
      });
      expect(client.calls[0].sql).toMatch(/generate_series\(/);
      expect(client.calls[0].sql).toMatch(/FROM days\s+LEFT JOIN/);
    }
  });
});

describe("a capped panel says how many rows it had", () => {
  it("reports each panel's pre-LIMIT total from the window count", async () => {
    const client = {
      calls: [],
      query: async (sql) => {
        if (/open_count/.test(sql)) return { rows: [{ open_count: 0 }] };
        if (/AS assignee_name/.test(sql)) return { rows: [{ user_id: OTHER, assignee_name: "A", open_tasks: 1, _total: 31 }] };
        if (/blocking_count/.test(sql) && /t\.title/.test(sql)) return { rows: [{ task_id: "t", _total: 60 }] };
        if (/dossier_ref/.test(sql) && /completed_tasks/.test(sql)) return { rows: [{ dossier_id: FILE, _total: 27 }] };
        return { rows: [] };
      },
    };
    const out = await service.analytics(client, { user: { user_id: ME }, permission_scope: "all", scope_ids: [] }, {});
    expect(out.totals).toEqual({ workload: 31, blocked: 60, by_file: 27 });
  });
});
