/**
 * THE BROWSER DOCUMENTS ARE PRINTED WITH: one per process, kept warm while it
 * is in use, two documents at a time.
 *
 * Every PDF used to start its own Chromium and throw it away. Measured on a
 * quotation (22/12/2026): 340 ms to start, 180 ms to stop, 500 ms of a fixed
 * wait, for 450 ms of work. And nothing limited how many ran at once, so ten
 * people opening documents together ran ten browsers on a server whose kernel
 * has already had to kill processes for memory. Warm, the same page prints in
 * a third of the time, which is what lets every preview show the real pages
 * (owner, 22/12/2026: what you see is what prints).
 *
 *   two at a time    the rest wait their turn, in order. A request whose
 *                    reader has gone (`signal`) gives up its place.
 *   its own context  no cookie, cache or storage is shared between two pages,
 *                    so none is shared between two organisations.
 *   a deadline       a page that hangs would hold its place for ever, so it is
 *                    stopped, and its browser with it.
 *   one more try     when the browser itself died (killed for memory), the
 *                    document is not at fault: it is printed on a new one.
 *   given back       after a minute unused, or 200 documents, it closes.
 */
"use strict";

const { resolveChromiumPath } = require("./chromium");
const { AppError } = require("../utils/errors");
const { logger } = require("../config/logger");

const AT_ONCE = 2;
const IDLE_MS = 60 * 1000;
const DEADLINE_MS = 60 * 1000;
const RENEW_AFTER = 200;

/** The browser in use: { ready, browser, active, printed, retired }. */
let held = null;
let running = 0;
const queue = [];
let idle = null;

function start() {
  /// eslint-disable-next-line global-require
  const { chromium } = require("playwright-core");
  const h = { browser: null, active: 0, printed: 0, retired: false };
  h.ready = chromium.launch({
    executablePath: resolveChromiumPath(),
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
    // The app has its own orderly stop on these. Playwright's would answer
    // Ctrl-C by ending the process first; it still ends the browser on exit.
    handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false,
  }).then((browser) => {
    h.browser = browser;
    browser.on("disconnected", () => retire(h));
    return browser;
  }, (err) => {
    retire(h);
    throw err;
  });
  return h;
}

/** Give no new document to this browser; it closes when its last page is done. */
function retire(h) {
  h.retired = true;
  if (held === h) held = null;
  if (h.active === 0) stop(h);
}

function stop(h) {
  if (h.stopped) return;
  h.stopped = true;
  h.ready.then((browser) => browser.close()).catch(() => { /* @silent:teardown it never started, or went first */ });
}

/** The reader left while the document waited: nobody is there to be told. */
const gone = () => Object.assign(new Error("The reader left before the document was printed"), { name: "AbortError" });

function turn(signal) {
  if (signal && signal.aborted) return Promise.reject(gone());
  if (running < AT_ONCE) {
    running += 1;
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const place = () => {
      if (signal) signal.removeEventListener("abort", leave);
      resolve();
    };
    const leave = () => {
      queue.splice(queue.indexOf(place), 1);
      reject(gone());
    };
    if (signal) signal.addEventListener("abort", leave, { once: true });
    queue.push(place);
  });
}

/** Hand the turn to whoever waits; `running` only falls when nobody does. */
function next() {
  const place = queue.shift();
  if (place) place();
  else running -= 1;
}

async function onPage(h, work) {
  const browser = await h.ready;
  const context = await browser.newContext();
  try {
    return await work(await context.newPage());
  } finally {
    await context.close().catch(() => { /* @silent:teardown the browser went first */ });
  }
}

async function inTime(h, work, ms) {
  let timer = null;
  const late = new Promise((_resolve, reject) => {
    timer = setTimeout(() => {
      retire(h);
      stop(h);
      reject(new AppError("PDF_TIMEOUT", "This document took too long to print. Try again in a minute.", 503));
    }, ms);
  });
  try {
    return await Promise.race([onPage(h, work), late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Run `work(page)` on a fresh page and answer what it answers.
 * @param {(page: object) => Promise<any>} work
 * @param {{ signal?: AbortSignal|null, deadlineMs?: number }} [options]
 */
async function withPage(work, { signal = null, deadlineMs = DEADLINE_MS } = {}) {
  await turn(signal);
  clearTimeout(idle);
  try {
    for (let again = false; ; again = true) {
      if (!held) held = start();
      const h = held;
      h.active += 1;
      try {
        return await inTime(h, work, deadlineMs);
      } catch (err) {
        const died = Boolean(h.browser) && !h.browser.isConnected();
        if (again || !died || err.code === "PDF_TIMEOUT") throw err;
        logger.warn({ err: err.message }, "[print] the browser stopped under a document; printing it again on a new one");
      } finally {
        h.active -= 1;
        h.printed += 1;
        if (h.retired || h.printed >= RENEW_AFTER) retire(h);
      }
    }
  } finally {
    next();
    if (running === 0) {
      idle = setTimeout(() => held && retire(held), IDLE_MS);
      idle.unref();
    }
  }
}

/** Close it now: the tests' hook, and a script's that wants to end at once. */
async function closeBrowser() {
  clearTimeout(idle);
  const h = held;
  if (!h) return;
  retire(h);
  await h.ready.then((browser) => browser.close()).catch(() => { /* @silent:teardown already closed */ });
}

module.exports = { withPage, closeBrowser, AT_ONCE, IDLE_MS, RENEW_AFTER };
