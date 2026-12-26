"use strict";

/**
 * `GET /mail/me` decides which Setup tabs the client draws, and the controller's
 * administrator check decides who may operate a SHARED mailbox. Both must follow
 * MOD-72 at **Approve** (owner's decision, 8 Dec 2026), never Work (`can_update`).
 *
 * Before this, `can_administer` was `can_update`, so every role holding Mail at
 * Work saw Company Mail.
 */

jest.mock("../../src/shared/cache/identity-cache", () => ({
  getGrants: jest.fn(),
}));
jest.mock("../../src/modules/mail/mail/mailbox.service", () => ({
  listAll: jest.fn(async () => []),
  disconnect: jest.fn(async () => ({ disconnected: true })),
}));
jest.mock("../../src/modules/mail/mail/mail.service", () => ({
  testConnection: jest.fn(async () => ({ ok: true })),
  syncConnection: jest.fn(async () => ({ ok: true })),
}));
jest.mock("../../src/modules/mail/mail/access", () => ({
  assertCanOperate: jest.fn(async () => ({})),
}));

const identityCache = require("../../src/shared/cache/identity-cache");
const mailbox = require("../../src/modules/mail/mail/mailbox.service");
const access = require("../../src/modules/mail/mail/access");
const ctl = require("../../src/modules/mail/mail/mail.controller");

const WORK = { can_read: true, can_create: true, can_update: true, can_delete: false, can_approve: false };
const APPROVE = { ...WORK, can_approve: true };

function call(handler, { user, params = {}, query = {} }) {
  return new Promise((resolve, reject) => {
    const req = { user, params, query, body: {}, identityDb: (fn) => fn({}), tenant: { slug: "t" } };
    const res = { status: () => res, json: (b) => resolve(b), redirect: resolve };
    handler(req, res, reject);
  });
}
const ada = (extra = {}) => ({ user_id: "ada", role_ids: ["r1"], is_ceo: false, ...extra });

describe("GET /mail/me", () => {
  test("Work can work mail but cannot administer it", async () => {
    identityCache.getGrants.mockResolvedValue([WORK]);
    const { data } = await call(ctl.me, { user: ada() });
    expect(data).toMatchObject({ can_view: true, can_create: true, can_edit: true, can_administer: false, is_ceo: false });
  });

  test("Approve administers", async () => {
    identityCache.getGrants.mockResolvedValue([APPROVE]);
    const { data } = await call(ctl.me, { user: ada() });
    expect(data).toMatchObject({ can_edit: true, can_administer: true });
  });

  test("Approve on ANOTHER role of the same person still counts (grants are merged)", async () => {
    identityCache.getGrants.mockResolvedValue([WORK, APPROVE]);
    expect((await call(ctl.me, { user: ada() })).data.can_administer).toBe(true);
  });

  test("a role with no Mail grant gets nothing", async () => {
    identityCache.getGrants.mockResolvedValue([]);
    const { data } = await call(ctl.me, { user: ada() });
    expect(data).toMatchObject({ can_view: false, can_edit: false, can_administer: false });
  });

  test("the CEO administers", async () => {
    const { data } = await call(ctl.me, { user: ada({ is_ceo: true }) });
    expect(data).toMatchObject({ can_administer: true, is_ceo: true });
  });

  /* Audit M4: Summarise, Write With AI and Dictate are drawn only while the
   * tenant's mail.ai switch is on, so /mail/me carries the switch. */
  test.each([
    ["on", true],
    ["off", false],
  ])("mail_ai follows the tenant's switch (%s)", async (state, expected) => {
    identityCache.getGrants.mockResolvedValue([WORK]);
    const query = jest.fn(async () => ({ rows: [{ state }] }));
    const data = await new Promise((resolve, reject) => {
      const req = {
        user: ada(), params: {}, query: {}, body: {},
        identityDb: (fn) => fn({}), tenantDb: (fn) => fn({ query }), tenant: { slug: "t" },
      };
      ctl.me(req, { status: () => null, json: (b) => resolve(b.data) }, reject);
    });
    expect(data.mail_ai).toBe(expected);
    expect(query.mock.calls[0][0]).toMatch(/feature_key = 'mail\.ai'/);
  });

  /* MLB-06: whether a long conversation opens with its summary. The company's
   * switch in AI Settings, read where Mail runs (LIVE) and not where the reader is. */
  test.each([
    ["on, and the summary is on", "on", [{ is_enabled: true }], true],
    ["on, and the company switched it off", "on", [{ is_enabled: false }], false],
    ["on, and the company has no such row yet", "on", [], true],
    ["off: no AI, so no summary either", "off", [{ is_enabled: true }], false],
  ])("mail_auto_summary, with Mail AI %s", async (_name, state, flag, expected) => {
    identityCache.getGrants.mockResolvedValue([WORK]);
    const live = { query: jest.fn(async (sql) => ({ rows: /ai_feature_flag/.test(sql) ? flag : [] })) };
    const data = await new Promise((resolve, reject) => {
      const req = {
        user: ada(), params: {}, query: {}, body: {}, tenant: { slug: "t" },
        identityDb: (fn) => fn(live), tenantDb: (fn) => fn({ query: async () => ({ rows: [{ state }] }) }),
      };
      ctl.me(req, { status: () => null, json: (b) => resolve(b.data) }, reject);
    });
    expect(data.mail_auto_summary).toBe(expected);
  });

  test("an unreadable switch hides the AI rather than offering it", async () => {
    identityCache.getGrants.mockResolvedValue([WORK]);
    const { data } = await call(ctl.me, { user: ada() });
    expect(data.mail_ai).toBe(false);
  });
});

describe("GET /mail/mailboxes", () => {
  beforeEach(() => mailbox.listAll.mockClear());

  test("a Work caller is passed through as NOT an administrator", async () => {
    identityCache.getGrants.mockResolvedValue([WORK]);
    await call(ctl.allMailboxes, { user: ada() });
    expect(mailbox.listAll).toHaveBeenCalledWith({}, {}, { administrator: false, userId: "ada" });
  });

  test("an Approve caller is passed through as an administrator", async () => {
    identityCache.getGrants.mockResolvedValue([APPROVE]);
    await call(ctl.allMailboxes, { user: ada() });
    expect(mailbox.listAll).toHaveBeenCalledWith({}, {}, { administrator: true, userId: "ada" });
  });

  test("the CEO is an administrator without a grant lookup", async () => {
    identityCache.getGrants.mockClear();
    await call(ctl.allMailboxes, { user: ada({ is_ceo: true }) });
    expect(mailbox.listAll).toHaveBeenCalledWith({}, {}, { administrator: true, userId: "ada" });
    expect(identityCache.getGrants).not.toHaveBeenCalled();
  });
});

describe("test, sync and disconnect tell assertCanOperate whether the caller administers", () => {
  beforeEach(() => access.assertCanOperate.mockClear());

  test.each([["testConnection"], ["syncNow"], ["disconnectConnection"]])("%s with Work", async (name) => {
    identityCache.getGrants.mockResolvedValue([WORK]);
    await call(ctl[name], { user: ada(), params: { id: "c1" } });
    expect(access.assertCanOperate.mock.calls[0][3]).toEqual({ administrator: false });
  });

  test.each([["testConnection"], ["syncNow"], ["disconnectConnection"]])("%s with Approve", async (name) => {
    identityCache.getGrants.mockResolvedValue([APPROVE]);
    await call(ctl[name], { user: ada(), params: { id: "c1" } });
    expect(access.assertCanOperate.mock.calls[0][3]).toEqual({ administrator: true });
  });
});
