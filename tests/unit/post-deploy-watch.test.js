"use strict";

/**
 * scripts/ops/post-deploy-watch.sh (incident 2026-12-07). Every deploy gate
 * passed on 7 Dec and the SmartLS connections were gone six minutes later. The
 * watch checks the organisation databases for ten minutes after a deploy and,
 * on repeated failure, restarts the api, then rolls back, emailing either way.
 *
 * Runs the real script with fakes for curl, docker compose and rollback.sh, so
 * nothing here needs Docker or a server.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..", "..");
const SCRIPT = path.join(ROOT, "scripts", "ops", "post-deploy-watch.sh");
const HAS_BASH = spawnSync("bash", ["--version"]).status === 0;
const maybe = HAS_BASH ? describe : describe.skip;

// Each case runs bash a dozen times; slow on a Windows bash, quick on CI.
jest.setTimeout(30_000);

const EXHAUSTED = '{"ok":false,"status":"exhausted","organisations":3,"failing":1,"exhausted":1}';
const ONE_DOWN = '{"ok":false,"status":"failing","organisations":3,"failing":1,"exhausted":0}';
const ALL_DOWN = '{"ok":false,"status":"failing","organisations":3,"failing":3,"exhausted":0}';
const HEALTHY = '{"ok":true,"status":"answering","organisations":3,"failing":0,"exhausted":0}';

const sh = (p) => p.replace(/\\/g, "/");

/**
 * @param {object} o
 * @param {string} o.body       what /api/health/tenants answers
 * @param {string} [o.code]     its status
 * @param {string} [o.afterRestart] what it answers once the api was restarted
 */
function run({ body, code = "503", afterRestart = null, current = "newbuild0000", env = {} }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pdw-"));
  const state = path.join(dir, "state");
  fs.mkdirSync(state);
  fs.writeFileSync(path.join(state, "current"), `${current}\n`);
  fs.writeFileSync(path.join(dir, "body"), body);
  fs.writeFileSync(path.join(dir, "code"), code);
  const log = path.join(dir, "log");
  fs.writeFileSync(log, "");

  const write = (name, text) => {
    const f = path.join(dir, name);
    fs.writeFileSync(f, text.replace(/\r\n/g, "\n"));
    fs.chmodSync(f, 0o755);
    return sh(f);
  };
  const D = sh(dir);
  const curl = write("curl", `#!/usr/bin/env bash\nprintf '%s\\n%s' "$(cat ${D}/body)" "$(cat ${D}/code)"\n`);
  const after = afterRestart ? `printf '%s' '${afterRestart}' > ${D}/body; printf 200 > ${D}/code` : ":";
  const compose = write(
    "compose",
    `#!/usr/bin/env bash
echo "compose $*" >> ${sh(log)}
case "$1" in
  restart) ${after} ;;
  exec) cat >/dev/null; echo "announce: emailed" ;;
esac
exit 0
`,
  );
  const rollback = write("rollback", `#!/usr/bin/env bash\necho "rollback $*" >> ${sh(log)}\nprintf '%s' "$1" > ${sh(state)}/current\n`);

  const res = spawnSync("bash", [sh(SCRIPT), "newbuild0000", "oldbuild0000"], {
    encoding: "utf8",
    timeout: 20_000,
    env: {
      ...process.env,
      POST_DEPLOY_STATE_DIR: sh(state),
      POST_DEPLOY_CURL: curl,
      POST_DEPLOY_COMPOSE: compose,
      POST_DEPLOY_ROLLBACK_CMD: rollback,
      POST_DEPLOY_WATCH_INTERVAL: "0",
      POST_DEPLOY_WATCH_ROUNDS: "8",
      ...env,
    },
  });
  const calls = fs.readFileSync(log, "utf8").trim().split("\n").filter(Boolean);
  fs.rmSync(dir, { recursive: true, force: true });
  return { status: res.status, out: res.stdout + res.stderr, calls };
}

const restarts = (calls) => calls.filter((c) => /^compose restart/.test(c));
const rollbacks = (calls) => calls.filter((c) => /^rollback/.test(c));
const emails = (calls) => calls.filter((c) => /^compose exec -T api node scripts\/ops\/announce\.js/.test(c));

maybe("the post-deploy watch", () => {
  it("leaves a healthy build alone and sends nothing", () => {
    const r = run({ body: HEALTHY, code: "200" });
    expect(r.status).toBe(0);
    expect(r.calls).toEqual([]);
  });

  it("restarts the api once, standby first, when the pools run out, then gives the All Clear when that cured it", () => {
    const r = run({ body: EXHAUSTED, afterRestart: HEALTHY });
    expect(r.status).toBe(0);
    expect(restarts(r.calls)).toEqual(["compose restart api-standby", "compose restart api"]);
    expect(rollbacks(r.calls)).toEqual([]);
    expect(emails(r.calls)).toHaveLength(2); // restarted, then all clear
    expect(r.out).toMatch(/API RESTARTED automatically/);
    expect(r.out).toMatch(/All clear/);
  });

  it("rolls back to the previous build when the restart did not help, and says so", () => {
    const r = run({ body: EXHAUSTED });
    expect(r.status).toBe(1);
    expect(restarts(r.calls)).toHaveLength(2);
    expect(rollbacks(r.calls)).toEqual(["rollback oldbuild0000"]);
    expect(r.out).toMatch(/Rollback ✓/);
  });

  it("treats every organisation failing as the build's fault", () => {
    const r = run({ body: ALL_DOWN });
    expect(rollbacks(r.calls)).toEqual(["rollback oldbuild0000"]);
  });

  it("treats nothing answering as the build's fault", () => {
    const r = run({ body: "", code: "000" });
    expect(restarts(r.calls)).toHaveLength(2);
  });

  it("does nothing when one organisation's own database is down, which neither cure would fix", () => {
    const r = run({ body: ONE_DOWN });
    expect(r.status).toBe(0);
    expect(r.calls).toEqual([]);
  });

  it("stops at the restart when automatic rollback is off, and asks for a person", () => {
    const r = run({ body: EXHAUSTED, env: { POST_DEPLOY_ROLLBACK: "0" } });
    expect(rollbacks(r.calls)).toEqual([]);
    expect(r.out).toMatch(/Automatic rollback is off/);
  });

  it("stands down when another deploy has made a different build current", () => {
    const r = run({ body: EXHAUSTED, current: "nextbuild000" });
    expect(r.calls).toEqual([]);
    expect(r.out).toMatch(/the current build changed/);
  });
});

describe("scripts/deploy.sh starts the watch", () => {
  const deploy = fs.readFileSync(path.join(ROOT, "scripts", "deploy.sh"), "utf8");
  it("after a successful deploy, detached and without the deploy credentials", () => {
    const at = deploy.indexOf("scripts/ops/post-deploy-watch.sh \"$BUILD_SHA\" \"$PREVIOUS_SHA\"");
    expect(at).toBeGreaterThan(deploy.indexOf('record_deploy "succeeded"'));
    const line = deploy.slice(deploy.lastIndexOf("setsid", at), at);
    expect(line).toMatch(/-u DEPLOY_GIT_TOKEN/);
    expect(line).toMatch(/-u DEPLOY_REGISTRY_TOKEN/);
    expect(deploy.slice(at, at + 200)).toMatch(/< \/dev\/null &/);
  });
});
