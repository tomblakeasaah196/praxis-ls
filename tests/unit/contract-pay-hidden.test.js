"use strict";
/**
 * Whoever cannot see salaries on Staff does not see them on Contracts, nor
 * open the contract's PDF (PEO-07; owner decision 22/12/2026).
 */

const mockMasked = jest.fn();
jest.mock("../../src/shared/cache/identity-cache", () => ({
  ...jest.requireActual("../../src/shared/cache/identity-cache"),
  getMaskedFieldKeys: (...a) => mockMasked(...a),
  getGrants: async () => [{ can_read: true }],
}));

const pay = require("../../src/modules/hr/hr_contract/hr_contract.pay");
const { maskData } = require("../../src/shared/rbac/field-mask");
const { router } = require("../../src/modules/documents/template/template.routes");
const library = require("../../src/modules/vault/document_vault/document_vault.library");
const engine = require("../../src/modules/hr/hr_contract/hr_contract.engine");
const service = require("../../src/modules/hr/hr_contract/hr_contract.service");
const manifest = require("../../src/modules/hr/hr_contract/hr_contract.ai");

const ROW = {
  hr_contract_id: "c1", employee_name: "Ama Example", gross_salary: 450000, salary_currency: "XAF",
  body_md: "The Employee is paid 450,000 XAF.",
  fields: { gross_salary: 450000, gross_salary_words: "four hundred fifty thousand", changes: "Salary: 450,000 XAF", duties: "- Quay" },
};
const req = (user = { user_id: "u1" }) => ({ user, identityDb: (fn) => fn({}) });

beforeEach(() => mockMasked.mockResolvedValue(["employee.salary"]));
afterEach(() => jest.restoreAllMocks());

describe("a contract without its pay", () => {
  it("leaves no figure in the row, in the frozen values or in the text", () => {
    const out = pay.hidePay([ROW])[0];
    expect(JSON.stringify(out)).not.toMatch(/450|four hundred/);
    expect(out).toMatchObject({ employee_name: "Ama Example", pay_hidden: true });
    expect(out.fields.duties).toBe("- Quay");
  });

  it("empties the editor's pay fields and says they are hidden", () => {
    const w = pay.hideWorkspace({ contract: ROW, fields: [{ key: "gross_salary", raw: 450000, text: "450,000 XAF" }, { key: "job_title", raw: "Clerk", text: "Clerk" }] });
    expect(w.fields).toEqual([{ key: "gross_salary", raw: null, text: null, hidden: true }, { key: "job_title", raw: "Clerk", text: "Clerk" }]);
    expect(w.pay_hidden).toBe(true);
  });

  it("an edit from someone who sees no pay does not write their blank over it", () => {
    expect(pay.keepHiddenPay({ gross_salary: null, place_of_work: "Kribi" })).toEqual({ place_of_work: "Kribi" });
    expect(pay.keepHiddenPay({ gross_salary: 500000 })).toEqual({ gross_salary: 500000 });
  });
});

describe("the contract itself", () => {
  const ask = (docType, over = {}) => new Promise((resolve) => {
    router.requirePayInSight({ ...req(over.user), params: { docType, ...over.params }, body: over.body || {} }, {}, (e) => resolve(e || null))
      .catch(resolve);
  });

  it("is refused with a sentence, by its page, its PDF and its email", async () => {
    expect(await ask("EMPLOYMENT_CONTRACT", { params: { id: "c1" } })).toMatchObject({ code: "CONTRACT_PAY_HIDDEN", status: 403, message: expect.stringMatching(/pay/) });
    expect(await ask("EMPLOYMENT_CONTRACT", { body: { record_id: "c1" } })).toMatchObject({ code: "CONTRACT_PAY_HIDDEN" });
  });

  it("opens for someone who sees pay, and the Studio's sample opens for all", async () => {
    expect(await ask("EMPLOYMENT_CONTRACT")).toBeNull();
    expect(await ask("FINAL_INVOICE", { params: { id: "i1" } })).toBeNull();
    mockMasked.mockResolvedValue([]);
    expect(await ask("EMPLOYMENT_CONTRACT", { params: { id: "c1" } })).toBeNull();
  });

  it("is mounted on every route that shows, prints, sends or attaches one", () => {
    const guarded = router.stack.filter((l) => l.route && l.route.stack.some((h) => h.handle === router.requirePayInSight)).map((l) => l.route.path);
    expect(guarded.sort()).toEqual([
      "/:docType/:id/compose", "/:docType/:id/pdf", "/:docType/:id/send", "/:docType/:id/view",
      "/:docType/generate", "/:docType/preview", "/:docType/studio-pdf",
    ]);
  });

  it("is out of the Library for them, except their own", async () => {
    const reach = await library.reachFor({}, { user_id: "u1", employee_id: "e1", role_ids: ["r"] });
    expect(reach.payHidden).toBe(true);
    expect(library.readable(reach, [])).toMatch(/AND NOT \(r\.p IN \('hr_contract', 'employment_contract', 'payslip'\)/);
    expect(library.readable({ ...reach, payHidden: false }, [])).not.toMatch(/EMP_SIGNED_CONTRACT/);
  });
});

describe("Praxis AI", () => {
  const read = (key) => manifest.reads.find((r) => r.key === key).service;

  it("lists contracts without their text, and the mask takes the figures", async () => {
    jest.spyOn(service, "list").mockResolvedValue([ROW]);
    const rows = maskData(await read("list_contracts")({}, {}), ["employee.salary"]);
    expect(JSON.stringify(rows)).not.toMatch(/450|four hundred/);
  });

  it("reviews a contract with the pay under its own name, so the mask can take it", async () => {
    jest.spyOn(engine, "workspace").mockResolvedValue({
      contract: ROW, title: "T", kind: "EMPLOYMENT", language: "en", clauses: [], review: [],
      fields: [{ key: "gross_salary", shown: true, text: "450,000 XAF", source: "contract" }, { key: "changes", shown: true, text: "Salary: 450,000 XAF" }, { key: "job_title", shown: true, text: "Clerk", source: "contract" }],
    });
    const raw = await read("get_contract_review")({}, "c1");
    expect(raw.fields[0]).toMatchObject({ key: "gross_salary", gross_salary: "450,000 XAF" });
    expect(JSON.stringify(maskData(raw, ["employee.salary"]))).not.toMatch(/450/);
  });

  it("asks approve to record a signature or an end, and edit to issue (PEO-19)", () => {
    const write = (key) => manifest.writes.find((w) => w.key === key);
    expect(write("set_contract_status").permission.action).toBe("approve");
    expect(write("set_contract_status").schema.safeParse({ hr_contract_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", status: "ISSUED" }).success).toBe(false);
    expect(write("issue_contract").permission.action).toBe("edit");
  });
});
