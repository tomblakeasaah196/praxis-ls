"use strict";
/**
 * Who reads a payslip, and who opens the Pay List (PAY-58, PAY-57; owner
 * decisions 23/12/2026). A role that does not see salaries on Staff opens a
 * payroll for its totals and never one person's pay; Finance gets the Pay List.
 */

const mockMasked = jest.fn();
const mockGrants = jest.fn();
jest.mock("../../src/shared/cache/identity-cache", () => ({
  ...jest.requireActual("../../src/shared/cache/identity-cache"),
  getMaskedFieldKeys: (...a) => mockMasked(...a),
  getGrants: (...a) => mockGrants(...a),
  getUserScopeClosure: async () => [],
}));

const pay = require("../../src/modules/hr/payroll/payroll.pay");
const service = require("../../src/modules/hr/payroll/payroll.service");
const manifest = require("../../src/modules/hr/payroll/payroll.ai");
const payroll = require("../../src/modules/hr/payroll/payroll.routes");
const { router: templates } = require("../../src/modules/documents/template/template.routes");
const library = require("../../src/modules/vault/document_vault/document_vault.library");

const RUN = {
  payroll_run_id: "r1", status: "VALIDATED", gross_total: 900000,
  items: [{
    payroll_run_item_id: "i1", employee_id: "e1", employee_name: "Ama Example", staff_no: "S-1", job_title: "Clerk",
    gross: 451234, net_pay: 381234, advance_recovery: 61234, cnps_number: "C-1", previous_gross: 441234, previous_net: 371234, has_email: true,
    breakdown: {
      base: 451234, employment: { days: 30, period_days: 31, prorated_from: 451234 }, taxable_gross: 451234,
      warnings: [{ code: "CAPPED_BY_LAW", requested: 91234, taken: 61234 }],
    },
  }],
  summary: { totals: { gross: 900000, net: 700000 }, warnings: [{ code: "CAPPED_BY_LAW", employee_id: "e1", employee_name: "Ama Example", item_id: "i1", taken: 61234 }] },
  changed: [{ employee_id: "e1", employee_name: "Ama Example", was: 381234, now: 391234 }],
  corrections: [{ employee_id: "e1", amount: 51234 }],
};
const req = (over = {}) => ({ user: { user_id: "u1", role_ids: ["r"] }, identityDb: (fn) => fn({}), params: {}, ...over });
/** Rights as the matrix holds them: { "MOD-17": ["can_read"] }. */
const holding = (map) => mockGrants.mockImplementation(async (_c, { module }) => [Object.fromEntries((map[module] || []).map((k) => [k, true]))]);

beforeEach(() => {
  mockMasked.mockResolvedValue(["employee.salary"]);
  holding({});
});
afterEach(() => jest.restoreAllMocks());

describe("a payroll for a role that does not see pay", () => {
  it("keeps the totals and the people, and nobody's figure", () => {
    const out = pay.runWithoutPay(RUN);
    expect(JSON.stringify(out)).not.toMatch(/1234/);
    expect(out).toMatchObject({ pay_hidden: true, gross_total: 900000, corrections: [], changed: [{ employee_id: "e1", employee_name: "Ama Example" }] });
    expect(out.summary.totals).toEqual({ gross: 900000, net: 700000 });
    expect(out.items[0]).toMatchObject({ employee_name: "Ama Example", gross: null, net_pay: null, breakdown: { employment: { days: 30, period_days: 31 }, warnings: [{ code: "CAPPED_BY_LAW" }] } });
  });

  it("is whole for whoever sees pay, and leaves an answer that is not a run alone", async () => {
    expect((await pay.forReader(req(), RUN)).pay_hidden).toBe(true);
    expect(await pay.forReader(req(), { queued: true })).toEqual({ queued: true });
    mockMasked.mockResolvedValue([]);
    expect(await pay.forReader(req(), RUN)).toBe(RUN);
  });

  it("is what Praxis AI reads for them too, asked of the live setting in TEST", async () => {
    jest.spyOn(service, "get").mockResolvedValue(RUN);
    const read = manifest.reads.find((r) => r.key === "get_payroll_run").service;
    const client = (rows) => ({ query: jest.fn(async (sql) => ({ rows: /field_visibility/.test(sql) ? rows : [] })) });
    expect(JSON.stringify(await read(client([{ one: 1 }]), "r1", { user_id: "u1" }))).not.toMatch(/1234/);
    expect(await read(client([]), "r1", { user_id: "u1" })).toBe(RUN);
    expect(await read(client([{ one: 1 }]), "r1", { user_id: "u1", is_ceo: true })).toBe(RUN);
  });
});

describe("the payslip itself", () => {
  const ask = (params, body = {}) => new Promise((resolve) => {
    templates.requirePayInSight(req({ params, body }), {}, (e) => resolve(e || null)).catch(resolve);
  });

  it("is refused with a sentence on every document route, and opens for whoever sees pay", async () => {
    expect(await ask({ docType: "PAYSLIP", id: "i1" })).toMatchObject({ code: "PAYSLIP_HIDDEN", status: 403 });
    expect(await ask({ docType: "PAYSLIP" }, { record_id: "i1" })).toMatchObject({ code: "PAYSLIP_HIDDEN" });
    expect(await ask({ docType: "PAYSLIP" })).toBeNull();
    mockMasked.mockResolvedValue([]);
    expect(await ask({ docType: "PAYSLIP", id: "i1" })).toBeNull();
  });

  it("is out of the Library for them", async () => {
    const reach = await library.reachFor({}, { user_id: "u1", employee_id: "e1", role_ids: ["r"] });
    expect(library.readable(reach, [])).toMatch(/dv\.doc_type IN \('EMPLOYMENT_CONTRACT', 'PAYSLIP'\)/);
    expect(library.readable({ ...reach, payHidden: false }, [])).not.toMatch(/'PAYSLIP'\)\s+OR EXISTS/);
  });
});

describe("the Pay List", () => {
  const layer = payroll.router.stack.find((l) => l.route && l.route.path === "/:id/pay-list");
  const open = async () => {
    let passed = false;
    try {
      await layer.route.stack[0].handle(req({ params: { id: "r1" } }), {}, () => { passed = true; });
    } catch (err) { return err.code || err; }
    return passed;
  };

  it("opens for Finance, who sees Payroll and works on payments", async () => {
    holding({ "MOD-17": ["can_read"], "MOD-49": ["can_read", "can_create", "can_update"] });
    expect(await open()).toBe(true);
  });

  it("opens for whoever approves the payroll or the payment, as before", async () => {
    holding({ "MOD-17": ["can_approve"] });
    expect(await open()).toBe(true);
    holding({ "MOD-49": ["can_approve"] });
    expect(await open()).toBe(true);
  });

  it("stays closed to one of the two alone", async () => {
    holding({ "MOD-17": ["can_read"], "MOD-49": ["can_read"] });
    expect(await open()).toBe("PERMISSION_DENIED");
    holding({ "MOD-49": ["can_read", "can_update"] });
    expect(await open()).toBe("PERMISSION_DENIED");
  });
});
