"use strict";
/**
 * Control audit 15/12/2026, decisions D1 and D2 (owner), on the service paths
 * themselves rather than the guard alone: a guard nobody calls protects nothing.
 *
 *   D1  only a CEO changes a CEO's email, username or employee link, resets a
 *       CEO's 2FA, changes a CEO's status or invites a CEO (audit S-01, S-02:
 *       a Super Admin changed the CEO's email, then could send an invitation
 *       to the new address); and the OLD address is told of any email change
 *       (the NEW one too since the year-end review, D15).
 *   D2  Suspend and Lock end every session at once (audit S-03).
 */
const mockRepo = {
  getUserSafe: jest.fn(),
  roleCodes: jest.fn(),
  roleIds: jest.fn(async () => []),
  countActiveCeos: jest.fn(async () => 2),
  setStatus: jest.fn(async (_c, id, status) => ({ user_id: id, status })),
  killAllSessionsForUser: jest.fn(async () => ["s-1", "s-2"]),
  updateUserFields: jest.fn(async () => undefined),
  getTotpSecret: jest.fn(),
  setTotpEnabled: jest.fn(),
  deleteRecoveryCodes: jest.fn(),
  invalidateUserResets: jest.fn(),
  createResetToken: jest.fn(async () => "reset-new"),
  deleteResetToken: jest.fn(async () => undefined),
  deleteUser: jest.fn(async () => true),
  setArchived: jest.fn(async (_c, id, o) => ({ user_id: id, archived: o.archived })),
};
jest.mock("../../src/modules/security/app_user/app_user.repo", () => mockRepo);
jest.mock("../../src/modules/security/app_user/known-device.repo", () => ({ revokeMfaTrust: jest.fn() }));
jest.mock("../../src/shared/cache/identity-cache", () => ({
  invalidateUser: jest.fn(async () => undefined),
  invalidateGrants: jest.fn(async () => undefined),
}));
const mockRemoved = [];
jest.mock("../../src/shared/cache/session-store", () => ({
  removeSession: jest.fn(async (sid, uid) => { mockRemoved.push([sid, uid]); }),
  indexSession: jest.fn(),
}));
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(async () => undefined),
  audit: jest.fn(async () => undefined),
}));
jest.mock("../../src/shared/db/sandbox-user-mirror", () => ({ mirrorUserBestEffort: jest.fn(async () => undefined) }));
const mockMail = [];
jest.mock("../../src/services/email.service", () => ({ send: jest.fn(async (_c, m) => { mockMail.push(m); }) }));

const svc = require("../../src/modules/security/app_user/app_user.service");

const ADMIN = { user_id: "u-admin", is_ceo: false, full_name: "Josiane Ekambi" };
const CEO = { user_id: "u-boss", is_ceo: true };
const people = {
  "u-ceo": { user_id: "u-ceo", email: "patrick@co.test", full_name: "Patrick Etoundi", status: "ACTIVE", username: null, employee_id: null },
  "u-marie": { user_id: "u-marie", email: "marie@co.test", full_name: "Marie Ngo", status: "ACTIVE", username: null, employee_id: null },
};
const client = { query: jest.fn(async () => ({ rows: [] })) };

beforeEach(() => {
  jest.clearAllMocks();
  mockMail.length = 0;
  mockRemoved.length = 0;
  mockRepo.getUserSafe.mockImplementation(async (_c, id) => people[id] || null);
  mockRepo.roleCodes.mockImplementation(async (_c, id) => (id === "u-ceo" ? ["CEO"] : ["FINANCE"]));
  mockRepo.getTotpSecret.mockImplementation(async (_c, id) => ({ ...people[id], is_2fa_enabled: true }));
});

describe("D1: a CEO's account", () => {
  test("a Super Admin cannot change a CEO's email, and nothing is written", async () => {
    await expect(svc.updateUser(client, { id: "u-ceo", patch: { email: "evil@x.test" }, actor: ADMIN })).rejects.toMatchObject({
      code: "PRIVILEGED_TARGET",
    });
    expect(mockRepo.updateUserFields).not.toHaveBeenCalled();
    expect(client.query).toHaveBeenCalledWith("ROLLBACK");
  });

  test("the same form posting the CEO's unchanged email and a new name still saves", async () => {
    await svc.updateUser(client, { id: "u-ceo", patch: { email: "PATRICK@co.test", full_name: "Patrick E." }, actor: ADMIN }).catch((e) => {
      // getUser after commit is not mocked; only the guard matters here.
      if (e.code === "PRIVILEGED_TARGET") throw e;
    });
    expect(mockRepo.updateUserFields).toHaveBeenCalled();
  });

  test("status, 2FA reset and invitation are refused on a CEO", async () => {
    await expect(svc.setStatus(client, { id: "u-ceo", status: "SUSPENDED", actor: ADMIN })).rejects.toMatchObject({ code: "PRIVILEGED_TARGET" });
    await expect(svc.resetMfaForUser(client, { id: "u-ceo", actor: ADMIN })).rejects.toMatchObject({ code: "PRIVILEGED_TARGET" });
    await expect(svc.issueInvite(client, { userId: "u-ceo", actor: ADMIN })).rejects.toMatchObject({ code: "PRIVILEGED_TARGET" });
    expect(mockRepo.setStatus).not.toHaveBeenCalled();
    expect(mockRepo.setTotpEnabled).not.toHaveBeenCalled();
    expect(mockRepo.createResetToken).not.toHaveBeenCalled();
  });

  test("a CEO may suspend another CEO", async () => {
    await expect(svc.setStatus(client, { id: "u-ceo", status: "SUSPENDED", actor: CEO })).resolves.toMatchObject({ status: "SUSPENDED" });
  });

  test("the old address and the new one are told when an email changes", async () => {
    const french = { query: jest.fn(async (sql) => ({ rows: /default_language/.test(sql) ? [{ default_language: "fr" }] : [] })) };
    await svc.tellBothAddresses(french, { user: people["u-marie"], newEmail: "marie.ngo@co.test", actor: ADMIN });
    expect(mockMail.map((m) => m.to)).toEqual(["marie@co.test", "marie.ngo@co.test"]);
    // The new one reads which address it replaces, and that the password stays (D15).
    expect(mockMail[1].text).toContain("marie@co.test");
    expect(mockMail[1].text).toContain("Votre mot de passe ne change pas");
    expect(mockMail[0].to).toBe("marie@co.test");
    expect(mockMail[0].text).toContain("marie.ngo@co.test");
    expect(mockMail[0].text).toContain("Josiane Ekambi");
    // From their company, never from the product; and in the company's language
    // while the person has not picked one.
    expect(mockMail[0].subject).toBe("Votre adresse de connexion a changé");
    expect(mockMail[0].html).toContain("<h1");
  });

  test("a mail failure does not undo the change", async () => {
    require("../../src/services/email.service").send.mockRejectedValueOnce(new Error("smtp down"));
    await expect(svc.tellBothAddresses(client, { user: people["u-marie"], newEmail: "m@co.test", actor: ADMIN })).resolves.toBeUndefined();
    // One address that cannot be reached does not keep the other from being told.
    expect(mockMail.map((m) => m.to)).toEqual(["m@co.test"]);
  });
});

describe("D2: Suspend and Lock end every session", () => {
  test.each(["SUSPENDED", "LOCKED"])("%s kills the sessions and drops them from the store", async (status) => {
    await svc.setStatus(client, { id: "u-marie", status, actor: ADMIN });
    expect(mockRepo.killAllSessionsForUser).toHaveBeenCalledWith(client, "u-marie", "u-admin");
    expect(mockRemoved).toEqual([["s-1", "u-marie"], ["s-2", "u-marie"]]);
  });

  test("reactivating does not touch sessions", async () => {
    await svc.setStatus(client, { id: "u-marie", status: "ACTIVE", actor: ADMIN });
    expect(mockRepo.killAllSessionsForUser).not.toHaveBeenCalled();
  });
});

describe("D6: Remove", () => {
  const never = { ...people["u-marie"], user_id: "u-new", last_login_at: null };
  const worked = { ...people["u-marie"], last_login_at: "2026-12-01T09:00:00Z" };

  test("deletes a person who never signed in", async () => {
    mockRepo.getUserSafe.mockResolvedValueOnce(never);
    await expect(svc.removeUser(client, { id: "u-new", actor: ADMIN })).resolves.toEqual({ user_id: "u-new", removed: "deleted" });
    expect(mockRepo.deleteUser).toHaveBeenCalled();
    expect(mockRepo.setArchived).not.toHaveBeenCalled();
  });

  test("archives them instead when a record already names them", async () => {
    mockRepo.getUserSafe.mockResolvedValueOnce(never);
    mockRepo.deleteUser.mockRejectedValueOnce(Object.assign(new Error("fk"), { code: "23503" }));
    await expect(svc.removeUser(client, { id: "u-new", actor: ADMIN })).resolves.toMatchObject({ removed: "archived" });
    expect(client.query).toHaveBeenCalledWith("ROLLBACK TO SAVEPOINT remove_user");
  });

  test("archives a person who has signed in, and signs them out", async () => {
    mockRepo.getUserSafe.mockResolvedValueOnce(worked);
    await expect(svc.removeUser(client, { id: "u-marie", actor: ADMIN })).resolves.toMatchObject({ removed: "archived" });
    expect(mockRepo.deleteUser).not.toHaveBeenCalled();
    expect(mockRepo.killAllSessionsForUser).toHaveBeenCalledWith(client, "u-marie", "u-admin");
    expect(mockRepo.setArchived).toHaveBeenCalledWith(client, "u-marie", { archived: true, by: "u-admin" });
  });

  test("never yourself, never a CEO by a non-CEO", async () => {
    await expect(svc.removeUser(client, { id: "u-admin", actor: ADMIN })).rejects.toMatchObject({ code: "SELF_REMOVE" });
    await expect(svc.removeUser(client, { id: "u-ceo", actor: ADMIN })).rejects.toMatchObject({ code: "PRIVILEGED_TARGET" });
  });

  test("never the last active CEO", async () => {
    mockRepo.countActiveCeos.mockResolvedValueOnce(1);
    await expect(svc.removeUser(client, { id: "u-ceo", actor: CEO })).rejects.toMatchObject({ code: "LAST_CEO" });
  });

  test("Restore brings back only someone removed", async () => {
    mockRepo.getUserSafe.mockResolvedValueOnce({ ...worked, archived_at: "2026-12-15T10:00:00Z" });
    await expect(svc.restoreUser(client, { id: "u-marie", actor: ADMIN })).resolves.toMatchObject({ archived: false });
    await expect(svc.restoreUser(client, { id: "u-marie", actor: ADMIN })).rejects.toMatchObject({ code: "NOT_ARCHIVED" });
  });
});

/**
 * Control audit U-04 (15/12/2026): Resend Invitation cancelled the earlier
 * links before the mail went, so a mail failure left no working link and a
 * bare 500. The new link is cancelled instead, and the reason is said.
 */
describe("U-04: Resend Invitation when mail cannot go", () => {
  const emailService = require("../../src/services/email.service");

  it("keeps the earlier link, drops the undelivered one, and says the mail could not go", async () => {
    emailService.send.mockRejectedValueOnce(new Error("SMTP down"));
    await expect(svc.issueInvite(client, { userId: "u-marie", actor: ADMIN }))
      .rejects.toMatchObject({ code: "INVITE_NOT_SENT", status: 502 });
    expect(mockRepo.invalidateUserResets).not.toHaveBeenCalled();
    expect(mockRepo.deleteResetToken).toHaveBeenCalledWith(client, "reset-new");
  });

  it("cancels the earlier links only once the new one is out", async () => {
    const out = await svc.issueInvite(client, { userId: "u-marie", actor: ADMIN });
    expect(out.sent).toBe(true);
    expect(mockRepo.invalidateUserResets).toHaveBeenCalledWith(client, "u-marie", { exceptResetId: "reset-new" });
  });
});

/**
 * Control chapter (15/12/2026): what the Users screen says when it refuses is
 * read by an administrator, so it carries no em dash (rule six of CLAUDE.md).
 */
describe("the account messages read without a dash", () => {
  it("no refusal in app_user.service.js carries an em dash", () => {
    const fs = require("fs");
    const path = require("path");
    const src = fs.readFileSync(path.join(__dirname, "../../src/modules/security/app_user/app_user.service.js"), "utf8");
    const messages = [...src.matchAll(/new AppError\(\s*"[A-Z_]+",\s*("(?:[^"\\]|\\.)*"|`[^`]*`)/g)].map((m) => m[1]);
    expect(messages.length).toBeGreaterThan(20);
    expect(messages.filter((m) => m.includes("—"))).toEqual([]);
  });
});
