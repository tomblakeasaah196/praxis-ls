"use strict";
/**
 * The paged lists behind Empower → Appraisals (owner, 5 Dec 2026): ratings,
 * succession plans, and the departments a round can be limited to.
 *
 * WHAT THESE PIN
 *
 *   - A page asks for its slice, carries the true total, and strips the helper
 *     column from the rows.
 *   - The ratings list leaves out the empty lines a round opens, and the search
 *     matches the person, the KPI and the period.
 *   - The succession search matches the role, the incumbent and the successor,
 *     and the readiness filter narrows to one horizon.
 */

jest.mock("../../src/shared/events/emit", () => ({
  audit: jest.fn(async () => {}),
  emitEvent: jest.fn(async () => {}),
  resolveActorId: jest.fn(async () => "user-1"),
}));

const appraisalRepo = require("../../src/modules/hr/appraisal/appraisal.repo");
const successionRepo = require("../../src/modules/hr/succession/succession.repo");
const round = require("../../src/modules/hr/appraisal/appraisal.round");

function fake(rows) {
  const calls = [];
  return {
    calls,
    query: jest.fn(async (sql, params = []) => {
      // The totals above the list are a question of their own (status-counts.js).
      if (/AS status, COUNT/.test(sql)) return { rows: [{ status: "NONE", n: 58 }, { status: "PENDING", n: 3 }] };
      calls.push({ sql, params });
      return { rows };
    }),
  };
}

describe("appraisal.repo listPage", () => {
  it("asks for its slice and returns the true total without the helper column", async () => {
    const client = fake([
      { appraisal_id: "a1", metric: "Punctuality", _total: "61" },
      { appraisal_id: "a2", metric: "Deliveries", _total: "61" },
    ]);
    const out = await appraisalRepo.listPage(client, { limit: "25", offset: "50" });
    expect(client.calls[0].params).toEqual([25, 50]);
    expect(out._total).toBe(61);
    expect(out).toHaveLength(2);
    expect(out[0]).not.toHaveProperty("_total");
  });

  it("leaves out the empty lines a round opens when only rated ones are asked for", async () => {
    const client = fake([]);
    await appraisalRepo.listPage(client, { limit: "25", rated: "1" });
    expect(client.calls[0].sql).toMatch(/a\.rating IS NOT NULL/);
    const all = fake([]);
    await appraisalRepo.listPage(all, { limit: "25" });
    expect(all.calls[0].sql).not.toMatch(/a\.rating IS NOT NULL/);
  });

  it("matches the person, the KPI and the period with one search term", async () => {
    const client = fake([]);
    await appraisalRepo.listPage(client, { limit: "25", q: "  punct " });
    const { sql, params } = client.calls[0];
    expect(params).toContain("%punct%");
    expect(sql).toMatch(/e\.full_name ILIKE/);
    expect(sql).toMatch(/kt\.metric ILIKE/);
    expect(sql).toMatch(/a\.period_code ILIKE/);
    // A round is shown and found by its name.
    expect(sql).toMatch(/c\.name AS cycle_name/);
    expect(sql).toMatch(/c\.name ILIKE/);
  });

  it("counts the ratings by their reward, and keeps those of the total that is pressed", async () => {
    const client = fake([]);
    const out = await appraisalRepo.listPage(client, { limit: "25", reward: "PENDING" });
    expect(out._figures).toEqual({ all: 61, none: 58, pending: 3, applied: 0 });
    expect(client.calls[0].sql).toMatch(/ELSE 'NONE' END = 'PENDING'/);
    // Anything else in the address is not a total, and never reaches the SQL.
    const odd = fake([]);
    await appraisalRepo.listPage(odd, { limit: "25", reward: "PENDING' OR 1=1" });
    expect(odd.calls[0].sql).not.toMatch(/1=1|END = '/);
  });

  it("opens on the newest round, and says which review each rating is on", async () => {
    const client = fake([]);
    await appraisalRepo.listPage(client, { limit: "25" });
    expect(client.calls[0].sql).toMatch(/r\.appraisal_review_id/);
    expect(client.calls[0].sql).toMatch(/ORDER BY coalesce\(c\.ends_on, a\.created_at::date\) DESC/);
  });

  it("filters by person and by period, binding both as parameters", async () => {
    const client = fake([]);
    await appraisalRepo.listPage(client, { limit: "25", employee_id: "e-1", period_code: "H1-2026" });
    const { sql, params } = client.calls[0];
    expect(params).toEqual(expect.arrayContaining(["e-1", "H1-2026"]));
    expect(sql).not.toMatch(/e-1|H1-2026/);
  });
});

describe("succession.repo listPage", () => {
  it("matches the role, the incumbent and the successor", async () => {
    const client = fake([]);
    await successionRepo.listPage(client, { limit: "25", q: "ama" });
    const { sql, params } = client.calls[0];
    expect(params).toContain("%ama%");
    expect(sql).toMatch(/sp\.role_title ILIKE/);
    expect(sql).toMatch(/inc\.full_name ILIKE/);
    expect(sql).toMatch(/suc\.full_name ILIKE/);
  });

  it("narrows to one readiness horizon, bound as a parameter", async () => {
    const client = fake([]);
    await successionRepo.listPage(client, { limit: "25", readiness: "ready_now" });
    expect(client.calls[0].params).toContain("ready_now");
    expect(client.calls[0].sql).toMatch(/sp\.readiness = \$/);
  });

  it("carries the total and drops the helper column", async () => {
    const client = fake([{ succession_plan_id: "s1", role_title: "Head of Operations", _total: "3" }]);
    const out = await successionRepo.listPage(client, { limit: "25", offset: "0" });
    expect(out.total).toBe(3);
    expect(out.rows[0]).not.toHaveProperty("_total");
  });
});

describe("departments", () => {
  it("lists each department of active people with its head count", async () => {
    const rows = [{ department: "Finance", people: 4 }, { department: "Operations", people: 11 }];
    const client = fake(rows);
    const out = await round.departments(client);
    expect(out).toEqual(rows);
    expect(client.calls[0].sql).toMatch(/e\.is_active/);
    expect(client.calls[0].sql).toMatch(/GROUP BY/);
  });
});
