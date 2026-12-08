"use strict";

/**
 * The restore test's index builds get enough memory (6 Dec 2026).
 *
 * Every restore test of set 20261206T0100Z failed with "memory required is
 * 65 MB, maintenance_work_mem is 64 MB": a pgvector IVFFlat index (tenant
 * migration 0400_ai) refuses to build in less memory than its lists need, and
 * the scratch database ran Postgres's default 64 MB. pg_restore now runs with
 * its own session setting, through PGOPTIONS.
 */

const agent = require("../../ops-server/backup-agent/agent.js");

describe("restoreSessionOptions", () => {
  it("raises maintenance_work_mem well past the 65 MB the index needed", () => {
    expect(agent.restoreSessionOptions()).toBe("-c maintenance_work_mem=512MB");
  });

  it("takes a size from the environment", () => {
    expect(agent.restoreSessionOptions("1GB")).toBe("-c maintenance_work_mem=1GB");
    expect(agent.restoreSessionOptions("262144kB")).toBe("-c maintenance_work_mem=262144kB");
  });

  it("ignores a value Postgres would refuse, so a typo cannot fail every test", () => {
    expect(agent.restoreSessionOptions("lots")).toBe("-c maintenance_work_mem=512MB");
    expect(agent.restoreSessionOptions("512MB -c fsync=off")).toBe("-c maintenance_work_mem=512MB");
  });
});
