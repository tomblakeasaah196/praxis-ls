"use strict";
/**
 * Keep the clock reminder window out of a filming browser.
 *
 * The clock reminder (TIM-01, TIM-02) is decided by the SERVER from the real
 * time of day, in `GET /api/tenant/attendance/me` (its `reminder` field). A
 * picture or a video is filmed on a fixed or invented day, where that window
 * means nothing, yet after the start time on the real clock it drew
 * "Time to Clock In" over every screen (10/12/2026: the Help pictures first).
 *
 * This answers the filming browser's own copy of that read with `reminder:
 * null`, and nothing else changes. The server, the app and every real person
 * keep the reminder exactly as it is: this runs only in a Playwright context
 * that `scripts/guide/shoot.js` or `scripts/video/film.js` opened.
 *
 * ONE copy for both, so the pictures and the videos cannot drift apart again.
 * tests/unit/video-tooling.test.js pins that both call it.
 */

/** The clock's own read, with or without its query string. */
const CLOCK_STATE_ROUTE = /\/api\/tenant\/attendance\/me(\?|$)/;

/** The same answer with no reminder in it, whether the payload is bare or wrapped in `data`. */
function withoutReminder(body) {
  for (const o of [body, body && body.data]) {
    if (o && typeof o === "object" && "reminder" in o) o.reminder = null;
  }
  return body;
}

/**
 * Where the read is fetched from: THIS machine's API, never the address the
 * browser shows. The filming browser maps the tenant's hostname to 127.0.0.1
 * with --host-resolver-rules, but `route.fetch()` goes through Playwright's own
 * HTTP client, which does not see that rule: it resolved smartls.praxisls.com
 * on the internet and sent the cast's token to the DEPLOYED site (15/12/2026,
 * Settings & Admin audit G-02). The deployed site answered 401, the app
 * refreshed, two refreshes raced, and the person was signed out after one page.
 * The Host header keeps the tenant the browser asked for.
 */
function localTarget(url, port) {
  const u = new URL(url);
  return { url: `http://127.0.0.1:${port}${u.pathname}${u.search}`, host: u.host };
}

/** Install the filter on a Playwright browser context, before its first page opens. */
async function dropClockReminder(context, { port } = {}) {
  const apiPort = port || require("../../src/config/env").config.PORT;
  await context.route(CLOCK_STATE_ROUTE, async (route) => {
    const req = route.request();
    const target = localTarget(req.url(), apiPort);
    // A kept-alive connection the API has just closed answers ECONNRESET: ask again, or one dropped
    // read ends the whole run.
    const res = await route.fetch({ url: target.url, headers: { ...req.headers(), host: target.host }, maxRetries: 3 });
    let body;
    try {
      body = await res.json();
    } catch {
      // Not JSON (an error page, a refusal): pass it through untouched.
      return route.fulfill({ response: res });
    }
    return route.fulfill({ response: res, json: withoutReminder(body) });
  });
}

module.exports = { CLOCK_STATE_ROUTE, withoutReminder, dropClockReminder, localTarget };
