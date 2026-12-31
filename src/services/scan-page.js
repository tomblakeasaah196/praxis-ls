/**
 * The words of one page of a scan, each with its place, read on our own server
 * (doc/DOCUMENT_LIBRARY.md §12). Free, and nothing leaves it.
 *
 *   1. The page is drawn as a picture (scan-page.worker.js) and read by
 *      `tesseract`, which comes with the worker's image.
 *   2. When words are missing or doubtful, the picture is cleaned and read a
 *      second time, and the better of the two is kept word by word.
 *   3. `bad` says both tries left the page unsure: the caller decides whether
 *      Praxis AI looks at it.
 *
 * It works for the live server's spare time: one page at a time, one thread, at
 * the lowest priority. Measured on 29/12/2026 on real official scans (doc §12).
 */
"use strict";

const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const { Worker } = require("worker_threads");
const sharp = require("sharp");
const { logger } = require("../config/logger");
const { holdCanvas } = require("./pdf-thread");
const words = require("./scan-words");

const PROGRAM = "tesseract";
const LANGUAGES = "fra+eng";
/** The newer of its two engines, alone. With both, the default, a page takes a sixth longer for the same words. */
const ENGINE = "1";
/** A page takes about ten seconds; one that takes two minutes is a photograph of leaves. */
const READ_MS = 120 * 1000;
const DRAW_MS = 60 * 1000;
const IDLE_MS = 60 * 1000;

/**
 * A reading this sure is kept as it is. Words that are missing are always looked for
 * again: under a stamp or a watermark a second reading finds a fifth more. When only a
 * few are doubtful it finds next to nothing, and each keeps its own mark.
 */
const GOOD = Object.freeze({ doubt: 0.06, holes: 0.06 });
/** Of a page read cleaned first: it was cleaned because words were missing, and they are there now. */
const GOOD_CLEANED = Object.freeze({ doubt: 0.08, holes: 0.06 });
/** Past this after two tries, the page is bad. */
const BAD = Object.freeze({ doubt: 0.15, holes: 0.15 });
/** Fewer letters than this is a drawing or a photograph, not a bad page of text. */
const TEXT_LETTERS = 60;
/** Less ink than this share of the page is an empty page, dust included. */
const EMPTY_INK = 0.00002;

/* ── drawing, in a thread of its own ── */

let held = null;
let last = 0;

function stop(h, err = null) {
  if (held === h) held = null;
  clearTimeout(h.idle);
  for (const job of h.jobs.values()) job.reject(err || new Error("The scan-drawing thread stopped"));
  h.jobs.clear();
  h.worker.terminate().catch(() => { /* @silent:teardown it went first */ });
}

function start() {
  holdCanvas();
  const h = { worker: new Worker(path.join(__dirname, "scan-page.worker.js")), jobs: new Map(), idle: null };
  h.worker.unref(); // never the reason a process stays
  h.worker.on("message", ({ id, out, error }) => {
    const job = h.jobs.get(id);
    if (!job) return;
    if (error) job.reject(new Error(`The page could not be drawn: ${error}`));
    else job.resolve(out);
  });
  h.worker.on("error", (err) => stop(h, err));
  h.worker.on("exit", () => stop(h, new Error("The scan-drawing thread stopped")));
  return h;
}

function ask(message, moved = []) {
  if (!held) held = start();
  const h = held;
  clearTimeout(h.idle);
  const id = (last += 1);
  let timer = null;
  const job = new Promise((resolve, reject) => {
    h.jobs.set(id, { resolve, reject });
    timer = setTimeout(() => stop(h, new Error("The page took too long to draw")), DRAW_MS);
    h.worker.postMessage({ id, ...message }, moved);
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

/** Page `n` as two pictures. `fetchPdf` is asked only when the thread does not hold this file. */
async function drawn({ key, n, fetchPdf }) {
  const out = await ask({ key, n });
  if (!out.need) return out;
  const pdf = Uint8Array.from(await fetchPdf());
  return ask({ key, n, pdf }, [pdf.buffer]);
}

/* ── the picture ── */

/** How bright the paper is, how dark the ink, and how much ink there is. */
function levels(pixels) {
  const count = new Uint32Array(256);
  for (let i = 0; i < pixels.length; i += 1) count[pixels[i]] += 1;
  let paper = 255;
  for (let v = 128; v < 256; v += 1) if (count[v] > count[paper]) paper = v;
  let ink = 0;
  for (let v = 0; v < paper - 60; v += 1) ink += count[v];
  let dark = 0;
  for (let seen = 0; dark < paper - 60; dark += 1) { seen += count[dark]; if (seen >= ink * 0.1) break; }
  return { paper, dark, ink: ink / pixels.length };
}

const raw = (page, pixels) => sharp(Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength), { raw: { width: page.width, height: page.height, channels: 1 }, limitInputPixels: false });

/**
 * The picture cleaned: what is lighter than the ink goes white (a watermark, a
 * stamp, a grey background, the page behind showing through), and the ink goes
 * black. `rough`, for a photocopy: specks are rubbed out first.
 */
async function cleaned(page, { paper, dark }, { rough }) {
  const from = dark + (paper - dark) * 0.25;
  const to = dark + (paper - dark) * 0.55;
  let image = raw(page, page.light);
  if (rough) image = image.median(5).blur(1.6);
  const { data } = await image.linear(255 / (to - from), (-from * 255) / (to - from)).toColourspace("b-w").raw().toBuffer({ resolveWithObject: true });
  return data;
}

/* ── reading ── */

/** What the program answers for a picture, a word a row. */
function look(page, pixels) {
  return new Promise((resolve, reject) => {
    const child = spawn(PROGRAM, ["-", "-", "-l", LANGUAGES, "--dpi", String(page.dpi), "--psm", "3", "--oem", ENGINE, "tsv"], {
      env: { ...process.env, OMP_THREAD_LIMIT: "1" }, stdio: ["pipe", "pipe", "pipe"], windowsHide: true,
    });
    const out = [];
    let said = "";
    let late = false;
    const timer = setTimeout(() => { late = true; child.kill("SIGKILL"); }, READ_MS);
    child.on("spawn", () => {
      try {
        os.setPriority(child.pid, os.constants.priority.PRIORITY_LOW);
      } catch (err) {
        logger.debug({ err: err.message }, "[scan-page] the page is read at the usual priority");
      }
    });
    child.stdout.on("data", (b) => out.push(b));
    child.stderr.on("data", (b) => { if (said.length < 500) said += b; });
    child.on("error", (err) => { clearTimeout(timer); reject(err); });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(words.parse(Buffer.concat(out).toString("utf8")));
      else reject(new Error(late ? "The page took too long to read" : `The reading program stopped (${code}): ${said.trim()}`));
    });
    child.stdin.on("error", () => { /* @silent:teardown it closed before the whole picture went in; its exit says why */ });
    child.stdin.write(`P5\n${page.width} ${page.height}\n255\n`);
    child.stdin.end(Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength));
  });
}

const judge = (page, black, list) => ({
  doubt: words.doubt(list),
  holes: words.holes(list, (x, y) => black[Math.round(y) * page.width + Math.round(x)] < 110, page.width),
});
const within = (is, limit) => is.doubt <= limit.doubt && is.holes <= limit.holes;

/** A word as it is kept: its place in ten-thousandths of the page, so any size of it is served. */
const kept = (page, list) => list.map((w) => ({
  ...w,
  x: Math.round((w.x / page.width) * 1e4), w: Math.round((w.w / page.width) * 1e4),
  y: Math.round((w.y / page.height) * 1e4), h: Math.round((w.h / page.height) * 1e4),
}));

/**
 * @param {{ key: string, n: number, fetchPdf: () => Promise<Buffer>, cleanFirst?: boolean }} job
 *   `cleanFirst`: words were missing on the page before this one, and cleaning was
 *   enough. A watermark or a stamp is on every page, so the cleaned picture is read
 *   first, and is most often the only reading.
 * @returns {Promise<{ words: object[], bad: boolean, tries: number, cleanFirst: boolean, picture: () => Promise<Buffer>, is?: object }>}
 */
async function read({ key, n, fetchPdf, cleanFirst = false }) {
  const page = await drawn({ key, n, fetchPdf });
  const level = levels(page.light);
  const picture = () => raw(page, page.grey).resize({ width: Math.min(page.width, 2000) }).jpeg({ quality: 80 }).toBuffer();
  if (level.ink < EMPTY_INK) return { words: [], bad: false, tries: 0, cleanFirst, picture };

  const plain = await cleaned(page, level, { rough: false });
  const first = await look(page, cleanFirst ? plain : page.grey);
  const seen = judge(page, plain, first);
  if (within(seen, cleanFirst ? GOOD_CLEANED : GOOD)) return { words: kept(page, first), bad: false, tries: 1, cleanFirst, picture, is: seen };

  const rough = seen.doubt > BAD.doubt;
  const second = await look(page, cleanFirst ? page.grey : rough ? await cleaned(page, level, { rough }) : plain);
  const list = words.join(first, second);
  const is = judge(page, plain, list);
  const text = list.reduce((s, w) => s + words.letters(w.text), 0);
  return {
    words: kept(page, list),
    bad: text >= TEXT_LETTERS && !within(is, BAD),
    tries: 2,
    is,
    cleanFirst: !cleanFirst && !rough && seen.holes > GOOD.holes && within(judge(page, plain, second), GOOD_CLEANED),
    picture,
  };
}

let found = null;
/** Whether this machine can read a scan: the program is in the worker's image, and not on a developer's PC. */
function available() {
  found = found || new Promise((resolve) => {
    const child = spawn(PROGRAM, ["--version"], { stdio: "ignore", windowsHide: true });
    child.on("error", (err) => { logger.warn({ err: err.message }, "[scan] scans are not made searchable here: the reading program is missing"); resolve(false); });
    child.on("close", (code) => resolve(code === 0));
  });
  return found;
}

/** Stop the thread now, for a process (or a test) that is ending. */
const close = () => { if (held) stop(held); };

module.exports = { read, available, close, levels };
