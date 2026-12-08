"use strict";

/**
 * The boot check that the server and worker load THIS checkout's
 * @praxis/shared (src/shared/boot/shared-package-check.js).
 *
 * Built on real directories, because the property that matters is how a
 * symlink resolves: the Docker images' node_modules/@praxis/shared is a link to
 * packages/shared, and that must pass; a worktree that fell through to its
 * parent's copy must not. A junction stands in for the link on Windows, where a
 * plain directory symlink needs elevation, and is an ordinary symlink on Linux.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");
const { inspect, checkSharedPackage, CODE } = require("../../src/shared/boot/shared-package-check");

let tmp;
beforeEach(() => {
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "shared-check-")));
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

/** A checkout: packages/shared exporting `keys`, and (optionally) a node_modules entry. */
function checkout(dir, keys) {
  const root = path.join(tmp, dir);
  const pkg = path.join(root, "packages", "shared");
  fs.mkdirSync(pkg, { recursive: true });
  fs.writeFileSync(path.join(pkg, "index.js"), keys.map((k) => `exports.${k} = 1;`).join("\n"));
  fs.mkdirSync(path.join(root, "node_modules", "@praxis"), { recursive: true });
  return root;
}
const linkShared = (root, target) =>
  fs.symlinkSync(target, path.join(root, "node_modules", "@praxis", "shared"), "junction");
const resolveIn = (root) => () => require.resolve("@praxis/shared", { paths: [path.join(root, "src")] });

describe("which @praxis/shared counts as this checkout's", () => {
  it("passes the real checkout this suite runs in", () => {
    expect(inspect().ok).toBe(true);
  });

  it("passes a LINKED install, as the Docker images have (node_modules/@praxis/shared -> packages/shared)", () => {
    const root = checkout("app", ["access", "moduleNames"]);
    linkShared(root, path.join(root, "packages", "shared"));
    const r = inspect({ root, resolve: resolveIn(root) });
    expect(r).toMatchObject({ ok: true, found: path.join(root, "packages", "shared", "index.js") });
  });

  it("passes a COPIED install inside the checkout that exports everything its own package does", () => {
    const root = checkout("app", ["access", "moduleNames"]);
    const copy = path.join(root, "node_modules", "@praxis", "shared");
    fs.mkdirSync(copy);
    fs.writeFileSync(path.join(copy, "index.js"), "exports.access = 1; exports.moduleNames = 1;");
    expect(inspect({ root, resolve: () => path.join(copy, "index.js") }).ok).toBe(true);
  });

  it("FAILS a stale copy inside the checkout, naming the export it lacks", () => {
    const root = checkout("app", ["access", "moduleNames"]);
    const copy = path.join(root, "node_modules", "@praxis", "shared");
    fs.mkdirSync(copy);
    fs.writeFileSync(path.join(copy, "index.js"), "exports.access = 1;");
    const r = inspect({ root, resolve: () => path.join(copy, "index.js") });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/missing moduleNames/);
  });

  it("FAILS a worktree that fell through to its parent checkout's package (08/12/2026)", () => {
    // The parent is main: it has `access` but not `moduleNames`. The worktree
    // sits under it, as `.claude/worktrees/<name>` does, with no link of its own.
    const parent = checkout("main", ["access"]);
    linkShared(parent, path.join(parent, "packages", "shared"));
    const worktree = path.join(parent, ".claude", "worktrees", "wt");
    fs.mkdirSync(path.join(worktree, "packages", "shared"), { recursive: true });
    fs.writeFileSync(path.join(worktree, "packages", "shared", "index.js"), "exports.access = 1; exports.moduleNames = 1;");
    fs.mkdirSync(path.join(worktree, "src"));
    const r = inspect({ root: worktree, resolve: resolveIn(worktree) });
    expect(r.ok).toBe(false);
    expect(r.found).toBe(path.join(parent, "packages", "shared", "index.js"));
    expect(r.reason).toMatch(/outside this checkout/);
  });

  it("FAILS when it is not installed at all", () => {
    const root = checkout("app", ["access"]);
    const r = inspect({ root, resolve: () => { throw new Error("Cannot find module"); } });
    expect(r).toMatchObject({ ok: false, found: null, reason: "it is not installed" });
  });
});

describe("what a mismatch does", () => {
  const stale = () => {
    const parent = checkout("main", ["access"]);
    return { root: path.join(parent, "wt"), resolve: () => path.join(parent, "packages", "shared", "index.js") };
  };

  it("outside production, refuses to start, naming the path it found", () => {
    const logger = { error: jest.fn() };
    const report = jest.fn();
    const at = stale();
    fs.mkdirSync(at.root);
    let thrown;
    try {
      checkSharedPackage({ nodeEnv: "development", logger, report, ...at });
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeDefined();
    expect(thrown.code).toBe(CODE);
    expect(thrown.message).toContain(path.join(tmp, "main", "packages", "shared", "index.js"));
    expect(thrown.message).toMatch(/npm ci/);
    expect(report).not.toHaveBeenCalled();
  });

  it("in production, NEVER refuses: logs at error and records a fault, then lets the process start", () => {
    const logger = { error: jest.fn() };
    const report = jest.fn();
    const at = stale();
    fs.mkdirSync(at.root);
    const r = checkSharedPackage({ nodeEnv: "production", logger, report, origin: "worker", ...at });
    expect(r.ok).toBe(false);
    expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({ code: CODE }), expect.stringContaining("resolves to"));
    expect(report).toHaveBeenCalledWith(expect.any(Error), expect.objectContaining({ origin: "worker", severity: "error" }));
  });

  it("in production, a check that BREAKS (a module fails to load) still lets the process start", () => {
    const logger = { error: jest.fn() };
    const report = jest.fn();
    const root = checkout("app", ["access", "moduleNames"]);
    const copy = path.join(root, "node_modules", "@praxis", "shared", "index.js");
    const load = () => {
      throw new SyntaxError("Unexpected token in a copied package");
    };
    let r;
    expect(() => {
      r = checkSharedPackage({ nodeEnv: "production", logger, report, root, resolve: () => copy, load });
    }).not.toThrow();
    expect(r).toMatchObject({ ok: false, reason: "the check itself failed" });
    expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({ code: CODE, err: expect.any(SyntaxError) }), expect.any(String));
    // Outside production the same breakage stops the boot, as a mismatch does.
    expect(() => checkSharedPackage({ nodeEnv: "development", logger, report, root, resolve: () => copy, load })).toThrow(SyntaxError);
  });

  it("in production, a report that THROWS is logged, and the process still starts", () => {
    const logger = { error: jest.fn() };
    const report = jest.fn(() => {
      throw new Error("error-reporter failed to load");
    });
    const at = stale();
    fs.mkdirSync(at.root);
    let r;
    expect(() => {
      r = checkSharedPackage({ nodeEnv: "production", logger, report, ...at });
    }).not.toThrow();
    expect(r.ok).toBe(false);
    expect(report).toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledTimes(2);
    expect(logger.error).toHaveBeenLastCalledWith(expect.objectContaining({ code: CODE, err: expect.any(Error) }), expect.stringContaining("could not be recorded"));
  });

  it("does nothing at all when the package is this checkout's", () => {
    const logger = { error: jest.fn() };
    const report = jest.fn();
    expect(checkSharedPackage({ nodeEnv: "development", logger, report }).ok).toBe(true);
    expect(checkSharedPackage({ nodeEnv: "production", logger, report }).ok).toBe(true);
    expect(logger.error).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();
  });
});
