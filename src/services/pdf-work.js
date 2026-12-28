/**
 * Heavy work on PDF files, in a thread of its own: a scan made lighter
 * (pdf-lighter.js), an invoice and its bills joined in one file.
 *
 * Opening twenty megabytes of scans keeps a processor busy for seconds, and the
 * thread that does it answers nobody else meanwhile. So it is not the thread
 * that answers requests. It starts with the first file, and stops a minute
 * after the last one, like the one that draws pages (pdf-pictures.js).
 */
"use strict";

const path = require("path");
const crypto = require("crypto");
const { Worker } = require("worker_threads");
const { logger } = require("../config/logger");
const { AppError } = require("../utils/errors");

const IDLE_MS = 60 * 1000;
/** An upload is waiting: past this, the file is kept as it came. */
const LIGHTEN_MS = 25 * 1000;

/** The thread in use: { worker, jobs, idle }. */
let held = null;
let last = 0;

function stop(h, err = null) {
  if (held === h) held = null;
  clearTimeout(h.idle);
  for (const job of h.jobs.values()) job.reject(err || new Error("The PDF thread stopped"));
  h.jobs.clear();
  h.worker.terminate().catch(() => { /* @silent:teardown it went first */ });
}

function start() {
  const h = { worker: new Worker(path.join(__dirname, "pdf-work.worker.js")), jobs: new Map(), idle: null };
  h.worker.unref(); // never the reason a process stays
  h.worker.on("message", ({ id, out, error, code }) => {
    const job = h.jobs.get(id);
    if (!job) return;
    if (error) job.reject(Object.assign(new Error(error), { code }));
    else job.resolve(out);
  });
  h.worker.on("error", (err) => stop(h, err));
  h.worker.on("exit", () => stop(h, new Error("The PDF thread stopped")));
  return h;
}

/** One task, done in the thread. */
function run(task, input, { within }) {
  if (!held) held = start();
  const h = held;
  clearTimeout(h.idle);
  const id = (last += 1);
  let timer = null;
  const job = new Promise((resolve, reject) => {
    h.jobs.set(id, { resolve, reject });
    timer = setTimeout(() => stop(h, new AppError("PDF_TIMEOUT", "This document took too long to prepare. Try again in a minute.", 503)), within);
    h.worker.postMessage({ id, task, input });
  });
  return job.finally(() => {
    clearTimeout(timer);
    h.jobs.delete(id);
    if (h.jobs.size === 0 && held === h) {
      h.idle = setTimeout(() => stop(h), IDLE_MS);
      h.idle.unref();
    }
  });
}

/**
 * The lighter copy of an uploaded PDF, or null when it stays as it came. Never
 * the reason an upload fails: a file that could not be worked on is stored whole.
 *
 * @param {Buffer} pdf
 * @returns {Promise<Buffer | null>}
 */
async function lighter(pdf) {
  const { MIN_BYTES } = require("./pdf-lighter");
  if (pdf.length < MIN_BYTES) return null;
  try {
    const out = await run("lighten", { pdf: Uint8Array.from(pdf) }, { within: LIGHTEN_MS });
    if (!out.pdf) return null;
    logger.info({ from: pdf.length, to: out.pdf.length, pages: out.pages }, "[pdf-work] a scan was made lighter");
    return Buffer.from(out.pdf.buffer, out.pdf.byteOffset, out.pdf.byteLength);
  } catch (err) {
    logger.warn({ err, bytes: pdf.length, file: crypto.createHash("sha256").update(pdf).digest("hex").slice(0, 12) }, "[pdf-work] a PDF was stored as it came");
    return null;
  }
}

/** Stop the thread now, for a process (or a test) that is ending. */
const close = () => { if (held) stop(held); };

module.exports = { run, lighter, close };
