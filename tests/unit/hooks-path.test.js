/**
 * scripts/ci/hooks-path.js: git must reach THIS checkout's .githooks/pre-push.
 * A per-worktree core.hooksPath pointing at the main checkout's .githooks let
 * two failing pushes through without a word (#892). Each case below builds a
 * throwaway repository with a worktree, the shape it happened in.
 */
"use strict";

const { execFileSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { ensure, inspect } = require("../../scripts/ci/hooks-path");

// The suite also runs INSIDE the pre-push hook, where git exports GIT_DIR and
// friends pointing at the real repository. Left in, they win over `cwd`, and
// `git init` here once rewrote the real repository's core.bare to true.
// Every git call drops them, and beforeEach checks it is in its own repository.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));
const git = (cwd, ...args) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
    cwd,
    env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
const get = (cwd, ...scope) => {
  try {
    return git(cwd, "config", ...scope, "--get", "core.hooksPath");
  } catch {
    // Unset: git config --get exits 1.
    return "";
  }
};

let dir;
let main;
let wt;
const savedActions = process.env.GITHUB_ACTIONS;

function hook(root) {
  fs.mkdirSync(path.join(root, ".githooks"), { recursive: true });
  fs.writeFileSync(path.join(root, ".githooks", "pre-push"), "#!/bin/sh\nexit 0\n");
}

beforeEach(() => {
  delete process.env.GITHUB_ACTIONS; // the module stands aside in Actions; these cases are about a PC
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "hooks-path-")));
  main = path.join(dir, "main");
  wt = path.join(dir, "wt");
  fs.mkdirSync(main);
  git(main, "init", "-q", "-b", "main");
  const own = fs.realpathSync.native(path.resolve(main, git(main, "rev-parse", "--git-dir")));
  if (!own.startsWith(dir)) throw new Error(`refusing to go on: git is using ${own}, not a repository under ${dir}`);
  fs.writeFileSync(path.join(main, "a.txt"), "a\n");
  git(main, "add", ".");
  git(main, "commit", "-q", "-m", "old: before the hook");
  git(main, "branch", "work");
  git(main, "worktree", "add", "-q", wt, "work");
  git(main, "config", "extensions.worktreeConfig", "true");
  hook(wt); // the worktree's branch has the hook; the main checkout is older and has none
});

afterEach(() => {
  if (savedActions === undefined) delete process.env.GITHUB_ACTIONS;
  else process.env.GITHUB_ACTIONS = savedActions;
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("hooks-path", () => {
  it("turns the hook on when core.hooksPath is unset", () => {
    expect(ensure(wt)).toMatch(/pre-push checks are on/);
    expect(get(wt)).toBe(".githooks");
    expect(ensure(wt)).toBe("");
  });

  it("corrects a per-worktree absolute path to a main checkout with no pre-push, loudly, at the worktree's scope", () => {
    git(main, "config", "core.hooksPath", ".githooks");
    git(wt, "config", "--worktree", "core.hooksPath", path.join(main, ".githooks"));
    expect(inspect(wt).hasPrePush).toBe(false);
    const said = ensure(wt);
    expect(said).toMatch(/!!.*no pre-push, so git skips the push check without a word/);
    expect(get(wt, "--worktree")).toBe(".githooks");
    expect(inspect(wt).hasPrePush).toBe(true);
    expect(ensure(wt)).toBe("");
  });

  it("corrects a path to another checkout's .githooks even when that one has a pre-push", () => {
    hook(main);
    git(main, "config", "core.hooksPath", ".githooks");
    git(wt, "config", "--worktree", "core.hooksPath", path.join(main, ".githooks"));
    expect(ensure(wt)).toMatch(/another checkout's hooks/);
    expect(get(wt, "--worktree")).toBe(".githooks");
  });

  it("only reports when asked not to fix", () => {
    git(wt, "config", "--worktree", "core.hooksPath", path.join(main, ".githooks"));
    expect(ensure(wt, { fix: false })).toMatch(/Fix: git config --worktree core.hooksPath \.githooks/);
    expect(get(wt, "--worktree")).toBe(path.join(main, ".githooks"));
  });

  it("leaves a hooks folder somebody chose on purpose, and says the check is off", () => {
    const own = path.join(dir, "my-hooks");
    fs.mkdirSync(own);
    fs.writeFileSync(path.join(own, "pre-push"), "#!/bin/sh\nexit 0\n");
    git(main, "config", "core.hooksPath", own);
    expect(ensure(wt)).toMatch(/a hooks folder of your own/);
    expect(get(wt)).toBe(own);
  });

  it("does nothing on a branch older than the hook", () => {
    fs.rmSync(path.join(wt, ".githooks"), { recursive: true });
    expect(ensure(wt)).toBe("");
    expect(get(wt)).toBe("");
  });
});
