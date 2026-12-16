/**
 * Is git pointed at THIS checkout's .githooks/, and can it find a pre-push there?
 *
 * The right setting is the RELATIVE `core.hooksPath .githooks`. Git resolves it
 * against the root of the working tree a hook runs in, so every worktree uses
 * its own branch's hook.
 *
 * WHY THIS FILE EXISTS (16 Dec 2026). A worktree created on this PC after the
 * shared config gained `core.hooksPath .githooks` got an extra, per-worktree
 * `core.hooksPath` holding the ABSOLUTE path of the main checkout's .githooks
 * (written into .git/worktrees/<name>/config.worktree in the same second the
 * worktree was made, so by whatever creates the worktree, not by this repo).
 * That setting wins over the shared one. The main checkout was on a commit
 * older than the hook, so its .githooks/ had no pre-push, and git skips a
 * missing hook WITHOUT A WORD. Two real CI failures went out that way (#892).
 *
 * So, wherever this runs (npm install, `npm run ci`, link-worktree.js, the
 * push check run by hand), a setting that sends git to a folder with no
 * pre-push, or to another checkout's .githooks, is corrected to `.githooks`
 * at the scope it came from, and says so loudly. A hooks folder somebody
 * chose on purpose (it has its own pre-push and is not a .githooks of this
 * repository) is left alone, with a loud warning.
 */
"use strict";

const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const HOOKS = ".githooks";

// Inside a hook git exports GIT_DIR, GIT_INDEX_FILE and friends, which would
// override `cwd`. Drop them so the folder asked about is the one inspected.
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));

function git(cwd, args) {
  return execFileSync("git", args, { cwd, env: cleanEnv(), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

function tryGit(cwd, args) {
  try {
    return git(cwd, args);
  } catch {
    // An unset key makes `git config --get` exit 1: that is an answer, not an error.
    return "";
  }
}

function same(a, b) {
  const norm = (p) => {
    let r = path.resolve(p);
    try {
      r = fs.realpathSync.native(r);
    } catch {
      // A folder that does not exist compares by its resolved path.
    }
    return process.platform === "win32" ? r.toLowerCase() : r;
  };
  return norm(a) === norm(b);
}

/**
 * What git will use for hooks here. Null outside a git checkout.
 * { top, value, scope, resolved, mine, hasPrePush, branchHasHook }
 */
function inspect(cwd) {
  if (tryGit(cwd, ["rev-parse", "--is-inside-work-tree"]) !== "true") return null;
  const top = git(cwd, ["rev-parse", "--show-toplevel"]);
  const line = tryGit(top, ["config", "--show-scope", "--get", "core.hooksPath"]);
  const tab = line.indexOf("\t");
  const scope = tab >= 0 ? line.slice(0, tab) : "";
  const value = tab >= 0 ? line.slice(tab + 1) : "";
  const mine = path.join(top, HOOKS);
  const resolved = value ? (path.isAbsolute(value) ? value : path.resolve(top, value)) : path.join(git(top, ["rev-parse", "--git-common-dir"]), "hooks");
  return {
    top,
    value,
    scope,
    resolved,
    mine,
    hasPrePush: fs.existsSync(path.join(resolved, "pre-push")),
    branchHasHook: fs.existsSync(path.join(mine, "pre-push")),
  };
}

const banner = (lines) => {
  const rule = "!".repeat(78);
  return `\n${rule}\n${lines.map((l) => `!! ${l}`).join("\n")}\n${rule}\n`;
};

/**
 * Point git at this checkout's .githooks/ when it is pointed somewhere that
 * cannot work. Returns a message to print, or "" when all is well.
 * `fix: false` only reports.
 */
function ensure(cwd, { fix = true } = {}) {
  if (process.env.GITHUB_ACTIONS) return "";
  const s = inspect(cwd);
  if (!s || !s.branchHasHook) return ""; // not a checkout, or a branch older than the hook
  if (s.value && same(s.resolved, s.mine)) return "";

  const ours = !s.value || !s.hasPrePush || path.basename(s.resolved).toLowerCase() === HOOKS;
  if (!ours) {
    return banner([
      `git hooks: core.hooksPath (${s.scope}) is "${s.value}", a hooks folder of your own,`,
      `so this repository's pre-push check does not run when you push.`,
      `To use it: git config core.hooksPath ${HOOKS}`,
    ]);
  }
  const why = !s.value
    ? "core.hooksPath was not set"
    : `core.hooksPath (${s.scope}) ${fix ? "was" : "is"} "${s.value}"` +
      (s.hasPrePush ? ", another checkout's hooks" : ", a folder with no pre-push, so git skips the push check without a word");
  if (!fix) {
    return banner([`git hooks: ${why}.`, `Fix: git config ${s.scope === "worktree" ? "--worktree" : "--local"} core.hooksPath ${HOOKS}`]);
  }
  git(s.top, ["config", s.scope === "worktree" ? "--worktree" : "--local", "core.hooksPath", HOOKS]);
  if (!s.value) return `git hooks: pre-push checks are on (${HOOKS}/). Emergencies only: git push --no-verify`;
  return banner([`git hooks: ${why}.`, `Corrected to "${HOOKS}" (${s.scope === "worktree" ? "this worktree" : "this repository"}): the push check runs again.`]);
}

module.exports = { inspect, ensure };
