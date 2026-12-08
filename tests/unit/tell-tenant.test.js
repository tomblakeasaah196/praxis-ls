"use strict";

/**
 * Tell the Tenant (owner's decision 4, audit of 08/12/2026).
 *
 * A failure caused by an organisation's OWN settings reaches the owner first,
 * in Faults, and nothing goes to the tenant by itself. Pinned here:
 *
 *   1. a mailbox whose password is refused a third time in a row is reported
 *      as a fault marked `cause: "tenant"`, at `notice` (never emailed), and
 *      any other failure, or an earlier refusal, is not;
 *   2. the draft is refused for a fault our own code caused;
 *   3. the draft names the mailbox and suggests the admins and the mailbox's
 *      owner, and no one else;
 *   4. sending reaches only active users of THAT organisation, from the Praxis
 *      sender, is audited, and says so when nobody could be reached;
 *   5. the request body is bounded.
 */

const mockReport = jest.fn();
const mockMarkSyncFailure = jest.fn();
const mockGet = jest.fn();
const mockMailSend = jest.fn();
const mockAudit = jest.fn(async () => ({ rows: [] }));
const mockTenantQuery = jest.fn();
let mockCtx = {};

jest.mock("../../src/shared/observability/error-reporter", () => ({ report: (...a) => mockReport(...a) }));
jest.mock("../../src/config/request-context", () => ({ get: () => mockCtx, getTenant: () => null }));
jest.mock("../../src/modules/mail/mail/mailbox.service", () => ({
  markSyncFailure: (...a) => mockMarkSyncFailure(...a),
}));
jest.mock("../../src/services/platform/errors.service", () => ({ get: (...a) => mockGet(...a) }));
jest.mock("../../src/services/platform/platform-mail.service", () => ({ send: (...a) => mockMailSend(...a) }));
jest.mock("../../src/services/platform/db", () => ({ query: (...a) => mockAudit(...a) }));
jest.mock("../../src/services/tenant/registry.service", () => ({
  resolveBySlug: async (slug) => (slug === "acme" ? { slug: "acme", db_name: "tenant_acme" } : null),
  withTenantConnection: async (_meta, env, fn) => fn({ env, query: (...a) => mockTenantQuery(env, ...a) }),
}));
jest.mock("../../src/config/logger", () => ({ logger: { info() {}, warn() {}, error() {}, debug() {} } }));

const mail = require("../../src/modules/mail/mail/mail.service");
const { SIGN_IN_REFUSED_MARK } = require("../../src/modules/mail/mail/smtp-error.map");
const tell = require("../../src/services/platform/tell-tenant.service");
const { BODY_SCHEMAS } = require("../../src/modules/platform/errors/errors.validator");

const ADMIN = "11111111-1111-4111-8111-111111111111";
const OWNER = "22222222-2222-4222-8222-222222222222";
const OTHER = "33333333-3333-4333-8333-333333333333";
const STRANGER = "44444444-4444-4444-8444-444444444444";
const CONN = "55555555-5555-4555-8555-555555555555";

const PEOPLE = [
  { user_id: ADMIN, full_name: "Ada Admin", email: "ada@example.test", is_admin: true },
  { user_id: OWNER, full_name: "Owen Owner", email: "owen@example.test", is_admin: false },
  { user_id: OTHER, full_name: "Olga Other", email: "olga@example.test", is_admin: false },
];

function tenantDb(env, sql) {
  if (/FROM email_connection/.test(sql)) return { rows: [{ email_address: "sales@acme.test", owner_user_id: OWNER }] };
  if (/FROM app_user/.test(sql)) return { rows: PEOPLE };
  throw new Error(`unexpected tenant query in ${env}: ${sql}`);
}

const fault = (over = {}) => ({
  error_id: "e1",
  tenant_slug: "acme",
  tenant_name: "Acme Freight",
  first_seen: "2026-12-08T09:30:00Z",
  message: "A mailbox's password was refused",
  context: { cause: "tenant", kind: "mailbox_signin", connection_id: CONN, env: "sandbox" },
  ...over,
});

const noDb = { query: async () => ({ rows: [] }) };

beforeEach(() => {
  jest.clearAllMocks();
  mockCtx = { env: "sandbox" };
  mockTenantQuery.mockImplementation((env, sql) => tenantDb(env, sql));
  mockMailSend.mockResolvedValue({});
});

describe("a refused mailbox password reaches Faults as the tenant's setting", () => {
  const conn = { email_connection_id: CONN, email_address: "sales@acme.test" };
  const refused = `${SIGN_IN_REFUSED_MARK} the server refused the password`;

  test("the third refusal in a row is reported, marked tellable, at notice", async () => {
    mockMarkSyncFailure.mockResolvedValue({ consecutive_failures: 3 });
    await mail.syncFailed(noDb, conn, refused);
    expect(mockReport).toHaveBeenCalledTimes(1);
    const [err, opts] = mockReport.mock.calls[0];
    expect(err.name).toBe("MailboxSignInRefused");
    // A stable message, so one tenant's mailboxes group as one fault.
    expect(err.message).not.toContain("sales@acme.test");
    expect(opts.severity).toBe("notice");
    expect(opts.extra).toMatchObject({ cause: "tenant", kind: "mailbox_signin", connection_id: CONN, env: "sandbox" });
  });

  test("an earlier refusal, a later one, or a failure that is not a refusal is not", async () => {
    for (const n of [1, 2, 4]) {
      mockMarkSyncFailure.mockResolvedValueOnce({ consecutive_failures: n });
      await mail.syncFailed(noDb, conn, refused);
    }
    mockMarkSyncFailure.mockResolvedValueOnce({ consecutive_failures: 3 });
    await mail.syncFailed(noDb, conn, "connect ETIMEDOUT");
    expect(mockReport).not.toHaveBeenCalled();
  });
});

describe("the draft", () => {
  test("is refused for a fault our own code caused", async () => {
    mockGet.mockResolvedValue(fault({ context: { request_id: "r1" } }));
    await expect(tell.draft("e1")).rejects.toMatchObject({ code: "NOT_TENANT_CAUSED", status: 409 });
    mockGet.mockResolvedValue(fault({ tenant_slug: null }));
    await expect(tell.draft("e1")).rejects.toMatchObject({ code: "NOT_TENANT_CAUSED" });
  });

  test("names the mailbox, reads the environment the fault came from, and suggests the admins and the mailbox's owner", async () => {
    mockGet.mockResolvedValue(fault());
    const d = await tell.draft("e1");
    expect(d.tenant).toEqual({ slug: "acme", name: "Acme Freight" });
    expect(d.subject).toContain("sales@acme.test");
    expect(d.body).toContain("Email Setup");
    expect(d.body).toContain("08/12/2026");
    expect(d.body).not.toMatch(/—/);
    expect(mockTenantQuery.mock.calls.every(([env]) => env === "sandbox")).toBe(true);
    const suggested = d.users.filter((u) => u.suggested).map((u) => u.user_id);
    expect(suggested.sort()).toEqual([ADMIN, OWNER].sort());
    expect(d.users).toHaveLength(3);
  });

  test("still reads when the mailbox cannot be looked up", async () => {
    mockGet.mockResolvedValue(fault());
    mockTenantQuery.mockImplementation((env, sql) => {
      if (/FROM email_connection/.test(sql)) throw new Error("relation does not exist");
      return tenantDb(env, sql);
    });
    const d = await tell.draft("e1");
    expect(d.subject).toBe("Praxis LS cannot sign in to one of your mailboxes");
    expect(d.users.filter((u) => u.suggested).map((u) => u.user_id)).toEqual([ADMIN]);
  });
});

describe("sending", () => {
  test("reaches only active users of that organisation, from the Praxis sender, and is audited", async () => {
    mockGet.mockResolvedValue(fault());
    const out = await tell.send(
      "e1",
      { userIds: [ADMIN, STRANGER, ADMIN], subject: "Your mailbox", body: "Hello,\n\nPlease re-enter it." },
      "actor-1",
    );
    expect(out).toEqual({ sent: [ADMIN], failed: [] });
    expect(mockMailSend).toHaveBeenCalledTimes(1);
    expect(mockMailSend.mock.calls[0][0]).toMatchObject({ to: "ada@example.test", subject: "Your mailbox" });
    expect(mockMailSend.mock.calls[0][0].html).toContain("Please re-enter it.");
    const [sql, params] = mockAudit.mock.calls[0];
    expect(sql).toContain("platform.platform_audit");
    expect(params).toEqual(expect.arrayContaining(["actor-1", "acme", "error.tell_tenant", "error_event:e1"]));
  });

  test("escapes the owner's words in the HTML part", async () => {
    mockGet.mockResolvedValue(fault());
    await tell.send("e1", { userIds: [ADMIN], subject: "s", body: "<script>x</script>" }, "a");
    expect(mockMailSend.mock.calls[0][0].html).not.toContain("<script>");
  });

  test("says so when nobody could be reached, and lists who failed when some were", async () => {
    mockGet.mockResolvedValue(fault());
    mockMailSend.mockRejectedValue(new Error("relay down"));
    await expect(tell.send("e1", { userIds: [ADMIN], subject: "s", body: "b" }, "a")).rejects.toMatchObject({
      code: "EMAIL_SEND_FAILED",
      status: 502,
    });

    mockMailSend.mockReset();
    mockMailSend.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error("refused"));
    const out = await tell.send("e1", { userIds: [ADMIN, OWNER], subject: "s", body: "b" }, "a");
    expect(out.sent).toHaveLength(1);
    expect(out.failed).toHaveLength(1);
  });

  test("refuses when none of the people chosen belongs to that organisation", async () => {
    mockGet.mockResolvedValue(fault());
    await expect(tell.send("e1", { userIds: [STRANGER], subject: "s", body: "b" }, "a")).rejects.toMatchObject({
      status: 422,
    });
    expect(mockMailSend).not.toHaveBeenCalled();
  });

  test("is refused for a fault our own code caused", async () => {
    mockGet.mockResolvedValue(fault({ context: {} }));
    await expect(tell.send("e1", { userIds: [ADMIN], subject: "s", body: "b" }, "a")).rejects.toMatchObject({
      status: 409,
    });
    expect(mockMailSend).not.toHaveBeenCalled();
  });
});

describe("the request body", () => {
  const ok = { user_ids: [ADMIN], subject: "Your mailbox", body: "Hello, please re-enter it." };
  test("takes one to fifty people and bounded words", () => {
    expect(BODY_SCHEMAS.tellTenant.safeParse(ok).success).toBe(true);
    expect(BODY_SCHEMAS.tellTenant.safeParse({ ...ok, user_ids: [] }).success).toBe(false);
    expect(BODY_SCHEMAS.tellTenant.safeParse({ ...ok, user_ids: Array(51).fill(ADMIN) }).success).toBe(false);
    expect(BODY_SCHEMAS.tellTenant.safeParse({ ...ok, user_ids: ["not-a-uuid"] }).success).toBe(false);
    expect(BODY_SCHEMAS.tellTenant.safeParse({ ...ok, body: "x".repeat(5001) }).success).toBe(false);
  });
});
