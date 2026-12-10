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
 * every `jobId:` template in src/jobs read the same way, so the next scheduler
 * copied from a two-part pattern fails here instead of on production.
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

describe("every jobId template under src/jobs", () => {
  const root = path.resolve(__dirname, "../../src/jobs");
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
    for (const m of src.matchAll(/jobId\s*:\s*(`[^`]*`|"[^"]*"|'[^']*')/g)) {
      // Each interpolation stands for a value with no ':' of its own (a db
      // name, an env, an id), which is what they are in this tree.
      const sample = m[1].slice(1, -1).replace(/\$\{[^}]*\}/g, "x");
      found.push({ file: path.relative(root, file), literal: m[1], sample });
    }
  }

  it("found the schedulers (the scan is not reading nothing)", () => {
    expect(found.length).toBeGreaterThan(5);
  });

  it.each(found.map((f) => [f.file, f.literal, f.sample]))("%s builds %s, which BullMQ accepts", (_file, _literal, sample) => {
    expect(() => validate(sample)).not.toThrow();
  });
});
