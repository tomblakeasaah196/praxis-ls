/**
 * "This worker is stopping": one flag, set by the worker's shutdown and read by
 * any job long enough to want to end early and cleanly.
 *
 * Why it exists (fault c8cc52b5, 08/12/2026). A deploy restarts the worker.
 * BullMQ's `close()` waits for the jobs in hand, but Docker only waited 10 s
 * before killing the process, and a tenant's mail sync was still reading. The
 * kill rolled its transaction back, its lock ran out, and the next worker
 * reported the job as stalled and ran it again from the start. The stop window
 * is longer now (docker-compose.yml, `stop_grace_period`), and a job that loops
 * over many items reads this flag between them: it saves what it has done,
 * returns, and the next run carries on from there.
 *
 * A job that never reads it is unaffected: it simply gets the stop window to
 * finish in.
 *
 * `signal()` is the same news as an AbortSignal, for a job that waits on ONE
 * long thing (a child process, an upload) and has no "between two items" to
 * look at the flag in: a backup (handlers/backup-run.js).
 */
"use strict";

let stopping = false;
let controller = new AbortController();

/** The worker has been asked to stop: finish the item in hand, start no more. */
function begin() {
  stopping = true;
  controller.abort();
}

function isStopping() { return stopping; }

/** Aborted when the worker is asked to stop. */
function signal() { return controller.signal; }

/** Tests only: one process, many cases. */
function reset() {
  stopping = false;
  controller = new AbortController();
}

module.exports = { begin, isStopping, signal, reset };
