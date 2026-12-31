"use strict";
/**
 * The assistant's data engine (`datasets.js`, `data-tools.js`,
 * `read-runner.js`) and the defect it exists to close.
 *
 * TRACKER B-13 (SmartLS demonstration, 3 Dec 2026). "How many employees does
 * SmartLS have" came back as three names and "truncated mid-entry": every read
 * was `JSON.stringify(rows).slice(0, 6000)`, about three employees, cut inside
 * the fourth, with no total. These pin the replacement:
 *   · the model sees the COUNT and every column's figures over all rows;
 *   · what it sees is valid JSON of bounded size, however big the read;
 *   · lists are read in full (paged), not stopped at the service's 50;
 *   · salary and the other masked fields are hidden from a masked reader,
 *     including from the totals.
 */
const D = require("../../src/services/ai/datasets");
const { runDataTool, DATA_TOOLS } = require("../../src/services/ai/data-tools");
const { runRead } = require("../../src/services/ai/read-runner");

const DEPTS = ["Operations", "Finance", "Human Resources", "Sales", "Warehouse"];
/** An employee row as `list_employees` returns it: every column, about 2 KB of JSON. */
const employee = (i) => ({
  employee_id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
  staff_no: String(i).padStart(4, "0"),
  full_name: `Employee ${i}`,
  job_title: i % 4 === 0 ? "Manager" : "Officer",
  department: DEPTS[i % DEPTS.length],
  employment_type: i % 3 ? "PERMANENT" : "CONTRACT",
  base_salary: String(200000 + i * 1500) + ".00",
  salary_currency: "XAF",
  hire_date: `20${String(18 + (i % 8)).padStart(2, "0")}-0${1 + (i % 9)}-1${i % 9}`,
  is_active: i % 10 !== 0,
  cnps_number: `CN${String(i).padStart(9, "0")}`,
  bank_block: { bank: "Afriland", account: "x".repeat(40) },
  residence_address: "Rue " + "x".repeat(120),
  entity_name: "SmartLS Cameroon",
  notes: "y".repeat(600),
});
const staff = (n) => Array.from({ length: n }, (_, i) => employee(i + 1));

describe("the digest: what the model is shown of a read", () => {
  test("B-13: 137 employees arrive as a count and figures, as valid JSON, never cut", () => {
    const rows = staff(137);
    expect(JSON.stringify(rows).length).toBeGreaterThan(6000 * 20); // what used to be sliced to 6 000
    const data = new D.TurnData();
    const { text, dataset } = data.ingest({ source: "list_employees", label: "Employees", data: rows });
    const view = JSON.parse(text); // valid JSON: not a string cut mid-row
    expect(text.length).toBeLessThanOrEqual(D.DIGEST_MAX_CHARS);
    expect(view.rows).toBe(137);
    expect(view.complete).toBe(true);
    const dept = view.columns.find((c) => c.name === "department");
    expect(dept.top).toEqual(expect.arrayContaining([["Operations", 27], ["Finance", 28]]));
    const salary = view.columns.find((c) => c.name === "base_salary");
    expect(salary.type).toBe("number");
    expect(salary.sum).toBeCloseTo(rows.reduce((a, r) => a + Number(r.base_salary), 0), 2);
    // A staff number with a leading zero is a code, not a quantity.
    expect(view.columns.find((c) => c.name === "staff_no").type).toBe("text");
    expect(dataset.rows).toHaveLength(137);
  });

  test("however wide and long the read, the digest sheds detail and stays valid", () => {
    const wide = staff(3000).map((r) => ({ ...r, ...Object.fromEntries(Array.from({ length: 60 }, (_, k) => [`extra_${k}`, "z".repeat(70)])) }));
    const data = new D.TurnData();
    const { text } = data.ingest({ source: "list_employees", label: "Employees", data: wide });
    expect(text.length).toBeLessThanOrEqual(D.DIGEST_MAX_CHARS);
    expect(JSON.parse(text).rows).toBe(3000);
  });

  test("a masked reader: salary and bank details are hidden, named as hidden, and cannot be summed", () => {
    const data = new D.TurnData({ hiddenKeys: ["base_salary", "bank_block"] });
    const rows = staff(40).map((r) => ({ ...r, base_salary: null, bank_block: null })); // what maskData leaves
    const view = JSON.parse(data.ingest({ source: "list_employees", label: "Employees", data: rows }).text);
    expect(view.columns.find((c) => c.name === "base_salary")).toEqual({ name: "base_salary", type: "text", hidden: true });
    expect(view.hidden_for_this_user).toEqual(expect.arrayContaining(["Base Salary", "Bank Block"]));
    expect(JSON.stringify(view.sample)).not.toContain("base_salary");
    const agg = JSON.parse(runDataTool(data, { function: { name: "aggregate_data", arguments: JSON.stringify({ dataset: "d1", group_by: null, date_bucket: null, metrics: [{ op: "sum", column: "base_salary" }], filters: null, sort_by: null, descending: null, limit: null }) } }));
    expect(agg.error).toMatch(/hidden for this user/);
  });

  test("one record with a long list inside: the list becomes its own dataset", () => {
    const dossier = { ref: "SBX-2026-0001", client_name: "SODECOTON", cost_lines: Array.from({ length: 30 }, (_, i) => ({ label: `Line ${i}`, amount: String(1000 * i) + ".00" })) };
    const data = new D.TurnData();
    const view = JSON.parse(data.ingest({ source: "get_operations_file", label: "Operations file", data: dossier }).text);
    expect(view.ref).toBe("SBX-2026-0001");
    expect(view.cost_lines).toMatchObject({ dataset: "d1", rows: 30 });
    expect(data.get("d1").rows).toHaveLength(30);
  });
});

describe("the data tools", () => {
  const call = (name, args) => ({ function: { name, arguments: JSON.stringify(args) } });
  const base = { columns: null, filters: null, sort_by: null, descending: null, limit: null, offset: null };

  test("both are strict, and every property is required (strict mode's rule)", () => {
    for (const t of DATA_TOOLS) {
      expect(t.function.strict).toBe(true);
      const p = t.function.parameters;
      expect(p.additionalProperties).toBe(false);
      expect(p.required.sort()).toEqual(Object.keys(p.properties).sort());
    }
  });

  test("aggregate_data: headcount by department, over EVERY row", () => {
    const data = new D.TurnData();
    data.ingest({ source: "list_employees", label: "Employees", data: staff(137) });
    const out = JSON.parse(runDataTool(data, call("aggregate_data", { dataset: "d1", group_by: ["department"], date_bucket: null, metrics: [{ op: "count", column: null }], filters: null, sort_by: null, descending: null, limit: null })));
    expect(out.dataset).toBe("d1a1");
    expect(out.rows.reduce((a, r) => a + r.count, 0)).toBe(137);
    expect(out.rows[0].count).toBeGreaterThanOrEqual(out.rows[out.rows.length - 1].count);
  });

  test("aggregate_data: hires per year read oldest to newest", () => {
    const data = new D.TurnData();
    data.ingest({ source: "list_employees", label: "Employees", data: staff(80) });
    const out = JSON.parse(runDataTool(data, call("aggregate_data", { dataset: "d1", group_by: ["hire_date"], date_bucket: "year", metrics: [{ op: "count", column: null }], filters: null, sort_by: null, descending: null, limit: null })));
    const years = out.rows.map((r) => r.hire_date);
    expect(years).toEqual([...years].sort());
  });

  test("query_data: filters, sorts, pages, and says how many more there are", () => {
    const data = new D.TurnData();
    data.ingest({ source: "list_employees", label: "Employees", data: staff(137) });
    const out = JSON.parse(runDataTool(data, call("query_data", { ...base, dataset: "d1", columns: ["full_name", "job_title"], filters: [{ column: "job_title", op: "eq", value: "manager" }], sort_by: "full_name", limit: 5 })));
    expect(out.matched).toBe(34);
    expect(out.rows).toHaveLength(5);
    expect(out.more).toMatch(/29 more rows/);
  });

  test("a wrong column is answered with the columns that exist, never a crash", () => {
    const data = new D.TurnData();
    data.ingest({ source: "list_employees", label: "Employees", data: staff(5) });
    const out = JSON.parse(runDataTool(data, call("query_data", { ...base, dataset: "d1", sort_by: "salary" })));
    expect(out.error).toMatch(/no column "salary".*base_salary/);
    expect(JSON.parse(runDataTool(data, call("query_data", { ...base, dataset: "d9" }))).error).toMatch(/No dataset "d9"/);
  });
});

describe("runRead: the whole list, as this person may see it", () => {
  const ALL = staff(437);
  /** A list service that pages like `query-helpers.page`: default 50, at most 200. */
  const pagedService = jest.fn(async ({ payload }) => {
    const limit = Math.min(Math.max(parseInt(payload.limit, 10) || 50, 1), 200);
    const offset = Math.max(parseInt(payload.offset, 10) || 0, 0);
    return { data: ALL.slice(offset, offset + limit) };
  });

  test("pages through to the end instead of stopping at the first 50", async () => {
    const got = await runRead({ fn: pagedService, client: {}, user: {}, payload: { department: "x" }, actionKey: "list_employees" });
    expect(got.data).toHaveLength(437);
    expect(got.complete).toBe(true);
    expect(pagedService).toHaveBeenCalledTimes(3); // 200 + 200 + 37
    expect(pagedService.mock.calls[1][0].payload).toEqual({ department: "x", limit: 200, offset: 200 });
  });

  test("a service that ignores offset is not counted twice", async () => {
    const stuck = jest.fn(async () => ({ data: ALL.slice(0, 200) }));
    const got = await runRead({ fn: stuck, client: {}, user: {}, payload: {}, actionKey: "list_employees" });
    expect(got.data).toHaveLength(200);
    expect(got.complete).toBe(false); // it may hold more: the digest says so
    expect(stuck).toHaveBeenCalledTimes(2);
  });

  test("the field mask is applied to what the assistant reads (salary, bank block)", async () => {
    const got = await runRead({ fn: pagedService, client: {}, user: {}, payload: {}, actionKey: "list_employees", maskedKeys: ["employee.salary"] });
    expect(got.data[0].base_salary).toBeNull();
    expect(got.data[0].bank_block).toBeNull();
    expect(got.data[0].full_name).toBe("Employee 1");
  });

  test("a read the model paged itself, or a single record, is run once as asked", async () => {
    const one = jest.fn(async () => ({ data: employee(7) }));
    await runRead({ fn: one, client: {}, user: {}, payload: { id: "x" }, actionKey: "get_employee" });
    await runRead({ fn: pagedService, client: {}, user: {}, payload: { limit: 10 }, actionKey: "list_employees" });
    expect(one).toHaveBeenCalledTimes(1);
    expect(pagedService.mock.calls[pagedService.mock.calls.length - 1][0].payload).toEqual({ limit: 10 });
  });

  test("what was said and never looked at comes with the answer, unless the answer is that there is none", async () => {
    const deaf = (rows) => async () => ({ data: rows, unused: ["client"], takes: ["client_id"] });
    const ask = (rows, actionKey) => runRead({ fn: deaf(rows), client: {}, user: {}, payload: { client: "Ada" }, actionKey });
    expect(await ask(staff(3), "list_employees")).toMatchObject({ unused: ["client"], takes: ["client_id"] });
    expect(await ask({ kpis: 3 }, "employee_kpis")).toMatchObject({ unused: ["client"], takes: ["client_id"] });
    expect(await ask([], "list_employees")).not.toHaveProperty("unused");
    expect(await ask([], "employee_kpis")).not.toHaveProperty("unused");
  });

  test("a read that is not paged says when it may be a page: at a page's own length, or at the few asked for", async () => {
    const whole = async (data, payload = {}, actionKey = "client_mail_timeline") => (await runRead({ fn: async () => ({ data }), client: {}, user: {}, payload, actionKey })).complete;
    expect(await whole(staff(100))).toBe(false);
    expect(await whole(staff(99))).toBe(true);
    expect(await whole({ rows: staff(50), total: 50 })).toBe(true);
    expect(await whole({ rows: staff(50), total: 120 })).toBe(false);
    expect(await whole(staff(10), { limit: 10 }, "list_employees")).toBe(false);
    expect(await whole(staff(7), { limit: 10 }, "list_employees")).toBe(true);
    // A list inside one record, cut at a page, says so in its own digest.
    const data = new D.TurnData();
    data.ingest({ source: "get_client", label: "Client", data: { name: "Ada", letters: staff(100), files: staff(12) } });
    expect(data.list().map((ds) => [ds.path, ds.complete])).toEqual([["letters", false], ["files", true]]);
  });

  test("what a figure covers is in its digest", () => {
    const data = new D.TurnData();
    const { text } = data.ingest({ source: "get_trial_balance", label: "Trial balance", data: { covers: "Alpha SARL, every date in the books", rows: staff(3) } });
    expect(JSON.parse(text)).toMatchObject({ dataset: "d1", covers: "Alpha SARL, every date in the books", rows: 3 });
  });
});

describe("Claude's strict-schema budget", () => {
  /**
   * Claude refuses a whole request ("Schema is too complex for compilation",
   * HTTP 400) past 24 optional or 16 union-typed parameters across ALL strict
   * tools. That 400 would not look like an error: every question would quietly
   * fall back to Gemini. So the strict tools carry NONE of either, and this
   * walks every schema to keep it that way.
   */
  function budget(schema, out = { optional: 0, unions: 0 }) {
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
    for (const alt of schema.anyOf || []) budget(alt, out);
    return out;
  }

  test("the data tools have no optional and no union-typed parameters", () => {
    const total = { optional: 0, unions: 0 };
    for (const t of DATA_TOOLS) {
      const b = budget(t.function.parameters);
      total.optional += b.optional;
      total.unions += b.unions;
    }
    expect(total).toEqual({ optional: 0, unions: 0 });
  });

  test("'nothing' is spelled as an empty value, and the engine reads it as absent", () => {
    const data = new D.TurnData();
    data.ingest({ source: "list_employees", label: "Employees", data: staff(40) });
    const agg = JSON.parse(runDataTool(data, { function: { name: "aggregate_data", arguments: JSON.stringify({ dataset: "d1", group_by: ["hire_date"], date_bucket: "year", metrics: [{ op: "count", column: "" }], filters: [], sort_by: "", order: "default", limit: 0 }) } }));
    const years = agg.rows.map((r) => r.hire_date);
    expect(years).toEqual([...years].sort()); // default for time: oldest first
    const newest = JSON.parse(runDataTool(data, { function: { name: "aggregate_data", arguments: JSON.stringify({ dataset: "d1", group_by: ["hire_date"], date_bucket: "year", metrics: [{ op: "count", column: "" }], filters: [], sort_by: "", order: "desc", limit: 0 }) } }));
    expect(newest.rows[0].hire_date).toBe(years[years.length - 1]);
    const q = JSON.parse(runDataTool(data, { function: { name: "query_data", arguments: JSON.stringify({ dataset: "d1", columns: [], filters: [{ column: "is_active", op: "eq", value: "true" }], sort_by: "", order: "default", limit: 0, offset: 0 }) } }));
    expect(q.matched).toBe(staff(40).filter((r) => r.is_active).length);
    expect(q.returned).toBe(Math.min(50, q.matched));
  });
});

// Help Center audit, 09/12/2026: AI answer tables headed "Total ttc", "Vat
// total" and "Payment due on". A column header is chrome: Title Case, with the
// product's abbreviations in capitals.
test("column labels are Title Case, with abbreviations kept in capitals", () => {
  const { labelOf } = require("../../src/services/ai/datasets");
  expect(labelOf("total_ttc")).toBe("Total TTC");
  expect(labelOf("vat_total")).toBe("VAT Total");
  expect(labelOf("service_ht")).toBe("Service HT");
  expect(labelOf("payment_due_on")).toBe("Payment Due On");
  expect(labelOf("days_in_transit")).toBe("Days in Transit");
  expect(labelOf("niu")).toBe("NIU");
});
