"use strict";
/**
 * Fault 10197f7c (27/12/2026): "A backup-run job was abandoned mid-run (its
 * worker died or blocked) and was put back on the queue", twice, both times
 * the minute a release ended. A release gives the worker 2 minutes to stop; a
 * full set takes 4 to 7, and nothing in it listened.
 *
 * Pinned here, with real child processes standing in for pg_dump:
 *   1. asked to stop, a backup ends within seconds, its process with it, and
 *      leaves no file, no set and no run behind;
 *   2. the job goes back on the queue by itself, and is no failure: nothing is
 *      recorded as FAILED and no alert is raised;
 *   3. a set already made is not made twice: only its copying is taken up again;
 *   4. a backup that fails for any other reason is still reported as before.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");

const mockRoot = fs.mkdtempSync(path.join(os.tmpdir(), "praxis-stop-"));

jest.mock("../../src/config/env", () => {
  const { config, ...rest } = jest.requireActual("../../src/config/env");
  return {
    ...rest,
    config: {
      ...config,
      BACKUP_MIN_FREE_GB: 0,
      STORAGE_DRIVER: "local",
      STORAGE_LOCAL_PATH: `${mockRoot}/no-documents`,
      PG_DUMP_BIN: "pg_dump",
      PG_RESTORE_BIN: "pg_restore",
    },
  };
});

// pg_dump, played by node: it writes a little at once, then takes its time.
const mockChildren = [];
const mockDump = { code: "" };
const SLOW = "process.stdout.write('PGDMP half a dump'); setTimeout(() => {}, 20000)";
const QUICK = "process.stdout.write('PGDMP a whole dump')";
const BROKEN = "process.stderr.write('disk on fire'); process.exitCode = 1";
jest.mock("child_process", () => {
  const actual = jest.requireActual("child_process");
  return {
    ...actual,
    spawn: (bin, args, opts) => {
      if (args[0] === "--version") {
        return actual.spawn(process.execPath, ["-e", `console.log('${bin} (PostgreSQL) 16.1')`], opts);
      }
      const child = actual.spawn(process.execPath, ["-e", mockDump.code], opts);
      mockChildren.push(child);
      return child;
    },
  };
});

// `age` is not on every machine, and the encryption is not what is tested.
jest.mock("../../src/services/platform/backup-crypto.service", () => ({
  resolveKey: jest.fn(async () => ({ recipient: "age1test", identity: "x" })),
  encryptStream: () => {
    const { PassThrough } = require("stream");
    const through = new PassThrough();
    return { input: through, output: through, exited: Promise.resolve() };
  },
}));

jest.mock("pg", () => ({
  ...jest.requireActual("pg"),
  Client: class {
    on() { return this; }
    async connect() {}
    async end() {}
    async query(sql) {
      if (/pg_export_snapshot/.test(sql)) return { rows: [{ snapshot: "0-1" }] };
      return { rows: [] };
    }
  },
}));

// The platform database: every statement is kept, a few are answered.
const mockSql = [];
let mockRunNo = 0;
const mockAnswers = [];
jest.mock("../../src/services/platform/db", () => {
  const query = async (text, params) => {
    mockSql.push({ text, params });
    const given = mockAnswers.find(([re]) => re.test(text));
    if (given) return { rows: given[1], rowCount: given[1].length };
    if (/INSERT INTO platform\.backup_run/.test(text)) return { rows: [{ backup_run_id: `run-${(mockRunNo += 1)}` }], rowCount: 1 };
    if (/SHOW server_version/.test(text)) return { rows: [{ server_version: "16.1" }], rowCount: 1 };
    if (/count\(\*\)::int AS n, COALESCE/.test(text)) return { rows: [{ n: 1, bytes: 1 }], rowCount: 1 };
    return { rows: [], rowCount: 1 };
  };
  return { query, opsQuery: query };
});

const mockCloud = { on: false, putStream: null };
jest.mock("../../src/services/platform/backup-storage.service", () => {
  const actual = jest.requireActual("../../src/services/platform/backup-storage.service");
  const mockPath = require("path");
  return {
    ...actual,
    localRoot: async () => mockRoot,
    localFile: async (key) => mockPath.join(mockRoot, ...key.split("/")),
    cloud: {
      configured: async () => mockCloud.on,
      head: async () => null,
      list: async () => [],
      putStream: (...a) => mockCloud.putStream(...a),
    },
  };
});
jest.mock("../../src/services/platform/runtime-config.service", () => ({
  backupStorage: async () => ({ driver: "local", localPath: mockRoot, s3: {} }),
  opsTuning: async () => ({ restoreRtoTargetSeconds: 900 }),
}));
jest.mock("../../src/services/tenant/db-credential.service", () => ({
  resolveCredential: async () => ({ user: "u", password: "p" }),
}));
const mockTenant = { slug: "acme", tenant_id: "t1", db_host: "h", db_port: 5432, db_name: "tenant_acme" };
const mockObjects = [];
jest.mock("../../src/services/tenant/registry.service", () => ({
  listActiveTenants: async () => [mockTenant],
  withTenantConnection: async (_m, _e, fn) => fn({
    query: async (sql) => {
      if (/to_regclass/.test(sql)) return { rows: [{ t: "yes" }] };
      return { rows: /document_vault/.test(sql) ? mockObjects : [] };
    },
  }),
}));
const mockStorage = { get: null };
jest.mock("../../src/services/storage.service", () => ({ get: (...a) => mockStorage.get(...a) }));
jest.mock("../../src/services/platform/backup-alerts.service", () => ({
  evaluate: jest.fn(async () => []),
  reportFailure: jest.fn(async () => null),
}));

const stopping = require("../../src/jobs/stopping");
const alerts = require("../../src/services/platform/backup-alerts.service");
const backupRun = require("../../src/jobs/handlers/backup-run");

const jobOf = (name, data = {}) => ({
  id: "repeat:abc:1798344000000",
  name,
  data,
  updateData: jest.fn(async function set(d) { this.data = d; }),
  moveToDelayed: jest.fn(async () => {}),
});

const until = async (what, yes) => {
  for (let i = 0; i < 400; i += 1) {
    if (yes()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`never happened: ${what}`);
};

/** Every file under the backup folder. */
function files(dir = mockRoot) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(path.join(dir, e.name)) : [path.relative(mockRoot, path.join(dir, e.name))]);
}
const said = (re) => mockSql.filter((q) => re.test(q.text));
/** Rows the run was asked to finish, as [status, error]. */
const finished = () => said(/UPDATE platform\.(backup_run|backup_set)\s+SET status=\$2/).map((q) => q.params[1]);

/** The job was put back whole, as the queue's own "later", and is no failure. */
async function expectPutBack(run, job) {
  const err = await run.then(() => null, (e) => e);
  expect(err && err.name).toBe("DelayedError");
  expect(job.moveToDelayed).toHaveBeenCalledTimes(1);
  const [at, token] = job.moveToDelayed.mock.calls[0];
  expect(token).toBe("token-1");
  expect(at).toBeGreaterThan(Date.now() + 60_000);
  expect(finished()).not.toContain("FAILED");
  expect(said(/INSERT INTO platform\.restore_drill/)).toHaveLength(0);
  expect(alerts.reportFailure).not.toHaveBeenCalled();
}

beforeEach(() => {
  jest.clearAllMocks();
  stopping.reset();
  mockSql.length = 0;
  mockAnswers.length = 0;
  mockChildren.length = 0;
  mockObjects.length = 0;
  mockCloud.on = false;
  mockDump.code = SLOW;
  fs.rmSync(mockRoot, { recursive: true, force: true });
  fs.mkdirSync(mockRoot, { recursive: true });
});
afterEach(() => mockChildren.forEach((c) => c.kill("SIGKILL")));
afterAll(() => fs.rmSync(mockRoot, { recursive: true, force: true }));

describe("a full set met by a release", () => {
  test("ends with its process, leaves nothing behind and is put back", async () => {
    mockAnswers.push([/JOIN platform\.tenant_database/, [mockTenant]]);
    mockDump.code = QUICK; // the platform database is finished
    const job = jobOf("set");
    const run = backupRun(job, "token-1");
    run.catch(() => {});
    await until("the first dump ran", () => mockChildren.length === 1);
    mockDump.code = SLOW; // and the company's is in the middle
    await until("the company's dump has begun to write", () =>
      files().some((f) => f.endsWith("acme.dump.age.partial") && fs.statSync(path.join(mockRoot, f)).size > 0));
    expect(files().some((f) => f.endsWith("platform.dump.age"))).toBe(true);

    const asked = Date.now();
    stopping.begin();
    await expectPutBack(run, job);

    expect(Date.now() - asked).toBeLessThan(10_000);
    const dump = mockChildren[1];
    expect(dump.exitCode !== null || dump.signalCode !== null).toBe(true);
    expect(files()).toEqual([]);
    const setId = said(/INSERT INTO platform\.backup_set/)[0].params[0];
    expect(said(/DELETE FROM platform\.backup_set/).map((q) => q.params[0])).toEqual([setId]);
    expect(said(/DELETE FROM platform\.backup_run/)[0].params[0]).toEqual([`run-${mockRunNo}`]);
    expect(job.data.resume).toBeUndefined();
  }, 30_000);

  test("a stop that comes while the set is copied: the set stays, and only the copying is done again", async () => {
    mockDump.code = QUICK;
    mockCloud.on = true;
    mockAnswers.push([/SELECT s\.set_id, s\.tier, s\.files/, [{ set_id: "S1", tier: "6h", files: [{ path: "sets/6h/S1/platform.dump.age", bytes: 5, sha256: "abc" }] }]]);
    fs.mkdirSync(path.join(mockRoot, "sets/6h/S1"), { recursive: true });
    fs.writeFileSync(path.join(mockRoot, "sets/6h/S1/platform.dump.age"), "PGDMP");
    // An upload that only a stop can end.
    let uploading = 0;
    mockCloud.putStream = (_src, _key, { signal }) => {
      uploading += 1;
      return new Promise((_resolve, reject) => {
        if (signal) signal.addEventListener("abort", () => reject(new Error("Upload aborted.")));
      });
    };
    const job = jobOf("set");
    const run = backupRun(job, "token-1");
    run.catch(() => {});
    await until("the copy began", () => uploading === 1);
    stopping.begin();
    await expectPutBack(run, job);

    expect(finished()).toContain("OK");
    expect(said(/DELETE FROM platform\.backup_set/)).toHaveLength(0);
    // "the cloud refused it" is an alert; nothing of the kind is written.
    expect(said(/INSERT INTO platform\.backup_copy/).some((q) => q.params[1] === "cloud")).toBe(false);
    expect(job.data.resume).toMatchObject({ job_id: job.id, set: { status: "OK" } });

    // After the restart the same job comes back.
    stopping.reset();
    mockSql.length = 0;
    mockChildren.length = 0;
    mockCloud.putStream = async () => ({ bytes: 5, checksum: "abc" });
    await expect(backupRun(job, "token-2")).resolves.toMatchObject({ status: "OK", cloud_copied: 1 });
    expect(mockChildren).toHaveLength(0);
    expect(said(/INSERT INTO platform\.backup_set/)).toHaveLength(0);

    // Its data is copied on to the NEXT occurrence, which makes its own set.
    const next = { ...jobOf("set", job.data), id: "repeat:abc:1798365600000" };
    await expect(backupRun(next, "token-3")).resolves.toMatchObject({ status: "OK" });
    expect(said(/INSERT INTO platform\.backup_set/)).toHaveLength(1);
  }, 30_000);

  test("a dump that fails by itself is a FAILED set, told and thrown, never put back", async () => {
    mockDump.code = BROKEN;
    const job = jobOf("set");
    await expect(backupRun(job, "token-1")).rejects.toThrow(/backup set .* FAILED: platform database: .*disk on fire/);
    expect(job.moveToDelayed).not.toHaveBeenCalled();
    expect(finished()).toContain("FAILED");
    expect(alerts.reportFailure).toHaveBeenCalled();
    expect(files()).toEqual([]);
  }, 30_000);
});

describe("the other backup jobs met by a release", () => {
  test("fleet: half a dump is never stored under the real name", async () => {
    const job = jobOf("fleet");
    const run = backupRun(job, "token-1");
    run.catch(() => {});
    await until("the dump has begun to write", () =>
      files().some((f) => f.endsWith(".partial") && fs.statSync(path.join(mockRoot, f)).size > 0));
    stopping.begin();
    await expectPutBack(run, job);
    expect(files()).toEqual([]);
    expect(said(/DELETE FROM platform\.backup_run/)).toHaveLength(1);
  }, 30_000);

  test.each(["objects", "scan"])("%s: ends between two documents", async (kind) => {
    mockObjects.push({ doc_id: "1", storage_path: "a.pdf" }, { doc_id: "2", storage_path: "b.pdf" });
    mockStorage.get = jest.fn(async () => { stopping.begin(); return Buffer.from("x"); });
    const job = jobOf(kind);
    await expectPutBack(backupRun(job, "token-1"), job);
    expect(mockStorage.get).toHaveBeenCalledTimes(1);
    expect(said(/DELETE FROM platform\.backup_run/)).toHaveLength(1);
  });

  test("drill: the restore is ended and no failed drill is written", async () => {
    fs.mkdirSync(path.join(mockRoot, "pg/acme"), { recursive: true });
    fs.writeFileSync(path.join(mockRoot, "pg/acme/x.dump"), "PGDMP");
    mockAnswers.push(
      [/max\(d\.ran_at\) AS last_drill/, [{ slug: "acme" }]],
      [/kind='PG_DUMP' AND status='OK'/, [{ backup_run_id: "r", location: "local:pg/acme/x.dump", bytes: 5, started_at: new Date() }]],
    );
    const migrator = require("../../src/services/platform/migrator");
    jest.spyOn(migrator, "ensureDatabase").mockResolvedValue();
    const job = jobOf("drill");
    const run = backupRun(job, "token-1");
    run.catch(() => {});
    await until("the restore began", () => mockChildren.length === 1);
    stopping.begin();
    await expectPutBack(run, job);
    expect(mockChildren[0].exitCode !== null || mockChildren[0].signalCode !== null).toBe(true);
  }, 30_000);
});
