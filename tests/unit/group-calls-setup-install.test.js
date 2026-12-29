"use strict";
/**
 * Group calls G1: installing the call server. Nginx changes on every site or on
 * none, the key pair is made once and never printed, the app's servers restart
 * one after the other, and the relay is replaced only when nobody is on a call.
 */
const fs = require("fs");
const { bench, SITE, OTHER, canRun } = require("../helpers/group-calls-setup-bench");

const { fresh, setup, p, log, env, site } = bench();

(canRun ? describe : describe.skip)("scripts/group-calls-setup.sh", () => {
  beforeEach(fresh);

  test("--check changes nothing at all", () => {
    const r = setup(["--check"]);
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/nginx: 1 site file\(s\) go to the app, 1 would get/);
    expect(r.stdout).not.toMatch(/203\.0\.113/);
    expect(site()).toBe(SITE);
    expect(env()).toMatch(/LAST=one$/);
    expect(log().filter((l) => !/group-calls-server\.js calls/.test(l))).toEqual([]);
  });

  test("an install: keys, container, nginx, the app one after the other, then the relay", () => {
    const r = setup();
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
    expect(env()).toMatch(/^LAST=one$/m);
    expect(env()).toMatch(/^SFU_API_KEY=praxis[0-9a-f]{12}$/m);
    expect(env()).toMatch(/^SFU_API_SECRET=[0-9a-f]{64}$/m);
    expect(env()).toMatch(/^SFU_NODE_IP=203\.0\.113\.7$/m);
    expect(env()).toMatch(/^TURN_MAX_BPS=200000$/m);
    // The secret is never printed.
    expect(r.stdout).not.toContain(env().match(/^SFU_API_SECRET=(.*)$/m)[1]);
    // Only the block that goes to the app, once, above its location.
    expect(site().match(/include snippets\/praxis-group-calls\.conf;/g)).toHaveLength(1);
    expect(site()).toMatch(/one\.example\.com;\n {4}include snippets\/praxis-group-calls\.conf;\n {4}location \/ \{\n {8}proxy_pass http:\/\/praxis_api;/);
    expect(fs.readFileSync(p("sites/other"), "utf8")).toBe(OTHER);
    const order = log().filter((l) => /up -d|nginx -s/.test(l)).map((l) => l.split(" ").pop());
    expect(order).toEqual(["sfu", "reload", "api-standby", "api", "worker", "turn"]);
  });

  test("run again: the same keys, nothing added twice, the relay left alone", () => {
    expect(setup().stderr).toBe("");
    const before = [env(), site()];
    fs.writeFileSync(p("log"), "");
    const r = setup();
    expect(r.status).toBe(0);
    expect([env(), site()]).toEqual(before);
    expect(log().some((l) => / turn$/.test(l))).toBe(false);
  });

  test("nginx refuses: every site is back as it was, nothing is reloaded, the app is not restarted", () => {
    fs.writeFileSync(p("nginx-refuses"), "");
    const r = setup();
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/nginx refused the change/);
    expect(site()).toBe(SITE);
    expect(log().some((l) => /reload| api$| worker$/.test(l))).toBe(false);
  });

  test("the relay is replaced only once nobody is on a call", () => {
    fs.writeFileSync(p("answer-calls"), "2\n1\n0\n");
    const r = setup();
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/2 call\(s\) in progress; waiting/);
    const l = log();
    expect(l.filter((x) => /group-calls-server\.js calls$/.test(x))).toHaveLength(3);
    expect(l.findIndex((x) => / turn$/.test(x))).toBeGreaterThan(l.map((x) => /server\.js calls$/.test(x)).lastIndexOf(true));
  });

  test("people never finish: the relay stays as it is, and the script says so", () => {
    fs.writeFileSync(p("answer-calls"), "1\n");
    const r = setup(["--wait-minutes", "1"]);
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/RELAY NOT CHANGED/);
    expect(env()).not.toMatch(/TURN_MAX_BPS/);
    expect(log().some((l) => / turn$/.test(l))).toBe(false);
  });
});
