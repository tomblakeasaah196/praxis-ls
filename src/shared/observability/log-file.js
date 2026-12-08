/**
 * The app's log, also written to a rotating file under ./logs (audit of
 * 08/12/2026, Infra 5).
 *
 * The logger wrote to stdout only, and Docker keeps a container's stdout only
 * as long as the container: every deploy recreates them, so nothing older than
 * the last deploy could be read back. ./logs was mounted into every container
 * and stayed empty.
 *
 * Only the two long-running entry points write a file (src/server.js and
 * src/jobs/workers.js); a one-off script run inside the api container keeps to
 * stdout, so two processes never rotate the same file. The api-standby service
 * names its own file with LOG_FILE_NAME.
 *
 *   logs/<name>.log      the current file
 *   logs/<name>.log.1-N  older ones, newest first; N = LOG_FILE_KEEP (5)
 *
 * A file rotates past LOG_FILE_MAX_MB (20), so each process keeps at most about
 * 120 MB. Writing is asynchronous (pino's own sonic-boom), and a file that
 * cannot be written stops being written to, with one line on stderr: a full or
 * read-only disk must never take the process down with it.
 */

"use strict";

const fs = require("fs");
const path = require("path");

const ENTRY_NAMES = { "server.js": "api", "workers.js": "worker" };

/**
 * Which file this process writes, or null for none.
 * @param {{ env?: NodeJS.ProcessEnv, main?: string|null }} [o]
 */
function fileNameFor({ env = process.env, main = require.main && require.main.filename } = {}) {
  if (env.LOG_FILE === "off" || env.NODE_ENV === "test") return null;
  const base = main ? path.basename(main) : "";
  const role = ENTRY_NAMES[base];
  if (!role) return null;
  return `${env.LOG_FILE_NAME || role}.log`;
}

/** Move name.log.(k-1) to name.log.k, …, name.log to name.log.1, dropping the oldest. */
function shift(file, keep) {
  fs.rmSync(`${file}.${keep}`, { force: true });
  for (let i = keep - 1; i >= 1; i -= 1) {
    const from = `${file}.${i}`;
    if (fs.existsSync(from)) fs.renameSync(from, `${file}.${i + 1}`);
  }
  if (fs.existsSync(file)) fs.renameSync(file, `${file}.1`);
}

/**
 * A pino stream that writes `file` and rotates it.
 * @param {{ file: string, maxBytes?: number, keep?: number, destination?: Function }} o
 */
function rotatingStream({ file, maxBytes = 20 * 1024 * 1024, keep = 5, destination }) {
  const dest = destination || require("pino").destination;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let size = 0;
  try {
    size = fs.statSync(file).size;
  } catch {
    // @silent:storage — no file yet; it starts at zero.
  }
  const boom = dest({ dest: file, sync: false, mkdir: true, minLength: 4096 });
  let broken = false;
  boom.on("error", (err) => {
    if (broken) return;
    broken = true;
    process.stderr.write(`log-file: stopped writing ${file}: ${err.message}\n`);
  });

  return {
    write(chunk) {
      if (broken) return true;
      size += Buffer.byteLength(chunk);
      boom.write(chunk);
      if (size >= maxBytes) {
        try {
          boom.flushSync();
          shift(file, keep);
          boom.reopen(file);
          size = 0;
        } catch (err) {
          // Keep writing the same file and try again after another maxBytes:
          // a busy moment (a write in flight) must not end the file log.
          size = 0;
          process.stderr.write(`log-file: could not rotate ${file}: ${err.message}\n`);
        }
      }
      return true;
    },
    flushSync() {
      if (!broken) boom.flushSync();
    },
  };
}

/** The file stream for this process, or null when it writes none. */
function forThisProcess(env = process.env) {
  const name = fileNameFor({ env });
  if (!name) return null;
  const dir = path.resolve(env.LOG_DIR || "logs");
  try {
    return rotatingStream({
      file: path.join(dir, name),
      maxBytes: Math.max(1, Number(env.LOG_FILE_MAX_MB) || 20) * 1024 * 1024,
      keep: Math.max(1, Number(env.LOG_FILE_KEEP) || 5),
    });
  } catch (err) {
    process.stderr.write(`log-file: not writing ${dir}: ${err.message}\n`);
    return null;
  }
}

module.exports = { fileNameFor, rotatingStream, forThisProcess, shift };
