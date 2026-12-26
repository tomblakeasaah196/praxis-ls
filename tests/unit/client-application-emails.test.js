"use strict";

/**
 * An account opening's emails leave, or its screen says they did not
 * (POR-05, POR-13).
 *
 * 25 Dec 2026, LIVE: a client was approved in front of the CEO and got nothing,
 * not even the invitation to the portal. The worker's queue had refused the job
 * for the shape of its id, on every application since the form shipped, and
 * the only trace was a warning in the log.
 */

const { Job } = require("bullmq");

const APP = "11111111-1111-4111-8111-111111111111";
const mockJobs = [];
let mockEnqueueError = null;
let mockUpdates = [];
let mockApp = null;
let mockGrant = null;

jest.mock("../../src/jobs/queue-producer", () => ({
  enqueue: async (queue, name, data, opts) => {
    if (mockEnqueueError) throw mockEnqueueError;
    mockJobs.push({ queue, name, data, opts });
  },
}));
jest.mock("../../src/services/tenant/registry.service", () => ({
  tenantIdOf: (c) => c.tenantId || null,
  resolveById: async (id) => ({ tenant_id: id, slug: "acme", db_name: "tenant_acme" }),
  withTenantConnection: async (meta, env, fn) => fn({ meta, env }),
}));
jest.mock("../../src/modules/master/client_application/client_application.repo", () => ({
  get: async () => mockApp,
  update: async (c, id, set) => {
    mockUpdates.push({ env: c.env, id, set });
    return { ...mockApp, ...set };
  },
}));
jest.mock("../../src/modules/portal/portal.repo", () => ({ liveClientGrantFor: async () => mockGrant }));

const service = require("../../src/modules/master/client_application/client_application.service");

const conn = (env = "live") => ({ tenantId: "t1", [Symbol.for("praxis.conn.env")]: env });
const settled = async () => {
  for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r));
};

beforeEach(() => {
  mockJobs.length = 0;
  mockUpdates = [];
  mockEnqueueError = null;
  mockGrant = { client_id: "c1" };
  mockApp = { client_application_id: APP, status: "APPROVED", client_id: "c1", signatory_email: "peter@acme.test", portal_invited_at: null };
});

describe("handing the emails to the worker", () => {
  it("uses a job id the queue accepts", async () => {
    service.queueMail(conn(), APP, { invite: true });
    await settled();
    expect(mockJobs).toHaveLength(1);
    expect(mockJobs[0].data).toMatchObject({ applicationId: APP, invite: true, env: "live" });
    expect(() => Job.prototype.validateOptions.call({ name: "t", opts: mockJobs[0].opts, data: {} }, "{}")).not.toThrow();
  });

  it("writes on the application that they did not leave, in the environment it is in", async () => {
    mockEnqueueError = new Error("Connection is closed.");
    service.queueMail(conn("sandbox"), APP);
    await settled();
    expect(mockUpdates).toEqual([{ env: "sandbox", id: APP, set: { mail_error: "queue: Connection is closed." } }]);
  });
});

describe("an application says its emails did not leave", () => {
  const { owesEmails } = require("../../src/modules/master/client_application/client_application.mail");
  const now = Date.parse("2026-12-26T17:00:00Z");
  const YESTERDAY = "2026-12-25T17:45:00Z";
  const owes = (over) => owesEmails({
    status: "APPROVED", signed_at: YESTERDAY, updated_at: YESTERDAY, signed_copy_sent_at: null, decision_mail_sent_at: null, mail_error: null, ...over,
  }, now);

  it("with no reason kept: the one LIVE approved on 25 December", () => {
    expect(owes()).toBe(true);
    expect(owes({ status: "REJECTED" })).toBe(true);
    expect(owes({ status: "RETURNED" })).toBe(true);
    expect(owes({ status: "SUBMITTED" })).toBe(true);
  });

  it("not while they may still be on their way: just approved, or Send Again just pressed", () => {
    expect(owes({ updated_at: "2026-12-26T16:59:00Z" })).toBe(false);
    expect(owes({ updated_at: "2026-12-26T16:49:00Z" })).toBe(true);
  });

  it("only for what is still owed", () => {
    expect(owes({ decision_mail_sent_at: YESTERDAY })).toBe(true);
    expect(owes({ decision_mail_sent_at: YESTERDAY, signed_copy_sent_at: YESTERDAY })).toBe(false);
    expect(owes({ status: "SUBMITTED", signed_copy_sent_at: YESTERDAY })).toBe(false);
    expect(owes({ status: "AWAITING_SIGNATURE", signed_at: null })).toBe(false);
  });
});

describe("Send Again", () => {
  const invited = async (env) => {
    await service.sendEmails(conn(env), { id: APP });
    await settled();
    return mockJobs[0].data.invite;
  };

  it("clears the failure and sends what is owed, the portal invitation included", async () => {
    expect(await invited()).toBe(true);
    expect(mockUpdates[0].set).toEqual({ mail_error: null });
  });

  it("does not invite somebody whose access was removed, or is another client's", async () => {
    mockGrant = null;
    expect(await invited()).toBe(false);
    mockJobs.length = 0;
    mockGrant = { client_id: "c2" };
    expect(await invited()).toBe(false);
  });

  it("does not invite twice, before the approval, or from TEST", async () => {
    mockApp.portal_invited_at = new Date();
    expect(await invited()).toBe(false);
    mockJobs.length = 0;
    mockApp = { ...mockApp, portal_invited_at: null, status: "RETURNED" };
    expect(await invited()).toBe(false);
    mockJobs.length = 0;
    mockApp = { ...mockApp, status: "APPROVED" };
    expect(await invited("sandbox")).toBe(false);
  });

  it("refuses an application that is not there", async () => {
    mockApp = null;
    await expect(service.sendEmails(conn(), { id: APP })).rejects.toMatchObject({ status: 404 });
  });
});
