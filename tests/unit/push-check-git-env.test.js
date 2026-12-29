/**
 * The push check read nothing in a worktree and said "ok" (28 Dec 2026).
 *
 * A push from a worktree gives the hook a GIT_DIR, and git then takes the
 * folder a command runs in for the top of the repository. The prose check asks
 * from inside client/, so it was given 0 files, found nothing wrong in them and
 * passed; the same commit then failed on GitHub.
 */
"use strict";

const { execFileSync, spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { runGates } = require("../../scripts/ci-local");
const { forChecks } = require("../../scripts/ci/local-env");

const ROOT = path.join(__dirname, "../..");
// This suite runs inside the hook too: never let git's own word on where it is reach the throwaway repository.
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));
const git = (cwd, ...args) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, env: clean, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/** What git exports to a hook when the push starts in the worktree `dir`. */
const inHook = (dir) => ({ GIT_DIR: git(dir, "rev-parse", "--absolute-git-dir"), GIT_PREFIX: "" });

describe("a check started by the push hook", () => {
  let dir;
  let wt;
  const saved = {};

  beforeEach(() => {
    dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "push-check-")));
    const main = path.join(dir, "main");
    wt = path.join(dir, "wt");
    fs.mkdirSync(path.join(main, "app", "src"), { recursive: true });
    git(main, "init", "-q", "-b", "main");
    fs.writeFileSync(path.join(main, "app", "src", "page.tsx"), "x\n");
    git(main, "add", ".");
    git(main, "commit", "-q", "-m", "one page");
    git(main, "worktree", "add", "-q", wt, "-b", "work");
    for (const [k, v] of Object.entries(inHook(wt))) {
      saved[k] = process.env[k];
      process.env[k] = v;
    }
    jest.spyOn(process.stderr, "write").mockImplementation(() => true);
    jest.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("sees the files of the app it runs in, pushed from a worktree", () => {
    const { results } = runGates([{ name: "list", cmd: ["git", "ls-files", "src/*.tsx"], cwd: path.join(wt, "app") }]);
    expect(results[0]).toMatchObject({ ok: true, out: "src/page.tsx\n" });
  });
});

it("a check keeps git's other settings: only where the repository is, is dropped", () => {
  const kept = { GIT_SSL_CAINFO: "/ca.crt", GIT_CONFIG_COUNT: "1", GIT_TERMINAL_PROMPT: "0", PATH: "/bin" };
  expect(forChecks({ ...kept, GIT_DIR: "/x/.git", GIT_WORK_TREE: "/x", GIT_INDEX_FILE: "/x/.git/index", GIT_PREFIX: "" })).toEqual(kept);
});

it("the prose check fails when it is given no file to read, instead of finding nothing wrong", () => {
  const r = spawnSync(process.execPath, ["scripts/check-prose.mjs"], { cwd: path.join(ROOT, "client"), env: { ...clean, ...inHook(ROOT) }, encoding: "utf8" });
  expect(r.stdout).not.toMatch(/clean/);
  expect(r.stderr).toMatch(/git named no file to read under client\//);
  expect(r.status).toBe(1);
});
