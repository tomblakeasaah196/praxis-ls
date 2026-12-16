#!/usr/bin/env node
/**
 * Give a git worktree the main checkout's installed packages without
 * installing them again, the RIGHT way round for @praxis/shared.
 *
 *   node scripts/ci/link-worktree.js
 *
 * Sessions on this PC each work in a worktree under .claude/worktrees/, and a
 * fresh worktree has no node_modules. Linking the whole root node_modules to
 * the main checkout's (one junction) is quick, but it brings the main
 * checkout's `@praxis/shared` link with it, which points at the MAIN
 * checkout's packages/shared. The boot check (src/shared/boot/
 * shared-package-check.js) refuses that, rightly, so six jest suites and the
 * server itself fail in such a worktree, for a reason that is not the change.
 *
 * This makes the worktree's root node_modules a real folder holding one link
 * per package of the main checkout's, except `@praxis/shared`, which links to
 * this worktree's own packages/shared. The three apps' node_modules are linked
 * whole (they have no workspace package). Nothing is copied, and nothing in the
 * main checkout changes: an old whole-folder link is removed as a link (never
 * followed), and the folders it pointed at are untouched.
 */
"use strict";

const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "../..");

function mainCheckout() {
  const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
    cwd: ROOT,
    encoding: "utf8",
  }).trim();
  return path.dirname(common);
}

const isLink = (p) => {
  try {
    return fs.lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
};
const exists = (p) => fs.existsSync(p);
const link = (target, at) => fs.symlinkSync(target, at, "junction");

/** Remove a link to a folder, never what it points at. */
function unlink(p) {
  if (!isLink(p)) throw new Error(`${p} is not a link; refusing to remove it`);
  fs.rmdirSync(p); // on a junction this removes the link only
}

function linkRoot(mainRoot) {
  const from = path.join(mainRoot, "node_modules");
  const to = path.join(ROOT, "node_modules");
  if (!exists(from)) throw new Error(`the main checkout has no node_modules (${from}); run npm ci there first`);
  if (isLink(to)) unlink(to);
  if (!exists(to)) fs.mkdirSync(to);
  let made = 0;
  for (const name of fs.readdirSync(from)) {
    const src = path.join(from, name);
    const dst = path.join(to, name);
    if (name.startsWith("@")) {
      if (isLink(dst)) unlink(dst);
      if (!exists(dst)) fs.mkdirSync(dst);
      for (const sub of fs.readdirSync(src)) {
        const d = path.join(dst, sub);
        if (exists(d) || isLink(d)) continue;
        if (name === "@praxis" && sub === "shared") link(path.join(ROOT, "packages", "shared"), d);
        else link(path.join(src, sub), d);
        made++;
      }
    } else if (!exists(dst) && !isLink(dst)) {
      link(src, dst);
      made++;
    }
  }
  // A worktree whose own @praxis/shared link was made by an earlier run, or by
  // hand, to the main checkout's: point it at this worktree's.
  const shared = path.join(to, "@praxis", "shared");
  const own = fs.realpathSync.native(path.join(ROOT, "packages", "shared"));
  if (isLink(shared) && fs.realpathSync.native(shared) !== own) {
    unlink(shared);
    link(own, shared);
  }
  return made;
}

function linkApp(mainRoot, app) {
  const from = path.join(mainRoot, app, "node_modules");
  const to = path.join(ROOT, app, "node_modules");
  if (exists(to) || isLink(to) || !exists(from)) return false;
  link(from, to);
  return true;
}

function main() {
  const mainRoot = mainCheckout();
  if (path.resolve(mainRoot) === ROOT) {
    console.warn("This is the main checkout, not a worktree: run npm ci here instead.");
    return 1;
  }
  const made = linkRoot(mainRoot);
  const apps = ["client", "platform-console", "public-web"].filter((app) => linkApp(mainRoot, app));
  console.warn(
    `Linked ${made} package(s) from ${mainRoot}; @praxis/shared is this worktree's own.` +
      (apps.length ? ` Linked ${apps.join(", ")}.` : ""),
  );
  // A new worktree is where a wrong per-worktree core.hooksPath shows up first.
  const hooks = require("./hooks-path").ensure(ROOT);
  if (hooks) console.warn(hooks);
  return 0;
}

if (require.main === module) process.exitCode = main();
