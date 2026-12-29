"use strict";
/**
 * Each API and worker process tests its own fault capture.
 *
 * A feed with no faults looks the same on a good day and on the day capture
 * broke. So a harmless test fault is sent the way a real one goes: the
 * reporter, its buffer, and the write to `platform.error_event`. The store
 * writes it, reads it back and undoes it in one transaction (error-store.js,
 * `writeProbe`), so it is never on the Faults list, in a count, an alert, an
 * escalation or a brief, and leaves nothing behind.
 *
 * It rides the process beat (process-beat.js): one minute after a process
 * starts, then every ten. The result is one row per process in
 * `platform.schedule_run`, named `capture-test:<instance>`, which Home and
 * Status read through `state()`. A process that can no longer record its
 * result shows as overdue, which is the same bad news.
 */
const { logger } = require("../../config/logger");

const NAME = "capture-test:";
const EVERY_MINUTES = 10;
/** Without an answer by then, the test failed. */
const ANSWER_MS = 20_000;
/** One bad moment (a database restarting) is not a broken capture: ask twice. */
const AGAIN_MS = 30_000;
/** Three missed tests. */
const LATE_MS = 30 * 60_000;
/** A process whose last beat is older than this is gone (monitoring-checks.service.js). */
const SILENT_MS = 3 * 60_000;
/** As long as the beats themselves are kept (process-beat.js). */
const FORGET_DAYS = 7;

class CaptureSelfTest extends Error {
  constructor() {
    super("A test of fault capture: nothing is wrong");
    this.name = "CaptureSelfTest";
  }
}

/** Send one test fault. Resolves { ok, note } or { stopping: true }. Never throws. */
function once(role, { answerMs = ANSWER_MS } = {}) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ ok: false, note: "the test fault was not written in time" }), answerMs);
    if (timer.unref) timer.unref();
    const probe = (result) => {
      clearTimeout(timer);
      resolve(result);
    };
    const { report } = require("./error-reporter");
    // `info` is below every level that notifies or alerts.
    void report(new CaptureSelfTest(), { origin: role === "worker" ? "worker" : "server", severity: "info", route: "self-test/capture", probe });
  });
}

let running = false;

/** Test this process, ask again once if it failed, and record the answer. */
async function run(role, instance, { answerMs, againMs = AGAIN_MS } = {}) {
  if (running) return null;
  running = true;
  const started = Date.now();
  try {
    let result = await once(role, { answerMs });
    if (result.ok === false) {
      await new Promise((r) => {
        const t = setTimeout(r, againMs);
        if (t.unref) t.unref();
      });
      result = await once(role, { answerMs });
    }
    if (result.stopping) return result;
    if (!result.ok) logger.error({ role, note: result.note }, "fault capture failed its own test: faults may not be recorded");
    await require("./schedule-run").record(NAME + instance, Date.now() - started, result.ok, result.note);
    return result;
  } finally {
    running = false;
  }
}

const age = (at) => Date.now() - new Date(at).getTime();
const newest = (rows, col) => rows.map((r) => r[col]).filter(Boolean).sort((a, b) => new Date(b) - new Date(a))[0] || null;

/**
 * What the tests say, over the processes alive now. A role this platform has
 * never run (a worker inside the API process) is not missed.
 *
 * @param {(sql: string, params?: unknown[]) => Promise<{ rows: object[] }>} query
 * @returns {Promise<{ reason: "working"|"not_tested_yet"|"test_failed"|"test_late",
 *   tested_at: Date|null, problems: { role: string, reason: string, at: Date|null, note: string|null }[] }>}
 *   `tested_at`: every process alive has passed a test at least this recently
 */
async function state(query) {
  const { rows } = await query(
    `SELECT p.role, p.started_at, p.last_beat_at, s.last_run_at, s.ok, s.note
       FROM platform.process_beat p
       LEFT JOIN platform.schedule_run s ON s.name = $1::text || p.instance`,
    [NAME],
  );
  const problems = [];
  const passed = [];
  for (const role of ["api", "worker"]) {
    const mine = rows.filter((r) => r.role === role);
    const alive = mine.filter((r) => age(r.last_beat_at) < SILENT_MS);
    const late = { role, reason: "test_late", at: newest(mine, "last_run_at"), note: null };
    if (mine.length && !alive.length && age(newest(mine, "last_beat_at")) > LATE_MS) problems.push(late);
    const failed = alive.filter((r) => r.ok === false);
    if (failed.length) {
      const last = failed.sort((a, b) => new Date(b.last_run_at) - new Date(a.last_run_at))[0];
      problems.push({ role, reason: "test_failed", at: last.last_run_at, note: last.note || null });
    } else if (alive.some((r) => age(r.last_run_at || r.started_at) > LATE_MS)) {
      problems.push(late);
    }
    passed.push(...alive.filter((r) => r.ok === true));
  }
  const tested = passed.map((r) => r.last_run_at).sort((a, b) => new Date(a) - new Date(b))[0] || null;
  let reason = tested ? "working" : "not_tested_yet";
  if (problems.length) reason = problems.some((p) => p.reason === "test_failed") ? "test_failed" : "test_late";
  return { reason, tested_at: tested, problems };
}

/** Forget the tests of processes that are gone. Run by the daily purge. */
async function purge() {
  const db = require("../../services/platform/db");
  const { rowCount } = await db.opsQuery(
    "DELETE FROM platform.schedule_run WHERE name LIKE 'capture-test:%' AND last_run_at < now() - make_interval(days => $1::int)",
    [FORGET_DAYS],
  );
  return { deleted: rowCount || 0 };
}

module.exports = { run, state, purge, NAME, EVERY_MINUTES, LATE_MS };
