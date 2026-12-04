"use strict";

/**
 * The owner's switching rules (4 Dec 2026, doc/STANDBY_RUNBOOK.md), pinned.
 * ops-server/standby/agent/controller.js decides; these say what it must decide.
 */

const c = require("../../ops-server/standby/agent/controller");

const MIN = 60_000;
// 10:00 Lagos is 09:00 UTC; 23:00 Lagos is 22:00 UTC.
const DAY = new Date("2026-12-07T09:00:00Z");
const NIGHT = new Date("2026-12-07T22:00:00Z");
const at = (base, minutes) => new Date(base.getTime() + minutes * MIN);

const down = { role: "standby", auto: true, watcher: { fresh: true, down: true }, edge: { status: 522 } };
const up = { role: "standby", auto: true, watcher: { fresh: true, down: false }, edge: { status: 200 } };

function run(obsAt, start = {}) {
  let ctl = start;
  const log = [];
  for (const [when, obs] of obsAt) {
    const r = c.step(ctl, obs, when);
    ctl = r.ctl;
    log.push(...r.actions.map((a) => ({ ...a, when: when.toISOString() })));
  }
  return { ctl, log };
}

describe("the two observers", () => {
  test("Cloudflare's own origin errors and the web server's gateway errors count as down", () => {
    for (const s of [521, 522, 523, 524, 502, 503, 504]) expect(c.edgeVerdict({ status: s })).toBe("down");
    expect(c.edgeVerdict({ status: 200 })).toBe("up");
    expect(c.edgeVerdict({ status: 404 })).toBe("up");
  });

  test("not reaching Cloudflare at all proves nothing about the main server", () => {
    expect(c.edgeVerdict({ error: "ECONNREFUSED" })).toBe("unknown");
    expect(c.edgeVerdict({})).toBe("unknown");
  });

  test("a watcher that stopped writing is unknown, not down", () => {
    expect(c.watcherVerdict({ fresh: false, down: true })).toBe("unknown");
    expect(c.watcherVerdict({ fresh: true, down: true })).toBe("down");
  });

  test("one observer alone never starts a hold-off", () => {
    expect(c.step({}, { ...down, edge: { status: 200 } }, DAY).actions).toEqual([]);
    expect(c.step({}, { ...down, watcher: { fresh: true, down: false } }, DAY).actions).toEqual([]);
    expect(c.step({}, { ...down, edge: { error: "timeout" } }, DAY).actions).toEqual([]);
  });

  test("nothing automatic until it is armed", () => {
    expect(c.step({}, { ...down, auto: false }, DAY).actions).toEqual([]);
  });
});

describe("the hold-off", () => {
  test("10 minutes from 07:00 to 19:00 Lagos, 20 minutes otherwise", () => {
    expect(c.holdMinutes(DAY)).toBe(10);
    expect(c.holdMinutes(NIGHT)).toBe(20);
    expect(c.holdMinutes(new Date("2026-12-07T06:00:00Z"))).toBe(10); // 07:00 Lagos
    expect(c.holdMinutes(new Date("2026-12-07T18:00:00Z"))).toBe(20); // 19:00 Lagos
  });

  test("by day: an email at once and every 5 minutes, then the switch at 10 minutes", () => {
    const seq = Array.from({ length: 11 }, (_, i) => [at(DAY, i), down]);
    const { log } = run(seq);
    expect(log.map((a) => [a.do, a.kind || a.reason, a.when.slice(11, 16)])).toEqual([
      ["mail", "holdoff_start", "09:00"],
      ["mail", "holdoff_tick", "09:05"],
      ["switch_over", "automatic", "09:10"],
    ]);
    expect(log[1].minutesLeft).toBe(5);
  });

  test("at night: 20 minutes, with emails at 0, 5, 10 and 15", () => {
    const seq = Array.from({ length: 21 }, (_, i) => [at(NIGHT, i), down]);
    const { log } = run(seq);
    expect(log.filter((a) => a.do === "mail").map((a) => a.when.slice(11, 16))).toEqual(["22:00", "22:05", "22:10", "22:15"]);
    expect(log.filter((a) => a.do === "switch_over").map((a) => a.when.slice(11, 16))).toEqual(["22:20"]);
  });

  test("the main server answering again ends it: 'it is back, no switch needed'", () => {
    const { ctl, log } = run([[DAY, down], [at(DAY, 1), down], [at(DAY, 4), up], [at(DAY, 12), up]]);
    expect(log.map((a) => a.kind || a.do)).toEqual(["holdoff_start", "recovered"]);
    expect(ctl.phase).toBe("normal");
  });

  test("one observer answering is enough to call it back", () => {
    const { log } = run([[DAY, down], [at(DAY, 2), { ...down, edge: { status: 200 } }]]);
    expect(log.map((a) => a.kind)).toEqual(["holdoff_start", "recovered"]);
  });

  test("at the deadline it switches only if both still say down", () => {
    const seq = [[DAY, down], [at(DAY, 10), { ...down, edge: { error: "cut off" } }], [at(DAY, 11), down]];
    const { log } = run(seq);
    expect(log.filter((a) => a.do === "switch_over").map((a) => a.when.slice(11, 16))).toEqual(["09:11"]);
  });

  test("Switch now during the hold-off switches at once", () => {
    const { log } = run([[DAY, down], [at(DAY, 3), { ...down, requests: [{ action: "switch-now", by: "owner@example.com" }] }]]);
    expect(log[1]).toMatchObject({ do: "switch_over", reason: "switch now", by: "owner@example.com" });
  });

  test("a planned switch when the main server's database still answers", () => {
    const r = c.step({}, { ...up, mainReachable: true, requests: [{ action: "drill" }] }, DAY);
    expect(r.actions[0]).toMatchObject({ do: "switch_over", reason: "drill", planned: true });
  });
});

describe("standing in, and the switch back", () => {
  const standing = { role: "active", watcher: { fresh: true, down: false }, edge: { status: 200 } };

  test("the main server coming back starts its catch-up once", () => {
    const { log } = run([[DAY, { ...standing, mainReachable: false }], [at(DAY, 1), { ...standing, mainReachable: true, reverse: "none" }], [at(DAY, 2), { ...standing, mainReachable: true, reverse: "building" }]]);
    expect(log.filter((a) => a.do === "reverse_sync")).toHaveLength(1);
  });

  test("booked for 22:00 Lagos once it has been back 30 minutes and holds everything", () => {
    const r = c.step({ phase: "standing_in", standIn: { reverse: "started" } }, { ...standing, mainReachable: true, reverse: "in_step", mainBackStable: true }, DAY);
    expect(r.actions).toEqual([{ do: "mail", kind: "return_booked", at: "2026-12-07T21:00:00.000Z" }]);
  });

  test("inside the quiet window it is booked 15 minutes ahead, never past 05:00", () => {
    expect(c.nextReturnTime(NIGHT).toISOString()).toBe("2026-12-07T22:15:00.000Z");
    expect(c.nextReturnTime(new Date("2026-12-08T03:50:00Z")).toISOString()).toBe("2026-12-08T21:00:00.000Z"); // 04:50 Lagos
  });

  test("an email 30 minutes before, then the switch at the booked time", () => {
    const ready = { ...standing, mainReachable: true, reverse: "in_step", mainBackStable: true };
    const { log } = run([[DAY, ready], [new Date("2026-12-07T20:30:00Z"), ready], [new Date("2026-12-07T21:00:00Z"), ready]], { phase: "standing_in", standIn: { reverse: "started" } });
    expect(log.map((a) => a.kind || a.do)).toEqual(["return_booked", "return_soon", "switch_back"]);
  });

  test("losing the main server again postpones a booked switch back", () => {
    const ready = { ...standing, mainReachable: true, reverse: "in_step", mainBackStable: true };
    const { ctl, log } = run([[DAY, ready], [at(DAY, 30), { ...standing, mainReachable: false, reverse: "behind" }]], { phase: "standing_in", standIn: { reverse: "started" } });
    expect(log.map((a) => a.kind)).toEqual(["return_booked", "return_postponed"]);
    expect(ctl.standIn.returnAt).toBeNull();
  });

  test("Switch back now works once the main server holds everything, and says why when not", () => {
    const now1 = c.step({ phase: "standing_in", standIn: {} }, { ...standing, mainReachable: true, reverse: "in_step", requests: [{ action: "switch-back-now" }] }, DAY);
    expect(now1.actions[0]).toMatchObject({ do: "switch_back", reason: "switch back now" });
    const refused = c.step({ phase: "standing_in", standIn: { reverse: "started" } }, { ...standing, mainReachable: true, reverse: "building", requests: [{ action: "switch-back-now" }] }, DAY);
    expect(refused.actions[0]).toMatchObject({ do: "mail", kind: "switch_back_refused" });
  });

  test("a drill switches back as soon as the main server holds everything, without waiting for the night", () => {
    const r = c.step({ phase: "standing_in", standIn: { drill: true, reverse: "started" } }, { ...standing, mainReachable: true, reverse: "in_step" }, DAY);
    expect(r.actions).toEqual([{ do: "switch_back", reason: "drill" }]);
  });

  test("back to normal once this server is the copy again", () => {
    expect(c.step({ phase: "standing_in", standIn: {} }, { ...up }, DAY).ctl.phase).toBe("normal");
  });
});

describe("the ops server's site for the tenant addresses", () => {
  const sw = require("../../ops-server/standby/agent/switch");
  const ranges = ["173.245.48.0/20"];

  test("the zone's names use the wildcard certificate, as before", () => {
    const site = sw.siteText("praxisls.com", ranges, []);
    expect(site).toContain("*.praxisls.com, praxisls.com {");
    expect(site).toContain("tls /certs/live/praxisls.com/fullchain.pem /certs/live/praxisls.com/privkey.pem");
    expect(site).not.toContain("tls internal");
  });

  test("a tenant's own domain stands in too, Cloudflare only, through the same route", () => {
    const site = sw.siteText("praxisls.com", ranges, ["smartlsgroup.com", "www.smartlsgroup.com"]);
    const own = site.slice(site.indexOf("smartlsgroup.com, www.smartlsgroup.com {"));
    expect(own).toContain("tls internal");
    expect(own).toContain("@notcloudflare not remote_ip 173.245.48.0/20");
    expect(own).toContain("import /etc/caddy-local/standby-route.caddy");
  });

  test("only well-formed names outside the zone reach the web server's configuration", () => {
    expect(sw.isOwnDomain("smartlsgroup.com", "praxisls.com")).toBe(true);
    expect(sw.isOwnDomain("praxisls.com", "praxisls.com")).toBe(false);
    expect(sw.isOwnDomain("acme.praxisls.com", "praxisls.com")).toBe(false);
    for (const bad of ["evil.com {", "a b.com", "x.com\nimport /etc/passwd", "", "localhost", "-x.com"]) {
      expect(sw.isOwnDomain(bad, "praxisls.com")).toBe(false);
    }
    const site = sw.siteText("praxisls.com", ranges, ["evil.com {\n respond hi"]);
    expect(site).not.toContain("evil.com");
  });
});
