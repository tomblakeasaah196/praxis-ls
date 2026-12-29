/**
 * A PDF's pages as pictures, for a page a stranger opens (the client's
 * quotation on the website).
 *
 * The staff app draws a document's pages itself, with half a megabyte of
 * viewer it already has. A client opens one link, often on a phone, on mobile
 * data, sometimes on a phone too old for that viewer. So the server draws them:
 * the same pages, a quarter of the weight, in any browser. Each comes with its
 * words, for whoever listens to a page instead of looking at it.
 *
 * Drawing keeps a processor busy for half a second, so it has a thread of its
 * own and no other request waits for it. The thread stays for a minute after
 * its last document, like the browser that prints them (print-browser.js).
 */
"use strict";

const path = require("path");
const { Worker } = require("worker_threads");
const sharp = require("sharp");
const { AppError } = require("../utils/errors");
const { holdCanvas } = require("./pdf-thread");

/** Pixels across a page: twice an A4 sheet on a screen, so its small print is crisp, and on a phone it can be pinched into. */
const WIDTH = 1588;
/** A longer document continues in its PDF. */
const MAX_PAGES = 12;
const IDLE_MS = 60 * 1000;
const DEADLINE_MS = 30 * 1000;

/** The thread in use: { worker, jobs, idle }. */
let held = null;
let last = 0;

function start() {
  holdCanvas();
  const h = { worker: new Worker(path.join(__dirname, "pdf-pictures.worker.js")), jobs: new Map(), idle: null };
  h.worker.unref(); // never the reason a process stays
  h.worker.on("message", ({ id, drawn: pages, error }) => {
    const job = h.jobs.get(id);
    if (!job) return;
    if (error) job.reject(new Error(`The pages could not be drawn: ${error}`));
    else job.resolve(pages);
  });
  h.worker.on("error", (err) => stop(h, err));
  h.worker.on("exit", () => stop(h, new Error("The page-drawing thread stopped")));
  return h;
}

function stop(h, err = null) {
  if (held === h) held = null;
  clearTimeout(h.idle);
  for (const job of h.jobs.values()) job.reject(err || new Error("The page-drawing thread stopped"));
  h.jobs.clear();
  h.worker.terminate().catch(() => { /* @silent:teardown it went first */ });
}

/** The pages' pixels, from the thread. */
function drawn(pdf, { width, max }) {
  if (!held) held = start();
  const h = held;
  clearTimeout(h.idle);
  const id = (last += 1);
  let timer = null;
  const job = new Promise((resolve, reject) => {
    h.jobs.set(id, { resolve, reject });
    timer = setTimeout(() => stop(h, new AppError("PDF_TIMEOUT", "This document took too long to print. Try again in a minute.", 503)), DEADLINE_MS);
    h.worker.postMessage({ id, pdf: Uint8Array.from(pdf), width, max });
  });
  return job.finally(() => {
    clearTimeout(timer);
    h.jobs.delete(id);
    if (h.jobs.size === 0) {
      h.idle = setTimeout(() => stop(h), IDLE_MS);
      h.idle.unref();
    }
  });
}

/**
 * @param {Buffer} pdf
 * @param {{ width?: number, max?: number }} [options]
 * @returns {Promise<{ total: number, pages: { width: number, height: number, text: string, image: Buffer }[] }>}
 *   `image` is a WebP; `total` counts the pages past `max` too.
 */
async function picturesOf(pdf, { width = WIDTH, max = MAX_PAGES } = {}) {
  const { total, pages } = await drawn(pdf, { width, max });
  return {
    total,
    pages: await Promise.all(pages.map(async ({ pixels, ...page }) => ({
      ...page,
      image: await sharp(Buffer.from(pixels.buffer), { raw: { width: page.width, height: page.height, channels: 4 } })
        .webp({ nearLossless: true, quality: 60 }).toBuffer(),
    }))),
  };
}

module.exports = { picturesOf, WIDTH, MAX_PAGES };
