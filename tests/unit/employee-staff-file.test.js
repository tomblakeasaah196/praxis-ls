/**
 * The staff file keeps what HR gives it, and shows nobody more than they may
 * see (Empower QA PEO-05, 17, 18, 21, 29, 30, PAY-28).
 */
"use strict";

const mockKeys = jest.fn();
jest.mock("../../src/shared/cache/identity-cache", () => ({ getMaskedFieldKeys: (...a) => mockKeys(...a) }));
jest.mock("../../src/shared/events/emit", () => ({ emitEvent: jest.fn(), audit: jest.fn(), resolveActorId: jest.fn(async () => null) }));
jest.mock("../../src/modules/master/employees/employees.papers.service", () => ({ syncQuietly: jest.fn() }));
const mockVault = jest.fn(async () => ({ doc_id: "scan-2" }));
jest.mock("../../src/modules/vault/document_vault/document_vault.service", () => ({ createDocument: (...a) => mockVault(...a) }));

const repo = require("../../src/modules/master/employees/employees.repo");
const service = require("../../src/modules/master/employees/employees.service");
const controller = require("../../src/modules/master/employees/employees.controller");
const { foldIdNumber } = require("../../src/modules/master/employees/employees.rules");
const { schemas } = require("../../src/modules/master/employees/employees.validator");

const ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PERSON = { employee_id: ID, full_name: "Ada N.", status: "ACTIVE", is_active: true, base_salary: "450000", bank_block: { bank_name: "Bank A", account_number: "1" } };
const client = {};

beforeEach(() => {
  jest.restoreAllMocks();
  mockKeys.mockReset().mockResolvedValue([]);
  mockVault.mockClear();
});

/** Run a handler as somebody whose role hides `keys`, and return what it answered. */
async function answer(handler, { body = {}, params = { id: ID }, keys = [] } = {}) {
  mockKeys.mockResolvedValue(keys);
  let sent;
  const res = { status: () => res, json: (x) => { sent = x.data; } };
  const run = (fn) => fn(client);
  let failed;
  await handler({ body, params, query: {}, user: { user_id: "u1" }, tenantDb: run, identityDb: run }, res, (e) => { failed = e; });
  if (failed) throw failed;
  return sent;
}

describe("a new scan on an existing paper (PEO-05)", () => {
  const LICENCE = { document_id: "d1", employee_id: ID, document_type_id: "t-lic", title: "Driving licence", document_number: "LT-1", issued_on: "2020-01-10", expires_on: "2026-12-30", vault_id: "scan-1" };

  test("is filed beside the old one, with what the form says about it", async () => {
    jest.spyOn(repo, "getDocument").mockResolvedValue(LICENCE);
    jest.spyOn(repo, "getBare").mockResolvedValue(PERSON);
    const insert = jest.spyOn(repo, "insertDocument").mockImplementation(async (_c, d) => ({ document_id: "d2", ...d }));
    const edit = jest.spyOn(repo, "updateDocument").mockResolvedValue(LICENCE);
    const row = await service.updateDocument(client, {
      id: ID, documentId: "d1", slug: "t",
      patch: { document_type_code: "EMP_DRIVING_LICENCE", expires_on: "2031-12-30", file_data_url: "data:image/png;base64,AAAA", file_name: "new.png" },
    });
    expect(insert.mock.calls[0][1]).toMatchObject({ document_type_id: "t-lic", document_number: "LT-1", expires_on: "2031-12-30", vault_id: "scan-2", scan_status: "SCANNED" });
    expect(row.document_id).toBe("d2");
    // What was held stays held.
    expect(edit).not.toHaveBeenCalled();
  });

  test("without a scan it is still a correction of the same row", async () => {
    jest.spyOn(repo, "getDocument").mockResolvedValue(LICENCE);
    const edit = jest.spyOn(repo, "updateDocument").mockImplementation(async (_c, _id, f) => ({ ...LICENCE, ...f }));
    await service.updateDocument(client, { id: ID, documentId: "d1", patch: { document_number: "LT-2", file_data_url: null, file_name: null } });
    expect(edit).toHaveBeenCalledWith(client, "d1", { document_number: "LT-2" });
  });
});

describe("what a write answers is hidden like the read (PEO-18, PEO-30)", () => {
  test.each([
    ["update", { full_name: "Ada N." }], ["setActive", { is_active: false }], ["setStatus", { status: "SUSPENDED" }],
  ])("%s hides pay from a role that may not see it", async (name, body) => {
    jest.spyOn(repo, "getBare").mockResolvedValue({ ...PERSON });
    jest.spyOn(repo, "update").mockResolvedValue({ ...PERSON });
    jest.spyOn(repo, "openSuspension").mockResolvedValue(null);
    const c = { query: jest.fn(async () => ({ rows: [] })) };
    Object.assign(client, c);
    expect(await answer(controller[name], { body, keys: ["employee.salary"] })).toMatchObject({ full_name: "Ada N.", base_salary: null, bank_block: null });
    expect(await answer(controller[name], { body })).toMatchObject({ base_salary: "450000" });
  });

  test("a record with its pay hidden says so, in the list and on its own (PEO-29)", async () => {
    jest.spyOn(service, "get").mockResolvedValue({ ...PERSON });
    jest.spyOn(service, "list").mockResolvedValue([{ ...PERSON }]);
    expect(await answer(controller.get, { keys: ["employee.salary"] })).toMatchObject({ base_salary: null, pay_hidden: true });
    expect(await answer(controller.get)).not.toHaveProperty("pay_hidden");
    expect((await answer(controller.list, { keys: ["employee.salary"] }))[0]).toMatchObject({ base_salary: null, pay_hidden: true });
  });

  test("a pay line hides its amount, an identity paper its number", async () => {
    jest.spyOn(service, "addAllowance").mockResolvedValue({ employee_allowance_id: "a", label: "Transport", amount: "25000" });
    expect(await answer(controller.addAllowance, { keys: ["employee.salary"] })).toMatchObject({ label: "Transport", amount: null });
    jest.spyOn(service, "listDocuments").mockResolvedValue([
      { document_id: "1", document_type_code: "EMP_ID_CARD", document_number: "112233" },
      { document_id: "2", document_type_code: "EMP_DIPLOMA", document_number: "D-9" },
    ]);
    const rows = await answer(controller.documents, { keys: ["employee.personal"] });
    expect(rows.map((r) => r.document_number)).toEqual([null, "D-9"]);
    expect((await answer(controller.documents)).map((r) => r.document_number)).toEqual(["112233", "D-9"]);
  });

  test("a number somebody was not shown is not erased by their save", async () => {
    const save = jest.spyOn(service, "updateDocument").mockResolvedValue({ document_id: "1" });
    const params = { id: ID, documentId: "1" };
    await answer(controller.updateDocument, { params, body: { document_number: null, issued_on: "2026-01-01" }, keys: ["employee.personal"] });
    expect(save.mock.calls[0][1].patch).toEqual({ issued_on: "2026-01-01" });
    await answer(controller.updateDocument, { params, body: { document_number: null } });
    expect(save.mock.calls[1][1].patch).toEqual({ document_number: null });
  });

  test("bank details typed blind are added, never put in place of the hidden ones (PEO-29)", async () => {
    jest.spyOn(repo, "getBare").mockResolvedValue({ ...PERSON });
    const save = jest.spyOn(repo, "update").mockImplementation(async (_c, _id, f) => ({ ...PERSON, ...f }));
    await answer(controller.update, { body: { bank_block: { branch: "Akwa" } }, keys: ["employee.salary"] });
    expect(save.mock.calls[0][2].bank_block).toEqual({ bank_name: "Bank A", branch: "Akwa", account_number: "1" });
    await answer(controller.update, { body: { bank_block: { branch: "Akwa" } } });
    expect(save.mock.calls[1][2].bank_block).toEqual({ branch: "Akwa" });
  });
});

describe("the same person twice (PEO-17)", () => {
  test("numbers are compared without spaces, dashes or case, and none asks nothing", async () => {
    expect(foldIdNumber(" 112 233-445 a ")).toBe("112233445A");
    const find = jest.spyOn(repo, "samePerson").mockResolvedValue([]);
    await service.samePerson(client, { id_document_number: "112 233", cnps_number: "" });
    expect(find).toHaveBeenCalledWith(client, { idNumber: "112233", cnpsNumber: "", except: null });
    expect(await service.samePerson(client, { id_document_number: " " })).toEqual([]);
    expect(find).toHaveBeenCalledTimes(1);
  });
});

test("a work injury rate can be handed back to the company's (PAY-28)", () => {
  expect(schemas.update.safeParse({ risk_class_rate: null }).data).toEqual({ risk_class_rate: null });
});
