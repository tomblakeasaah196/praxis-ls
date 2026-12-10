/**
 * LibreOffice, run headless on our own server, turning an Office file into a
 * PDF the Library's preview window already knows how to draw (DOC-05).
 *
 * ── WHY LIBREOFFICE (owner's decision, 10/12/2026, not to be reopened) ──────
 *
 * Fidelity: it lays a Word page out as Word does, page breaks, headers,
 *   columns and fonts included, where mammoth's HTML is an approximation.
 * Coverage: one engine for Word, Excel, CSV and PowerPoint, AND for the old
 *   binary formats (.doc, .xls, .ppt) that nothing in the Node ecosystem reads
 *   well enough to be trusted.
 * Privacy: nothing leaves the server. No Google or Microsoft viewer, no API.
 *   A contract is read by the process that already holds it.
 *
 * The cost is the image (several hundred MB for the office suite, which is why
 * it is installed in the `runtime` stage only, see the Dockerfile) and the
 * first conversion of a file (a few seconds: a fresh profile and a cold
 * start). Hence the two things around every call here:
 *
 *   1. the PDF is converted ONCE per file version and cached in object storage
 *      by the caller (document_vault.preview.js), so the second look is a read;
 *   2. at most MAX_CONCURRENT conversions run at a time and at most MAX_QUEUED
 *      wait. LibreOffice is a few hundred MB of resident memory per process, and
 *      ten people opening ten spreadsheets at once must not take the API down.
 *      A request that finds the queue full gets SOFFICE_BUSY at once, and the
 *      caller falls back to the light preview instead of waiting.
 *
 * ── ONE RUN, ISOLATED ───────────────────────────────────────────────────────
 *
 * Every conversion gets its own temp directory holding the input, the output
 * and its OWN LibreOffice profile (`-env:UserInstallation`). Two soffice
 * processes sharing a profile do not run in parallel: the second one finds the
 * first's lock, hands its work over and exits 0 with nothing written. The
 * directory is removed whatever happens.
 *
 * The profile is seeded before the start with macros off and linked content
 * from untrusted documents blocked (`BlockUntrustedRefererLinks`), so a file
 * that links an image on a remote host does not make this server fetch it.
 * Link updates in Calc and Writer default to "ask", which a headless run never
 * answers, so they do not happen either.
 *
 * A hard timeout kills the whole process GROUP (soffice is a launcher that
 * starts soffice.bin), not just the launcher, so a document that hangs the
 * import cannot leave a process spinning behind the request.
 */
"use strict";

const childProcess = require("child_process");
const fs = require("fs");
const fsp = require("fs/promises");
const os = require("os");
const path = require("path");
const { pathToFileURL } = require("url");
const { logger } = require("../../config/logger");

/** Where the suite lands: Alpine's package, other Linux, macOS, Windows. */
const KNOWN_SOFFICE_PATHS = [
  "/usr/bin/soffice",
  "/usr/bin/libreoffice",
  "/usr/lib/libreoffice/program/soffice",
  "/opt/libreoffice/program/soffice",
  "/Applications/LibreOffice.app/Contents/MacOS/soffice",
  "C:\\Program Files\\LibreOffice\\program\\soffice.exe",
];

/** The extensions this runner accepts. The input file is named by us, never by the uploader. */
const CONVERTIBLE = new Set(["docx", "doc", "xlsx", "xls", "csv", "pptx", "ppt"]);

const DEFAULT_TIMEOUT_MS = 60_000;
const MAX_CONCURRENT = 1;
const MAX_QUEUED = 6;

/** A failure with a code the caller decides on; never shown to a person as is. */
class SofficeError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "SofficeError";
    this.code = code;
  }
}

let resolved; // undefined: not looked yet; null: looked, absent.

/** The soffice binary on this machine, or null. Looked up once. */
function resolveSofficePath() {
  if (resolved !== undefined) return resolved;
  resolved = KNOWN_SOFFICE_PATHS.find((p) => {
    try {
      return fs.existsSync(p);
    } catch {
      /* @silent:storage an unreadable path is simply not a candidate */
      return false;
    }
  }) || null;
  return resolved;
}

/* ── the queue ─────────────────────────────────────────────────────────── */

let active = 0;
const waiting = [];

function acquire() {
  if (active < MAX_CONCURRENT) {
    active += 1;
    return Promise.resolve();
  }
  if (waiting.length >= MAX_QUEUED) {
    return Promise.reject(new SofficeError("SOFFICE_BUSY", "Too many conversions waiting"));
  }
  return new Promise((resolve) => waiting.push(resolve));
}

function release() {
  const next = waiting.shift();
  if (next) next(); // the slot passes straight to the next in line
  else active -= 1;
}

/** Test hook: the queue's state, and a reset between cases. */
function _state() {
  return { active, waiting: waiting.length };
}
function _reset() {
  active = 0;
  waiting.length = 0;
  resolved = undefined;
}

/* ── one process ───────────────────────────────────────────────────────── */

/** Kill soffice and everything it started. */
function killTree(child) {
  if (!child || !child.pid) return;
  try {
    if (process.platform === "win32") {
      childProcess.spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    } else {
      // Negative pid: the whole group, which `detached` made this child lead.
      process.kill(-child.pid, "SIGKILL");
    }
  } catch {
    /* @silent:teardown the group already exited between the timer and the kill */
  }
  try {
    child.kill("SIGKILL");
  } catch {
    /* @silent:teardown already gone */
  }
}

function runProcess(binary, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let stderr = "";
    const finish = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve();
    };
    let child;
    try {
      child = childProcess.spawn(binary, args, {
        stdio: ["ignore", "ignore", "pipe"],
        detached: process.platform !== "win32",
        windowsHide: true,
      });
    } catch (err) {
      reject(new SofficeError(err && err.code === "ENOENT" ? "SOFFICE_MISSING" : "SOFFICE_FAILED", String(err && err.message)));
      return;
    }
    const timer = setTimeout(() => {
      killTree(child);
      finish(new SofficeError("SOFFICE_TIMEOUT", `LibreOffice did not finish within ${timeoutMs} ms`));
    }, timeoutMs);
    if (child.stderr) {
      child.stderr.on("data", (d) => {
        if (stderr.length < 4000) stderr += String(d);
      });
    }
    child.on("error", (err) => {
      finish(new SofficeError(err && err.code === "ENOENT" ? "SOFFICE_MISSING" : "SOFFICE_FAILED", String(err && err.message)));
    });
    child.on("close", (code, signal) => {
      if (code === 0) finish(null);
      else finish(new SofficeError("SOFFICE_FAILED", `LibreOffice exited with ${code === null ? signal : code}: ${stderr.trim().slice(0, 500)}`));
    });
  });
}

/** Macros off, untrusted remote links blocked. See the header. */
const PROFILE_SETTINGS = `<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop></item>
<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>true</value></prop></item>
<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="BlockUntrustedRefererLinks" oor:op="fuse"><value>true</value></prop></item>
</oor:items>
`;

/**
 * The CSV import options LibreOffice takes: field separator, text delimiter
 * ("), character set 76 (UTF-8), first line 1. The separator is the one the
 * file uses: a French export separates with `;`.
 */
function csvFilter(separator) {
  const code = { ",": 44, ";": 59, "\t": 9 }[separator] || 44;
  return `CSV:${code},34,76,1`;
}

/**
 * Convert `buffer` (an Office file of extension `ext`) to PDF bytes.
 *
 * @param {Buffer} buffer
 * @param {string} ext one of CONVERTIBLE
 * @param {{ timeoutMs?: number, binary?: string|null, csvSeparator?: string }} [opts]
 * @returns {Promise<Buffer>} a PDF
 * @throws {SofficeError} SOFFICE_MISSING | SOFFICE_BUSY | SOFFICE_TIMEOUT | SOFFICE_FAILED
 */
async function convertToPdf(buffer, ext, opts = {}) {
  const kind = String(ext || "").toLowerCase();
  if (!CONVERTIBLE.has(kind)) throw new SofficeError("SOFFICE_FAILED", `Not a convertible type: ${kind}`);
  const binary = opts.binary === undefined ? resolveSofficePath() : opts.binary;
  if (!binary) throw new SofficeError("SOFFICE_MISSING", "LibreOffice is not installed on this machine");
  const timeoutMs = opts.timeoutMs || DEFAULT_TIMEOUT_MS;

  await acquire();
  let dir = null;
  try {
    dir = await fsp.mkdtemp(path.join(os.tmpdir(), "praxis-soffice-"));
    const input = path.join(dir, `source.${kind}`);
    const outDir = path.join(dir, "out");
    const profileDir = path.join(dir, "profile");
    await fsp.mkdir(outDir);
    await fsp.mkdir(path.join(profileDir, "user"), { recursive: true });
    await fsp.writeFile(path.join(profileDir, "user", "registrymodifications.xcu"), PROFILE_SETTINGS);
    await fsp.writeFile(input, buffer);

    const args = [
      "--headless", "--norestore", "--nologo", "--nodefault", "--nolockcheck", "--nofirststartwizard",
      `-env:UserInstallation=${pathToFileURL(profileDir).href}`,
      ...(kind === "csv" ? [`--infilter=${csvFilter(opts.csvSeparator)}`] : []),
      "--convert-to", "pdf",
      "--outdir", outDir,
      input,
    ];
    const started = Date.now();
    await runProcess(binary, args, timeoutMs);

    let pdf;
    try {
      pdf = await fsp.readFile(path.join(outDir, "source.pdf"));
    } catch (err) {
      // soffice exits 0 when the import filter refused the file: no output is
      // the only sign of it.
      throw new SofficeError("SOFFICE_FAILED", `LibreOffice wrote no PDF (${err && err.code})`);
    }
    if (pdf.length < 5 || pdf.subarray(0, 5).toString("latin1") !== "%PDF-") {
      throw new SofficeError("SOFFICE_FAILED", "LibreOffice wrote something that is not a PDF");
    }
    logger.info({ kind, bytes: buffer.length, pdf_bytes: pdf.length, ms: Date.now() - started }, "[office-preview] converted");
    return pdf;
  } finally {
    release();
    if (dir) {
      await fsp.rm(dir, { recursive: true, force: true }).catch((err) =>
        logger.warn({ err, dir }, "[office-preview] temp directory not removed"));
    }
  }
}

module.exports = {
  convertToPdf,
  resolveSofficePath,
  csvFilter,
  SofficeError,
  CONVERTIBLE,
  KNOWN_SOFFICE_PATHS,
  MAX_CONCURRENT,
  MAX_QUEUED,
  DEFAULT_TIMEOUT_MS,
  _state,
  _reset,
};
