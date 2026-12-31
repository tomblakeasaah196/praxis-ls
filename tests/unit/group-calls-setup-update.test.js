"use strict";
/**
 * Group calls G1: a new version of the call server waits for the calls in
 * progress, and an interrupted update never leaves group calls switched off.
 * Moving it to a machine of its own is undone if that machine does not answer.
 */
const fs = require("fs");
const { bench, canRun } = require("../helpers/group-calls-setup-bench");

const { fresh, setup, p, log, env } = bench();

(canRun ? describe : describe.skip)("scripts/group-calls-setup.sh", () => {
  beforeEach(fresh);

  test("--update waits for the rooms to empty, replaces only the call server, and lets calls start again", () => {
    expect(setup().stderr).toBe("");
    fs.writeFileSync(p("log"), "");
    fs.writeFileSync(p("answer-rooms"), "1\n0\n");
    const r = setup(["--update"]);
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
    const l = log().map((x) => x.replace(/^docker compose /, ""));
    expect(l.filter((x) => /up -d/.test(x))).toEqual(["--profile group-calls up -d --no-deps --force-recreate sfu"]);
    expect(l.findIndex((x) => /js pause$/.test(x))).toBeLessThan(l.findIndex((x) => /up -d/.test(x)));
    expect(l[l.length - 1]).toMatch(/js resume$/);
  });

  test("--update with a call that never ends replaces nothing, and still lets calls start again", () => {
    expect(setup().stderr).toBe("");
    fs.writeFileSync(p("log"), "");
    fs.writeFileSync(p("answer-rooms"), "1\n");
    const r = setup(["--update", "--wait-minutes", "1"]);
    expect(r.status).toBe(1);
    expect(log().some((l) => /up -d/.test(l))).toBe(false);
    expect(log().pop()).toMatch(/js resume$/);
  });

  test("--update raises a small sound buffer before the call server starts again, and only once", () => {
    expect(setup().stderr).toBe("");
    expect(fs.existsSync(p("sysctl"))).toBe(false); // it was right already: nothing written
    fs.writeFileSync(p("rmem"), "212992\n");
    fs.writeFileSync(p("log"), "");
    expect(setup(["--check"]).stdout).toMatch(/sound buffer: would be raised to 5000000 bytes/);
    expect(fs.existsSync(p("sysctl"))).toBe(false);
    expect(setup(["--update"]).stdout).toMatch(/raised the sound buffer/);
    expect(fs.readFileSync(p("sysctl/60-praxis-group-calls.conf"), "utf8")).toMatch(/^net\.core\.rmem_max = 5000000$/m);
    const l = log();
    expect(l.findIndex((x) => /^sysctl -q -p/.test(x))).toBeLessThan(l.findIndex((x) => / sfu$/.test(x) && /up -d/.test(x)));
    fs.writeFileSync(p("log"), "");
    expect(setup(["--update"]).status).toBe(0);
    expect(log().some((x) => /^sysctl/.test(x))).toBe(false);
  });

  test("a machine that refuses the sound buffer still gets its call server, and it is said", () => {
    fs.writeFileSync(p("rmem"), "212992\n");
    fs.writeFileSync(p("rmem-refuses"), "");
    const r = setup();
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/SOUND BUFFER NOT RAISED/);
    expect(r.stdout).toMatch(/Installed\./);
  });

  test("an answer it could not get is never taken for 'nobody'", () => {
    expect(setup().stderr).toBe("");
    fs.writeFileSync(p("log"), "");
    fs.writeFileSync(p("answer-rooms"), "could not answer: connection refused\n");
    const r = setup(["--update"]);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/could not find out/);
    expect(log().some((l) => /up -d/.test(l))).toBe(false);
  });

  test("--at: waits for the rooms to empty, points the app there, keeps the key pair, and comes back with --at here", () => {
    expect(setup().stderr).toBe("");
    const pair = env().match(/^SFU_API_(KEY|SECRET)=.*$/gm);
    fs.writeFileSync(p("log"), "");
    fs.writeFileSync(p("answer-rooms"), "1\n0\n");
    const r = setup(["--at", "https://calls.example.com/"]);
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
    expect(env()).toMatch(/^SFU_INTERNAL_URL=https:\/\/calls\.example\.com$/m);
    expect(env()).toMatch(/^SFU_PUBLIC_URL=wss:\/\/calls\.example\.com$/m);
    expect(env().match(/^SFU_API_(KEY|SECRET)=.*$/gm)).toEqual(pair);
    expect(log().filter((l) => /rooms$/.test(l))).toHaveLength(2);
    expect(log().filter((l) => /up -d/.test(l)).map((l) => l.split(" ").pop())).toEqual(["api-standby", "api", "worker"]);

    // From now on this server has none of its own to install or update.
    expect(setup([]).stderr).toMatch(/--at here/);
    expect(setup(["--update"]).stderr).toMatch(/update it there/);
    expect(setup(["--check"]).stdout).toMatch(/on a machine of its own: https:\/\/calls\.example\.com/);

    expect(setup(["--at", "here"]).status).toBe(0);
    expect(env()).toMatch(/^SFU_INTERNAL_URL=http:\/\/sfu:7880$/m);
    expect(env()).toMatch(/^SFU_PUBLIC_URL=$/m);
  });

  test("--at a machine that does not answer: every setting is as it was", () => {
    expect(setup().stderr).toBe("");
    const before = env();
    fs.writeFileSync(p("answer-check"), "yes: the call server answers\nno: the call server does not answer\n");
    const r = setup(["--at", "https://calls.example.com"]);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/everything is as it was before/);
    expect(env()).toBe(before);
  });

  test.each([["http://calls.example.com"], ["calls.example.com"], ["https://calls.example.com/rtc"]])("--at %s is refused before anything is touched", (address) => {
    const before = env();
    expect(setup(["--at", address]).status).toBe(1);
    expect(env()).toBe(before);
    expect(log()).toEqual([]);
  });
});
