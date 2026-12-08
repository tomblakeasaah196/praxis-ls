"use strict";

/**
 * Faults close themselves (owner, 8 Dec 2026): on the deploy that ships a
 * `Fixes-Fault:` PR, or after 3 quiet days; a new occurrence reopens them as
 * Came Back. The SQL was also run against a real PostgreSQL 18 with migration
 * 0137 applied twice (trigger history, quiet, deploy, reopen); these pin the
 * parsing and the statements' shape.
 */

const mockQueries = [];
let mockRows = [];
jest.mock("../../src/services/platform/db", () => {
  const q = jest.fn(async (sql, params) => {
    mockQueries.push({ sql, params });
    return { rows: mockRows, rowCount: mockRows.length };
  });
  return { query: q, opsQuery: q };
});

const faults = require("../../src/services/platform/fault-resolve.service");

const A = "3f2c9a64-1d0e-4c55-9a8b-2b7e01f4c0aa";
const B = "0b8e2f11-5c3d-4e6f-8a9b-0c1d2e3f4a5b";
const US = "\x1f";
const RS = "\x1e";

beforeEach(() => {
  mockQueries.length = 0;
  mockRows = [];
});

describe("Fixes-Fault markers", () => {
  it("reads one id per line, case-insensitive, after a bullet or a quote", () => {
    const body = [
      "fix(search): keep the connection until the search ends",
      "",
      `Fixes-Fault: ${A}`,
      `- fixes-fault: ${B.toUpperCase()}`,
    ].join("\n");
    expect(faults.parseMarkers(body)).toEqual([A, B]);
  });

  it("takes several ids on one line and each id once", () => {
    expect(faults.parseMarkers(`Fixes-Fault: ${A}, ${B}\nFixes-Fault: ${A}`)).toEqual([A, B]);
  });

  it("ignores a sentence that only mentions the marker, and a line with no id", () => {
    expect(faults.parseMarkers(`The PR body carries a Fixes-Fault: ${A} line.`)).toEqual([]);
    expect(faults.parseMarkers("Fixes-Fault: TODO")).toEqual([]);
    expect(faults.parseMarkers("")).toEqual([]);
    expect(faults.parseMarkers(null)).toEqual([]);
  });

  it("reads a Windows line ending", () => {
    expect(faults.parseMarkers(`x\r\nFixes-Fault: ${A}\r\n`)).toEqual([A]);
  });
});

describe("the deploy's commits", () => {
  const sha1 = "a".repeat(40);
  const sha2 = "b".repeat(40);
  const log =
    `${sha1}${US}fix(search): keep the connection (#760)${US}Body\n\nFixes-Fault: ${A}\n${RS}\n` +
    `${sha2}${US}feat(help): something else (#759)${US}* feat(help): x\n${RS}\n`;

  it("parses git log's format, with the PR number from a squash subject", () => {
    expect(faults.GIT_LOG_FORMAT).toBe("%H%x1f%s%x1f%b%x1e");
    const commits = faults.parseGitLog(log);
    expect(commits.map((c) => [c.sha, c.pr])).toEqual([[sha1, 760], [sha2, 759]]);
  });

  it("takes a fault from a commit message, or from the PR body when GitHub answered", () => {
    const commits = faults.parseGitLog(log);
    const fixes = faults.fixesIn(commits, { 759: `Fixes-Fault: ${B}` }, { repo: "owner/repo" });
    expect(fixes).toEqual([
      { error_id: A, pr: 760, pr_url: "https://github.com/owner/repo/pull/760", commit: sha1 },
      { error_id: B, pr: 759, pr_url: "https://github.com/owner/repo/pull/759", commit: sha2 },
    ]);
  });

  it("names a fault once, by the newest commit that fixes it", () => {
    const commits = faults.parseGitLog(
      `${sha1}${US}fix: again (#770)${US}Fixes-Fault: ${A}${RS}${sha2}${US}fix: first (#760)${US}Fixes-Fault: ${A}${RS}`,
    );
    expect(faults.fixesIn(commits)).toEqual([{ error_id: A, pr: 770, pr_url: null, commit: sha1 }]);
  });

  it("finds nothing in a deploy with no markers", () => {
    expect(faults.fixesIn(faults.parseGitLog(`${sha2}${US}chore: x (#1)${US}${RS}`))).toEqual([]);
    expect(faults.parseGitLog("not a git log")).toEqual([]);
  });
});

describe("deploy-time resolution", () => {
  it("resolves the named fault and the same signature everywhere, by the PR, once", async () => {
    mockRows = [{ id: A, signature: "s", tenant_slug: "smartls", pr: 760 }];
    const out = await faults.resolveByDeploy([{ error_id: A, pr: 760, pr_url: "u", commit: "c" }]);
    expect(out).toEqual(mockRows);
    const { sql, params } = mockQueries[0];
    expect(params).toEqual([A, 760, "u", "c"]);
    expect(sql).toMatch(/resolved_via\s*=\s*'deploy'/);
    expect(sql).toMatch(/resolved_pr\s*=\s*\$2::int/);
    // Every organisation's copy of the fault: matched by signature.
    expect(sql).toMatch(/e\.signature = named\.signature/);
    // A fault a deploy already closed keeps its first PR, so a redeploy changes nothing.
    expect(sql).toMatch(/resolved_at IS NULL OR e\.resolved_via IS DISTINCT FROM 'deploy'/);
    // The first time it closed stays the time it closed.
    expect(sql).toMatch(/resolved_at\s*=\s*COALESCE\(e\.resolved_at, now\(\)\)/);
  });
});

describe("the 3-day quiet sweep", () => {
  it("closes open faults silent for 3 days, as quiet, with no PR", async () => {
    mockRows = [{}, {}];
    await expect(faults.sweepQuiet()).resolves.toEqual({ closed: 2 });
    const { sql, params } = mockQueries[0];
    expect(params).toEqual([3]);
    expect(sql).toMatch(/WHERE resolved_at IS NULL/);
    expect(sql).toMatch(/last_seen < now\(\) - make_interval\(days => \$1::int\)/);
    expect(sql).toMatch(/resolved_via = 'quiet'/);
    expect(sql).toMatch(/resolved_pr = NULL/);
  });

  it("reads as the owner asked", () => {
    expect(faults.resolutionText({ resolved_at: "x", resolved_via: "quiet" })).toBe(
      "Resolved: no new occurrence for 3 days",
    );
    expect(faults.resolutionText({ resolved_at: "x", resolved_via: "deploy", resolved_pr: 760, resolved_commit: "abcdef0123" })).toBe(
      "Resolved by PR #760 (commit abcdef01) when it was deployed",
    );
    expect(faults.resolutionText({ resolved_at: null })).toBeNull();
  });
});

describe("a new occurrence reopens it as Came Back", () => {
  it("counts the return and clears how it was closed, in the one upsert", async () => {
    const store = require("../../src/shared/observability/error-store");
    store.__reset();
    const seen = [];
    store.__setQuery(async (sql, params) => {
      seen.push({ sql, params });
      return { rows: [] };
    });
    store.persist({
      fingerprint: "Error|boom|at x (src/x.js)",
      tenant: "smartls",
      message: "boom",
      name: "Error",
      stack: "Error: boom\n    at x (/app/src/x.js:1:1)",
      release: "abc123",
    });
    await store.flush();
    const upsert = seen.find((q) => /INSERT INTO platform\.error_event/.test(q.sql));
    expect(upsert).toBeTruthy();
    expect(upsert.sql).toMatch(/regressions\s*=\s*platform\.error_event\.regressions\s*\+ CASE WHEN platform\.error_event\.resolved_at IS NOT NULL THEN 1 ELSE 0 END/);
    for (const col of ["resolved_at", "resolved_by", "resolved_via", "resolved_pr", "resolved_pr_url", "resolved_commit"]) {
      expect(upsert.sql).toMatch(new RegExp(`\\b${col}\\s*= NULL`));
    }
    // first_release is written on insert only: the build it started on.
    expect(upsert.sql).toMatch(/release, first_release, env/);
    expect(upsert.sql).not.toMatch(/first_release\s*=/);
    store.__reset();
  });
});

describe("migration 0137", () => {
  const sql = require("fs").readFileSync(
    require("path").resolve(__dirname, "../../migrations/platform/0137_fault_resolution.sql"),
    "utf8",
  );

  it("keeps the history of every close and return in a trigger", () => {
    expect(sql).toMatch(/CREATE OR REPLACE TRIGGER trg_error_event_resolution\s+AFTER UPDATE OF resolved_at, resolved_pr/);
    expect(sql).toMatch(/reopened_how = CASE WHEN NEW\.regressions > OLD\.regressions THEN 'occurrence' ELSE 'hand' END/);
  });
});
