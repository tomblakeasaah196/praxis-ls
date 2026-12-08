/**
 * The server and the worker must load THIS checkout's @praxis/shared.
 *
 * WHY (08/12/2026). A git worktree with no node_modules of its own resolves
 * `@praxis/shared` by walking up to its PARENT checkout's node_modules, whose
 * workspace link points at the parent's packages/shared: usually an older main.
 * Nothing says so. On a filming copy of #769 that made `moduleNames` undefined,
 * so every GET /permissions/mine threw a TypeError, the shell read "no access",
 * and the CEO was refused his own home page. It had happened once before (04/12)
 * with another new export. Neither time did any test fail, because CI installs
 * correctly: only a running copy assembled by hand meets it. So it is checked
 * here, at boot, where the cause can be named.
 *
 * WHAT COUNTS AS "THIS CHECKOUT'S". The resolved entry, symlinks followed, must
 * sit inside this checkout's root. That holds both ways npm installs a `file:`
 * dependency:
 *   - linked (npm's default, and the Dockerfile's `deps` stage, whose
 *     node_modules the runtime and worker images copy with the link intact):
 *     it realpaths to <root>/packages/shared/index.js, the same file;
 *   - copied (`install-links`): it is <root>/node_modules/@praxis/shared, a
 *     snapshot, so it must also export everything the checkout's own package
 *     does, or it is the same trap one directory down.
 * A worktree that fell through to its parent resolves OUTSIDE its own root
 * (the parent's packages/shared is above `.claude/worktrees/<name>`), and fails.
 *
 * WHAT HAPPENS. Outside production it refuses to start, naming the path it
 * found. In production it NEVER refuses: a boot check that misfires there takes
 * the product down, which is worse than the fault it guards. It logs at error
 * and records a fault, so Faults shows it on the first boot.
 */
"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const CODE = "SHARED_PACKAGE_MISMATCH";

// `.native`, not the JS realpath: on Windows only the native call expands 8.3
// short names (TOM-BL~1), and a link's target comes back in the long form, so
// the JS one would call a correct install "outside this checkout" there.
const real = (p) => {
  try {
    return fs.realpathSync.native(p);
  } catch {
    /* @silent:parse — a path that does not exist is compared as written; the caller reports the mismatch. */
    return path.resolve(p);
  }
};

const inside = (p, dir) => {
  const rel = path.relative(dir, p);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
};

/**
 * `{ ok, found, expected, reason }`. Pure apart from the file system; `resolve`
 * and `load` are injectable for the tests.
 */
function inspect({ root = ROOT, resolve, load = require } = {}) {
  const repoRoot = real(root);
  const expected = path.join(repoRoot, "packages", "shared", "index.js");
  const find = resolve || ((id) => require.resolve(id, { paths: [path.join(repoRoot, "src")] }));

  let found;
  try {
    found = real(find("@praxis/shared"));
  } catch {
    /* @silent:parse — "not installed" is the answer, returned below and reported by the caller. */
    return { ok: false, found: null, expected, reason: "it is not installed" };
  }
  if (!inside(found, repoRoot)) return { ok: false, found, expected, reason: "it is outside this checkout" };
  if (found === real(expected)) return { ok: true, found, expected };

  const own = Object.keys(load(expected));
  const theirs = load(found);
  const missing = own.filter((k) => !(k in theirs));
  if (missing.length) return { ok: false, found, expected, reason: `it is a stale copy, missing ${missing.join(", ")}` };
  return { ok: true, found, expected };
}

/**
 * Run the check for a process about to start. Throws outside production, so
 * the process stops before it serves anything; logs and records a fault in
 * production, and returns.
 *
 * IN PRODUCTION THIS NEVER THROWS, not even when the check itself breaks. The
 * inspection loads modules (a copied install is compared export by export) and
 * the report runs before anything else is up; either can throw, and a throw
 * here is a boot that never finishes. Each is caught on its own, logged under
 * SHARED_PACKAGE_MISMATCH, and the process goes on starting.
 */
function checkSharedPackage({ nodeEnv, logger, report, origin = "server", ...opts }) {
  const production = nodeEnv === "production";
  let r;
  if (production) {
    try {
      r = inspect(opts);
    } catch (err) {
      logger.error({ err, code: CODE }, "@praxis/shared could not be checked at boot; starting anyway");
      return { ok: false, found: null, expected: null, reason: "the check itself failed" };
    }
  } else {
    r = inspect(opts);
  }
  if (r.ok) return r;
  const message =
    `@praxis/shared resolves to ${r.found || "nothing"}, and ${r.reason}. ` +
    `This checkout's own is ${r.expected}. Run \`npm ci\` in this checkout so it links its own package.`;
  if (production) {
    logger.error({ code: CODE, found: r.found, expected: r.expected }, message);
    try {
      report(new Error(message), { origin, severity: "error", extra: { code: CODE, found: r.found, expected: r.expected } });
    } catch (err) {
      logger.error({ err, code: CODE }, "the @praxis/shared mismatch could not be recorded as a fault; starting anyway");
    }
    return r;
  }
  const err = new Error(message);
  err.code = CODE;
  throw err;
}

module.exports = { inspect, checkSharedPackage, CODE };
