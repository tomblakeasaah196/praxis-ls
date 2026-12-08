/**
 * When to switch over, and when to switch back (doc/STANDBY_RUNBOOK.md).
 *
 * Pure: it reads what the agent observed and returns what to do, so every
 * rule the owner chose on 4 Dec 2026 is pinned by tests/unit/standby-switch.test.js.
 * agent.js carries the actions out.
 *
 * SWITCH OVER, automatic, only when two independent observers agree:
 *   - the outside watcher on this server, which reaches the main server
 *     DIRECTLY every minute (ops/monitoring/watcher);
 *   - Cloudflare, asked through its proxy: an answer of 521 to 524 is
 *     Cloudflare's own network saying it cannot reach the main server, and a
 *     502 to 504 is the main server's web server saying the app is not there.
 *     Not being able to reach Cloudflare at all means THIS server is cut off,
 *     which proves nothing about the main server, so it never counts as down.
 * Once both agree, a hold-off: 10 minutes from 07:00 to 19:00 Lagos, 20 minutes
 * otherwise, because a provider restart can take 4 to 5. An email at the start
 * and at least every 5 minutes, with the countdown and a one-time "Switch now"
 * link; if the main server answers again before the end, "it is back, no switch
 * needed". At the end, if both still say down, the switch.
 *
 * SWITCH BACK, automatic: once the main server is back it is rebuilt as a copy
 * of this one (agent reverseSync); when it has been reachable for 30 minutes
 * AND holds everything entered here, the switch back is booked for the next
 * quiet time (22:00 to 05:00 Lagos), with an email when booked, 30 minutes
 * before, and after. "Switch back now" does it sooner, once it holds everything.
 */
"use strict";

const { lagosParts } = require("./plan");

const MIN = 60_000;
/** Minutes a started reverse sync may show nothing copying before it is started again. */
const REVERSE_RETRY_MIN = 15;
const CF_ORIGIN_DOWN = new Set([521, 522, 523, 524, 530]);
const ORIGIN_APP_DOWN = new Set([502, 503, 504]);

/** Hold-off length for a hold-off starting at `date`. */
function holdMinutes(date) {
  const h = lagosParts(date).hour;
  return h >= 7 && h < 19 ? 10 : 20;
}

function inQuietWindow(date) {
  const h = lagosParts(date).hour;
  return h >= 22 || h < 5;
}

/**
 * The next quiet time to switch back at: 22:00 Lagos, or 15 minutes from now
 * when already inside the window (so the "booked" email arrives first), but
 * never past 05:00.
 */
function nextReturnTime(date) {
  const t = date.getTime();
  if (inQuietWindow(date)) {
    const soon = new Date(t + 15 * MIN);
    if (inQuietWindow(soon)) return soon;
  }
  // 22:00 Lagos is 21:00 UTC.
  const d = new Date(date);
  d.setUTCHours(21, 0, 0, 0);
  if (d.getTime() <= t) d.setUTCDate(d.getUTCDate() + 1);
  return d;
}

/** What Cloudflare's answer says about the main server. */
function edgeVerdict({ status = null, error = null } = {}) {
  if (error || status === null) return "unknown";
  if (CF_ORIGIN_DOWN.has(status) || ORIGIN_APP_DOWN.has(status)) return "down";
  return "up";
}

/** What the watcher's last minute says: "up", "down", or "unknown" when it has stopped. */
function watcherVerdict(w) {
  if (!w || !w.fresh) return "unknown";
  return w.down ? "down" : "up";
}

function fmtLagos(date) {
  return `${lagosParts(date).iso} Lagos`;
}

/**
 * One step. `ctl` is the controller's saved state, `obs` what the agent saw:
 *   role             "standby" | "active" (this server's)
 *   watcher          { fresh, down }       observer 1
 *   edge             { status, error }     observer 2
 *   auto             true when automatic switching is armed (Cloudflare token
 *                    saved and the addresses already going through its proxy)
 *   mainReachable    the main server's database answers through the link
 *   mainBackStable   (standing in) the main server has answered for 30 minutes
 *   reverse          (standing in) "none" | "building" | "in_step" | "behind"
 *   requests         [{ action: "switch-now" | "switch-back-now" | "drill", by }]
 * Returns { ctl, actions }, actions being objects with a `do` field.
 */
function step(ctl = {}, obs = {}, now = new Date()) {
  const t = now.getTime();
  const next = { phase: ctl.phase || "normal", ...ctl };
  const actions = [];
  const w = watcherVerdict(obs.watcher);
  const e = edgeVerdict(obs.edge);
  const requests = obs.requests || [];
  const want = (a) => requests.find((r) => r.action === a);

  if (obs.role === "active" && next.phase !== "standing_in") {
    next.phase = "standing_in";
    next.standIn = next.standIn || { since: now.toISOString(), reason: "by hand" };
    next.incident = null;
  }
  if (obs.role === "standby" && next.phase === "standing_in") {
    next.phase = "normal";
    next.standIn = null;
  }

  if (next.phase === "normal") {
    const drill = want("drill");
    const byHand = want("switch-now");
    if (drill || byHand) {
      actions.push({ do: "switch_over", reason: drill ? "drill" : "by hand", by: (drill || byHand).by || null, planned: !!obs.mainReachable });
      return { ctl: next, actions };
    }
    if (obs.auto && w === "down" && e === "down") {
      const hold = holdMinutes(now);
      next.phase = "holdoff";
      next.incident = {
        id: `inc-${now.toISOString().replace(/[-:.]/g, "").slice(0, 15)}`,
        downSince: now.toISOString(),
        deadline: new Date(t + hold * MIN).toISOString(),
        holdMinutes: hold,
        lastMailAt: now.toISOString(),
      };
      actions.push({ do: "mail", kind: "holdoff_start", incident: next.incident });
    }
    return { ctl: next, actions };
  }

  if (next.phase === "holdoff") {
    const inc = next.incident;
    if (want("switch-now")) {
      actions.push({ do: "switch_over", reason: "switch now", by: want("switch-now").by || null, planned: !!obs.mainReachable, incident: inc });
      return { ctl: next, actions };
    }
    // Positive word from either observer that the main server answers.
    if (w === "up" || e === "up") {
      next.phase = "normal";
      next.incident = null;
      actions.push({ do: "mail", kind: "recovered", incident: inc, recoveredAt: now.toISOString() });
      return { ctl: next, actions };
    }
    const deadline = Date.parse(inc.deadline);
    if (t >= deadline && w === "down" && e === "down") {
      actions.push({ do: "switch_over", reason: "automatic", planned: !!obs.mainReachable, incident: inc });
      return { ctl: next, actions };
    }
    if (t - Date.parse(inc.lastMailAt) >= 5 * MIN && t < deadline) {
      next.incident = { ...inc, lastMailAt: now.toISOString() };
      actions.push({ do: "mail", kind: "holdoff_tick", incident: next.incident, minutesLeft: Math.ceil((deadline - t) / MIN) });
    }
    return { ctl: next, actions };
  }

  if (next.phase === "standing_in") {
    const s = (next.standIn = { ...(next.standIn || { since: now.toISOString() }) });
    if (obs.mainReachable && (obs.reverse === "none" || !obs.reverse)) {
      if (s.reverse !== "started") {
        actions.push({ do: "reverse_sync" });
        s.reverse = "started";
        s.reverseAt = now.toISOString();
      } else if (!s.reverseAt) {
        s.reverseAt = now.toISOString();
      } else if (t - Date.parse(s.reverseAt) >= REVERSE_RETRY_MIN * MIN) {
        // Audit 08/12/2026, Infra 4: "started" was set before the action ran,
        // so a reverse sync that failed was never tried again and the way
        // back stayed shut. Nothing copying after 15 minutes: try again.
        actions.push({ do: "reverse_sync", retry: true });
        s.reverseAt = now.toISOString();
        s.reverseRetries = (s.reverseRetries || 0) + 1;
      }
    }
    const ready = obs.reverse === "in_step" && (obs.mainBackStable || s.drill);
    if (want("switch-back-now")) {
      if (obs.reverse === "in_step") {
        actions.push({ do: "switch_back", reason: "switch back now", by: want("switch-back-now").by || null });
        return { ctl: next, actions };
      }
      actions.push({ do: "mail", kind: "switch_back_refused", why: obs.mainReachable ? "the main server does not hold everything entered here yet" : "the main server cannot be reached" });
    }
    if (!ready) {
      if (s.returnAt) {
        actions.push({ do: "mail", kind: "return_postponed", was: s.returnAt });
        s.returnAt = null;
        s.preMailed = false;
      }
      return { ctl: next, actions };
    }
    if (s.drill) {
      actions.push({ do: "switch_back", reason: "drill" });
      return { ctl: next, actions };
    }
    if (!s.returnAt) {
      s.returnAt = nextReturnTime(now).toISOString();
      s.preMailed = false;
      actions.push({ do: "mail", kind: "return_booked", at: s.returnAt });
      return { ctl: next, actions };
    }
    const at = Date.parse(s.returnAt);
    if (!s.preMailed && at - t <= 30 * MIN && at - t > 0) {
      s.preMailed = true;
      if (at - t < 25 * MIN) {
        // Booked less than half an hour ahead: the booking email said when.
      } else {
        actions.push({ do: "mail", kind: "return_soon", at: s.returnAt });
      }
    }
    if (t >= at) actions.push({ do: "switch_back", reason: "quiet hour" });
    return { ctl: next, actions };
  }

  return { ctl: next, actions };
}

module.exports = { step, holdMinutes, inQuietWindow, nextReturnTime, edgeVerdict, watcherVerdict, fmtLagos, CF_ORIGIN_DOWN };
