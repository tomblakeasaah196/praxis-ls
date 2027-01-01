/**
 * My HR › Documents (15/12/2026): a signed-in employee's own staff papers.
 *
 * Owner decisions pinned here:
 *   1. Every file on their own record opens and downloads; nobody else's does.
 *   2. They may send a paper nobody asked for; it lands To Check like the rest.
 *   3. A simple status per paper and HR's send-back reason, nothing else HR wrote.
 */
"use strict";

jest.mock("../../src/modules/master/employees/employees.papers.repo");
jest.mock("../../src/modules/hr/careers/careers.link", () => ({
  careersBase: jest.fn(async () => "https://smartls.cm"),
}));
jest.mock("../../src/shared/events/emit", () => ({
  audit: jest.fn(async () => {}),
  emitEvent: jest.fn(async () => {}),
  resolveActorId: jest.fn(async (_c, id) => id || null),
}));
jest.mock("../../src/modules/vault/document_vault/document_vault.service", () => ({
  createDocument: jest.fn(async () => ({ doc_id: "vault-1" })),
  fetchBytes: jest.fn(async () => ({ doc: { doc_id: "v-1", storage_path: "x/y.pdf" }, buffer: Buffer.from("%PDF") })),
  recordAccess: jest.fn(async () => {}),
}));

const repo = require("../../src/modules/master/employees/employees.papers.repo");
const papers = require("../../src/modules/master/employees/employees.papers.service");
const self = require("../../src/modules/master/employees/employees.papers.self");
const vault = require("../../src/modules/vault/document_vault/document_vault.service");

const TODAY = "2026-12-15";
const ID = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const REQ = "33333333-3333-4333-8333-333333333333";
const TYPE_ID = "44444444-4444-4444-8444-444444444444";
const TYPE_CV = "55555555-5555-4555-8555-555555555555";
const DOC = "66666666-6666-4666-8666-666666666666";

const TYPES = [
  { document_type_id: TYPE_ID, code: "EMP_ID_CARD", name: "National ID card", requires_expiry: true, is_required: true },
  { document_type_id: TYPE_CV, code: "EMP_CV", name: "Curriculum vitae", requires_expiry: false, is_required: false },
];
const PERSON = { employee_id: ID, full_name: "Line Ekane", status: "ACTIVE", account_user_id: "u-line" };
const row = (over) => ({
  document_id: "d-1", employee_id: ID, document_type_id: TYPE_CV, document_type_name: "Curriculum vitae",
  is_active: true, verification_status: "VERIFIED", source: "HR", created_at: "2026-01-01T00:00:00Z",
  expires_on: null, has_file: true, original_name: "cv.pdf", document_number: "SECRET-NO", rejection_reason: null, ...over,
});
const file = { buffer: Buffer.from("%PDF-1.4"), mimetype: "application/pdf", originalname: "id.pdf" };
const client = () => ({ query: jest.fn(async () => ({ rows: [{ document_id: "doc-new" }] })) });

beforeEach(() => {
  jest.clearAllMocks();
  repo.person.mockResolvedValue(PERSON);
  repo.employeeTypes.mockResolvedValue(TYPES);
  repo.ownDocuments.mockResolvedValue([]);
  repo.requests.mockResolvedValue([]);
  repo.documents.mockResolvedValue([]);
});

describe("what the employee sees", () => {
  test("an account with no employee record is told so, not shown an empty list", async () => {
    await expect(self.mine(client(), null)).rejects.toMatchObject({ code: "NO_EMPLOYEE_RECORD" });
  });

  test("each paper carries a simple status and nothing HR wrote but a send-back reason", async () => {
    repo.ownDocuments.mockResolvedValue([
      row({ document_id: "hr", source: "HR", verification_status: "VERIFIED" }),
      row({ document_id: "mine", source: "EMPLOYEE", verification_status: "PENDING", document_type_id: TYPE_ID }),
      row({ document_id: "soon", expires_on: "2027-01-05", document_type_id: "t-soon" }),
      row({ document_id: "old", expires_on: "2026-11-01", document_type_id: "t-old" }),
      row({ document_id: "back", source: "EMPLOYEE", verification_status: "REJECTED", is_active: false, rejection_reason: "Too blurry", document_type_id: "t-back" }),
    ]);
    const out = await self.mine(client(), ID, { today: TODAY });
    const by = Object.fromEntries(out.documents.map((d) => [d.document_id, d]));
    expect(by.hr.status).toBe("ACCEPTED");
    expect(by.mine.status).toBe("TO_CHECK");
    expect(by.mine.sent_by_me).toBe(true);
    expect(by.soon.status).toBe("EXPIRING");
    expect(by.old.status).toBe("EXPIRED");
    expect(by.back).toMatchObject({ status: "SENT_BACK", sent_back_reason: "Too blurry" });
    expect(by.hr.sent_back_reason).toBeNull();
    expect(Object.keys(by.hr).sort()).toEqual(
      ["document_id", "expires_on", "filed_on", "filename", "has_file", "name", "sent_back_reason", "sent_by_me", "status"],
    );
    expect(JSON.stringify(out)).not.toContain("SECRET-NO");
  });

  test("a paper sent back leaves the list once it is asked for again or replaced", async () => {
    repo.ownDocuments.mockResolvedValue([
      row({ document_id: "asked", source: "EMPLOYEE", verification_status: "REJECTED", is_active: false, document_type_id: TYPE_ID }),
      row({ document_id: "newer", document_type_id: TYPE_CV, created_at: "2026-12-01T00:00:00Z" }),
      row({ document_id: "replaced", source: "EMPLOYEE", verification_status: "REJECTED", is_active: false, document_type_id: TYPE_CV, created_at: "2026-11-01T00:00:00Z" }),
    ]);
    repo.requests.mockResolvedValue([{ request_id: REQ, document_type_id: TYPE_ID, document_type_name: "National ID card", status: "REJECTED", review_note: "Too blurry", created_at: "2026-11-30" }]);
    const out = await self.mine(client(), ID, { today: TODAY });
    expect(out.documents.map((d) => d.document_id)).toEqual(["newer"]);
    expect(out.requests[0]).toMatchObject({ request_id: REQ, status: "REJECTED", sent_back_reason: "Too blurry" });
  });

  test("Add Document offers every staff paper the company keeps", async () => {
    const out = await self.mine(client(), ID, { today: TODAY });
    expect(out.types).toEqual([
      { document_type_id: TYPE_ID, name: "National ID card", asks_expiry: true },
      { document_type_id: TYPE_CV, name: "Curriculum vitae", asks_expiry: false },
    ]);
  });
});

describe("sending a paper", () => {
  test("a requested paper is filed at once as theirs, To Check, and whoever asked is told", async () => {
    repo.request.mockResolvedValue({ request_id: REQ, employee_id: ID, document_type_id: TYPE_ID, document_type_code: "EMP_ID_CARD", document_type_name: "National ID card", status: "OPEN", requires_expiry: true, created_by: "u-hr" });
    const c = client();
    const notify = jest.fn(async () => {});
    const notifyMany = jest.fn(async () => {});
    await self.send(c, { employeeId: ID, body: { request_id: REQ, expires_on: "2031-05-01" }, file, slug: "smartls", actor: { user_id: "u-line" }, notify, notifyMany });
    expect(vault.createDocument).toHaveBeenCalledWith(c, expect.objectContaining({ status: "PENDING", sniff: true, file }));
    const insert = c.query.mock.calls.find(([sql]) => /INSERT INTO employee_document/.test(sql));
    expect(insert[0]).toMatch(/'SCANNED', 'PENDING', 'EMPLOYEE'/);
    expect(insert[1]).toContain("2031-05-01");
    expect(repo.setRequest).toHaveBeenCalledWith(c, REQ, expect.objectContaining({ status: "SUBMITTED", employee_document_id: "doc-new" }));
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userId: "u-hr", body: expect.stringContaining("Line Ekane sent National ID card") }));
    expect(notifyMany).not.toHaveBeenCalled();
  });

  test("another person's request is refused, and nothing is stored", async () => {
    repo.request.mockResolvedValue({ request_id: REQ, employee_id: OTHER, status: "OPEN" });
    await expect(self.send(client(), { employeeId: ID, body: { request_id: REQ }, file })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(vault.createDocument).not.toHaveBeenCalled();
  });

  test("a paper nobody asked for is filed To Check and everyone who checks papers is told", async () => {
    const c = client();
    const notifyMany = jest.fn(async () => {});
    await self.send(c, { employeeId: ID, body: { document_type_id: TYPE_CV }, file, actor: { user_id: "u-line" }, notifyMany });
    expect(vault.createDocument).toHaveBeenCalled();
    expect(repo.setRequest).not.toHaveBeenCalled();
    expect(notifyMany).toHaveBeenCalledWith(expect.objectContaining({ exceptUserId: "u-line", title: "Document received" }));
  });

  test("an unasked paper of a type HR has asked for answers that request", async () => {
    repo.requests.mockResolvedValue([{ request_id: REQ, employee_id: ID, document_type_id: TYPE_CV, document_type_code: "EMP_CV", document_type_name: "Curriculum vitae", status: "OPEN", created_by: "u-hr" }]);
    const c = client();
    await self.send(c, { employeeId: ID, body: { document_type_id: TYPE_CV }, file, notify: jest.fn() });
    expect(repo.setRequest).toHaveBeenCalledWith(c, REQ, expect.objectContaining({ status: "SUBMITTED" }));
  });

  test("a paper that expires needs its expiry date", async () => {
    await expect(self.send(client(), { employeeId: ID, body: { document_type_id: TYPE_ID }, file })).rejects.toMatchObject({ code: "VALIDATION_ERROR", details: { expires_on: expect.any(Array) } });
    await expect(self.send(client(), { employeeId: ID, body: { document_type_id: TYPE_ID, expires_on: "05/01/2031" }, file })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(vault.createDocument).not.toHaveBeenCalled();
  });

  test("a type outside the list, or no file, is refused", async () => {
    await expect(self.send(client(), { employeeId: ID, body: { document_type_id: OTHER }, file })).rejects.toMatchObject({ code: "BAD_DOC_TYPE" });
    await expect(self.send(client(), { employeeId: ID, body: { document_type_id: TYPE_CV }, file: null })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });
});

describe("opening a file", () => {
  test("their own file opens; another person's is the same 404 as a made-up one", async () => {
    repo.document.mockResolvedValue({ document_id: DOC, employee_id: ID, vault_id: "v-1" });
    expect(await self.ownVaultId(client(), { employeeId: ID, documentId: DOC })).toBe("v-1");
    await expect(self.ownVaultId(client(), { employeeId: OTHER, documentId: DOC })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(self.ownVaultId(client(), { employeeId: ID, documentId: "not-a-uuid" })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("HR sending a paper back", () => {
  test("a person with a login is told in the app, with the reason", async () => {
    repo.document.mockResolvedValue({ document_id: DOC, employee_id: ID, document_type_name: "Curriculum vitae", source: "EMPLOYEE", verification_status: "PENDING", is_active: true, vault_id: "v-9" });
    repo.requestForDocument.mockResolvedValue(null);
    const notify = jest.fn(async () => {});
    await papers.reviewDocument(client(), { employeeId: ID, documentId: DOC, decision: "REJECT", note: "Page two is missing" }, { notify });
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({
      userId: "u-line", title: "Document sent back", url: papers.MY_DOCUMENTS_URL, body: expect.stringContaining("Page two is missing"),
    }));
  });
});

describe("the routes", () => {
  const routes = require("../../src/modules/master/employees/employees.routes").router.stack
    .filter((l) => l.route)
    .map((l) => ({ path: l.route.path, method: Object.keys(l.route.methods)[0], names: l.route.stack.map((s) => s.name) }));
  const idx = (p, m = "get") => routes.findIndex((r) => r.path === p && r.method === m);

  test("the self routes come before /:id so 'mine' is never read as an employee id", () => {
    for (const [p, m] of [["/mine/papers", "get"], ["/mine/papers", "post"], ["/mine/papers/:documentId/preview", "get"], ["/mine/papers/:documentId/download", "get"]]) {
      expect(idx(p, m)).toBeGreaterThan(-1);
      expect(idx(p, m)).toBeLessThan(idx("/:id"));
      expect(idx(p, m)).toBeLessThan(idx("/:id/papers"));
    }
  });

  test("a staff paper opens and downloads with the right that accepts it, and with no other", async () => {
    const guard = require("../../src/middleware/rbac");
    const asked = [];
    let papersRoutes;
    jest.isolateModules(() => {
      jest.doMock("../../src/middleware/rbac", () => ({ ...guard, requirePermission: (mod, action) => Object.assign((_q, _s, next) => next(), { asks: `${mod} ${action}` }) }));
      papersRoutes = require("../../src/modules/master/employees/employees.routes").router.stack.filter((l) => l.route);
    });
    jest.dontMock("../../src/middleware/rbac");
    for (const path of ["/:id/documents/:documentId/preview", "/:id/documents/:documentId/download", "/:id/documents/:documentId/review"]) {
      const found = papersRoutes.find((l) => l.route.path === path);
      asked.push(found && found.route.stack.map((s) => s.handle.asks).filter(Boolean).join());
    }
    expect(asked).toEqual(["MOD-02 edit", "MOD-02 edit", "MOD-02 edit"]);
  });

  test("opening a staff paper reads that person's file, and is noted on it", async () => {
    const controller = require("../../src/modules/master/employees/employees.controller");
    repo.document.mockResolvedValue({ document_id: DOC, employee_id: ID, vault_id: "v-1" });
    const call = async (handler, params, query = {}) => {
      const res = { setHeader: jest.fn(), send: jest.fn(), json: jest.fn() };
      let refused = null;
      await handler({ user: { user_id: "u-hr" }, params, query, tenantDb: (fn) => fn({}), identityDb: async () => [] }, res, (e) => { refused = e; });
      return { res, refused };
    };
    const got = await call(controller.paperDownload, { id: ID, documentId: DOC }, { as: "download" });
    expect(got.res.send).toHaveBeenCalledWith(Buffer.from("%PDF"));
    expect(vault.recordAccess).toHaveBeenCalledWith(expect.anything(), { docId: "v-1", userId: "u-hr", action: "DOWNLOADED" });
    vault.recordAccess.mockClear();
    for (const handler of [controller.paperDownload, controller.paperPreview]) {
      const { refused, res } = await call(handler, { id: OTHER, documentId: DOC });
      expect(refused).toMatchObject({ code: "NOT_FOUND" });
      expect(res.send).not.toHaveBeenCalled();
    }
    expect(vault.recordAccess).not.toHaveBeenCalled();
  });

  test("the employee comes from the session, never from the request", async () => {
    const controller = require("../../src/modules/master/employees/employees.controller");
    const spy = jest.spyOn(self, "mine").mockResolvedValue({ documents: [], requests: [], types: [] });
    const res = { json: jest.fn() };
    const req = { user: { user_id: "u-line", employee_id: ID }, params: { id: OTHER }, query: { employee_id: OTHER }, body: { employee_id: OTHER }, tenantDb: (fn) => fn({}) };
    await controller.myPapers(req, res, (e) => { throw e; });
    expect(spy).toHaveBeenCalledWith(expect.anything(), ID);
    spy.mockRestore();
  });
});
