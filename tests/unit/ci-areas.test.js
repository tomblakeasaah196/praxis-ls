/**
 * scripts/ci/areas.js decides which CI jobs a change runs and which gates the
 * pre-push hook runs. Skipping a check is only safe where this file says so;
 * these tests pin the rules that keep it safe (doc in the file's header).
 */
"use strict";

const fs = require("fs");
const path = require("path");
const { areasOf, areasFor, plan, planEverything, docsTests, testsReadingSources, appTestsReadingSources, JOBS } = require("../../scripts/ci/areas");

const ROOT = path.resolve(__dirname, "../..");
const planFor = (...files) => plan(areasFor(files));

describe("what a change runs", () => {
  it("runs everything for a file nobody mapped", () => {
    expect(areasOf("some-new-folder/thing.xyz")).toEqual(["everything"]);
    const p = planFor("some-new-folder/thing.xyz");
    expect(Object.values(p.jobs).every(Boolean)).toBe(true);
    expect(p.jest).toBe("full");
  });

  it("runs everything for a workflow, the root dependencies, or the mapping itself", () => {
    for (const f of [".github/workflows/ci.yaml", "package.json", "package-lock.json", "scripts/ci/areas.js"]) {
      expect(planFor(f).all).toBe(true);
    }
  });

  it("runs only build-test (the tests that read documents) and security for prose", () => {
    const p = planFor("README.md", "doc/SOME_PLAN.md", "CLAUDE.md");
    expect(p.jest).toBe("docs");
    expect(Object.entries(p.jobs).filter(([, run]) => run).map(([job]) => job).sort()).toEqual(["build-test", "security"]);
    expect(p.frontendSkip).toEqual(["client", "platform-console", "public-web"]);
  });

  it("runs the client's checks, its tests and the image for a client change, and skips the databases", () => {
    const p = planFor("client/src/features/settings/currencies.tsx");
    expect(p.jobs["client-test"]).toBe(true);
    expect(p.jobs["frontend (client)"]).toBe(true);
    expect(p.jobs["docker-build"]).toBe(true);
    expect(p.jobs.migrations).toBe(false);
    expect(p.jobs["standby-replication"]).toBe(false);
    expect(p.frontendRun).toEqual(["client"]);
    // Backend tests read client files, so jest runs in full.
    expect(p.jest).toBe("full");
  });

  it("looks for holes in the company wall on every backend change", () => {
    for (const f of ["src/modules/hr/employee/employee.repo.js", "migrations/tenant/0999_x.sql", "packages/shared/src/index.ts", "scripts/wall/check.js", "src/config/index.js"]) {
      expect(planFor(f).jobs["company-wall"]).toBe(true);
    }
    expect(planFor("client/src/App.tsx").jobs["company-wall"]).toBe(false);
  });

  it("runs the live-copy job for a migration, and every frontend for a shared lint rule", () => {
    expect(planFor("migrations/tenant/0999_x.sql").jobs["standby-replication"]).toBe(true);
    expect(planFor("client/eslint-local-rules/no-native-dialogs.cjs").frontendRun).toEqual([
      "client",
      "platform-console",
      "public-web",
    ]);
  });

  it("runs the integration suites but not the image for a backend test alone", () => {
    const p = planFor("tests/unit/some.test.js");
    expect(p.jobs.migrations).toBe(true);
    expect(p.jobs["docker-build"]).toBe(false);
    expect(p.jobs["client-test"]).toBe(false);
  });

  it("main, a manual run and any error run every job", () => {
    const p = planEverything();
    expect(Object.values(p.jobs).every(Boolean)).toBe(true);
    expect(p.frontendSkip).toEqual([]);
  });

  it("names a decision for every job the main ruleset requires", () => {
    // client-test is three checks (1/3, 2/3, 3/3), all decided together.
    expect(Object.keys(JOBS).sort()).toEqual(
      [
        "build-test",
        "client-test",
        "company-wall",
        "docker-build",
        "frontend (client)",
        "frontend (platform-console)",
        "frontend (public-web)",
        "migrations",
        "security",
        "standby-replication",
      ].sort(),
    );
  });

  it("finds the backend tests that read documents, and they exist", () => {
    const tests = docsTests(ROOT);
    expect(tests.length).toBeGreaterThan(0);
    for (const t of tests) expect(fs.existsSync(path.join(ROOT, t))).toBe(true);
  });
});

describe("the tests that read files as text, which no import graph finds", () => {
  it("a backend change runs those that scan the source, and those that name the changed file", () => {
    const tests = testsReadingSources(ROOT, ["scripts/ci/areas.js"]);
    // Scans every module, names no file of its own.
    expect(tests).toContain("tests/unit/dossier-draft-isolation.test.js");
    for (const t of tests) expect(fs.existsSync(path.join(ROOT, t))).toBe(true);
    // Reads package.json and the hook, and is about neither: a file it does not name leaves it out.
    const named = testsReadingSources(ROOT, ["scripts/ci/pre-push.js"]);
    expect(named).toContain("tests/unit/ci-areas.test.js");
  });

  it("a change outside the backend adds none", () => {
    expect(testsReadingSources(ROOT, ["client/src/App.tsx", "doc/HELP_CENTER.md"])).toEqual([]);
  });

  it("an app's own are found, relative to the app", () => {
    for (const app of ["client", "public-web"]) {
      const tests = appTestsReadingSources(ROOT, app);
      expect(tests.length).toBeGreaterThan(0);
      for (const t of tests) expect(fs.existsSync(path.join(ROOT, app, t))).toBe(true);
    }
  });
});

describe("the pre-push hook", () => {
  it("runs the lints before the long tests", () => {
    const src = fs.readFileSync(path.join(ROOT, "scripts/ci/pre-push.js"), "utf8");
    expect(src).toMatch(/g\.name\.startsWith\("Lint"\)/);
    const { GATES } = require("../../scripts/ci-local");
    expect(GATES.filter((g) => g.name.startsWith("Lint")).length).toBe(4);
  });

  it("is a POSIX shell script that git can run on Linux and Windows alike", () => {
    const hook = fs.readFileSync(path.join(ROOT, ".githooks/pre-push"), "utf8");
    expect(hook.startsWith("#!/bin/sh\n")).toBe(true);
    expect(hook).not.toMatch(/\r/);
    expect(hook).toMatch(/scripts\/ci\/pre-push\.js/);
  });

  it("is installed by npm itself, guarded so a Docker build or a missing file cannot fail an install", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
    expect(pkg.scripts.prepare).toMatch(/existsSync\('scripts\/ci\/install-hooks\.js'\)/);
  });
});
