"use strict";
/**
 * The answer's Overview and Table pages (`answer-visuals.js`) and the
 * download that reads a table again (`answer-replay.js`).
 *
 * The property every case here protects: the numbers on screen come from the
 * data, never from the model. The model names a dataset and columns; figures,
 * chart points and table rows are computed here.
 */
jest.mock("../../src/services/ai/action-authz", () => ({ assertAllowed: jest.fn(async () => true) }));

const D = require("../../src/services/ai/datasets");
const V = require("../../src/services/ai/answer-visuals");
const { replayTable } = require("../../src/services/ai/answer-replay");
const { inWords } = require("../../src/modules/ai/assistant/answer-in-words");
const actionAuthz = require("../../src/services/ai/action-authz");

const DEPTS = ["Operations", "Finance", "Sales", "Warehouse", "Human Resources", "Legal", "IT", "Procurement"];
const staff = (n) =>
  Array.from({ length: n }, (_, i) => ({
    employee_id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
    full_name: `Employee ${i + 1}`,
    department: DEPTS[i % DEPTS.length],
    base_salary: String(200000 + i * 1000) + ".00",
    hire_date: `202${i % 6}-0${1 + (i % 9)}-15`,
    notes: "x".repeat(300),
  }));
const call = (name, args) => ({ function: { name, arguments: JSON.stringify(args) } });
const open = async () => true;

function turn(rows = staff(137), hidden = []) {
  const data = new D.TurnData({ hiddenKeys: hidden });
  data.ingest({ source: "list_employees", label: "Employees", payload: { status: "ACTIVE" }, data: rows });
  return { data, visuals: new V.AnswerVisuals({ data }) };
}

describe("figures", () => {
  test("a headline figure is computed from the data, whatever the model thinks it is", async () => {
    const { visuals } = turn();
    await visuals.run(call("show_figures", { figures: [
      { label: "Employees", dataset: "d1", op: "count", column: null, filters: null, unit: null },
      { label: "Monthly payroll", dataset: "d1", op: "sum", column: "base_salary", filters: null, unit: "XAF" },
    ] }), { canOpen: open });
    const out = visuals.toJSON();
    expect(out.figures[0]).toMatchObject({ label: "Employees", value: 137 });
    expect(out.figures[1].value).toBeCloseTo(staff(137).reduce((a, r) => a + Number(r.base_salary), 0), 2);
    expect(out.figures[1].unit).toBe("XAF");
  });

  test("a figure on a column hidden from this person is refused, and nothing is shown", async () => {
    const { visuals } = turn(staff(10).map((r) => ({ ...r, base_salary: null })), ["base_salary"]);
    const res = JSON.parse(await visuals.run(call("show_figures", { figures: [{ label: "Payroll", dataset: "d1", op: "sum", column: "base_salary", filters: null, unit: "XAF" }] }), { canOpen: open }));
    expect(res.error).toMatch(/hidden for this user/);
    expect(visuals.toJSON()).toBeNull();
  });
});

describe("charts", () => {
  test("headcount by department: aggregate, then chart the aggregate; points are the counts", async () => {
    const { data, visuals } = turn();
    D.aggregate(data, { dataset: "d1", group_by: ["department"], metrics: [{ op: "count", column: null }] });
    await visuals.run(call("show_chart", { title: "Employees by department", dataset: "d1a1", kind: "horizontal_bar", x: "department", series: [{ column: "count", label: "Employees" }], unit: null }), { canOpen: open });
    const chart = visuals.toJSON().charts[0];
    expect(chart.kind).toBe("horizontal_bar");
    expect(chart.points.reduce((a, p) => a + p.s0, 0)).toBe(137);
    expect(chart.series).toEqual([{ key: "s0", label: "Employees" }]);
  });

  test("months read as words, day-first everywhere else", () => {
    expect(V.humanX("2026-03")).toBe("Mar 2026");
    expect(V.humanX("2026-Q2")).toBe("Q2 2026");
    expect(V.humanX("2026-03-05")).toBe("05/03/2026");
  });

  test("a donut keeps 6 slices at most; the rest is one Other slice that still adds up", async () => {
    const { data, visuals } = turn();
    D.aggregate(data, { dataset: "d1", group_by: ["department"], metrics: [{ op: "count", column: null }] });
    await visuals.run(call("show_chart", { title: "Share", dataset: "d1a1", kind: "donut", x: "department", series: [{ column: "count", label: "Employees" }], unit: null }), { canOpen: open });
    const chart = visuals.toJSON().charts[0];
    expect(chart.points).toHaveLength(6);
    expect(chart.points[5].x).toBe("Other");
    expect(chart.points.reduce((a, p) => a + p.s0, 0)).toBe(137);
  });

  test("a text column cannot be plotted, and the model is told to aggregate", async () => {
    const { visuals } = turn();
    const res = JSON.parse(await visuals.run(call("show_chart", { title: "x", dataset: "d1", kind: "bar", x: "full_name", series: [{ column: "department", label: "x" }], unit: null }), { canOpen: open }));
    expect(res.error).toMatch(/not a number column/);
  });

  test("at most four charts", async () => {
    const { data, visuals } = turn();
    D.aggregate(data, { dataset: "d1", group_by: ["department"], metrics: [{ op: "count", column: null }] });
    const c = call("show_chart", { title: "t", dataset: "d1a1", kind: "bar", x: "department", series: [{ column: "count", label: "n" }], unit: null });
    for (let i = 0; i < 5; i++) await visuals.run(c, { canOpen: open });
    expect(visuals.toJSON().charts).toHaveLength(4);
  });
});

describe("tables", () => {
  test("every matching row is counted; 200 travel inline; values stay raw (numbers, ISO days)", async () => {
    const { visuals } = turn(staff(437));
    const res = JSON.parse(await visuals.run(call("show_table", { title: "All employees", dataset: "d1", columns: ["full_name", "department", "base_salary", "hire_date"], filters: null, sort_by: "base_salary", descending: true }), { canOpen: open }));
    expect(res.rows).toBe(437);
    expect(res.note).toMatch(/Excel download has all 437/);
    const t = visuals.toJSON().tables[0];
    expect(t.total).toBe(437);
    expect(t.rows).toHaveLength(200);
    expect(t.rows[0].base_salary).toBe(636000); // a number, the highest first
    expect(t.rows[0].hire_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(t.columns.map((c) => c.type)).toEqual(["text", "text", "number", "date"]);
    expect(t.replay).toMatchObject({ action_key: "list_employees", payload: { status: "ACTIVE" }, ops: [], view: { sort_by: "base_salary", descending: true } });
  });

  test("a hidden column is never put on the table by default", async () => {
    const { visuals } = turn(staff(5).map((r) => ({ ...r, base_salary: null })), ["base_salary"]);
    await visuals.run(call("show_table", { title: "Staff", dataset: "d1", columns: null, filters: null, sort_by: null, descending: null }), { canOpen: open });
    expect(visuals.toJSON().tables[0].columns.map((c) => c.key)).not.toContain("base_salary");
  });
});

describe("navigation and follow-ups", () => {
  beforeEach(() => V.resetScreens());

  test("'where do I record a fuel log' finds the Fuel Log screen, in French too", async () => {
    const en = await V.findScreens("where do I record a fuel log", open);
    expect(en[0]).toMatchObject({ route: "/fleet/fuel", title: "Fuel Log" });
    const fr = await V.findScreens("journal de carburant", open);
    expect(fr.map((s) => s.route)).toContain("/fleet/fuel");
  });

  // "Where do I edit customs regimes?" had no answer: the list was behind a gear (29/12/2026).
  test("'where do I edit customs regimes' opens that list, and so does every list of Operating Standards", async () => {
    const at = (tab) => `/master/operating-standards?tab=${tab}`;
    for (const [asked, tab] of [["where can I edit customs regimes", "customs-regimes"], ["régimes douaniers", "customs-regimes"], ["add an incoterm", "incoterms"], ["weight units", "weight-units"], ["container types", "container-types"]]) {
      expect([asked, (await V.findScreens(asked, open)).map((s) => s.route)]).toEqual([asked, expect.arrayContaining([at(tab)])]);
    }
    const { visuals } = turn();
    await visuals.run(call("show_links", { links: [{ route: at("incoterms"), label: "Open Incoterms" }] }), { canOpen: open });
    expect(visuals.toJSON().links[0].route).toBe(at("incoterms"));
  });

  test("a screen the role cannot open is not offered, and its link is refused", async () => {
    const denyFleet = async (m) => m !== "MOD-43";
    expect((await V.findScreens("fuel log", denyFleet)).map((s) => s.route)).not.toContain("/fleet/fuel");
    const { visuals } = turn();
    await visuals.run(call("show_links", { links: [{ route: "/fleet/fuel", label: "Open Fuel Log" }, { route: "/not-a-screen", label: "x" }] }), { canOpen: denyFleet });
    expect(visuals.toJSON()).toBeNull();
  });

  test("follow-ups: up to three, and none once the thread has had its two", async () => {
    const { visuals } = turn();
    await visuals.run(call("suggest_follow_ups", { questions: ["By department?", "By month?", "Who joined last?", "A fourth"] }), { canOpen: open });
    expect(visuals.toJSON().follow_ups).toHaveLength(3);
    const { data } = turn();
    const later = new V.AnswerVisuals({ data, followUpsAllowed: false });
    await later.run(call("suggest_follow_ups", { questions: ["By department?"] }), { canOpen: open });
    expect(later.toJSON()).toBeNull();
    expect(V.visualTools({ followUps: false }).map((t) => t.function.name)).not.toContain("suggest_follow_ups");
  });

  test("every visual tool is strict with every property required", () => {
    for (const t of V.visualTools()) {
      const p = t.function.parameters;
      expect(t.function.strict).toBe(true);
      expect(p.additionalProperties).toBe(false);
      expect([...p.required].sort()).toEqual(Object.keys(p.properties).sort());
    }
  });

  test("a round of only presentation calls is the last round", () => {
    expect(V.onlyPresentation([call("show_chart", {}), call("suggest_follow_ups", {})])).toBe(true);
    expect(V.onlyPresentation([call("show_chart", {}), call("query_data", {})])).toBe(false);
    expect(V.onlyPresentation([])).toBe(false);
  });
});

describe("the download reads the table again, with today's rights", () => {
  const ALL = staff(612);
  const registry = {
    list_employees: jest.fn(async ({ payload }) => {
      const limit = Math.min(Number(payload.limit) || 50, 200);
      const offset = Number(payload.offset) || 0;
      return { data: ALL.slice(offset, offset + limit) };
    }),
  };
  const client = { query: jest.fn(async () => ({ rows: [{ action_key: "list_employees", required_permission: "MOD-02:view", is_write: false }] })) };
  const onLive = (c, fn) => fn(c);
  const user = { user_id: "u1", is_ceo: true };

  test("all 612 rows, not the 200 that were shown, sorted as the answer sorted them", async () => {
    const { visuals } = turn(ALL.slice(0, 200));
    await visuals.run(call("show_table", { title: "Staff", dataset: "d1", columns: ["full_name", "base_salary"], filters: null, sort_by: "base_salary", descending: true }), { canOpen: open });
    const table = visuals.toJSON().tables[0];
    const out = await replayTable(client, { user, registry, table, onLive });
    expect(out.total).toBe(612);
    expect(out.rows).toHaveLength(612);
    expect(out.rows[0].base_salary).toBe(811000);
    expect(actionAuthz.assertAllowed).toHaveBeenCalledWith(client, user, expect.objectContaining({ action_key: "list_employees" }));
  });

  test("the file says what the page said: its headings, its statuses, its filters", async () => {
    const rows = ALL.slice(0, 40).map((r, i) => ({ ...r, status: i % 5 ? "ACTIVE" : "ON_LEAVE" }));
    const listed = { list_employees: async ({ payload }) => ({ data: rows.slice(Number(payload.offset) || 0) }) };
    const { visuals } = turn(rows);
    await visuals.run(call("show_table", {
      title: "Personnel", dataset: "d1", columns: ["full_name", "status"],
      filters: [{ column: "status", op: "eq", value: "ACTIVE" }], sort_by: null, descending: null,
    }), { canOpen: open });
    const read = await replayTable(client, { user, registry: listed, table: visuals.toJSON().tables[0], onLive });
    expect(read.total).toBe(32);
    // In English a code is written out, as the page writes it, and "eq" is not a word.
    const en = inWords(read, {});
    expect(en.rows[0].status).toBe("Active");
    expect(en.source.filters).toEqual([{ label: "Status", value: "Active" }]);
    const fr = inWords(read, { language: "fr", columns: { full_name: "Nom complet", status: "Statut" }, values: { Active: "Actif" } });
    expect(fr.columns.map((c) => c.label)).toEqual(["Nom complet", "Statut"]);
    expect(fr.rows.every((r) => r.status === "Actif")).toBe(true);
    expect(fr.source).toEqual({ label: "Dossiers du personnel", filters: [{ label: "Statut", value: "Actif" }] });
    // A name is not a status, whatever it spells.
    expect(inWords({ ...read, rows: [{ full_name: "Active", status: "Active" }] }, { language: "fr", values: { Active: "Actif" } }).rows)
      .toEqual([{ full_name: "Active", status: "Actif" }]);
  });

  test("an aggregate table is rebuilt from the read, then grouped again", async () => {
    const { data, visuals } = turn(ALL);
    D.aggregate(data, { dataset: "d1", group_by: ["department"], metrics: [{ op: "count", column: null }] });
    await visuals.run(call("show_table", { title: "By department", dataset: "d1a1", columns: null, filters: null, sort_by: null, descending: null }), { canOpen: open });
    const out = await replayTable(client, { user, registry, table: visuals.toJSON().tables[0], onLive });
    expect(out.rows.reduce((a, r) => a + r.count, 0)).toBe(612);
  });

  test("a table kept from before its read said what it takes is refused in a person's words, not the model's", async () => {
    const { visuals } = turn(ALL.slice(0, 10));
    await visuals.run(call("show_table", { title: "Staff", dataset: "d1", columns: null, filters: null, sort_by: null, descending: null }), { canOpen: open });
    const table = visuals.toJSON().tables[0];
    for (const code of ["WHICH_ONE", "NOT_SAID", "NOT_TAKEN", "UNKNOWN_FILTER"]) {
      const strict = { list_employees: async () => { throw Object.assign(new Error("Nothing was read: this read does not take client."), { code, status: 422 }); } };
      await expect(replayTable(client, { user, registry: strict, table, onLive })).rejects.toMatchObject({ status: 404, message: expect.stringMatching(/^This table was read in a way that is no longer used\. Ask the question again/) });
    }
    const broken = { list_employees: async () => { throw new Error("connection lost"); } };
    await expect(replayTable(client, { user, registry: broken, table, onLive })).rejects.toThrow("connection lost");
    // What the read never looked at was never looked at then either: the file is the table as it was drawn.
    const deaf = { list_employees: async (asked) => ({ ...(await registry.list_employees(asked)), unused: ["client"], takes: ["client_id"] }) };
    expect((await replayTable(client, { user, registry: deaf, table, onLive })).total).toBe(612);
  });

  test("a person who lost the read's permission gets a refusal, not a file", async () => {
    actionAuthz.assertAllowed.mockRejectedValueOnce(Object.assign(new Error("You do not have permission"), { status: 403 }));
    const { visuals } = turn(ALL.slice(0, 10));
    await visuals.run(call("show_table", { title: "Staff", dataset: "d1", columns: null, filters: null, sort_by: null, descending: null }), { canOpen: open });
    await expect(replayTable(client, { user, registry, table: visuals.toJSON().tables[0], onLive })).rejects.toThrow(/permission/);
  });
});

test("all eight strict tools together stay inside Claude's grammar budget (no optional, no union fields)", () => {
  const { DATA_TOOLS } = require("../../src/services/ai/data-tools");
  const budget = (schema, out = { optional: 0, unions: 0 }) => {
    if (!schema || typeof schema !== "object") return out;
    if (Array.isArray(schema.anyOf) || Array.isArray(schema.oneOf) || Array.isArray(schema.type)) out.unions += 1;
    if (schema.properties) {
      const req = new Set(schema.required || []);
      for (const [k, v] of Object.entries(schema.properties)) {
        if (!req.has(k)) out.optional += 1;
        budget(v, out);
      }
    }
    if (schema.items) budget(schema.items, out);
    return out;
  };
  const tools = [...DATA_TOOLS, ...V.visualTools()];
  expect(tools.filter((t) => t.function.strict)).toHaveLength(8); // Claude allows 20
  const total = tools.reduce((acc, t) => {
    const b = budget(t.function.parameters);
    return { optional: acc.optional + b.optional, unions: acc.unions + b.unions };
  }, { optional: 0, unions: 0 });
  expect(total).toEqual({ optional: 0, unions: 0 });
});

test("the strict spellings of 'nothing' reach the engine as absent", async () => {
  const { visuals } = turn(staff(30));
  await visuals.run(call("show_figures", { figures: [{ label: "Employees", dataset: "d1", op: "count", column: "", filters: [], unit: "" }] }), { canOpen: open });
  await visuals.run(call("show_table", { title: "Staff", dataset: "d1", columns: [], filters: [], sort_by: "", order: "default" }), { canOpen: open });
  const out = visuals.toJSON();
  expect(out.figures[0]).toMatchObject({ value: 30, unit: null });
  expect(out.tables[0].total).toBe(30);
  expect(out.tables[0].columns.length).toBeGreaterThan(0);
});

// Help Center audit, 09/12/2026: a donut of invoices by status was labelled
// "APPROVED_LOCKED" and "DRAFT", where the screens say "Approved" and "Draft".
describe("a status reads as the screens print it", () => {
  test("in a chart and a table, and only in a column that holds a code", async () => {
    const data = new D.TurnData({ hiddenKeys: [] });
    data.ingest({
      source: "list_final_invoices",
      label: "Final invoices",
      data: [
        { doc_number: "SBX-INV-0001", status: "APPROVED_LOCKED", client: "CIMENCAM", total_ttc: "100" },
        { doc_number: "SBX-INV-0002", status: "DRAFT", client: "SODECOTON", total_ttc: "50" },
      ],
    });
    const v = new V.AnswerVisuals({ data });
    await v.run(call("show_table", { title: "Invoices", dataset: "d1", columns: ["doc_number", "status", "client"], filters: [{ column: "status", op: "eq", value: "APPROVED_LOCKED" }], sort_by: "", order: "default" }), { canOpen: open });
    expect(v.toJSON().tables[0].rows).toEqual([{ doc_number: "SBX-INV-0001", status: "Approved", client: "CIMENCAM" }]);
    data.ingest({ source: "agg", label: "By status", data: [{ status: "APPROVED_LOCKED", n: 1 }, { status: "DRAFT", n: 1 }] });
    await v.run(call("show_chart", { title: "By Status", dataset: "d2", kind: "donut", x: "status", series: [{ column: "n", label: "Invoices" }], unit: null }), { canOpen: open });
    expect(v.toJSON().charts[0].points.map((p) => p.x)).toEqual(["Approved", "Draft"]);
  });
});

// AI-06: told only "do not repeat the rows", the model added them up itself and
// wrote "13 of the 14 milestones are overdue": 11 + 1 + 1 overdue on three
// files, set against the 14 milestones of ONE of them. The totals now come back
// with the table, computed over every row, with the rule to cite only them.
describe("a table hands the model its totals, so it never adds rows itself", () => {
  const files = [
    { file_id: "00000000-0000-4000-8000-000000000001", reference: "SL-A4B7C2D9E3F5-HT", title: "Generators to Garoua", weight_kg: "17316", milestones_total: 14, milestones_overdue: 11 },
    { file_id: "00000000-0000-4000-8000-000000000002", reference: "SL-G8H2J6K3M7N4-SM", title: "Pipes & Fittings", weight_kg: "254866", milestones_total: 1, milestones_overdue: 1 },
    { file_id: "00000000-0000-4000-8000-000000000003", reference: "SL-K5P8Q3R6S2T9-SM", title: "Paint", weight_kg: "9900", milestones_total: 1, milestones_overdue: 1 },
  ];

  test("13 overdue of 16 milestones across three files, never 13 of one file's 14", async () => {
    const data = new D.TurnData({ hiddenKeys: [] });
    data.ingest({ source: "list_operations_files", label: "Operations files", payload: {}, data: files });
    const visuals = new V.AnswerVisuals({ data });
    const res = JSON.parse(await visuals.run(call("show_table", { title: "Operations files", dataset: "d1", columns: ["reference", "title", "weight_kg", "milestones_total", "milestones_overdue"], filters: [], sort_by: "", order: "default" }), { canOpen: open }));
    expect(res.rows).toBe(3);
    expect(res.totals.count).toBe(3);
    expect(res.totals.sums).toEqual({ "Weight Kg": 282082, "Milestones Total": 16, "Milestones Overdue": 13 });
    expect(res.note).toMatch(/Never add rows up yourself, and never set one row's value against a total of several/);
  });

  test("a read that was cut short gives no totals, and says not to total it", async () => {
    const data = new D.TurnData({ hiddenKeys: [] });
    data.ingest({ source: "list_operations_files", label: "Operations files", payload: {}, data: files, complete: false });
    const visuals = new V.AnswerVisuals({ data });
    const res = JSON.parse(await visuals.run(call("show_table", { title: "Files", dataset: "d1", columns: ["title", "milestones_overdue"], filters: [], sort_by: "", order: "default" }), { canOpen: open }));
    expect(res.totals).toBeUndefined();
    expect(res.note).toMatch(/do not total or count these rows/);
  });

  test("the prompt forbids the model's own sums", () => {
    const orch = require("../../src/services/ai/orchestrator.service");
    const p = orch.buildSystemPrompt({ user: { display_name: "Ada" }, mode: "ask", hits: [] });
    expect(p.full).toMatch(/Never add up rows yourself, and never\s+set one record's value against a total of several/);
  });
});
