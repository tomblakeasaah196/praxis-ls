#!/usr/bin/env node
/**
 * The pre-push hook: the checks a push needs, run on this PC before it reaches
 * GitHub. Installed by `npm install` (scripts/ci/install-hooks.js points git at
 * .githooks/), so nobody has to remember it.
 *
 * ── WHY ────────────────────────────────────────────────────────────────────
 *
 * On 15 and 16 Dec 2026, 8 of 41 CI runs failed and 5 of those failures were
 * gates that need nothing but the files: `check-jest-mock-hoisting.js` three
 * times (one of them on main, after the merge), `check-guide.js` twice. Each
 * cost a full CI run of about 50 job-minutes to report a check that takes
 * under a second here.
 *
 * ── WHAT IT RUNS ───────────────────────────────────────────────────────────
 *
 * Only the gates for the areas the branch changed against origin/main, from the
 * SAME mapping CI uses (scripts/ci/areas.js) and the SAME gate list as
 * `npm run ci` (scripts/ci-local.js), with the slow ones in a fast form: jest
 * and vitest on the related tests, `tsc` instead of a full build. Typically one
 * to three minutes. The image build, the databases and the full test suites
 * stay with CI.
 *
 * ── THE ESCAPE HATCH ───────────────────────────────────────────────────────
 *
 *   git push --no-verify
 *
 * For emergencies only (a production fix while a gate is itself broken). CI
 * still runs every check on the pull request, so it skips the wait, not the
 * gate.
 */
"use strict";

const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const env = require("./local-env");
const { areasFor } = require("./areas");
const { GATES, runGates } = require("../ci-local");

const ROOT = env.ROOT;
const ZERO = /^0+$/;

const git = (...args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
const tryGit = (...args) => {
  try {
    return git(...args);
  } catch {
    return null;
  }
};

/** The refs being pushed, from git's stdin; or HEAD when run by hand. */
function pushedShas() {
  let input = "";
  if (!process.stdin.isTTY) {
    try {
      input = fs.readFileSync(0, "utf8");
    } catch {
      input = "";
    }
  }
  const lines = input.split(/\r?\n/).filter(Boolean);
  if (!lines.length) return [{ ref: "HEAD", sha: git("rev-parse", "HEAD") }];
  return lines
    .map((l) => l.split(" "))
    .filter(([localRef, localSha]) => localSha && !ZERO.test(localSha) && !localRef.startsWith("refs/tags/"))
    .map(([ref, sha]) => ({ ref, sha }));
}

/** Files the pushed commits change against main. */
function changedFiles(sha) {
  const base = tryGit("rev-parse", "--verify", "--quiet", "origin/main") ? "origin/main" : null;
  if (!base) return null;
  const mergeBase = tryGit("merge-base", base, sha);
  if (!mergeBase) return null;
  return git("diff", "--name-only", "--no-renames", mergeBase, sha).split(/\r?\n/).filter(Boolean);
}

const touches = (gate, areas) =>
  areas.has("everything") || gate.areas === "any" || gate.areas.some((a) => areas.has(a));

/** The gate as the hook runs it: its fast form, or null when there is nothing to run. */
function forHook(gate, ctx) {
  if (gate.hook === false) return null;
  if (typeof gate.hook === "function") {
    const cmd = gate.hook(ctx);
    return cmd ? { ...gate, cmd } : null;
  }
  return gate;
}

/** The app folders whose node_modules a list of gates needs. */
function appsNeeded(gates) {
  const apps = new Set([""]);
  for (const g of gates) {
    const joined = g.cmd.join(" ");
    for (const app of ["client", "platform-console", "public-web"]) {
      if (joined.includes(`--prefix ${app}`) || joined.includes(`${path.sep}${app}${path.sep}node_modules`)) apps.add(app);
    }
  }
  return [...apps];
}

function main() {
  const started = Date.now();
  const head = git("rev-parse", "HEAD");
  const files = new Set();
  for (const { ref, sha } of pushedShas()) {
    if (sha !== head) {
      // The gates read the files on disk, which are HEAD's. A push of some
      // other branch cannot be checked from here; CI checks it.
      console.warn(`pre-push: ${ref} is not the checked-out commit, so it is not checked here (CI will).`);
      continue;
    }
    const changed = changedFiles(sha);
    if (!changed) {
      console.warn("pre-push: no origin/main to compare with, so nothing is checked here. `git fetch origin main` fixes that.");
      return 0;
    }
    for (const f of changed) files.add(f);
  }
  if (!files.size) return 0;

  const list = [...files];
  const areas = areasFor(list);
  const ctx = { files: list, areas };
  const gates = GATES.filter((g) => touches(g, areas))
    .map((g) => forHook(g, ctx))
    .filter(Boolean);

  const problems = env.installProblems(appsNeeded(gates));
  if (gates.some((g) => g.name === "Test (jest)") && env.sharedResolvesElsewhere()) {
    problems.push({
      app: "",
      problem: "@praxis/shared is the main checkout's, not this worktree's: run node scripts/ci/link-worktree.js",
    });
  }
  if (problems.length) {
    console.warn(
      "\npre-push: cannot check this push, because the installed packages do not match package.json:\n" +
        problems.map((p) => `  ${p.app || "(repo root)"}: ${p.problem}\n`).join("") +
        "Install them (npm install, with --prefix <folder> for an app). In a worktree whose\n" +
        "node_modules is a link to the main checkout, install in the main checkout.\n" +
        "Then push again. In an emergency only: git push --no-verify\n",
    );
    return 1;
  }

  const dirty = tryGit("status", "--porcelain", "--untracked-files=no");
  console.warn(
    `\npre-push: ${list.length} file(s) changed against origin/main; areas: ${[...areas].sort().join(", ")}.` +
      `\nRunning ${gates.length} check(s). The rest (images, databases, full test suites) stay with CI.` +
      (dirty ? "\nNote: there are uncommitted changes; the checks read the files as they are on disk." : "") +
      "\n",
  );

  const { results, failed } = runGates(gates);
  const wall = ((Date.now() - started) / 1000).toFixed(0);
  if (failed.length) {
    console.warn(
      `\npre-push: ${failed.length} of ${results.length} check(s) failed in ${wall}s, so the push was stopped.` +
        "\nFix them and push again; CI would have failed the same way." +
        "\nIn an emergency only: git push --no-verify (CI still checks the PR).\n",
    );
    return 1;
  }
  console.warn(`\npre-push: all ${results.length} check(s) passed in ${wall}s.\n`);
  return 0;
}

process.exitCode = main();
