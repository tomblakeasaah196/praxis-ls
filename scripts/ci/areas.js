#!/usr/bin/env node
/**
 * Which parts of the repository a change touches, and therefore which checks
 * it needs. THE ONE COPY of that mapping: GitHub (the `changes` job in
 * .github/workflows/ci.yaml) and this PC (the pre-push hook, scripts/ci/pre-push.js)
 * both read it, so the two can never disagree about what a change touches.
 *
 * ── WHY ────────────────────────────────────────────────────────────────────
 *
 * Until 16 Dec 2026 every push ran all eleven CI jobs, about 50 job-minutes,
 * whatever it changed: a README edit built three Docker images and ran 3,000
 * client tests. While the repository was private for a day that spent the
 * month's 2,000 free minutes in 16 hours and CI stopped.
 *
 * ── THE RULE THAT KEEPS IT SAFE ────────────────────────────────────────────
 *
 * A file this table does not know runs EVERYTHING. Skipping a check is only
 * ever a decision somebody wrote down here; forgetting to write one down costs
 * minutes, never a missed failure. The same holds for errors: if the list of
 * changed files cannot be read, everything runs.
 *
 *   node scripts/ci/areas.js --explain <file>...   what each file touches
 *   node scripts/ci/areas.js --base origin/main    areas of this branch
 *   node scripts/ci/areas.js --github              (CI only) write job flags
 */
"use strict";

/**
 * The areas. A file belongs to every area of the FIRST rule it matches, so the
 * specific rules come before the general ones. Paths are repo-relative with
 * forward slashes.
 *
 *   backend      the API, its scripts and gates: jest, lint, the image
 *   tests        backend tests only: jest and the integration suites, no image
 *   database     what the live copy replays: migrations, the migrator, the
 *                standby agent (the `standby-replication` job)
 *   docker       how the images are built
 *   client       the tenant app
 *   client-guide the two documents client gates read (check:docs, palette)
 *   console      platform-console
 *   public-web   public-web
 *   help         the Help Center chapters, pictures and video manifests
 *   prose        documentation nothing builds or tests (but see `docs` jest)
 *   everything   workflows, root dependencies, and any file not listed
 */
const RULES = [
  // ── run everything ──────────────────────────────────────────────────────
  [/^\.github\//, ["everything"]],
  // This file decides what CI skips, so a change to it is checked by everything.
  [/^scripts\/ci\/areas\.js$/, ["everything"]],
  [/^(package\.json|package-lock\.json|\.nvmrc|\.npmrc)$/, ["everything"]],

  // ── backend ─────────────────────────────────────────────────────────────
  // The standby job replays every migration through the real migrator and the
  // real agent (scripts/ci/standby-replication.js names what it requires).
  [/^migrations\//, ["backend", "database"]],
  [/^scripts\/db\//, ["backend", "database"]],
  [/^scripts\/ci\/standby-replication\.js$/, ["backend", "database"]],
  [/^src\/(config|services\/platform)\//, ["backend", "database"]],
  [/^ops-server\//, ["backend", "database"]],
  // The one-exit gate is the code-side copy of the ledger trigger in 15530
  // (BUILD_CONVENTIONS §1.1): a change to it re-runs the migrations job, whose
  // integration suite proves the trigger it mirrors.
  [/^scripts\/check-one-exit\.js$/, ["backend", "database"]],
  [/^tests\//, ["tests"]],
  // Shared Zod schemas: the API, the client and public-web all import them.
  [/^packages\/shared\//, ["backend", "client", "console", "public-web"]],
  [/^packages\/brand\//, ["backend", "client", "public-web"]],
  [/^(src|scripts|ops|postman|docker)\//, ["backend"]],
  [/^(Dockerfile|\.dockerignore|docker-compose[^/]*\.ya?ml)$/, ["docker"]],
  [/^(jest\.config\.js|eslint\.config\.js|\.env\.example|ecosystem\.config\.js|\.prettierrc[^/]*|\.prettierignore)$/, ["backend"]],
  // Generated from the code and checked against it by build-test's gates, and
  // read by backend tests: these are backend files that happen to live in doc/.
  [/^doc\/(api-contract\.json|response-contract-baseline\.json|silent-catch-baseline\.json|API_REFERENCE\.md|ERROR_CODES\.md)$/, ["backend"]],
  [/^doc\/workbook\//, ["backend"]],

  // ── frontends ───────────────────────────────────────────────────────────
  // ONE copy of the lint rules and the palette/contrast gates serves all three
  // apps (CLAUDE.md: "a second copy of a gate is a gate that drifts").
  [/^client\/(eslint-local-rules|scripts)\//, ["client", "console", "public-web"]],
  [/^client\//, ["client"]],
  [/^platform-console\//, ["console"]],
  [/^public-web\//, ["public-web"]],
  [/^doc\/(FRONTEND_GUIDE|FE_DESIGN_RULES)\.md$/, ["client-guide"]],

  // ── Help Center ─────────────────────────────────────────────────────────
  [/^doc\/manual\//, ["help"]],

  // ── prose ───────────────────────────────────────────────────────────────
  [/^doc\/.*\.(md|txt)$/, ["prose"]],
  [/^[^/]+\.md$/, ["prose"]],
  [/^(LICENSE|\.gitignore|\.gitattributes|\.editorconfig)$/, ["prose"]],
  // The hook itself: build-test's shell gate reads it, nothing else does.
  [/^\.githooks\//, ["prose"]],
];

/** The areas of one file. Unknown files run everything (the rule above). */
function areasOf(file) {
  const f = file.replace(/\\/g, "/").replace(/^\.\//, "");
  for (const [re, areas] of RULES) if (re.test(f)) return areas;
  return ["everything"];
}

/** The union of areas over a list of files. */
function areasFor(files) {
  const out = new Set();
  for (const f of files) for (const a of areasOf(f)) out.add(a);
  return out;
}

const FRONTEND_APPS = ["client", "platform-console", "public-web"];
const APP_AREA = { client: "client", "platform-console": "console", "public-web": "public-web" };

/**
 * What each CI job needs, from the areas. `null` means "always runs".
 * The job names are the check names in the `main` ruleset.
 */
const JOBS = {
  "build-test": null, // the cross-cutting file gates and the PR title: always
  security: null, // the secret scan reads every file: always
  migrations: ["backend", "tests", "database"],
  "standby-replication": ["database"],
  // Whether anybody sees through the wall between two companies of one
  // organisation (doc/COMPANY_WALL_CHECK.md): any backend change can open it.
  "company-wall": ["backend", "database"],
  "docker-build": ["backend", "database", "docker", "client", "console", "public-web", "help"],
  "client-test": ["client"],
  "frontend (client)": ["client", "client-guide"],
  "frontend (platform-console)": ["console"],
  "frontend (public-web)": ["public-web"],
};

/** Areas whose files no jest test can read: their change runs only `docs` jest. */
const JEST_LIGHT = new Set(["prose", "client-guide"]);

/**
 * The plan for a set of areas: which jobs run, and how much of jest.
 *   jest: "full" | "docs" (the tests that read doc/ or a root .md) | "none"
 */
function plan(areas) {
  const all = areas.has("everything");
  const needs = (job) => {
    const want = JOBS[job];
    if (want === null || all) return true;
    return want.some((a) => areas.has(a));
  };
  const jobs = {};
  for (const job of Object.keys(JOBS)) jobs[job] = needs(job);

  let jest = "none";
  if (all || [...areas].some((a) => !JEST_LIGHT.has(a))) jest = "full";
  else if (areas.size) jest = "docs";

  const frontendRun = FRONTEND_APPS.filter((app) => jobs[`frontend (${app})`]);
  const frontendSkip = FRONTEND_APPS.filter((app) => !jobs[`frontend (${app})`]);
  return { all, jobs, jest, frontendRun, frontendSkip };
}

/** The plan that runs every job: main, a manual run, and any error. */
function planEverything() {
  return plan(new Set(["everything"]));
}

/**
 * The backend test files that READ a folder (name it as a path segment), so a
 * change there can break them though no test imports it. Found by what each
 * test file says, so a new one is picked up without anybody listing it.
 */
function testsReading(root, folders) {
  if (!folders.length) return [];
  const seg = folders.map((d) => d.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const re = new RegExp(`["'\`/\\\\](${seg})["'\`/\\\\]`);
  return testFiles(root, "tests", (text) => re.test(text));
}

/**
 * The backend tests that read SOURCE files as text and are concerned by the files a
 * branch changed: those that scan folders, and those that name a changed file. They
 * check the code as written (who calls what, which wording stands where), so they import
 * nothing of it and `--findRelatedTests` cannot find them. Three branches passed the hook
 * and failed on GitHub on 26 Dec 2026 for that reason.
 */
function testsReadingSources(root, files) {
  const names = files
    .filter((f) => /^(src|scripts|packages|migrations|ops-server)\//.test(f))
    .map((f) => f.split("/").pop());
  if (!names.length) return [];
  return testFiles(root, "tests", (text) => {
    if (/\breaddirSync\b/.test(text)) return true;
    return /\breadFileSync\b/.test(text) && names.some((n) => text.includes(n) || text.includes(n.replace(/\.[cm]?js$/, "\"")));
  });
}

/** A frontend app's tests that read its files as text, relative to the app: same reason. */
function appTestsReadingSources(root, app) {
  const reads = /\b(readFileSync|readdirSync)\b|import\.meta\.glob/;
  return testFiles(root, `${app}/src`, (text) => reads.test(text)).map((f) => f.slice(app.length + 1));
}

/** Every test file under `dir` whose text passes `keep`, relative to the root, sorted. */
function testFiles(root, dir, keep) {
  const fs = require("fs");
  const path = require("path");
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.test\.[jt]sx?$/.test(e.name) && keep(fs.readFileSync(p, "utf8"))) {
        out.push(path.relative(root, p).replace(/\\/g, "/"));
      }
    }
  };
  walk(path.join(root, dir));
  return out.sort();
}

/**
 * The tests a prose-only change runs: those that read doc/, or a root .md.
 */
function docsTests(root) {
  const fs = require("fs");
  const path = require("path");
  const rootMd = testsReading(root, ["CLAUDE.md", "README.md", "CHANGELOG.md"]).concat(
    testsReading(root, ["doc"]),
  );
  return [...new Set(rootMd)].filter((f) => fs.existsSync(path.join(root, f))).sort();
}

module.exports = { RULES, JOBS, areasOf, areasFor, plan, planEverything, docsTests, testsReading, testsReadingSources, appTestsReadingSources, FRONTEND_APPS, APP_AREA };

// ── CLI ───────────────────────────────────────────────────────────────────

/** Plain output, for the CI log and for a person at a terminal. */
const say = (s) => process.stdout.write(`${s}\n`);

function changedSince(base) {
  const { execFileSync } = require("child_process");
  const mergeBase = execFileSync("git", ["merge-base", base, "HEAD"], { encoding: "utf8" }).trim();
  return execFileSync("git", ["diff", "--name-only", "--no-renames", mergeBase, "HEAD"], { encoding: "utf8" })
    .split(/\r?\n/)
    .filter(Boolean);
}

/**
 * In CI: the PR's files from the API (no history to fetch, and the list is
 * exactly what GitHub calls the PR's diff). Any failure, and any PR with more
 * files than the API will list, runs everything.
 */
async function prFiles() {
  const repo = process.env.GITHUB_REPOSITORY;
  const n = process.env.PR_NUMBER;
  const token = process.env.GITHUB_TOKEN;
  const files = [];
  for (let page = 1; page <= 30; page++) {
    const res = await fetch(`https://api.github.com/repos/${repo}/pulls/${n}/files?per_page=100&page=${page}`, {
      headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" },
    });
    if (!res.ok) throw new Error(`GitHub answered ${res.status} for the PR's files`);
    const batch = await res.json();
    for (const f of batch) {
      files.push(f.filename);
      if (f.previous_filename) files.push(f.previous_filename);
    }
    if (batch.length < 100) return files;
  }
  throw new Error("the PR lists 3,000 files or more, which is all the API will return");
}

async function github() {
  const fs = require("fs");
  let p;
  let why;
  if (process.env.GITHUB_EVENT_NAME !== "pull_request") {
    p = planEverything();
    why = `${process.env.GITHUB_EVENT_NAME} on ${process.env.GITHUB_REF}: everything runs`;
  } else {
    try {
      const files = await prFiles();
      p = plan(areasFor(files));
      why = `${files.length} file(s) changed, areas: ${[...areasFor(files)].sort().join(", ") || "none"}`;
    } catch (err) {
      p = planEverything();
      why = `could not read the changed files (${err.message}): everything runs`;
    }
  }
  const out = [
    `build_jest=${p.jest}`,
    `migrations=${p.jobs.migrations}`,
    `standby=${p.jobs["standby-replication"]}`,
    `wall=${p.jobs["company-wall"]}`,
    `docker=${p.jobs["docker-build"]}`,
    `client_test=${p.jobs["client-test"]}`,
    `frontend_run=${JSON.stringify(p.frontendRun)}`,
    `frontend_skip=${JSON.stringify(p.frontendSkip)}`,
  ];
  say(why);
  for (const [job, run] of Object.entries(p.jobs)) say(`  ${run ? "runs   " : "skipped"}  ${job}`);
  say(`  jest in build-test: ${p.jest}`);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, out.join("\n") + "\n");
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `### What this change runs\n\n${why}\n\n| Check | |\n|---|---|\n` +
        Object.entries(p.jobs).map(([j, r]) => `| ${j} | ${r ? "runs" : "skipped: nothing it checks changed"} |`).join("\n") +
        `\n| jest (in build-test) | ${p.jest} |\n`,
    );
  }
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  if (argv[0] === "--github") {
    github().catch((err) => {
      // Never fail: a failed `changes` job would skip every job after it, and
      // a skipped required check reads as passed. Everything runs instead.
      say(`areas: ${err.message}; everything runs`);
      const p = planEverything();
      if (process.env.GITHUB_OUTPUT) {
        require("fs").appendFileSync(
          process.env.GITHUB_OUTPUT,
          `build_jest=full\nmigrations=true\nstandby=true\nwall=true\ndocker=true\nclient_test=true\nfrontend_run=${JSON.stringify(p.frontendRun)}\nfrontend_skip=[]\n`,
        );
      }
    });
  } else if (argv[0] === "--docs-tests") {
    say(docsTests(require("path").resolve(__dirname, "../..")).join("\n"));
  } else if (argv[0] === "--explain") {
    for (const f of argv.slice(1)) say(`${f}: ${areasOf(f).join(", ")}`);
  } else {
    const base = argv[0] === "--base" ? argv[1] : "origin/main";
    const files = changedSince(base);
    const areas = areasFor(files);
    const p = plan(areas);
    say(`${files.length} file(s) changed since ${base}; areas: ${[...areas].sort().join(", ") || "none"}`);
    for (const [job, run] of Object.entries(p.jobs)) say(`  ${run ? "runs   " : "skipped"}  ${job}`);
    say(`  jest in build-test: ${p.jest}`);
  }
}
