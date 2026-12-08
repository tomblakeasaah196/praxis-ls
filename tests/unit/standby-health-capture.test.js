"use strict";
/**
 * Audit of 08/12/2026, Infra 4 and 6: the standby and the outside watcher
 * could fail without anyone being told.
 *
 *   4  The standby agent's check, the switch check and the app build failed
 *      to stdout only; the app being down and switching being disarmed were
 *      only in status.json; a failed reverse sync was never tried again.
 *   6  The watcher forgot outages shorter than its two-minute alert, and its
 *      own mail failures went to stdout only.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");

const ROOT = path.resolve(__dirname, "../..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

describe("Infra 4: the standby says when it is unwell", () => {
  const plan = require("../../ops-server/standby/agent/plan");
  const NOW = Date.parse("2026-12-08T12:00:00Z");

  test("a well standby has nothing to say", () => {
    expect(plan.healthProblems({ build: { built: "abc", failed: null }, switch: { armed: { armed: true } } }, { app: { up: true } }, NOW)).toEqual([]);
  });

  test("each failure that went to stdout or status.json only is a line in the alert", () => {
    const problems = plan.healthProblems(
      {
        cycleError: { error: "connect ECONNREFUSED" },
        switchError: { error: "cloudflare said 403" },
        switch: { armed: { armed: false, why: "praxisls.com is not proxied" }, lastError: { at: "2026-12-08T11:30:00Z", action: "switch_over", error: "promote failed" } },
        build: { built: "aaaa", failed: "bbbbbbbbbb" },
      },
      { app: { up: false, error: "fetch failed" } },
      NOW,
    );
    expect(problems).toEqual([
      "The standby agent's check is failing: connect ECONNREFUSED",
      "The automatic switch check is failing: cloudflare said 403",
      "A switch step failed (switch_over): promote failed",
      "Automatic switching is not armed: praxisls.com is not proxied",
      "The standby app could not be built for bbbbbbbb (state/build.log)",
      "The standby app is not answering: fetch failed",
    ]);
  });

  test("an old switch error and a failed build later built are not news", () => {
    expect(plan.healthProblems({ switch: { lastError: { at: "2026-12-08T09:00:00Z", action: "x", error: "y" } }, build: { built: "c", failed: "c" } }, null, NOW)).toEqual([]);
  });

  test("the same alert rules as the copy: 3 minutes, one email, All clear", () => {
    const bad = ["The standby app is not answering"];
    let s = plan.alertStep({}, bad, NOW);
    expect(s.send).toBeNull();
    s = plan.alertStep(s.next, bad, NOW + 4 * 60_000);
    expect(s.send).toBe("first");
    s = plan.alertStep(s.next, bad, NOW + 10 * 60_000);
    expect(s.send).toBeNull();
    expect(plan.alertStep(s.next, [], NOW + 11 * 60_000).send).toBe("clear");
  });

  test("the agent alerts from `finally`, so a failing cycle is still told, and writes its health for /watch/standby", () => {
    const agent = read("ops-server/standby/agent/agent.js");
    expect(agent).toMatch(/state\.cycleError = \{ at: [^}]+error: err\.message \}/);
    expect(agent).toMatch(/finally \{\s*\n\s*await healthAlerts\(state, status\)/);
    expect(agent).toMatch(/status\.health = plan\.healthProblems\(state, status\)/);
    expect(agent).toMatch(/event: "standby\.health"/);
  });

  describe("a reverse sync that never started is tried again", () => {
    const c = require("../../ops-server/standby/agent/controller");
    const standing = { role: "active", watcher: { fresh: true, down: false }, edge: { status: 200 }, mainReachable: true, reverse: "none" };
    const at = (min) => new Date(Date.parse("2026-12-08T12:00:00Z") + min * 60_000);

    test("first time: started, and when", () => {
      const r = c.step({ phase: "standing_in", standIn: {} }, standing, at(0));
      expect(r.actions).toContainEqual({ do: "reverse_sync" });
      expect(r.ctl.standIn.reverseAt).toBe(at(0).toISOString());
    });

    test("nothing copying 15 minutes later: started again", () => {
      const ctl = { phase: "standing_in", standIn: { reverse: "started", reverseAt: at(0).toISOString() } };
      expect(c.step(ctl, standing, at(10)).actions.filter((a) => a.do === "reverse_sync")).toEqual([]);
      const r = c.step(ctl, standing, at(16));
      expect(r.actions).toContainEqual({ do: "reverse_sync", retry: true });
      expect(r.ctl.standIn.reverseRetries).toBe(1);
    });

    test("copying: left alone", () => {
      const ctl = { phase: "standing_in", standIn: { reverse: "started", reverseAt: at(0).toISOString() } };
      expect(c.step(ctl, { ...standing, reverse: "building" }, at(60)).actions.filter((a) => a.do === "reverse_sync")).toEqual([]);
    });
  });

  describe("/watch/standby", () => {
    const { standbyVerdict } = require("../../ops-server/watch/watch");
    const now = Date.now();

    test("fresh and well: ok", () => {
      expect(standbyVerdict({ doc: { health: [] }, mtimeMs: now - 10_000 }, now)).toMatchObject({ ok: true });
    });
    test("checking but unwell: the agent emails that itself (200 to the probe)", () => {
      expect(standbyVerdict({ doc: { health: ["The standby app is not answering"] }, mtimeMs: now - 10_000 }, now)).toEqual({
        ok: false,
        checking: true,
        problems: ["The standby app is not answering"],
      });
    });
    test("stopped checking in: the one thing it cannot email (503 to the probe)", () => {
      expect(standbyVerdict({ doc: {}, mtimeMs: now - 5 * 60_000 }, now)).toMatchObject({ ok: false, checking: false });
      expect(standbyVerdict(null, now)).toMatchObject({ ok: false, checking: false });
    });
    test("the outside probe watches it, a 200 counting as up", () => {
      const { targets } = require("../../scripts/ops/outside-probe");
      const t = targets({ OPS_SERVER_HOST: "ops.example.test" }).find((x) => x.key === "standby");
      expect(t).toMatchObject({ url: "http://ops.example.test/watch/standby", status: 204, alsoOk: [200] });
    });
  });
});

describe("Infra 6: the watcher remembers every outage and its own failures", () => {
  const { endedOutage } = require("../../ops/monitoring/watcher/watcher");
  const t = { key: "app", name: "App" };

  test("a one-minute outage that never reached the alert is recorded when it ends", () => {
    const prev = { fails: 1, first_fail_at: "2026-12-08T10:54:00Z", announced: false, last_detail: "answered 502" };
    expect(endedOutage(t, prev, { ok: true }, Date.parse("2026-12-08T10:55:00Z"))).toEqual({
      key: "app", name: "App", from: "2026-12-08T10:54:00Z", to: "2026-12-08T10:55:00.000Z", fails: 1, announced: false, detail: "answered 502",
    });
  });

  test("nothing to record while it is still failing or was never down", () => {
    expect(endedOutage(t, { fails: 2 }, { ok: false }, Date.now())).toBeNull();
    expect(endedOutage(t, { fails: 0 }, { ok: true }, Date.now())).toBeNull();
    expect(endedOutage(t, null, { ok: true }, Date.now())).toBeNull();
  });

  test("the watch service shows the last ones, newest first, and survives a cut first line", async () => {
    const { recentOutages } = require("../../ops-server/watch/watch");
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "outages-")), "outages.jsonl");
    fs.writeFileSync(file, `half a line"}\n${JSON.stringify({ key: "a", name: "A", fails: 1 })}\n${JSON.stringify({ key: "b", name: "B", fails: 3, announced: true })}\n`);
    const out = await recentOutages(file);
    expect(out.map((o) => o.key)).toEqual(["b", "a"]);
    expect(out[0]).toMatchObject({ fails: 3, announced: true });
    expect(await recentOutages(`${file}.none`)).toEqual([]);
  });

  test("mail failures and round failures are kept, not only logged", () => {
    const w = read("ops/monitoring/watcher/watcher.js");
    expect(w).toMatch(/state\.__mail_error = \{/);
    expect(w).toMatch(/status\.mail_error = state\.__mail_error \|\| null/);
    expect(w).toMatch(/state\.__round_error = \{/);
    expect(w).toMatch(/const ended = endedOutage\(t, prev, r, now\);\s*\n\s*if \(ended\) await recordOutage\(ended\);/);
  });
});
