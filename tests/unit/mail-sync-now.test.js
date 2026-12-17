"use strict";

/**
 * Sync Now in a line (faults 188dd4a9 and c96af756, 17/12/2026).
 *
 * One person pressed Sync Now four times on one mailbox. Each press read the
 * mailbox INSIDE the request, holding one of the organisation's 10 database
 * connections for over 2 minutes, and the four reads ran side by side until
 * the server killed the app at 6 GB. Now a press joins one line shared by
 * every organisation and the request answers at once; a second press on the
 * same mailbox joins the sync already there.
 */

const fs = require("fs");
const path = require("path");

const mockJobs = new Map();
const mockEnqueue = jest.fn(async (queue, name, data, opts) => {
  if (!mockJobs.has(opts.jobId)) mockJobs.set(opts.jobId, { state: "waiting", data });
  return { id: opts.jobId };
});
const mockGetJob = jest.fn(async (id) => {
  const j = mockJobs.get(id);
  if (!j) return null;
  return { returnvalue: j.returnvalue, failedReason: j.failedReason, getState: async () => j.state };
});

jest.mock("../../src/jobs/queue-producer", () => ({
  enqueue: (...a) => mockEnqueue(...a),
  getQueue: () => ({ getJob: (id) => mockGetJob(id) }),
}));
jest.mock("../../src/shared/cache/identity-cache", () => ({ getGrants: jest.fn(async () => []) }));
jest.mock("../../src/modules/mail/mail/mail.service", () => ({
  syncConnection: jest.fn(async () => ({ inserted: 3, fetched: 3 })),
}));
jest.mock("../../src/modules/mail/mail/access", () => ({ assertCanOperate: jest.fn(async () => ({})) }));

const service = require("../../src/modules/mail/mail/mail.service");
const access = require("../../src/modules/mail/mail/access");
const syncNow = require("../../src/modules/mail/mail/sync-now");
const ctl = require("../../src/modules/mail/mail/mail.controller");

const META = { slug: "smartls", db_name: "tenant_smartls" };
const BOX = "e556ae37-29eb-4603-8441-413a73c4ada8";

/** A request whose database connection says when it is held and let go. */
function call(handler, { tenant = META } = {}) {
  const held = [];
  return new Promise((resolve, reject) => {
    const req = {
      user: { user_id: "u1", is_ceo: true },
      params: { id: BOX },
      query: {},
      body: {},
      tenant,
      identityDb: async (fn) => {
        held.push("take");
        try {
          return await fn({});
        } finally {
          held.push("give");
        }
      },
    };
    const res = { status: () => res, json: (b) => resolve({ body: b, held }) };
    handler(req, res, reject);
  });
}

beforeEach(() => {
  mockJobs.clear();
  jest.clearAllMocks();
});

describe("Sync Now joins the line and answers at once", () => {
  test("the request never reads the mailbox itself: it checks who may, then hands it to the line", async () => {
    const { body, held } = await call(ctl.syncNow);
    expect(access.assertCanOperate).toHaveBeenCalledTimes(1);
    expect(service.syncConnection).not.toHaveBeenCalled();
    expect(held).toEqual(["take", "give"]);
    expect(mockEnqueue).toHaveBeenCalledWith(
      "mail-sync-now",
      "sync",
      { tenantMeta: META, env: "live", connectionId: BOX },
      expect.objectContaining({ jobId: `mailsyncnow:tenant_smartls:${BOX}`, attempts: 1 }),
    );
    expect(body.data).toEqual({ state: "waiting" });
  });

  test("four presses on one mailbox are ONE sync: each later press joins it", async () => {
    for (let i = 0; i < 4; i += 1) await call(ctl.syncNow);
    const ids = new Set(mockEnqueue.mock.calls.map((c) => c[3].jobId));
    expect(ids.size).toBe(1);
    expect(mockJobs.size).toBe(1);
  });

  test("two mailboxes are two places in the line, never one", () => {
    expect(syncNow.jobIdFor(META, "a")).not.toBe(syncNow.jobIdFor(META, "b"));
    expect(syncNow.jobIdFor(META, "a")).not.toBe(syncNow.jobIdFor({ db_name: "tenant_acme" }, "a"));
  });

  test("the line takes one mailbox at a time, for every organisation", () => {
    const workers = fs.readFileSync(path.join(__dirname, "../../src/jobs/workers.js"), "utf8");
    expect(workers).toMatch(/name: "mail-sync-now", concurrency: 1, handler: require\("\.\/handlers\/mail-sync-now"\)/);
  });
});

describe("where a mailbox's Sync Now stands", () => {
  const key = `mailsyncnow:tenant_smartls:${BOX}`;

  test.each([
    [{ state: "waiting" }, { state: "waiting" }],
    [{ state: "delayed" }, { state: "waiting" }],
    [{ state: "active" }, { state: "syncing" }],
    [{ state: "completed", returnvalue: { inserted: 12, fetched: 14 } }, { state: "done", inserted: 12, fetched: 14 }],
    [{ state: "completed", returnvalue: { error: "The mail server refused the password" } }, { state: "done", inserted: 0, fetched: 0, error: "The mail server refused the password" }],
    [{ state: "failed", failedReason: "connect ETIMEDOUT" }, { state: "done", error: "connect ETIMEDOUT" }],
  ])("%j reads as %j", async (job, want) => {
    mockJobs.set(key, job);
    const { body } = await call(ctl.syncStatus);
    expect(body.data).toEqual(want);
  });

  test("no Sync Now asked for: none", async () => {
    expect((await call(ctl.syncStatus)).body.data).toEqual({ state: "none" });
  });
});

describe("with no line to join", () => {
  test("a request without tenant meta syncs here, as before", async () => {
    const { body } = await call(ctl.syncNow, { tenant: { slug: "t" } });
    expect(service.syncConnection).toHaveBeenCalledTimes(1);
    expect(body.data).toEqual({ state: "done", inserted: 3, fetched: 3 });
  });

  test("a queue that cannot be reached syncs here rather than failing the press", async () => {
    mockEnqueue.mockRejectedValueOnce(new Error("redis down"));
    const { body } = await call(ctl.syncNow);
    expect(service.syncConnection).toHaveBeenCalledTimes(1);
    expect(body.data.state).toBe("done");
  });
});

describe("the worker job", () => {
  test("syncs exactly the mailbox it was given, in the organisation it came from", async () => {
    jest.resetModules();
    const mockWith = jest.fn(async (meta, env, fn) => fn({ db: true }));
    const mockSync = jest.fn(async () => ({ inserted: 5 }));
    jest.doMock("../../src/services/tenant/registry.service", () => ({ withTenantConnection: mockWith }));
    jest.doMock("../../src/modules/mail/mail/mail.service", () => ({ syncConnection: mockSync }));
    const handler = require("../../src/jobs/handlers/mail-sync-now");
    const out = await handler({ data: { tenantMeta: META, env: "live", connectionId: BOX } });
    expect(mockWith).toHaveBeenCalledWith(META, "live", expect.any(Function));
    expect(mockSync).toHaveBeenCalledWith({ db: true }, BOX, expect.objectContaining({ slug: "smartls", env: "live" }));
    expect(out).toEqual({ inserted: 5 });
    await expect(handler({ data: { tenantMeta: META } })).rejects.toThrow(/connectionId/);
  });
});
