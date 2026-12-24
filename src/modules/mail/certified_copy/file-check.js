/**
 * Is this file the copy we issued? (owner's decision, 24/12/2026)
 *
 * The public page never shows what the emails say. It takes the file somebody
 * received, compares it with ours, and answers which parts differ:
 *
 *   the same bytes      the exact file issued.
 *   other bytes         a phone, a chat app or "Print to PDF" writes a new file
 *                       without touching a word, so the WORDS are compared, and
 *                       then the look of each page, because a box drawn over a
 *                       sentence leaves the words under it as they were.
 *
 * ── THE FILE COMES FROM A STRANGER ──────────────────────────────────────────
 *
 * It is read in a thread of its own, made for it and ended with it, with a cap
 * on its memory and on its time. Two at once, whoever asks. The file is never
 * written to disk or to storage, and never logged.
 */
"use strict";

const path = require("path");
const { Worker } = require("worker_threads");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");
const pdf = require("../../../services/pdf.service");

const AT_ONCE = 2;
const DEADLINE_MS = 60 * 1000;
const MEMORY_MB = 512;

let running = 0;

const busy = () => new AppError("CHECK_BUSY", "Other files are being checked. Try again in a minute.", 503);

/** A PDF says so in its first kilobyte. */
const isPdf = (buffer) => buffer.subarray(0, 1024).includes("%PDF-");

function inThread(job) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, "file-check.worker.js"), {
      workerData: job, resourceLimits: { maxOldGenerationSizeMb: MEMORY_MB },
    });
    const timer = setTimeout(() => done(reject, busy()), DEADLINE_MS);
    function done(settle, value) {
      clearTimeout(timer);
      settle(value);
      worker.terminate().catch(() => { /* @silent:teardown it went first */ });
    }
    worker.once("message", ({ answer, error }) => (error ? done(reject, new Error(error)) : done(resolve, answer)));
    worker.once("error", (err) => done(reject, err));
    worker.once("exit", () => done(reject, new Error("The file-checking thread stopped")));
  });
}

/**
 * @param {{ issued: Buffer, hash: string, file: Buffer, marks: object }} job
 *   `marks` comes from the template (mail-copy.marks).
 * @returns {Promise<{ verdict: string, pages?: number[], changed?: number[], missing?: number[], around?: boolean }>}
 */
async function check({ issued, hash, file, marks }) {
  if (pdf.contentHash(file) === hash) return { verdict: "EXACT" };
  if (!isPdf(file)) return { verdict: "UNREADABLE" };
  if (running >= AT_ONCE) throw busy();
  running += 1;
  try {
    return await inThread({ ours: Uint8Array.from(issued), theirs: Uint8Array.from(file), marks });
  } catch (err) {
    if (err instanceof AppError) throw err;
    // A file made to break its reader breaks only its own thread.
    logger.warn({ err: err.message }, "[mail] a file could not be compared with the certified copy it claims to be");
    return { verdict: "UNREADABLE" };
  } finally {
    running -= 1;
  }
}

module.exports = { check };
