"use strict";
/**
 * PPL-01 and PPL-02 (owner decision D15 of the year-end review): a login takes
 * its name from the employee record, and its email only when an administrator
 * says so. The SQL under it is proven in
 * tests/integration/login-from-employee-record.test.js.
 */
const mockRepo = {
  getUserSafe: jest.fn(),
  employeeIdentity: jest.fn(),
  employeeSide: jest.fn(),
  employeeExists: jest.fn(async () => true),
  takeEmployeeNames: jest.fn(async () => []),
  emailTaken: jest.fn(async () => false),
  updateUserFields: jest.fn(async () => undefined),
  roleCodes: jest.fn(async () => ["FINANCE"]),
  roleIds: jest.fn(async () => []),
};
jest.mock("../../src/modules/security/app_user/app_user.repo", () => mockRepo);
const mockInvalidated = [];
jest.mock("../../src/shared/cache/identity-cache", () => ({ invalidateUser: jest.fn(async (id) => { mockInvalidated.push(id); }) }));
const mockAudits = [];
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(async () => undefined),
  audit: jest.fn(async (_c, a) => { mockAudits.push(a); }),
}));
const mockMirrored = [];
jest.mock("../../src/shared/db/sandbox-user-mirror", () => ({ mirrorUserBestEffort: jest.fn(async (_c, id) => { mockMirrored.push(id); }) }));
const mockMail = [];
jest.mock("../../src/services/email.service", () => ({ send: jest.fn(async (_c, m) => { mockMail.push(m); }) }));

const fs = require("node:fs");
const path = require("node:path");
const svc = require("../../src/modules/security/app_user/app_user.service");
const { takeNames } = require("../../src/modules/security/app_user/app_user.from_employee");

const ADMIN = { user_id: "u-admin", is_ceo: false, full_name: "An Administrator" };
const LINKED = { user_id: "u-1", email: "ada@old.test", full_name: "Ada Second", username: null, employee_id: "e-1", status: "ACTIVE" };
// No transaction is open on it, which a SAVEPOINT outside one says (25P01).
const client = {
  query: jest.fn(async (sql) => {
    if (/^SAVEPOINT/.test(sql)) throw Object.assign(new Error("no transaction"), { code: "25P01" });
    return { rows: [] };
  }),
};
const record = (over = {}) => ({ full_name: "Ada Second", work_email: "ada@old.test", ...over });

beforeEach(() => {
  jest.clearAllMocks();
  for (const list of [mockInvalidated, mockAudits, mockMirrored, mockMail]) list.length = 0;
  mockRepo.getUserSafe.mockResolvedValue(LINKED);
  mockRepo.employeeIdentity.mockResolvedValue(record());
  mockRepo.employeeSide.mockResolvedValue({ employee_name: "Ada Second", work_email: "ada@new.test", new_work_email: "ada@new.test" });
});

describe("the name (PPL-01)", () => {
  test("a login linked to a record is not renamed on Users, and the refusal says where to go", async () => {
    await expect(svc.updateUser(client, { id: "u-1", patch: { full_name: "Somebody Else" }, actor: ADMIN })).rejects.toMatchObject({
      code: "NAME_FROM_EMPLOYEE",
      status: 422,
    });
    expect(mockRepo.updateUserFields).not.toHaveBeenCalled();
  });

  test("the form posting the same name back still saves, and takes the record's if it moved on", async () => {
    mockRepo.employeeIdentity.mockResolvedValue(record({ full_name: "Ada Third" }));
    await svc.updateUser(client, { id: "u-1", patch: { full_name: "Ada Second", username: "ada" }, actor: ADMIN });
    expect(mockRepo.updateUserFields).toHaveBeenCalledWith(client, "u-1", { username: "ada", full_name: "Ada Third" });
  });

  test("linking a login to a record gives it the record's name, whatever was typed", async () => {
    mockRepo.getUserSafe.mockResolvedValue({ ...LINKED, employee_id: null, full_name: "ada s" });
    await svc.updateUser(client, { id: "u-1", patch: { full_name: "ada s", employee_id: "e-1" }, actor: ADMIN });
    expect(mockRepo.updateUserFields.mock.calls[0][2]).toMatchObject({ employee_id: "e-1", full_name: "Ada Second" });
  });

  test("a login with no employee record stays editable", async () => {
    mockRepo.getUserSafe.mockResolvedValue({ ...LINKED, employee_id: null });
    await svc.updateUser(client, { id: "u-1", patch: { full_name: "Operations Desk", email: "desk@co.test" }, actor: ADMIN });
    expect(mockRepo.updateUserFields).toHaveBeenCalledWith(client, "u-1", { full_name: "Operations Desk", email: "desk@co.test" });
    expect(mockRepo.employeeIdentity).not.toHaveBeenCalled();
  });

  test("a name taken from the record is in the Audit Log, and the TEST copy follows", async () => {
    mockRepo.takeEmployeeNames.mockResolvedValue([{ user_id: "u-1", employee_id: "e-1", was: "Ada Second", full_name: "Ada Third", schema: "live" }]);
    await takeNames(client, { employeeId: "e-1", actor: ADMIN });
    expect(mockAudits[0]).toMatchObject({ entityRef: "app_user:u-1", before: { full_name: "Ada Second" }, after: { full_name: "Ada Third" }, actorUserId: "u-admin" });
    expect(mockInvalidated).toEqual(["u-1"]);
    expect(mockMirrored).toEqual(["u-1"]);
  });

  test("a name changed in TEST is not undone by copying LIVE over it", async () => {
    mockRepo.takeEmployeeNames.mockResolvedValue([{ user_id: "u-1", employee_id: "e-1", was: "Ada Second", full_name: "Ada Third", schema: "sandbox" }]);
    await takeNames(client, { employeeId: "e-1", actor: ADMIN });
    expect(mockMirrored).toEqual([]);
  });
});

describe("the email (PPL-02): never without an administrator", () => {
  test("Users does not accept a third address, that HR never wrote down", async () => {
    await expect(svc.updateUser(client, { id: "u-1", patch: { email: "ada@elsewhere.test" }, actor: ADMIN })).rejects.toMatchObject({ code: "EMAIL_FROM_EMPLOYEE" });
    expect(mockRepo.updateUserFields).not.toHaveBeenCalled();
  });

  test("confirming it changes the sign-in email and writes to both addresses", async () => {
    await svc.decideWorkEmail(client, { id: "u-1", email: "Ada@New.test", use: true, actor: ADMIN });
    expect(mockRepo.updateUserFields).toHaveBeenCalledWith(client, "u-1", { email: "ada@new.test", work_email_kept: null });
    expect(mockMail.map((m) => m.to)).toEqual(["ada@old.test", "ada@new.test"]);
    expect(mockInvalidated).toEqual(["u-1"]);
    expect(mockAudits[0]).toMatchObject({ actorUserId: "u-admin", entityRef: "app_user:u-1" });
  });

  test("keeping the one in use changes nothing about signing in, and writes to nobody", async () => {
    await svc.decideWorkEmail(client, { id: "u-1", email: "ada@new.test", use: false, actor: ADMIN });
    expect(mockRepo.updateUserFields).toHaveBeenCalledWith(client, "u-1", { work_email_kept: "ada@new.test" });
    expect(mockMail).toEqual([]);
  });

  test("an address HR changed again since the administrator read it is not confirmed", async () => {
    await expect(svc.decideWorkEmail(client, { id: "u-1", email: "ada@typo.test", use: true, actor: ADMIN })).rejects.toMatchObject({ code: "WORK_EMAIL_MOVED", status: 409 });
    expect(mockRepo.updateUserFields).not.toHaveBeenCalled();
  });

  test("nor one another login already uses, nor a CEO's by somebody who is not one", async () => {
    mockRepo.emailTaken.mockResolvedValueOnce(true);
    await expect(svc.decideWorkEmail(client, { id: "u-1", email: "ada@new.test", use: true, actor: ADMIN })).rejects.toMatchObject({ code: "EMAIL_TAKEN" });
    mockRepo.roleCodes.mockResolvedValueOnce(["CEO"]);
    await expect(svc.decideWorkEmail(client, { id: "u-1", email: "ada@new.test", use: true, actor: ADMIN })).rejects.toMatchObject({ code: "PRIVILEGED_TARGET" });
    expect(mockRepo.updateUserFields).not.toHaveBeenCalled();
  });

  test("it is an administrator's act: `edit` on Users", () => {
    const routes = fs.readFileSync(path.join(__dirname, "../../src/modules/security/app_user/app_user.routes.js"), "utf8");
    expect(routes).toMatch(/usersRouter\.post\("\/:id\/work-email", requirePermission\(MODULE, "edit"\), validator\.workEmail, controller\.decideWorkEmail\)/);
  });
});

/**
 * The rule read off the code: the staff file's own modules never write a
 * login's email, and only the repository's one update can.
 */
describe("nothing in the staff file writes a sign-in email", () => {
  const SRC = path.join(__dirname, "../../src");
  const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : e.name.endsWith(".js") ? [path.join(dir, e.name)] : []));
  const rel = (f) => path.relative(SRC, f).split(path.sep).join("/");

  test("no SQL outside the TEST mirror sets app_user.email", () => {
    const setsEmail = /(?:UPDATE\s+(?:live\.|sandbox\.)?app_user\b[^;`]*?\bSET\b[^;`]*?\bemail\s*=)/i;
    const found = files(SRC).filter((f) => setsEmail.test(fs.readFileSync(f, "utf8").replace(/\bWHERE\b[^;`]*/gi, " "))).map(rel);
    expect(found).toEqual([]);
  });

  test("the employee modules reach a login only through its name", () => {
    const dir = path.join(SRC, "modules/master/employees");
    for (const f of files(dir)) {
      const text = fs.readFileSync(f, "utf8");
      expect(`${rel(f)}: ${/updateUserFields|decideWorkEmail|\.updateUser\(/.test(text)}`).toBe(`${rel(f)}: false`);
    }
  });
});
