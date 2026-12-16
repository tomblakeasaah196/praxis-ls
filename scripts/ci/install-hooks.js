/**
 * Points git at the repository's own hooks (.githooks/), so the pre-push check
 * is on for everyone who ran `npm install`. Run by the root `prepare` script.
 *
 * It never fails an install: in GitHub Actions, in a Docker build (no .git,
 * and only package.json copied in) or outside a git checkout it does nothing.
 *
 * It does NOT stand aside for a bare `CI` variable. A claude.ai/code cloud
 * session is a container that may set one, and those sessions push too: the
 * check has to be there as well. Nothing per machine is needed: the cloud
 * environment's setup script runs `npm ci`, and that runs this.
 *
 * A hooks folder somebody else configured (core.hooksPath set to anything
 * but .githooks) is left alone, with one line saying so.
 *
 * The setting is a RELATIVE path, which git resolves against the root of the
 * working tree a hook runs in. So every worktree uses its own branch's
 * .githooks/, and a branch older than the hook simply has none.
 */
"use strict";

const { execFileSync } = require("child_process");
const path = require("path");

function install() {
  if (process.env.GITHUB_ACTIONS) return;
  const root = path.resolve(__dirname, "../..");
  const inside = execFileSync("git", ["rev-parse", "--is-inside-work-tree"], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
  if (inside !== "true") return;
  const current = (() => {
    try {
      return execFileSync("git", ["config", "--get", "core.hooksPath"], { cwd: root, encoding: "utf8" }).trim();
    } catch {
      return "";
    }
  })();
  if (current === ".githooks") return;
  if (current) {
    console.warn(`git hooks: core.hooksPath is already "${current}", so the pre-push check was not turned on. To use it: git config core.hooksPath .githooks`);
    return;
  }
  execFileSync("git", ["config", "core.hooksPath", ".githooks"], { cwd: root });
  console.warn("git hooks: pre-push checks are on (.githooks/). Emergencies only: git push --no-verify");
}

try {
  install();
} catch {
  // No git, or not a checkout: nothing to install.
}
