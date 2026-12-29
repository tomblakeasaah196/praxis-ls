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
const { holdCanvas } = require("./pdf-thread");

const IDLE_MS = 60 * 1000;
/** An upload is waiting: past this, the file is kept as it came. */
const LIGHTEN_MS = 25 * 1000;
const MEASURE_MS = 30 * 1000;
/** Twenty scans of a few megabytes each take seconds; a hundred megabytes, most of a minute. */
const JOIN_MS = 120 * 1000;
/** A code of laws: hundreds of pages, read once. */
const WORDS_MS = 180 * 1000;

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

/** One task, done in the thread. `moved`: memory handed over to it instead of copied. */
function run(task, input, { within, moved = [] }) {
  if (!held) held = start();
  const h = held;
  clearTimeout(h.idle);
  const id = (last += 1);
  let timer = null;
  const job = new Promise((resolve, reject) => {
    h.jobs.set(id, { resolve, reject });
    timer = setTimeout(() => stop(h, new AppError("PDF_TIMEOUT", "This document took too long to prepare. Try again in a minute.", 503)), within);
    h.worker.postMessage({ id, task, input }, moved);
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

const bytes = (b) => Uint8Array.from(b);

/**
 * How many pages a file makes. Throws with `code` PROTECTED or UNREADABLE for one
 * that cannot be put in a package.
 *
 * @param {Buffer} file
 * @param {"pdf" | "image"} kind
 */
async function pagesIn(file, kind) {
  const copy = bytes(file);
  return (await run("measure", { file: copy, kind }, { within: MEASURE_MS, moved: [copy.buffer] })).pages;
}

/** One PDF of several papers (pdf-join.js), with the page each starts on. */
async function joined({ title, author, language, parts }) {
  const copies = parts.map((p) => bytes(p.file));
  const input = { title, author, language, parts: parts.map((p, i) => ({ ...p, file: copies[i] })) };
  const out = await run("join", input, { within: JOIN_MS, moved: copies.map((c) => c.buffer) });
  return { pages: out.pages, starts: out.starts, pdf: Buffer.from(out.pdf.buffer, out.pdf.byteOffset, out.pdf.byteLength) };
}

/**
 * The words of a PDF, a string per page, and its table of contents
 * (pdf-words.js). Throws with `code` PROTECTED for one behind a password.
 *
 * @param {Buffer} pdf
 */
async function wordsIn(pdf) {
  holdCanvas();
  const copy = bytes(pdf);
  return run("words", { pdf: copy }, { within: WORDS_MS, moved: [copy.buffer] });
}

/** Stop the thread now, for a process (or a test) that is ending. */
const close = () => { if (held) stop(held); };

module.exports = { run, lighter, pagesIn, joined, wordsIn, close };
