/**
 * People & HR › Organisation (owner's decision, 4 Dec 2026).
 *
 * The chart's promises, each pinned here:
 *   · every employee in HR records is on it, whether or not they can sign in
 *     (the Security › Scopes organigramme drew only app users);
 *   · a reference the chart cannot draw makes a root, never a missing person;
 *   · a move on the chart is the ordinary employee edit, so its loop refusal
 *     holds, and moving somebody's manager does not empty their department;
 *   · a department head must be somebody on the staff;
 *   · the PDF prints the same people, with dates day-first, each once whatever
 *     the records say, a department's head first.
 */
"use strict";

jest.mock("../../src/modules/master/employees/employees.repo", () => ({
  getBare: jest.fn(),
  wouldCycle: jest.fn(),
  update: jest.fn(),
  listDocuments: jest.fn(async () => []),
}));
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(async () => {}),
  audit: jest.fn(async () => {}),
  resolveActorId: jest.fn(async () => null),
}));

const orgchart = require("../../src/modules/master/employees/employees.orgchart");
const controller = require("../../src/modules/master/employees/employees.controller");
const service = require("../../src/modules/master/employees/employees.service");
const repo = require("../../src/modules/master/employees/employees.repo");
const { withDepartment } = require("../../src/shared/rbac/department-scope");
const scopeService = require("../../src/modules/security/scope/scope.service");
const scopeValidator = require("../../src/modules/security/scope/scope.validator");
const registry = require("../../src/services/documents/templates/registry");
const kit = require("../../src/services/documents/templates/kit");
const paper = require("../helpers/printed-paper");

const DEPTS = [
  { scope_id: "d-hq", code: "HQ", name: "Head Office", parent_scope_id: null, head_employee_id: "p-boss" },
  { scope_id: "d-ops", code: "OPS", name: "Operations", parent_scope_id: "d-hq", head_employee_id: "p-gone" },
];
const PEOPLE = [
  { employee_id: "p-boss", full_name: "Amina Ndongo", job_title: "Managing Director", scope_id: "d-hq", reports_to: null, status: "ACTIVE", has_account: true },
  // A driver with no login: the person the old chart left out.
  { employee_id: "p-driver", full_name: "Brice Tchana", job_title: "Driver", scope_id: "d-ops", reports_to: "p-boss", status: "ACTIVE", has_account: false },
  // A department that is not on the chart, and a manager who is not either.
  { employee_id: "p-guard", full_name: "Joseph Nkou", job_title: "Guard", scope_id: "d-deleted", reports_to: "p-left", status: "SUSPENDED", has_account: false },
];

describe("assemble: every employee, account or not", () => {
  const chart = orgchart.assemble({ departments: DEPTS, people: PEOPLE });

  test("everybody is on the chart, including people with no login", () => {
    expect(chart.people.map((p) => p.employee_id)).toEqual(["p-boss", "p-driver", "p-guard"]);
    expect(chart.people.find((p) => p.employee_id === "p-driver").has_account).toBe(false);
    expect(chart.totals).toMatchObject({ people: 3, without_account: 2, departments: 2, without_department: 1 });
  });

  test("a department or manager not on the chart makes a root, not a missing person", () => {
    const guard = chart.people.find((p) => p.employee_id === "p-guard");
    expect(guard.scope_id).toBeNull();
    expect(guard.reports_to).toBeNull();
  });

  test("a head who is not among the people reads as no head", () => {
    expect(chart.departments.find((d) => d.scope_id === "d-hq").head_employee_id).toBe("p-boss");
    expect(chart.departments.find((d) => d.scope_id === "d-ops").head_employee_id).toBeNull();
  });

  test("headcount counts the people placed in each department", () => {
    expect(chart.departments.find((d) => d.scope_id === "d-ops").headcount).toBe(1);
  });

  test("somebody Active before their first day is marked, and the date itself stays out", () => {
    const [early, here] = orgchart.assemble({ people: [{ ...PEOPLE[0], not_started: true, hired_on: "2027-01-18" }, PEOPLE[1]] }).people;
    expect(early.not_started).toBe(true);
    expect(early).not.toHaveProperty("hired_on");
    expect(here.not_started).toBe(false);
  });

  test("the people read starts from employee, not from app users", async () => {
    const client = { query: jest.fn(async () => ({ rows: PEOPLE })) };
    await orgchart.peopleRows(client);
    const sql = client.query.mock.calls.map(([q]) => q).find((q) => /FROM employee e/.test(q));
    expect(sql).toMatch(/FROM employee e/);
    expect(sql).not.toMatch(/user_scope/);
    // The login is reported, never required.
    expect(sql).toMatch(/EXISTS \(SELECT 1 FROM app_user/);
    expect(sql).toMatch(/status <> 'TERMINATED'/);
  });
});

describe("GET /employees/org-chart", () => {
  test("departments and people both from the env schema (15460), never from LIVE", async () => {
    const order = [];
    const req = {
      identityDb: jest.fn(async () => {
        throw new Error("the chart must not read LIVE's departments in TEST");
      }),
      tenantDb: jest.fn(async (fn) => {
        order.push("tenant");
        return fn({ query: async (sql) => ({ rows: /company_wall/.test(sql) ? [] : /FROM scope/.test(sql) ? DEPTS : PEOPLE }) });
      }),
      query: {},
    };
    const res = { json: jest.fn() };
    await controller.orgChart(req, res, (e) => { throw e; });
    // The chart and the person-card fields, on one connection.
    expect(order).toEqual(["tenant"]);
    expect(req.identityDb).not.toHaveBeenCalled();
    const { data } = res.json.mock.calls[0][0];
    expect(data.people).toHaveLength(3);
    expect(data.people.some((p) => !p.has_account)).toBe(true);
  });
});

/* Seen while filming, 23/12/2026: the chart read TEST and its card read LIVE,
   so somebody added in TEST answered "Person not found" from their own chart. */
describe("GET /employees/org-chart/people/:employeeId", () => {
  const ID = "22222222-2222-4222-8222-222222222222";
  const ME = "33333333-3333-4333-8333-333333333333";
  const read = async (row) => {
    const order = [];
    const connection = (name, sharedRows) => async (fn) => {
      order.push(name);
      return fn({
        query: async (sql) => {
          if (/FROM employee e\s+LEFT JOIN LATERAL/.test(sql)) return { rows: name === "mode" ? [row] : [] };
          if (/count\(\*\) OVER/.test(sql)) return { rows: sharedRows };
          return { rows: [] };
        },
      });
    };
    const req = {
      params: { employeeId: ID },
      user: { user_id: ME },
      tenantDb: connection("mode", []),
      identityDb: connection("live", [{ group_id: "g1", name: "Ops", total: "1" }]),
    };
    const res = { json: jest.fn() };
    await controller.orgChartPerson(req, res, (e) => { throw e; });
    return { order, data: res.json.mock.calls[0][0].data };
  };

  test("the record comes from the mode on screen, what is shared in chat from LIVE", async () => {
    const { order, data } = await read({ employee_id: ID, user_id: "44444444-4444-4444-8444-444444444444", full_name: "Estelle", department_name: "Import" });
    expect(order).toEqual(["mode", "live"]);
    expect(data).toMatchObject({ full_name: "Estelle", department: "Import", shared: { groups: [{ group_id: "g1", name: "Ops" }] } });
  });

  test("somebody with no login has a card, and shares nothing", async () => {
    const { data } = await read({ employee_id: ID, user_id: null, full_name: "Estelle" });
    expect(data).toMatchObject({ full_name: "Estelle", has_account: false, shared: null });
  });
});

describe("the person card: photo, work contacts, login and presence", () => {
  const CARDS = [
    { employee_id: "p-boss", avatar_ref: "/media/amina.jpg", email: "amina@smartls.cm", phone_mobile: "+237 600 000 000", phone_desk: null, user_id: "u-amina", presence_hidden: false, last_seen_at: "2026-12-04T09:00:00.000Z" },
    { employee_id: "p-driver", avatar_ref: null, email: null, phone_mobile: null, phone_desk: null, user_id: null, presence_hidden: false, last_seen_at: null },
    // Somebody who chose to hide when they were last here.
    { employee_id: "p-guard", avatar_ref: null, email: null, phone_mobile: null, phone_desk: null, user_id: "u-joseph", presence_hidden: true, last_seen_at: "2026-12-04T10:00:00.000Z" },
  ];
  const base = orgchart.assemble({ departments: DEPTS, people: PEOPLE });
  const merged = orgchart.withCards(base, CARDS);

  test("withCards adds the photo, the work contacts and the login to each person", () => {
    const boss = merged.people.find((p) => p.employee_id === "p-boss");
    expect(boss).toMatchObject({ avatar_ref: "/media/amina.jpg", email: "amina@smartls.cm", phone_mobile: "+237 600 000 000", user_id: "u-amina" });
    expect(boss.last_seen_at).toBe("2026-12-04T09:00:00.000Z");
  });

  test("a member who hides their presence has no last seen", () => {
    const guard = merged.people.find((p) => p.employee_id === "p-guard");
    expect(guard.presence_hidden).toBe(true);
    expect(guard.last_seen_at).toBeNull();
  });

  test("the plain chart, which the PDF and the AI read, carries no contact at all", () => {
    for (const p of base.people) {
      expect(p).not.toHaveProperty("email");
      expect(p).not.toHaveProperty("phone_mobile");
      expect(p).not.toHaveProperty("user_id");
    }
  });

  test("the card read leaves out the personal email and the WhatsApp number", async () => {
    const client = { query: jest.fn(async () => ({ rows: CARDS })) };
    await orgchart.cardRows(client);
    const sql = client.query.mock.calls[0][0];
    expect(sql).toMatch(/e\.email/);
    expect(sql).not.toMatch(/personal_email|phone_whatsapp|base_salary|bank_block|cnps/);
    // Presence honours the member's own choice, as the colleague directory does.
    expect(sql).toMatch(/hide_last_seen/);
    expect(sql).toMatch(/status <> 'TERMINATED'/);
  });

  test("online now asks only for the logins it is given, and never errors the chart", async () => {
    const exec = jest.fn(async () => [[null, 1], [null, 0]]);
    const redis = { pipeline: () => ({ zcount: jest.fn(), exec }) };
    expect(await orgchart.onlineNow({ slug: "smart", env: "live", userIds: ["u-amina", "u-joseph"], redis })).toEqual({ "u-amina": true, "u-joseph": false });
    expect(await orgchart.onlineNow({ slug: "smart", env: "live", userIds: [], redis })).toEqual({});
    const broken = { pipeline: () => { throw new Error("redis down"); } };
    expect(await orgchart.onlineNow({ slug: "smart", env: "live", userIds: ["u-amina"], redis: broken })).toEqual({});
  });

  test("GET /employees/org-chart/presence leaves out anybody who hides their presence", async () => {
    const asked = [];
    const spy = jest.spyOn(orgchart, "onlineNow").mockImplementation(async ({ userIds }) => {
      asked.push(...userIds);
      return Object.fromEntries(userIds.map((u) => [u, true]));
    });
    const req = {
      tenant: { slug: "smart" },
      env: "live",
      tenantDb: jest.fn(async (fn) => fn({ query: async (sql) => ({ rows: /company_wall/.test(sql) ? [] : CARDS }) })),
    };
    const res = { json: jest.fn() };
    await controller.orgChartPresence(req, res, (e) => { throw e; });
    spy.mockRestore();
    // Amina has a login and shows it; Brice has none; Joseph hides his.
    expect(asked).toEqual(["u-amina"]);
    expect(res.json.mock.calls[0][0]).toEqual({ data: { online: { "u-amina": true } } });
  });
});

describe("a move on the chart is the ordinary employee edit", () => {
  beforeEach(() => {
    repo.getBare.mockReset();
    repo.wouldCycle.mockReset();
    repo.update.mockReset();
  });

  test("dragging a manager onto somebody who reports to them is refused as a loop", async () => {
    repo.getBare.mockImplementation(async (_c, id) => ({ employee_id: id, full_name: id === "p-boss" ? "Amina Ndongo" : "Brice Tchana", reports_to: null }));
    repo.wouldCycle.mockResolvedValue(true);
    await expect(
      service.update({}, { id: "p-boss", patch: { reports_to: "p-driver" }, actor: {} }),
    ).rejects.toMatchObject({ code: "REPORTING_CYCLE", status: 422 });
    expect(repo.update).not.toHaveBeenCalled();
  });

  test("nobody becomes their own manager", async () => {
    repo.getBare.mockResolvedValue({ employee_id: "p-boss", reports_to: null });
    await expect(
      service.update({}, { id: "p-boss", patch: { reports_to: "p-boss" }, actor: {} }),
    ).rejects.toMatchObject({ code: "REPORTING_CYCLE" });
  });

  test("a manager-only patch leaves the department alone", async () => {
    const req = { tenantDb: jest.fn(), identityDb: jest.fn() };
    const body = { reports_to: "p-boss" };
    expect(await withDepartment(req, body)).toBe(body);
    expect(req.tenantDb).not.toHaveBeenCalled();
  });

  test("a department patch resolves the scope in the mode's own schema (15460) and refreshes the name", async () => {
    const req = {
      identityDb: jest.fn(),
      tenantDb: jest.fn(async (fn) => fn({ query: async () => ({ rows: [{ scope_id: "d-ops", name: "Operations" }] }) })),
    };
    expect(await withDepartment(req, { scope_id: "d-ops" })).toEqual({ scope_id: "d-ops", department: "Operations" });
    expect(req.identityDb).not.toHaveBeenCalled();
  });
});

describe("a department's head", () => {
  test("the body is strict: one employee id, or null to clear", () => {
    const { head } = scopeValidator.schemas;
    expect(head.safeParse({ employee_id: null }).success).toBe(true);
    expect(head.safeParse({ employee_id: "8f14e45f-ceea-4c7d-9a5e-1a2b3c4d5e6f" }).success).toBe(true);
    expect(head.safeParse({ head_id: "8f14e45f-ceea-4c7d-9a5e-1a2b3c4d5e6f" }).success).toBe(false);
  });

  test("somebody who has left cannot head a department", async () => {
    const left = { query: async () => ({ rows: [{ status: "TERMINATED" }] }) };
    await expect(scopeService.assertHeadOnStaff(left, "x")).rejects.toMatchObject({ code: "UNKNOWN_EMPLOYEE", status: 422 });
    const nobody = { query: async () => ({ rows: [] }) };
    await expect(scopeService.assertHeadOnStaff(nobody, "x")).rejects.toMatchObject({ code: "UNKNOWN_EMPLOYEE" });
    const here = { query: async () => ({ rows: [{ status: "ACTIVE" }] }) };
    await expect(scopeService.assertHeadOnStaff(here, "x")).resolves.toBeUndefined();
  });
});

describe("one company's part of the chart, on a paper that may be passed on", () => {
  const depts = [
    { scope_id: "top", name: "Head Office", parent_scope_id: null },
    { scope_id: "ops", name: "South Operations", parent_scope_id: "top" },
    { scope_id: "fin", name: "Finance", parent_scope_id: "top", entity_id: "north" },
    { scope_id: "new", name: "Nobody Yet", parent_scope_id: "top" },
  ];
  const people = [{ employee_id: "a", scope_id: "fin", entity_id: "north" }, { employee_id: "s", scope_id: "ops", entity_id: "south" }];
  const names = (id) => orgchart.ofCompany({ departments: depts, people }, id).departments.map((d) => d.scope_id);

  test("keeps its people, their departments and what those hang from", () => {
    expect(names("north")).toEqual(["top", "fin"]);
    expect(names("south")).toEqual(["top", "ops"]);
    expect(orgchart.ofCompany({ departments: depts, people }, "north").people.map((p) => p.employee_id)).toEqual(["a"]);
  });

  test("a reader of both companies must say which one", async () => {
    const both = [{ entity_id: "north", name: "North" }, { entity_id: "south", name: "South" }];
    const rows = (sql) => (/company_wall/.test(sql) ? both : /FROM scope/.test(sql) ? depts : people);
    const req = { tenantDb: (fn) => fn({ query: async (sql) => ({ rows: rows(sql) }) }), query: { entity_id: "elsewhere" } };
    await new Promise((done) => {
      controller.orgChartPdf(req, {}, (e) => { expect(e).toMatchObject({ code: "COMPANY_NEEDED", status: 422 }); done(); });
    });
  });
});

describe("the PDF", () => {
  const tpl = registry.get("ORG_CHART");
  const chart = { ...orgchart.assemble({ departments: DEPTS, people: PEOPLE }), generated_on: "2026-12-04" };

  const print = (data, language = "en") => tpl.build({ ...chart, ...data }, kit.mergeCfg({}, { language }), { legal_name: "Demo Freight SARL" });
  /** The rows of the sheet's two tables: who works where, and who reports to whom. */
  const tables = (html) => html.split('<div class="s-t">').slice(1).map((one) => [...one.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((m) => paper.text(m[1])));

  test("prints every person, the department tree and a day-first date", () => {
    const html = print();
    for (const p of PEOPLE) expect(html).toContain(p.full_name);
    expect(html).toContain("Head Office");
    expect(html).toContain("Reporting Lines");
    expect(html).toContain("No Department");
    expect(html).toContain("04/12/2026");
    expect(html).not.toContain("2026-12-04");
  });

  test("in French, the sheet is French", () => {
    const html = print({}, "fr");
    expect(html).toContain("Organigramme");
    expect(html).toContain("Liens hiérarchiques");
    expect(html).not.toContain("Reporting Lines");
  });

  const staff = (list) => list.map((p) => ({ job_title: "Agent", scope_id: "d-ops", reports_to: null, status: "ACTIVE", has_account: true, ...p }));

  test("each department says who heads it and how many work there; its head comes first, then the others by name", () => {
    const departments = [DEPTS[0], { ...DEPTS[1], head_employee_id: "p-zoe" }];
    const people = [...PEOPLE.slice(0, 1), ...staff([{ employee_id: "p-abel", full_name: "Abel Biya" }, { employee_id: "p-zoe", full_name: "Zoe Ewane" }, { employee_id: "p-marc", full_name: "Marc Dibango" }])];
    const [rows] = tables(print({ ...orgchart.assemble({ departments, people }) }));
    const from = rows.findIndex((r) => r.startsWith("Operations"));
    expect(rows[from]).toBe("Operations OPS · Head: Zoe Ewane · 3 people");
    expect(rows.slice(from + 1, from + 4)).toEqual(["Zoe Ewane Agent", "Abel Biya Agent", "Marc Dibango Agent"]);
    expect(rows[1]).toBe("Head Office HQ · Head: Amina Ndongo · 1 person");
  });

  test("two people who report to each other are printed once each, and the sheet still comes out", () => {
    const people = staff([{ employee_id: "p-1", full_name: "Abel Biya", reports_to: "p-2" }, { employee_id: "p-2", full_name: "Zoe Ewane", reports_to: "p-1" }]);
    const html = print({ departments: DEPTS, people, totals: { people: 2, departments: 2 } });
    const [, lines] = tables(html);
    expect(lines.slice(1).sort()).toEqual(["Abel Biya Agent Operations", "Zoe Ewane Agent Operations"]);
  });

  test("the other company's CEO comes first in both tables, is not counted, and keeps who reports to them", () => {
    const people = staff([{ employee_id: "p-1", full_name: "Abel Biya", reports_to: "c-1" }]);
    const ceos = [{ employee_id: "c-1", full_name: "Zara Sarr", job_title: "Chief Executive", company: "South Freight", user_id: "u" }];
    const data = orgchart.assemble({ departments: DEPTS, people, ceos });
    expect(data.totals.people).toBe(1);
    expect(data.ceos).toEqual([{ employee_id: "c-1", full_name: "Zara Sarr", job_title: "Chief Executive", company: "South Freight" }]);
    const [places, lines] = tables(print(data));
    expect(places[1]).toBe("Zara Sarr Chief Executive, South Freight");
    expect(lines.slice(1)).toEqual(["Zara Sarr Chief Executive, South Freight", "Abel Biya Agent Operations"]);
  });

  test("a small company fits one page; a large one repeats its headings and numbers its pages", () => {
    const crowd = (n) => staff(Array.from({ length: n }, (_, i) => ({ employee_id: `p-${i}`, full_name: `Person Number ${i + 1}`, reports_to: i ? `p-${Math.floor((i - 1) / 6)}` : null })));
    const sheets = (n) => print({ ...orgchart.assemble({ departments: DEPTS, people: crowd(n) }) }).split('<div class="sheet"').slice(1);
    expect(sheets(12)).toHaveLength(1);
    const long = sheets(120);
    expect(long.length).toBeGreaterThan(1);
    long.forEach((page, i) => {
      expect(paper.text(page)).toContain(`Page ${i + 1} / ${long.length}`);
      expect(page).toContain("<thead>");
    });
    expect(long.join("").match(/Person Number 120\b/g)).toHaveLength(2); // once in each table
  });
});
