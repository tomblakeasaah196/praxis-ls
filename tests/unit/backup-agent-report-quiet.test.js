"use strict";
/**
 * What the ops server reports is told once, through the backup alerts' memory,
 * and what fixed itself goes in the 8am summary (owner, 8 Dec 2026).
 *
 * Until then a failed restore test in a report raised an email of its own,
 * with no memory, beside the 30 minute sweep's: two emails for one failure,
 * and one more on every report that carried it.
 */

jest.mock("../../src/config/logger", () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));
const mockQuery = jest.fn(async (sql) => {
  if (/INSERT INTO platform\.backup_test/.test(sql)) return { rows: [{ test_id: 1 }] };
  return { rows: [], rowCount: 0 };
});
jest.mock("../../src/services/platform/db", () => ({ query: (...a) => mockQuery(...a) }));
jest.mock("../../src/services/platform/backup-crypto.service", () => ({}));
jest.mock("../../src/services/platform/backup-storage.service", () => ({}));
jest.mock("../../src/services/platform/backup-set.service", () => ({
  recordCopy: jest.fn(async () => {}),
  pruneLocal: jest.fn(async () => ({ removed: [] })),
}));
const mockEvaluate = jest.fn(async () => []);
jest.mock("../../src/services/platform/backup-alerts.service", () => ({ evaluate: (...a) => mockEvaluate(...a) }));
const mockNote = jest.fn(async () => true);
jest.mock("../../src/services/platform/monitoring-alerts.service", () => ({ note: (...a) => mockNote(...a) }));
const mockRaise = jest.fn(async () => ({ delivered: true }));
jest.mock("../../src/services/platform/alert-routing.service", () => ({ raise: (...a) => mockRaise(...a) }));

const agent = require("../../src/services/platform/backup-agent.service");

const report = (over = {}) => ({
  agent_version: "1.8.0",
  ops: { sets: [], documents: [], bytes_held: 0, free_bytes: 0 },
  ...over,
});

beforeEach(() => jest.clearAllMocks());

test("a failed restore test is handed to the backup alerts, and raises nothing of its own", async () => {
  const r = await agent.recordReport(
    report({
      test: { set_id: "20261206T0100Z", ok: false, started_at: "2026-12-06T02:00:00Z", finished_at: "2026-12-06T02:20:00Z", error: "pg_restore reported 1 error(s)" },
    }),
  );
  expect(r.test_recorded).toBe(true);
  expect(mockEvaluate).toHaveBeenCalledTimes(1);
  expect(mockRaise).not.toHaveBeenCalled();
});

test("what fixed itself on the ops server is a summary notice, never an email", async () => {
  await agent.recordReport(
    report({ recovered: [{ what: "Google Drive refused uploads, then took them again", from: "2026-12-08T01:00:00Z", to: "2026-12-08T03:00:00Z" }] }),
  );
  expect(mockNote).toHaveBeenCalledWith({
    event: "ops.self_recovered",
    subject: "Fixed itself on the ops server: Google Drive refused uploads, then took them again",
    detail: { from: "2026-12-08T01:00:00Z", to: "2026-12-08T03:00:00Z" },
  });
  expect(mockRaise).not.toHaveBeenCalled();
  expect(mockEvaluate).not.toHaveBeenCalled();
});
