#!/usr/bin/env node
/**
 * Run CI locally, before pushing.
 *
 * ── WHY ────────────────────────────────────────────────────────────────────
 *
 * `.github/workflows/ci.yaml` runs about thirty gates across four jobs. Most of
 * them are bespoke scripts in `scripts/` that nobody runs by hand, so the normal
 * way to discover you have broken one is to push, wait several minutes, read a
 * log, fix one thing, and push again. That loop has two costs, and the second is
 * the expensive one:
 *
 *   1. The wait.
 *   2. It reports ONE failure at a time when the job is fail-fast, so five
 *      unrelated breakages take five round trips. This runs everything it can
 *      and gives you the whole list at once (`--fast` if you want otherwise).
 *
 * ── WHAT IT DOES NOT DO, AND WHY THAT IS STATED RATHER THAN HIDDEN ─────────
 *
 * Four CI jobs need infrastructure this cannot assume: a live Postgres
 * (provisioning, migration replay, integration suites), PgBouncer, a Docker
 * build, and a Chromium download for the layout gate. Skipping them silently
 * would make a green run here mean less than it appears to — which is worse than
 * not running at all, because it is trusted. They are listed as SKIPPED at the
 * end, with the command to run each one deliberately.
 *
 * So: green here means "the gates that do not need infrastructure pass". It is
 * not a promise that CI will be green, and it does not try to be.
 *
 *   node scripts/ci-local.js            everything runnable, full report
 *   node scripts/ci-local.js --fast     stop at the first failure
 *   node scripts/ci-local.js --backend  backend gates only
 *   node scripts/ci-local.js --frontend client gates only
 *   node scripts/ci-local.js --list     print the gates and exit
 *
 * ── THE SAME LIST FEEDS THE PRE-PUSH HOOK ──────────────────────────────────
 *
 * Each gate names the AREAS it checks (scripts/ci/areas.js, the one mapping
 * CI uses too). `git push` runs scripts/ci/pre-push.js, which picks from this
 * list only the gates for the areas the branch changed, and swaps the slow ones
 * for a fast form (`hook`): jest and vitest on the related tests only, `tsc`
 * instead of a full build. `hook: false` means the push hook leaves that gate
 * to `npm run ci` and to CI. `areas: "any"` means every change runs it.
 */
"use strict";

const { spawnSync } = require("child_process");
const env = require("./ci/local-env");
const { testsReading, testsReadingSources, appTestsReadingSources, docsTests } = require("./ci/areas");

const ROOT = env.ROOT;
const argv = process.argv.slice(2);
// `npm run ci --backend` (as the docs write it) does not reach argv: npm takes
// `--backend` as one of ITS settings and hands it over as npm_config_backend.
// Both spellings work, so the documented command does what it says.
const has = (f) => argv.includes(`--${f}`) || process.env[`npm_config_${f}`] === "true";

const FAST = has("fast");
const ONLY_BACKEND = has("backend");
const ONLY_FRONTEND = has("frontend");

/**
 * The gates, in CI's own order.
 *
 * `cmd` is argv, never a shell string: this has to run identically on Windows
 * (where the team develops) and in Actions, and a shell string re-splits on
 * spaces differently between the two. npm and jest are launched through node
 * (scripts/ci/local-env.js says why: `npm.cmd` cannot be spawned any more).
 */
const { npm, node } = env;

// Areas, as scripts/ci/areas.js names them.
const BACKEND = ["backend", "tests", "database", "docker"];
const CLIENT = ["client"];
const CLIENT_GATES = ["client", "client-guide"];
const CONSOLE = ["console"];
const PUBLIC_WEB = ["public-web"];

/** Changed files under one folder, relative to it, of the given extensions. */
const under = (files, dir, re) =>
  files.filter((f) => f.startsWith(dir + "/") && re.test(f)).map((f) => f.slice(dir.length + 1));

/**
 * The hook's jest: the tests related to the backend files the branch changed,
 * plus the tests that READ what the branch changed (client screens, Help Center
 * chapters, public-web pages, and the backend's own files as text): those no
 * import graph can find.
 */
function hookJest({ files, areas }) {
  const js = files.filter((f) => /^(src|scripts|tests|ops-server|packages)\/.+\.(c|m)?js$/.test(f));
  const read = [];
  if (areas.has("client")) read.push("client");
  if (areas.has("console")) read.push("platform-console");
  if (areas.has("public-web")) read.push("public-web");
  if (areas.has("help")) read.push("doc");
  // A prose change runs what CI's build-test runs for one: the tests that
  // read doc/ or a root .md (scripts/ci/areas.js docsTests).
  const prose = areas.has("prose") || areas.has("client-guide");
  const readers = [...new Set([...testsReading(ROOT, read), ...testsReadingSources(ROOT, files), ...(prose ? docsTests(ROOT) : [])])];
  if (!js.length && !readers.length) return null;
  // Those that scan the whole source take a second alone and over five beside another push:
  // a busy PC is not a failed test.
  const args = ["--passWithNoTests", "--testTimeout=30000"];
  if (js.length) args.push("--findRelatedTests", ...js);
  else args.push(...readers);
  // Both sets in one run: related tests by import graph, readers by path.
  return js.length && readers.length ? env.jest(...args, ...readers) : env.jest(...args);
}

/** vitest on the tests related to the app's changed source files, and those that read them as text. */
const hookVitest = (app) => ({ files }) => {
  const src = under(files, app, /\.(ts|tsx|js|jsx|mjs)$/);
  if (!src.length) return null;
  return env.bin(app, "vitest", "vitest.mjs", "related", "--run", "--passWithNoTests", ...new Set([...src, ...appTestsReadingSources(ROOT, app)]));
};

/** The type check that `npm run build` starts with, without the bundling. */
const hookTsc = (app) => () => env.bin(app, "typescript", "bin/tsc", "-b", require("path").join(ROOT, app));

const GATES = [
  // ── Backend job ─────────────────────────────────────────────────────────
  { group: "backend", name: "Lint", cmd: npm("run", "lint"), areas: BACKEND },
  { group: "backend", name: "Env template matches the schema", cmd: node("scripts/check-env-template.js"), areas: "any" },
  { group: "backend", name: "Workbook is not stale", cmd: npm("run", "check:workbook"), areas: "any" },
  { group: "backend", name: "Font gate", cmd: npm("run", "check:fonts"), areas: "any" },
  { group: "backend", name: "Test (jest)", cmd: env.jest(), areas: [...BACKEND, "client", "console", "public-web", "help", "prose", "client-guide"], hook: hookJest },
  { group: "backend", name: "Migration numbering", cmd: node("scripts/db/check-migration-numbers.js"), areas: "any" },
  { group: "backend", name: "Actor FK guard", cmd: node("scripts/check-actor-fk-guard.js"), areas: "any" },
  { group: "backend", name: "No hardcoded FX literals", cmd: node("scripts/check-currency-literals.js"), areas: "any" },
  { group: "backend", name: "jest.mock hoisting", cmd: node("scripts/check-jest-mock-hoisting.js"), areas: "any" },
  { group: "backend", name: "API docs in sync", cmd: node("scripts/generate-api-docs.js", "--check"), areas: "any" },
  { group: "backend", name: "Site copy catalogue in sync", cmd: node("scripts/gen/gen-site-copy-catalogue.js", "--check"), areas: "any" },
  { group: "backend", name: "Constraint guards are schema-qualified", cmd: node("scripts/db/check-constraint-guards.js"), areas: "any" },
  { group: "backend", name: "Migration reversibility", cmd: node("scripts/db/check-migration-reversibility.js"), areas: "any" },
  { group: "backend", name: "Migration idempotency", cmd: node("scripts/db/check-migration-idempotency.js"), areas: "any" },
  { group: "backend", name: "Destructive migrations declared", cmd: node("scripts/db/check-destructive-migrations.js"), areas: "any" },
  { group: "backend", name: "Schema drift", cmd: node("scripts/db/check-schema-drift.js"), areas: "any" },
  { group: "backend", name: "Query columns exist", cmd: node("scripts/db/check-query-columns.js"), areas: "any" },
  { group: "backend", name: "Write routes are validated", cmd: node("scripts/check-write-route-validators.js"), areas: "any" },
  // The two AI-governance gates (audit I1/I2/I4). Coverage first: it is the one
  // that fails when a NEW module ships without a manifest, which is the common
  // case, and its message says what to do. The drift check is manifest-side
  // here — the tenant diff needs a provisioned database, so it is listed under
  // SKIPPED with the command to run it.
  { group: "backend", name: "AI manifest coverage", cmd: node("scripts/check-ai-manifest-coverage.js"), areas: "any" },
  { group: "backend", name: "AI catalogue drift", cmd: node("scripts/ai/sync-actions.js", "--check"), areas: "any" },
  { group: "backend", name: "API contract", cmd: node("scripts/check-api-contract.js"), areas: "any" },
  { group: "backend", name: "Response-contract drift", cmd: node("scripts/check-response-contract.js"), areas: "any" },
  { group: "backend", name: "No new silent catches", cmd: node("scripts/check-silent-catch.js"), areas: "any" },
  // BUILD_CONVENTIONS §1.1: money leaves only through a payment request. The
  // ledger trigger (15530) refuses it at commit; this refuses it in review.
  { group: "backend", name: "One exit for money", cmd: node("scripts/check-one-exit.js"), areas: "any" },
  { group: "backend", name: "citext[] reads are cast", cmd: node("scripts/check-citext-arrays.js"), areas: "any" },
  // Spans the backend AND all three frontends — a date is rendered on every one
  // of them — so it sits in the backend group, which always runs.
  { group: "backend", name: "Dates are day-first", cmd: node("scripts/check-date-format.js"), areas: "any" },
  { group: "backend", name: "No dashes in tenant copy", cmd: node("scripts/check-dashes.js"), areas: "any" },
  // Meeting 6, PR 4 (G5): ⌘K finds every page, tab and record. Spans the
  // client's router, hubs and 360 tabs AND the backend's modules, so it sits in
  // the backend group with the other cross-cutting gates. Reads files only.
  { group: "backend", name: "Search finds everything", cmd: node("scripts/check-search-registry.js"), areas: "any" },
  // Help Center PR 1: the guide follows the screens (doc/HELP_CENTER.md §12.1).
  // Every chapter's routes, grants, bold names, pictures and video moments, and
  // rule 9: a branch that changes a covered screen changes its chapter too.
  // Locally it compares with origin/main; files and git only.
  { group: "backend", name: "The guide follows the screens", cmd: node("scripts/check-guide.js"), areas: "any" },
  // doc/TRANSLATION_GUIDE.md: a new or changed text brings its French with it,
  // in the client, in what the API says and in the dictionary itself. The gaps
  // from before the gate are listed in scripts/french-baseline.json.
  { group: "backend", name: "Every text has its French", cmd: node("scripts/check-french.js"), areas: "any" },
  // LAN-01: a company is allowed English, French or both for each family of
  // papers, so a document type with no family would go out in whichever.
  { group: "backend", name: "Every document type has its family", cmd: node("scripts/check-document-families.js"), areas: "any" },

  // ── Frontend job ────────────────────────────────────────────────────────
  { group: "frontend", name: "Lint (client)", cmd: npm("run", "lint", "--prefix", "client"), areas: CLIENT },
  { group: "frontend", name: "Design-token contrast", cmd: npm("run", "check:contrast", "--prefix", "client"), areas: CLIENT },
  { group: "frontend", name: "Frontend guide is not lying", cmd: npm("run", "check:docs", "--prefix", "client"), areas: CLIENT_GATES },
  { group: "frontend", name: "Motion budget", cmd: npm("run", "check:motion", "--prefix", "client"), areas: CLIENT },
  { group: "frontend", name: "Raw-palette gate", cmd: npm("run", "check:palette", "--prefix", "client"), areas: CLIENT_GATES },
  { group: "frontend", name: "Prose budget and Title Case", cmd: npm("run", "check:prose", "--prefix", "client"), areas: CLIENT },
  { group: "frontend", name: "Links ask before they are offered", cmd: npm("run", "check:access", "--prefix", "client"), areas: CLIENT_GATES },
  { group: "frontend", name: "Test (vitest)", cmd: npm("run", "test", "--if-present", "--prefix", "client"), areas: CLIENT, hook: hookVitest("client") },
  // Typecheck lives here: `npm run build` is `tsc -b && vite build`, and tsc is
  // the only thing in the whole pipeline that reads the client's types. Vitest
  // does not typecheck, so without this a type error reaches CI untouched.
  { group: "frontend", name: "Build (tsc + vite)", cmd: npm("run", "build", "--prefix", "client"), areas: CLIENT, hook: hookTsc("client") },
  { group: "frontend", name: "Shared schema package", cmd: npm("run", "check:shared", "--prefix", "client"), areas: CLIENT },
  { group: "frontend", name: "Shared-schema gate", cmd: npm("run", "check:schemas", "--prefix", "client"), areas: CLIENT },
  { group: "frontend", name: "Bundle graph", cmd: npm("run", "check:bundle", "--prefix", "client"), areas: CLIENT, hook: false },

  /*
   * ── platform-console ────────────────────────────────────────────────────
   *
   * The frontend job is a MATRIX over `[client, platform-console]`. Most of its
   * steps hardcode `--prefix client` (contrast, docs, motion, palette, shared,
   * schemas, bundle), but lint / test / build run against `${{ matrix.app }}`
   * and therefore run twice.
   *
   * Easy to miss, and missing it is the precise failure this tool exists to
   * prevent: a green local run followed by a red CI on a second app nobody
   * remembered was in the matrix. `--if-present` on test because the console
   * declares no test script — CI passes it for the same reason.
   */
  { group: "frontend", name: "Lint (platform-console)", cmd: npm("run", "lint", "--prefix", "platform-console"), areas: CONSOLE },
  { group: "frontend", name: "Test (platform-console)", cmd: npm("run", "test", "--if-present", "--prefix", "platform-console"), areas: CONSOLE, hook: hookVitest("platform-console") },
  { group: "frontend", name: "Build (platform-console)", cmd: npm("run", "build", "--prefix", "platform-console"), areas: CONSOLE, hook: hookTsc("platform-console") },

  /*
   * ── public-web ──────────────────────────────────────────────────────────
   *
   * THIS APP WAS NOT IN THIS LIST AT ALL, and it has been in CI's matrix since
   * it was created — `app: [client, platform-console, public-web]`, plus two
   * steps of its own (check:i18n, check:bundle). So `npm run ci` reported a
   * clean run on a branch that changed nothing but public-web and could still
   * redden `frontend` five different ways.
   *
   * That is the exact failure the note above platform-console describes — "a
   * green local run followed by a red CI on a second app nobody remembered was
   * in the matrix" — and this file had it for a third app while warning about
   * the second. Adding it here is what makes the warning true.
   *
   * Bundle graph runs AFTER build, deliberately: it reads dist/, and on a
   * checkout that has never been built it fails with "dist not found", which
   * looks like a broken gate rather than a missing prerequisite.
   */
  { group: "frontend", name: "Lint (public-web)", cmd: npm("run", "lint", "--prefix", "public-web"), areas: PUBLIC_WEB },
  { group: "frontend", name: "Motion budget (public-web)", cmd: npm("run", "check:motion", "--prefix", "public-web"), areas: PUBLIC_WEB },
  { group: "frontend", name: "i18n (public-web)", cmd: npm("run", "check:i18n", "--prefix", "public-web"), areas: PUBLIC_WEB },
  // The asset register (§1.3 / §5.6). Needs no build — it reads the declaration
  // in src/assets/manifest.ts, because this repository contains no images and
  // must not (§4.1).
  { group: "frontend", name: "Assets (public-web)", cmd: npm("run", "check:assets", "--prefix", "public-web"), areas: PUBLIC_WEB },
  // The metric-matched fallback faces are DERIVED from the shipped .woff2
  // files, so a @fontsource bump silently invalidates them — and a stale
  // fallback is a reflow nobody sees in review. Guide O-12.
  { group: "frontend", name: "Font fallbacks (public-web)", cmd: npm("run", "check:fonts-fallback", "--prefix", "public-web"), areas: PUBLIC_WEB },
  // The raw-palette gate, run against public-web's tree by the ONE copy in
  // client/scripts. Raw palette colours are what break white-labelling, and
  // this app is the surface a tenant is judged by.
  { group: "frontend", name: "Palette (public-web)", cmd: npm("run", "check:palette", "--prefix", "public-web"), areas: PUBLIC_WEB },
  // The contrast gate, likewise the one copy. Ported in PR 4 (guide O-9): it is
  // the gate that computes F-15's 3.13:1 CTA, and pointing it at this app found
  // three more live AA failures — `.st-blue`/`.st-info` at 2.81:1 on dark
  // (a dark `--brand-blue-ink` this app never got) and `.st-orange` at 4.14:1
  // on light. Every one of them had shipped.
  { group: "frontend", name: "Contrast (public-web)", cmd: npm("run", "check:contrast", "--prefix", "public-web"), areas: PUBLIC_WEB },
  { group: "frontend", name: "Test (public-web)", cmd: npm("run", "test", "--if-present", "--prefix", "public-web"), areas: PUBLIC_WEB, hook: hookVitest("public-web") },
  { group: "frontend", name: "Build (public-web)", cmd: npm("run", "build", "--prefix", "public-web"), areas: PUBLIC_WEB, hook: hookTsc("public-web") },
  { group: "frontend", name: "Bundle graph (public-web)", cmd: npm("run", "check:bundle", "--prefix", "public-web"), areas: PUBLIC_WEB, hook: false },
];

/** Gates this cannot honestly run, and what each one needs. Printed, not hidden. */
const SKIPPED = [
  ["Provisioning + migration replay", "a live Postgres", "node scripts/db/migrate-platform.js && node scripts/db/provision-tenant.js --slug=citenant"],
  // Needs a PROVISIONED tenant, not just a server: the defect it catches is a
  // property of live and sandbox being migrated in that order, so it has
  // nothing to compare until both schemas exist.
  ["live/sandbox schema parity", "a provisioned tenant", "node scripts/db/check-schema-parity.js --slug=citenant"],
  // OPS-01, the same comparison for the service types, their file forms and their
  // milestones. CI also wipes TEST and compares again, which this does not.
  ["TEST asks an operations file for what LIVE asks", "a provisioned tenant", "node scripts/db/check-service-types.js --slug=citenant"],
  // The manifest-side half of this runs above. The half that needs rows is the
  // diff against `ai_action_catalogue` in BOTH the live and sandbox schemas —
  // audit I4, the reason an action could work in LIVE and be missing in TEST.
  ["AI catalogue syncs to live AND sandbox", "a provisioned tenant", "node scripts/ai/sync-actions.js --tenant=citenant && node scripts/ai/sync-actions.js --check --tenant=citenant"],
  ["Integration suites", "a live Postgres + seeded tenant", "RUN_DB_TESTS=1 npx jest tests/integration"],
  // The AI eval's RULES are gated above, in the jest run — `eval/grade.js` is
  // pure and `tests/unit/ai-eval-grader.test.js` runs it against recorded
  // answers on every push. THIS is the live pass, and it is deliberately not a
  // gate: it needs a seeded tenant and a funded vendor, and a language model
  // answers differently every time, so a build that reddens on a rephrasing is
  // a build people stop reading (audit H1).
  ["AI golden-set eval (live model)", "a seeded tenant + a funded vendor", "node scripts/ai/eval.js --tenant=citenant"],
  ["PgBouncer pooling", "PgBouncer", "see .github/workflows/ci.yaml — 'Stand up PgBouncer'"],
  ["Desktop layout gate (e2e)", "a Chromium download", "npm run e2e:install --prefix client && npm run test:e2e --prefix client"],
  ["Docker image + module mount check", "Docker", "docker build --target runtime -t praxis-ls:ci ."],
  ["Dependency audit + secret scan", "network / CI tooling", "npm audit"],
];

function selected() {
  if (ONLY_BACKEND) return GATES.filter((g) => g.group === "backend");
  if (ONLY_FRONTEND) return GATES.filter((g) => g.group === "frontend");
  return GATES;
}

/**
 * Run gates one after another and report every failure in full at the end.
 * Each gate's OWN exit code decides: nothing is piped, so a `| tail` can
 * never turn a red gate green. Shared with scripts/ci/pre-push.js.
 */
function runGates(gates, { fast = false } = {}) {
  const results = [];
  for (const [i, gate] of gates.entries()) {
    const label = `[${String(i + 1).padStart(2)}/${gates.length}] ${gate.name}`;
    process.stderr.write(`${label} … `);
    const t0 = Date.now();
    const r = spawnSync(gate.cmd[0], gate.cmd.slice(1), {
      cwd: gate.cwd || ROOT,
      encoding: "utf8",
      // Captured rather than inherited so a passing gate stays one line. The
      // output of a FAILING one is printed in full below, which is the only
      // time anybody wants to read it.
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 256 * 1024 * 1024,
      // CI=1 so tools behave as they do in Actions (vitest: no watch mode).
      env: { ...env.forChecks(), CI: process.env.CI || "1", FORCE_COLOR: "0" },
    });
    const secs = ((Date.now() - t0) / 1000).toFixed(1);

    // `r.error` is the launch failing (ENOENT on a missing binary), which is a
    // different problem from the gate failing and must not be reported as one.
    // It still counts as not passed: a gate that could not look did not pass.
    const launchFailed = !!r.error;
    const ok = !launchFailed && r.status === 0;
    results.push({ ...gate, ok, launchFailed, secs, out: `${r.stdout || ""}${r.stderr || ""}`, err: r.error });

    console.warn(ok ? `ok (${secs}s)` : launchFailed ? `COULD NOT RUN (${r.error.code})` : `FAILED (${secs}s)`);
    if (!ok && fast) break;
  }

  const failed = results.filter((r) => !r.ok);
  if (failed.length) {
    console.warn("\n" + "=".repeat(78));
    console.warn(`FAILURES: ${failed.length} of ${results.length} gate(s)`);
    console.warn("=".repeat(78));
    for (const f of failed) {
      console.warn(`\n──── ${f.name}\n     ${env.show(f.cmd)}\n`);
      if (f.launchFailed) {
        console.warn(`     Could not launch: ${f.err.message}`);
        console.warn("     (a missing binary is an environment problem, not a gate failure)");
      } else {
        // The end of the output is where a failure is explained; a 5,000-line
        // jest log is cut to its last 200 lines.
        const lines = f.out.trimEnd().split(/\r?\n/);
        if (lines.length > 200) console.warn(`     … ${lines.length - 200} earlier line(s) cut`);
        console.warn(lines.slice(-200).join("\n"));
      }
    }
  }
  return { results, failed };
}

module.exports = { GATES, SKIPPED, runGates };

if (require.main === module) main();

function main() {
  if (has("list")) {
    for (const g of selected()) console.warn(`  [${g.group}] ${g.name}  :  ${env.show(g.cmd)}`);
    process.exit(0);
  }

  const gates = selected();
  const started = Date.now();
  const hooks = require("./ci/hooks-path").ensure(env.ROOT);
  if (hooks) console.warn(hooks);
  if (env.sharedResolvesElsewhere()) {
    console.warn(
      "\nWARNING: @praxis/shared resolves to another checkout's packages/shared, so the suites that boot the\n" +
        "server or the worker will fail here for that reason alone. In a worktree: node scripts/ci/link-worktree.js\n",
    );
  }
  console.warn(`\nRunning ${gates.length} gate(s) from .github/workflows/ci.yaml\n`);
  const { results, failed } = runGates(gates, { fast: FAST });

  console.warn("\n" + "-".repeat(78));
  console.warn(`NOT RUN HERE: these need infrastructure, and CI still checks them:`);
  for (const [name, needs, cmd] of SKIPPED) {
    console.warn(`  · ${name} (needs ${needs})`);
    console.warn(`      ${cmd}`);
  }
  console.warn("-".repeat(78));

  const wall = ((Date.now() - started) / 1000).toFixed(0);
  console.warn(
    `\n${results.length - failed.length}/${results.length} passed in ${wall}s.` +
      (failed.length ? `  ${failed.length} to fix before pushing.\n` : "  Safe to push, subject to the skipped jobs above.\n"),
  );
  process.exit(failed.length ? 1 : 0);
}
