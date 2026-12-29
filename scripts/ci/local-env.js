/**
 * How to launch a gate on a developer's PC, Windows included. Shared by
 * `npm run ci` (scripts/ci-local.js) and the pre-push hook (scripts/ci/pre-push.js).
 *
 * Three things that each made `npm run ci` fail on Windows before 16 Dec 2026,
 * every one of them in the tooling rather than in the code it was checking:
 *
 *  1. `spawnSync("npm.cmd")` fails with EINVAL since Node's April 2024 security
 *     fix: a .cmd file can no longer be spawned without a shell. So npm is run
 *     as `node npm-cli.js`, which needs no shell and therefore no quoting.
 *  2. jest in the MAIN checkout crawls `.claude/worktrees/*` (every parallel
 *     session's copy of the repo) and dies on the first half-written
 *     package.json it finds there. `--modulePathIgnorePatterns` keeps it out.
 *  3. jest INSIDE a worktree finds no tests at all: its `<rootDir>/tests/**`
 *     glob does not match through the `.claude` folder the worktree lives in.
 *     `--testMatch **\/tests/**\/*.test.js` does, and lists the same 980 files.
 *  4. A worktree whose node_modules is ONE link to the main checkout's resolves
 *     `@praxis/shared` to the MAIN checkout's packages/shared, which the boot
 *     check (src/shared/boot/shared-package-check.js) rightly refuses, so six
 *     suites fail. scripts/ci/link-worktree.js links it the right way round;
 *     the push hook says so when it finds the wrong one.
 */
"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "../..");
const IS_WORKTREE = /[\\/]\.claude[\\/]worktrees[\\/]/.test(ROOT);

/** argv that runs npm with no shell, on every platform. */
function npmArgv() {
  const fromNpm = process.env.npm_execpath;
  if (fromNpm && /npm-cli\.js$/.test(fromNpm) && fs.existsSync(fromNpm)) return [process.execPath, fromNpm];
  const beside = path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js");
  if (fs.existsSync(beside)) return [process.execPath, beside];
  return [process.platform === "win32" ? "npm.cmd" : "npm"];
}

const npm = (...args) => [...npmArgv(), ...args];
const node = (...args) => [process.execPath, ...args];

/**
 * argv for jest from the repo root, with the worktree fixes above. The config
 * goes in as ONE JSON value: `--testMatch` on the command line takes a list,
 * so it swallowed every test file named after it and ran the whole suite.
 */
function jest(...args) {
  const jestBin = path.join(ROOT, "node_modules", "jest", "bin", "jest.js");
  const config = { ...require(path.join(ROOT, "jest.config.js")), rootDir: ROOT };
  if (IS_WORKTREE) config.testMatch = ["**/tests/**/*.test.js"];
  else config.modulePathIgnorePatterns = [...(config.modulePathIgnorePatterns || []), "[/\\\\]\\.claude[/\\\\]"];
  return [process.execPath, jestBin, "--config", JSON.stringify(config), ...args];
}

/** argv for a package's own binary (tsc, vitest, eslint) inside one app. */
function bin(app, pkg, relBin, ...args) {
  return [process.execPath, path.join(ROOT, app, "node_modules", pkg, relBin), ...args];
}

/**
 * Apps whose dependencies are not installed here, or are out of date: a
 * package the app's package.json names is not in its node_modules. Either way
 * a gate would fail for a reason that has nothing to do with the change (a
 * type check reports "Cannot find module 'vitest'"), so this is said first,
 * as what it is.
 */
function installProblems(apps) {
  const out = [];
  for (const app of apps) {
    const dir = path.join(ROOT, app);
    if (!fs.existsSync(path.join(dir, "node_modules"))) {
      out.push({ app, problem: "not installed" });
      continue;
    }
    let pkg;
    try {
      pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
    } catch {
      continue;
    }
    const names = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    const absent = names.filter((n) => !fs.existsSync(path.join(dir, "node_modules", n, "package.json")));
    if (absent.length) out.push({ app, problem: `out of date (not installed: ${absent.slice(0, 4).join(", ")}${absent.length > 4 ? ", …" : ""})` });
  }
  return out;
}

/** Git's own word on WHERE the repository is. */
const GIT_PLACE = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_PREFIX", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES"];

/**
 * The environment a check is started with. A push from a worktree gives the
 * hook a GIT_DIR, and git then takes the folder a command runs in for the top
 * of the repository: the prose check, which asks from inside client/, was given
 * 0 files and passed (28 Dec 2026). Without it git looks for the repository
 * from the folder, as when the check is run by hand. Git's other settings (the
 * certificate, the proxy, the credentials) stay.
 */
function forChecks(from = process.env) {
  return Object.fromEntries(Object.entries(from).filter(([k]) => !GIT_PLACE.includes(k)));
}

/** Short display form of an argv: no absolute node / npm-cli paths. */
function show(argv) {
  return argv
    .map((a) => (a === process.execPath ? "node" : a))
    .map((a) => (/npm-cli\.js$/.test(a) ? "<npm>" : a))
    .join(" ")
    .replace(/^node <npm>/, "npm")
    .replace(ROOT + path.sep, "");
}

/** True when @praxis/shared resolves outside this checkout (fix 4 above). */
function sharedResolvesElsewhere() {
  try {
    const found = fs.realpathSync.native(require.resolve("@praxis/shared", { paths: [path.join(ROOT, "src")] }));
    const own = fs.realpathSync.native(path.join(ROOT, "packages", "shared"));
    return !found.toLowerCase().startsWith(own.toLowerCase() + path.sep);
  } catch {
    return false;
  }
}

module.exports = { ROOT, IS_WORKTREE, npm, node, jest, bin, installProblems, sharedResolvesElsewhere, forChecks, show };
