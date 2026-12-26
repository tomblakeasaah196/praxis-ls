"use strict";

/**
 * Every custom job id we hand BullMQ is one BullMQ accepts.
 *
 * The fault (10 Dec 2026, live, fatal): the clock reminder scheduler built
 * `attreminder:<db>`. BullMQ refuses a custom id containing ':' unless it
 * splits into exactly three parts (its own repeat-job format), so every tick
 * threw "Custom Id cannot contain :", and no reminder push and no automatic
 * clock-out ever ran. Nothing local enqueues into a real queue, so no test saw
 * it. Two checks: the scheduler's own ids through BullMQ's own validation, and
 * every `jobId:` template in src read the same way, so the next one copied from
 * a two-part pattern fails here instead of on production.
 *
 * The scan read src/jobs only until 26 Dec 2026. Three ids elsewhere were
 * refused all that time: an account opening's emails never left, a scanned
 * signature was never read by itself, and CV scoring ran in the web process.
 */

const fs = require("node:fs");
const path = require("node:path");
const { Job } = require("bullmq");

/** BullMQ's own check, without a queue or Redis. Throws as `queue.add` would. */
function validate(jobId) {
  Job.prototype.validateOptions.call({ name: "t", opts: { jobId }, data: {} }, JSON.stringify({}));
}

describe("BullMQ's own rule, as installed", () => {
  it("refuses the id that broke the clock reminders, and accepts its replacement", () => {
    expect(() => validate("attreminder:tenant_x")).toThrow("Custom Id cannot contain :");
    expect(() => validate("attreminder-tenant_x")).not.toThrow();
  });
});

describe("the clock reminder scheduler", () => {
  it("enqueues one sweep per tenant with an id BullMQ accepts", async () => {
    jest.resetModules();
    const calls = [];
    jest.doMock("../../src/services/tenant/registry.service", () => ({
      listActiveTenants: async () => [{ db_name: "tenant_smartls" }, { db_name: "tenant_other" }],
    }));
    jest.doMock("../../src/jobs/queue-producer", () => ({
      enqueue: async (queue, name, data, opts) => calls.push({ queue, name, opts }),
    }));
    const scheduler = require("../../src/jobs/handlers/attendance-reminder-scheduler");
    await scheduler();
    expect(calls).toHaveLength(2);
    for (const c of calls) {
      expect(c.queue).toBe("attendance-reminder");
      expect(() => validate(c.opts.jobId)).not.toThrow();
    }
    expect(new Set(calls.map((c) => c.opts.jobId)).size).toBe(2);
    jest.dontMock("../../src/services/tenant/registry.service");
    jest.dontMock("../../src/jobs/queue-producer");
  });
});

describe("the approval reminder scheduler", () => {
  it("enqueues one sweep per tenant environment, TEST included, with ids BullMQ accepts", async () => {
    jest.resetModules();
    const calls = [];
    jest.doMock("../../src/services/tenant/registry.service", () => ({
      listActiveTenants: async () => [{ db_name: "tenant_smartls", sandbox_schema: "sandbox" }, { db_name: "tenant_other" }],
    }));
    jest.doMock("../../src/jobs/queue-producer", () => ({
      enqueue: async (queue, name, data, opts) => calls.push({ queue, name, data, opts }),
    }));
    const scheduler = require("../../src/jobs/handlers/approval-reminder-scheduler");
    await scheduler();
    expect(calls.map((c) => `${c.data.tenantMeta.db_name}/${c.data.env}`)).toEqual([
      "tenant_smartls/live", "tenant_smartls/sandbox", "tenant_other/live",
    ]);
    for (const c of calls) {
      expect(c.queue).toBe("approval-reminder");
      expect(c.opts.attempts).toBe(1);
      expect(() => validate(c.opts.jobId)).not.toThrow();
    }
    expect(new Set(calls.map((c) => c.opts.jobId)).size).toBe(3);
    jest.dontMock("../../src/services/tenant/registry.service");
    jest.dontMock("../../src/jobs/queue-producer");
  });
});

describe("every jobId template under src", () => {
  const root = path.resolve(__dirname, "../../src");
  const files = [];
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".js")) files.push(p);
    }
  })(root);

  const found = [];
  for (const file of files) {
    const src = fs.readFileSync(file, "utf8");
    for (const m of src.matchAll(/jobId(?:For)?\s*(?::|=(?:\s*\([^)]*\)\s*=>)?)\s*(`[^`]*`|"[^"]*"|'[^']*')/g)) {
      // Each interpolation stands for a value with no ':' of its own (a db
      // name, an env, an id), which is what they are in this tree.
      const sample = m[1].slice(1, -1).replace(/\$\{[^}]*\}/g, "x");
      found.push({ file: path.relative(root, file), literal: m[1], sample });
    }
  }

  it("found the schedulers (the scan is not reading nothing)", () => {
    expect(found.length).toBeGreaterThan(40);
    expect(found.map((f) => f.file.replace(/\\/g, "/"))).toEqual(expect.arrayContaining([
      "modules/master/client_application/client_application.service.js", "modules/mail/mail/sync-now.js",
    ]));
  });

  it.each(found.map((f) => [f.file, f.literal, f.sample]))("%s builds %s, which BullMQ accepts", (_file, _literal, sample) => {
    expect(() => validate(sample)).not.toThrow();
  });
});

describe("the producer never hands over an id BullMQ refuses", () => {
  const { safeJobId } = jest.requireActual("../../src/jobs/queue-producer");

  it("rewrites one it would refuse, whatever built it", () => {
    for (const id of ["a:b", "a:b:c:d", "a:"]) {
      expect(() => validate(id)).toThrow("Custom Id cannot contain :");
      expect(() => validate(safeJobId(id))).not.toThrow();
    }
  });

  it("leaves one it accepts alone: a screen reads that job back by the same id", () => {
    expect(safeJobId("mailsyncnow:tenant_x:42")).toBe("mailsyncnow:tenant_x:42");
    expect(safeJobId("attreminder-tenant_x")).toBe("attreminder-tenant_x");
  });
});

describe("an id that had to be rewritten is not a secret", () => {
  it("lets the job leave under the corrected id, and tells the console once, without its values", async () => {
    jest.resetModules();
    const added = [];
    const capture = jest.fn();
    jest.doMock("bullmq", () => ({
      Queue: class {
        async getJob() { return null; }
        async add(name, data, opts) { added.push({ name, opts }); }
      },
    }));
    jest.doMock("../../src/config/redis", () => ({ getClient: () => ({}) }));
    jest.doMock("../../src/shared/observability/capture", () => ({ capture }));
    try {
      const { enqueue } = require("../../src/jobs/queue-producer");
      await enqueue("email", "send", {}, { jobId: "clientapp:tenant_x:42:sent" });
      await enqueue("email", "send", {}, { jobId: "clientapp:tenant_x:43:sent" });
      await enqueue("email", "send", {}, { jobId: "mailsyncnow:tenant_x:42" });
      await enqueue("email", "send", {}, {});
      expect(added.map((a) => a.opts.jobId)).toEqual([
        "clientapp-tenant_x-42-sent", "clientapp-tenant_x-43-sent", "mailsyncnow:tenant_x:42", undefined,
      ]);
      expect(capture).toHaveBeenCalledTimes(1);
      const [err, meta] = capture.mock.calls[0];
      expect(err.message).toContain('The job "send" of the queue "email"');
      expect(err.message).not.toContain("tenant_x");
      expect(meta.route).toBe("queue email/send");
    } finally {
      jest.dontMock("bullmq");
      jest.dontMock("../../src/config/redis");
      jest.dontMock("../../src/shared/observability/capture");
    }
  });
});
