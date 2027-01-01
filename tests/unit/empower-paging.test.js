"use strict";
/**
 * The paged lists behind Empower (People & HR), 5 Dec 2026: staff, contracts,
 * attendance, candidates, vacancies, the talent pool, payroll runs, deductions,
 * leave, procedures and the hand-added bench.
 *
 * Every one of these used to stop at 50 rows without saying so (`page()`
 * clamps), and the screens searched, filtered and counted what had arrived.
 *
 * WHAT THESE PIN, for every list
 *
 *   - It asks for its slice (`LIMIT $1 OFFSET $2`) and reports the TRUE total,
 *     with the helper column taken off the rows.
 *   - What the person typed or chose is a bound parameter, never SQL text.
 *   - The order has a tiebreaker, so a page boundary never repeats or skips a
 *     row when two rows share the sort value.
 *
 * and, where there is one, the part that is easy to get wrong:
 *
 *   - Contracts are paged as ENGAGEMENTS, so a renewal is never cut away from
 *     the term it replaced.
 *   - The Deductions figures and the vacancy counts are over everything, not
 *     the page in view.
 *   - `limit` is the signal for a page; without it every list answers as it
 *     always did.
 */

jest.mock("../../src/shared/events/emit", () => ({
  audit: jest.fn(async () => {}),
  emitEvent: jest.fn(async () => {}),
  resolveActorId: jest.fn(async () => "user-1"),
}));

const employees = require("../../src/modules/master/employees/employees.repo");
const contracts = require("../../src/modules/hr/hr_contract/hr_contract.repo");
const attendance = require("../../src/modules/hr/attendance/attendance.repo");
const candidates = require("../../src/modules/hr/candidate/candidate.repo");
const candidateService = require("../../src/modules/hr/candidate/candidate.service");
const vacancies = require("../../src/modules/hr/vacancy/vacancy.repo");
const talentPool = require("../../src/modules/hr/talent_pool/talent_pool.repo");
const payroll = require("../../src/modules/hr/payroll/payroll.repo");
const advances = require("../../src/modules/hr/payroll/salary_advance.service");
const advanceRequests = require("../../src/modules/hr/payroll/advance_request.repo");
const leave = require("../../src/modules/hr/leave_allowance/leave_allowance.repo");
const sops = require("../../src/modules/hr/sop_onboarding/sop_onboarding.repo");
const { sendListOrPage } = require("../../src/shared/http/paged");

function fake(rows) {
  const calls = [];
  return {
    calls,
    query: jest.fn(async (sql, params = []) => {
      calls.push({ sql, params });
      return { rows };
    }),
  };
}

const sliced = (calls) => calls[0].params.slice(0, 2);

describe("sendListOrPage", () => {
  const res = () => {
    const r = { headers: {}, body: undefined };
    r.set = (k, v) => { r.headers[k] = v; return r; };
    r.json = (b) => { r.body = b; return r; };
    return r;
  };

  it("answers with the whole list, as before, when no limit was asked for", async () => {
    const out = res();
    const page = jest.fn();
    await sendListOrPage({ query: {} }, out, { whole: async () => [1, 2, 3], page });
    expect(out.body).toEqual({ data: [1, 2, 3] });
    expect(out.headers["X-Total-Count"]).toBeUndefined();
    expect(page).not.toHaveBeenCalled();
  });

  it("answers with a page and its true total when a limit was asked for", async () => {
    const out = res();
    const whole = jest.fn();
    await sendListOrPage({ query: { limit: "25" } }, out, { whole, page: async () => ({ rows: [1], total: 61 }) });
    expect(out.body).toEqual({ data: [1] });
    expect(out.headers["X-Total-Count"]).toBe("61");
    expect(whole).not.toHaveBeenCalled();
  });
});

describe("employees.repo", () => {
  it("pages the staff list, counts every match, and breaks ties by id", async () => {
    const client = fake([
      { employee_id: "e1", full_name: "Ada", _total: "88" },
      { employee_id: "e2", full_name: "Bo", _total: "88" },
    ]);
    const out = await employees.listPage(client, { limit: "25", offset: "50" });
    expect(sliced(client.calls)).toEqual([25, 50]);
    expect(out.total).toBe(88);
    expect(out.rows[0]).not.toHaveProperty("_total");
    expect(client.calls[0].sql).toMatch(/e\.full_name ASC, e\.employee_id ASC/);
  });

  it("keeps the whole-list read returning rows only", async () => {
    const client = fake([{ employee_id: "e1", _total: "1" }]);
    const rows = await employees.list(client, { limit: "25" });
    expect(Array.isArray(rows)).toBe(true);
    expect(rows[0]).toEqual({ employee_id: "e1" });
  });

  it("builds the department filter from the people, not from the first page", async () => {
    const client = fake([{ department: "Operations", people: 12 }]);
    const out = await employees.departments(client);
    expect(out).toEqual([{ department: "Operations", people: 12 }]);
    expect(client.calls[0].sql).toMatch(/GROUP BY/);
    expect(client.calls[0].sql).not.toMatch(/LIMIT/);
  });
});

describe("hr_contract.repo listGroupsPage", () => {
  it("pages engagements and brings every term of each one back together", async () => {
    const client = fake([
      { hr_contract_id: "c2", employee_id: "e1", kind: "CDI", engagement_key: "e1::CDI", _total: "40" },
      { hr_contract_id: "c1", employee_id: "e1", kind: "CDI", engagement_key: "e1::CDI", _total: "40" },
    ]);
    const out = await contracts.listGroupsPage(client, { limit: "25", offset: "0" });
    const { sql } = client.calls[0];
    // The LIMIT is on the heads (one per engagement), and the terms are joined back on.
    expect(sql).toMatch(/heads AS/);
    expect(sql).toMatch(/DISTINCT ON \(engagement_key\)/);
    expect(sql).toMatch(/paged AS[\s\S]*LIMIT \$1 OFFSET \$2/);
    expect(sql).toMatch(/JOIN paged p ON p\.engagement_key = b\.engagement_key/);
    expect(out.total).toBe(40);
    expect(out.rows).toHaveLength(2);
    expect(out.rows[0]).not.toHaveProperty("_total");
    expect(out.rows[0]).not.toHaveProperty("engagement_key");
  });

  it("searches the person, the kind, the title and the document number as one parameter", async () => {
    const client = fake([]);
    await contracts.listGroupsPage(client, { limit: "25", q: " cdi " });
    const { sql, params } = client.calls[0];
    expect(params).toContain("%cdi%");
    expect(sql).toMatch(/e\.full_name ILIKE/);
    expect(sql).toMatch(/hc\.doc_number ILIKE/);
    expect(sql).not.toMatch(/cdi/);
  });

  it("reports no engagements as a total of nothing", async () => {
    const out = await contracts.listGroupsPage(fake([]), { limit: "25" });
    expect(out).toEqual({ total: 0, rows: [], figures: { all: 0, draft: 0, issued: 0, signed: 0, ended: 0 } });
  });

  it("asked for one status, lists those very contracts, each on a row of its own", async () => {
    const client = fake([]);
    await contracts.listGroupsPage(client, { limit: "25", q: "cdi", status: "SIGNED" });
    const { sql, params } = client.calls[0];
    expect(params).toEqual([25, 0, "%cdi%", "SIGNED"]);
    // On the terms: a total counts contracts, so pressed it shows that many rows.
    expect(sql).toMatch(/AND hc\.status = \$4/);
    expect(sql).toMatch(/hc\.employee_id IS NOT NULL AND false/);
    expect(sql).not.toMatch(/SIGNED/);
  });

  it("counts every contract under the search, whatever status is asked, folded ones too", async () => {
    const client = {
      calls: [],
      query: jest.fn(async (sql, params) => {
        client.calls.push({ sql, params });
        return { rows: /GROUP BY 1/.test(sql) ? [{ status: "SIGNED", n: 3 }, { status: "DRAFT", n: 2 }] : [] };
      }),
    };
    const out = await contracts.listGroupsPage(client, { limit: "25", q: "cdi", status: "DRAFT" });
    expect(out.figures).toEqual({ all: 5, draft: 2, issued: 0, signed: 3, ended: 0 });
    const counted = client.calls[1];
    expect(counted.params).toEqual(["%cdi%"]);
    expect(counted.sql).not.toMatch(/DISTINCT ON/);
    expect(counted.sql).toMatch(/hc\.kind ILIKE \$1/);
  });
});

describe("attendance.repo listPage", () => {
  it("pages the log, searches the name as a parameter, and orders newest first with a tiebreak", async () => {
    const client = fake([{ attendance_id: "a1", employee_name: "Ada", _total: "130" }]);
    const out = await attendance.listPage(client, { limit: "25", offset: "25", q: "ad" });
    const { sql, params } = client.calls[0];
    expect(params.slice(0, 2)).toEqual([25, 25]);
    expect(params).toContain("%ad%");
    expect(sql).toMatch(/e\.full_name ILIKE/);
    expect(sql).toMatch(/al\.clock_in_at DESC NULLS LAST, al\.attendance_id DESC/);
    expect(out.total).toBe(130);
  });
});

describe("candidate.repo", () => {
  it("pages applicants with the role, stage and search as parameters", async () => {
    const client = fake([{ applicant_id: "a1", _total: "300" }]);
    const out = await candidates.listPage(client, {
      vacancyId: "v1", status: "SHORTLISTED", q: "customs", sort: "-applied_at", limit: "25", offset: "25",
    });
    const { sql, params } = client.calls[0];
    expect(params).toEqual(expect.arrayContaining(["v1", "SHORTLISTED", "%customs%", 25, 25]));
    expect(sql).not.toMatch(/customs|SHORTLISTED/);
    expect(out.total).toBe(300);
    expect(out.rows[0]).not.toHaveProperty("_total");
  });

  it("finds open applications, the ones with no role at all", async () => {
    const client = fake([]);
    await candidates.listPage(client, { vacancyId: "none", limit: "25" });
    expect(client.calls[0].sql).toMatch(/vacancy_id IS NULL/);
    expect(client.calls[0].params).not.toContain("none");
  });

  it("counts every stage of the role in one query, not from the page", async () => {
    const client = fake([
      { status: "APPLIED", n: 120 },
      { status: "SHORTLISTED", n: 14 },
    ]);
    const out = await candidates.stageCounts(client, { vacancyId: "v1" });
    expect(out).toEqual([{ status: "APPLIED", n: 120 }, { status: "SHORTLISTED", n: 14 }]);
    expect(client.calls[0].sql).toMatch(/GROUP BY/);
    expect(client.calls[0].sql).not.toMatch(/LIMIT/);
    expect(client.calls[0].params).toEqual(["v1"]);
    // The service folds them into the shape the filter reads.
    const folded = await candidateService.stageCounts(client, { query: { vacancy_id: "v1" } });
    expect(folded).toEqual({ APPLIED: 120, SHORTLISTED: 14 });
  });
});

describe("vacancy.repo", () => {
  it("pages the board, newest first with a tiebreak, with the true total", async () => {
    const client = fake([{ vacancy_id: "v1", title: "Declarant", _total: "73" }]);
    const out = await vacancies.listPage(client, { limit: "25", offset: "25", q: "decl", status: "open" });
    const { sql, params } = client.calls[0];
    expect(params.slice(0, 2)).toEqual([25, 25]);
    expect(params).toEqual(expect.arrayContaining(["OPEN", "%decl%"]));
    expect(sql).toMatch(/ORDER BY created_at DESC, vacancy_id DESC/);
    expect(out.total).toBe(73);
  });

  it("treats Published as open with a public link, not as a status", async () => {
    const client = fake([]);
    await vacancies.listPage(client, { limit: "25", published: "1" });
    expect(client.calls[0].sql).toMatch(/status = 'OPEN' AND public_token IS NOT NULL/);
  });

  it("applies the caller's scope, and lets an unscoped vacancy through", async () => {
    const client = fake([]);
    await vacancies.listPage(client, { limit: "25" }, ["s1"]);
    expect(client.calls[0].sql).toMatch(/scope_id IS NULL OR scope_id = ANY/);
    expect(client.calls[0].params).toContainEqual(["s1"]);
  });

  it("counts every filter of the board over all vacancies in one query", async () => {
    const counts = { all: 90, draft: 4, open: 30, published: 12, paused: 2, closed: 54 };
    const client = fake([counts]);
    expect(await vacancies.boardCounts(client)).toEqual(counts);
    expect(client.calls[0].sql).toMatch(/FILTER/);
    expect(client.calls[0].sql).not.toMatch(/LIMIT/);
  });

  it("pages the past applicants with one search over name, skills and assessment", async () => {
    const client = fake([{ applicant_id: "a1", _total: "210" }]);
    const out = await vacancies.searchPoolPage(client, { limit: "25", offset: "25", q: "customs" });
    const { sql, params } = client.calls[0];
    expect(params).toEqual(expect.arrayContaining([25, 25, "%customs%"]));
    expect(sql).toMatch(/a\.full_name ILIKE/);
    expect(sql).toMatch(/array_to_string\(a\.skills/);
    expect(sql).toMatch(/a\.ai_summary ILIKE/);
    expect(sql).toMatch(/a\.applicant_id\s+LIMIT/);
    expect(out.total).toBe(210);
  });

  it("matches the same people whether the pool is read whole or by the page", async () => {
    const whole = fake([]);
    const paged = fake([]);
    await vacancies.searchPool(whole, { q: "customs", limit: 100 });
    await vacancies.searchPoolPage(paged, { q: "customs", limit: "25" });
    const clause = (sql) => sql.match(/AND \(a\.full_name ILIKE \$\d+ OR[^)]*\)[^)]*\)/)[0].replace(/\$\d+/g, "$n");
    expect(clause(paged.calls[0].sql)).toBe(clause(whole.calls[0].sql));
  });
});

describe("talent_pool.repo", () => {
  it("carries the true count on a non-enumerable property, so the array stays an array", async () => {
    const client = fake([
      { talent_pool_id: "t1", full_name: "Marie", _total: "64" },
    ]);
    const rows = await talentPool.list(client, { limit: "25", offset: "25", q: "marie" });
    expect(Array.isArray(rows)).toBe(true);
    expect(rows._total).toBe(64);
    expect(rows._page).toEqual({ limit: 25, offset: 25 });
    expect(Object.keys(rows)).toEqual(["0"]);
    expect(rows[0]).not.toHaveProperty("_total");
    expect(client.calls[0].params).toContain("%marie%");
  });
});

describe("payroll.repo runs", () => {
  it("pages the runs and counts every match", async () => {
    const client = fake([{ payroll_run_id: "r1", period_code: "2026-08", _total: "58" }]);
    const out = await payroll.listRunsPage(client, { limit: "25", offset: "25" });
    expect(sliced(client.calls)).toEqual([25, 25]);
    expect(out.total).toBe(58);
    expect(client.calls[0].sql).toMatch(/r\.period_code DESC, r\.created_at DESC, r\.payroll_run_id DESC/);
  });

  it("keeps the whole-list read returning runs only", async () => {
    const client = fake([{ payroll_run_id: "r1", _total: "1" }]);
    const rows = await payroll.listRuns(client, { limit: "50" });
    expect(client.calls[0].sql).not.toMatch(/COUNT\(\*\) OVER\(\)/);
    expect(rows).toHaveLength(1);
  });

  it("finds a month by its code, its English name or its French name, and an entity by name", async () => {
    const client = fake([]);
    await payroll.listRunsPage(client, { limit: "25", q: "août 2026" });
    const { sql, params } = client.calls[0];
    expect(sql).toMatch(/r\.period_code ILIKE/);
    expect(sql).toMatch(/FMMonth YYYY/);
    expect(sql).toMatch(/ce\.legal_name ILIKE/);
    // The French month becomes a number matched against the code.
    expect(params).toContainEqual(["08"]);
    expect(params).toContain("2026");
  });

  it("takes one status or a list of them", async () => {
    const client = fake([]);
    await payroll.listRunsPage(client, { limit: "25", status: "APPROVED, VALIDATED" });
    expect(client.calls[0].sql).toMatch(/r\.status = ANY/);
    expect(client.calls[0].params).toContainEqual(["APPROVED", "VALIDATED"]);
  });
});

describe("salary advances", () => {
  it("pages the deductions and searches the person, the kind, the reason and the status", async () => {
    const client = fake([{ salary_advance_id: "d1", _total: "75" }]);
    const out = await advances.listPage(client, { limit: "25", offset: "50", q: "damage", kind: "DAMAGE", status: "ACTIVE,SUSPENDED" });
    const { sql, params } = client.calls.at(-1);
    expect(params.slice(-2)).toEqual([25, 50]);
    expect(params).toEqual(expect.arrayContaining(["%damage%", "DAMAGE", ["ACTIVE", "SUSPENDED"]]));
    expect(sql).toMatch(/a\.employee_name ILIKE/);
    expect(sql).toMatch(/a\.created_at DESC, a\.salary_advance_id DESC/);
    expect(out.total).toBe(75);
  });

  it("totals the four figures over every deduction, not the page in view", async () => {
    const row = { outstanding: "150000.00", monthly: "30000.00", on_hold: 2, unbacked: 1 };
    const client = fake([row]);
    expect(await advances.summary(client)).toEqual(row);
    const { sql } = client.calls[0];
    expect(sql).not.toMatch(/LIMIT/);
    // The same rule legalWarning applies, so the count and the badge agree.
    expect(sql).toMatch(/'GARNISHMENT' AND coalesce\(a\.legal_basis, 'NONE'\) <> 'COURT_ORDER'/);
    const needsPaper = sql.match(/IN \(([^)]*'DAMAGE'[^)]*)\) AND coalesce\(a\.legal_basis/)[1];
    expect(needsPaper).toContain("'LOAN'");
    expect(needsPaper).not.toContain("ACOMPTE");
  });

  it("lets the request queue ask for exactly the open states", async () => {
    const client = fake([]);
    await advanceRequests.list(client, { status: "REQUESTED,AWAITING_SIGNATURE" });
    expect(client.calls[0].sql).toMatch(/r\.status = ANY/);
    expect(client.calls[0].params).toContainEqual(["REQUESTED", "AWAITING_SIGNATURE"]);
  });
});

describe("leave_allowance.repo list", () => {
  it("carries the true count and takes the search, the states and the exclusion as parameters", async () => {
    const client = fake([{ leave_request_id: "l1", _total: "140" }]);
    const rows = await leave.list(client, { limit: "25", offset: "25", q: "ada", status: "REQUESTED", exclude_kind: "salary_advance" });
    const { sql, params } = client.calls.at(-1);
    expect(rows._total).toBe(140);
    expect(rows[0]).not.toHaveProperty("_total");
    expect(params).toEqual(expect.arrayContaining(["%ada%", ["REQUESTED"], "salary_advance"]));
    expect(sql).toMatch(/lr\.kind <> \$/);
    expect(sql).toMatch(/lr\.leave_request_id DESC/);
  });
});

describe("sop_onboarding.repo", () => {
  it("pages the register and carries the true count", async () => {
    const client = fake([{ sop_document_id: "s1", title: "Customs", _total: "55" }]);
    const rows = await sops.list(client, { limit: "25", offset: "25", q: "customs" });
    expect(rows._total).toBe(55);
    expect(rows._page).toEqual({ limit: 25, offset: 25 });
    expect(client.calls[0].params).toContain("%customs%");
  });

  it("reads Uncategorised as the procedures with no category", async () => {
    const client = fake([]);
    await sops.list(client, { limit: "25", category: "Uncategorised" });
    expect(client.calls[0].sql).toMatch(/category IS NULL/);
    expect(client.calls[0].params).not.toContain("Uncategorised");
    const named = fake([]);
    await sops.list(named, { limit: "25", category: "Safety" });
    expect(named.calls[0].params).toContain("Safety");
  });

  it("counts the register and names its categories over every procedure", async () => {
    const client = fake([{ total: 55, active: 50, drafted: 40, categories: ["Safety", "Customs", "Uncategorised"] }]);
    const out = await sops.summary(client);
    expect(out.total).toBe(55);
    expect(out.categories).toEqual(["Customs", "Safety", "Uncategorised"]);
    expect(client.calls[0].sql).not.toMatch(/LIMIT/);
  });
});
