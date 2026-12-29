/**
 * A backup that is asked to stop (fault 10197f7c, 27/12/2026).
 *
 * A release restarts the worker, and Docker kills it 2 minutes after asking it
 * to stop. A full backup of a large company takes 4 to 7 minutes, so a release
 * that met one cut it in the middle: the dump was killed where it stood, and
 * the job was reported as abandoned.
 *
 * So whoever starts a backup may pass an AbortSignal. When it fires, the
 * backup ends its child process, closes its session (the snapshot and every
 * table go with it), removes what it had written, and throws
 * BackupInterrupted. That is NOT a failure: nothing is recorded as FAILED and
 * no alert is raised, because the job puts itself back on the queue and runs
 * again after the restart (jobs/handlers/backup-run.js). Without a signal
 * (the command line, a console button) nothing here ever happens.
 */
"use strict";

/** How long a child may take to end by itself before it is killed outright. */
const KILL_AFTER_MS = 5_000;

class BackupInterrupted extends Error {
  constructor() {
    super("the backup was asked to stop, because this server is restarting");
    this.name = "BackupInterrupted";
    // What the next run needs in order to carry on, when anything was finished.
    this.resume = null;
  }
}

const isInterrupted = (err) => Boolean(err && err.name === "BackupInterrupted");

const stopAsked = (signal) => Boolean(signal && signal.aborted);

/** Throw when a stop has been asked for. Called between two pieces of work. */
function check(signal) {
  if (stopAsked(signal)) throw new BackupInterrupted();
}

/** Wait `ms`, or less when a stop is asked for meanwhile. */
function pause(ms, signal) {
  return new Promise((resolve) => {
    if (stopAsked(signal)) return resolve();
    const done = () => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    if (signal) signal.addEventListener("abort", done, { once: true });
  });
}

/**
 * End `child` when a stop is asked for. SIGTERM first: pg_dump and pg_restore
 * then cancel what the database is doing for them, where a SIGKILL would leave
 * the database working on until it noticed. Returns a function that stops
 * watching, for when the child has ended.
 */
function endOnStop(signal, child) {
  if (!signal) return () => {};
  let timer = null;
  const end = () => {
    child.kill("SIGTERM");
    timer = setTimeout(() => child.kill("SIGKILL"), KILL_AFTER_MS);
    if (timer.unref) timer.unref();
  };
  if (signal.aborted) end();
  else signal.addEventListener("abort", end, { once: true });
  return () => {
    clearTimeout(timer);
    signal.removeEventListener("abort", end);
  };
}

module.exports = { BackupInterrupted, isInterrupted, stopAsked, check, pause, endOnStop };
