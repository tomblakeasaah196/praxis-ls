"use strict";

/**
 * The restore test's index builds get enough memory.
 *
 * 6 Dec 2026: every restore test of set 20261206T0100Z failed with "memory
 * required is 65 MB, maintenance_work_mem is 64 MB": a pgvector IVFFlat index
 * (tenant migration 0400_ai) refuses to build in less memory than its lists
 * need, and the scratch database ran Postgres's default 64 MB. PR #755 gave
 * pg_restore its own 512 MB through PGOPTIONS.
 *
 * 8 Dec 2026 (owner): the restore sizes itself. The backup measures each
 * database's biggest index and table, the manifest carries the answer, the
 * agent clamps it between 512 MB and 4 GB, retries once with what Postgres
 * asked for, and a failure names the database, the table and the cause.
 */

const agent = require("../../ops-server/backup-agent/agent.js");
const memory = require("../../src/services/platform/restore-memory.js");

const MB = 1024 * 1024;
const TAIL = " -c max_parallel_maintenance_workers=0";

describe("restoreSessionOptions", () => {
  it("raises maintenance_work_mem well past the 65 MB the index needed", () => {
    expect(agent.restoreSessionOptions()).toBe("-c maintenance_work_mem=512MB" + TAIL);
  });

  it("takes a size from the environment or the manifest", () => {
    expect(agent.restoreSessionOptions("1GB")).toBe("-c maintenance_work_mem=1GB" + TAIL);
    expect(agent.restoreSessionOptions("262144kB")).toBe("-c maintenance_work_mem=262144kB" + TAIL);
    expect(agent.restoreSessionOptions("2048MB")).toBe("-c maintenance_work_mem=2048MB" + TAIL);
  });

  it("ignores a value Postgres would refuse, so a typo cannot fail every test", () => {
    expect(agent.restoreSessionOptions("lots")).toBe("-c maintenance_work_mem=512MB" + TAIL);
    expect(agent.restoreSessionOptions("512MB -c fsync=off")).toBe("-c maintenance_work_mem=512MB" + TAIL);
  });

  it("builds every index in the one session, so Docker's 64 MB /dev/shm is never the limit", () => {
    expect(agent.restoreSessionOptions("4096MB")).toMatch(/max_parallel_maintenance_workers=0$/);
  });
});

describe("the backup measures what a restore needs (restore-memory.sizeFor)", () => {
  it("a small company gets the 512 MB floor", () => {
    const s = memory.sizeFor({ index: { name: "i", table: "public.t", bytes: 40 * MB }, table: { name: "public.t", bytes: 90 * MB } });
    expect(s).toEqual({ mb: 512, need_mb: 90, over: null });
  });

  it("a big index takes a quarter on top, rounded up to 64 MB", () => {
    const s = memory.sizeFor({ index: { name: "ai_chunk_embedding_idx", table: "public.ai_chunk", bytes: 1000 * MB }, table: null });
    expect(s.need_mb).toBe(1250);
    expect(s.mb).toBe(1280);
    expect(s.over).toBeNull();
  });

  it("a big table raises the figure but never makes it too big", () => {
    const s = memory.sizeFor({ index: { name: "i", table: "public.t", bytes: 100 * MB }, table: { name: "public.t", bytes: 9000 * MB } });
    expect(s.mb).toBe(4096);
    expect(s.over).toBeNull();
  });

  it("an index that needs more than the 4 GB cap is named before the test", () => {
    const s = memory.sizeFor({ index: { name: "big_idx", table: "public.ai_chunk", bytes: 4000 * MB }, table: null });
    expect(s.mb).toBe(4096);
    expect(s.over).toEqual({ table: "public.ai_chunk", index: "big_idx", need_mb: 5000, cap_mb: 4096 });
  });

  it("no measurement is the floor, not a crash", () => {
    expect(memory.sizeFor(null)).toEqual({ mb: 512, need_mb: 0, over: null });
  });
});

describe("restoreMemoryFor: what the agent gives one database", () => {
  it("takes the manifest's figure and says where it came from", () => {
    const db = { restore_memory: { mb: 1280, largest: { index: { name: "ai_chunk_embedding_idx", table: "public.ai_chunk", bytes: 1000 * MB } } } };
    const r = agent.restoreMemoryFor(db, 0, { floorMb: 512, capMb: 4096 });
    expect(r.mb).toBe(1280);
    expect(r.why).toMatch(/ai_chunk_embedding_idx on public\.ai_chunk \(1000 MB\)/);
  });

  it("clamps whatever the manifest says between the floor and the cap", () => {
    expect(agent.restoreMemoryFor({ restore_memory: { mb: 64 } }, 0, { floorMb: 512, capMb: 4096 }).mb).toBe(512);
    expect(agent.restoreMemoryFor({ restore_memory: { mb: 99999 } }, 0, { floorMb: 512, capMb: 4096 }).mb).toBe(4096);
  });

  it("an older backup with no measurement is sized from its dump", () => {
    const r = agent.restoreMemoryFor({ name: "praxis_t_smartls" }, 900 * MB, { floorMb: 512, capMb: 4096 });
    expect(r.mb).toBe(900);
    expect(r.why).toMatch(/older backup/);
    expect(agent.restoreMemoryFor({}, 10 * MB, { floorMb: 512, capMb: 4096 }).mb).toBe(512);
  });
});

describe("a failed restore names the database, the table and the cause", () => {
  const err = [
    "pg_restore: error: could not execute query: ERROR:  memory required is 65 MB, maintenance_work_mem is 64 MB",
    "Command was: CREATE INDEX ai_chunk_embedding_idx ON public.ai_chunk USING ivfflat (embedding vector_cosine_ops) WITH (lists='100');",
    'pg_restore: error: could not execute query: ERROR:  schema "public" already exists',
    "Command was: CREATE SCHEMA public;",
  ].join("\n");

  it("pairs each error with the table its command was about, and drops the harmless one", () => {
    expect(agent.restoreProblems({ code: 1, err })).toEqual([
      { error: "memory required is 65 MB, maintenance_work_mem is 64 MB", table: "public.ai_chunk" },
    ]);
  });

  it("reads the table from every kind of command pg_restore prints", () => {
    expect(agent.tableIn('CREATE UNIQUE INDEX x ON ONLY "public"."Order" (id)')).toBe("public.Order");
    expect(agent.tableIn("ALTER TABLE ONLY public.invoice ADD CONSTRAINT pk PRIMARY KEY (id)")).toBe("public.invoice");
    expect(agent.tableIn("COPY public.journal_line (id, amount) FROM stdin;")).toBe("public.journal_line");
    expect(agent.tableIn("CREATE TRIGGER t AFTER INSERT ON public.shipment FOR EACH ROW EXECUTE FUNCTION f()")).toBe("public.shipment");
    expect(agent.tableIn('relation "x" does not exist')).toBeNull();
  });

  it("a clean exit has no problems, and an exit with no message says its code", () => {
    expect(agent.restoreProblems({ code: 0, err })).toEqual([]);
    expect(agent.restoreProblems({ code: 3, err: "" })).toEqual([{ error: "pg_restore exited 3", table: null }]);
    expect(agent.restoreErrors({ code: 1, err })).toEqual(["memory required is 65 MB, maintenance_work_mem is 64 MB"]);
  });

  it("reads what Postgres asked for, so the one retry gives it", () => {
    expect(agent.memoryRequiredMb(agent.restoreProblems({ code: 1, err }))).toBe(65);
    expect(agent.memoryRequiredMb([{ error: "relation does not exist" }])).toBeNull();
    expect(agent.megabytes("1GB")).toBe(1024);
    expect(agent.megabytes("262144kB")).toBe(256);
    expect(agent.megabytes("lots")).toBeNull();
  });
});
