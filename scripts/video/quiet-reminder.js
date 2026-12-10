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

/** Install the filter on a Playwright browser context, before its first page opens. */
async function dropClockReminder(context) {
  await context.route(CLOCK_STATE_ROUTE, async (route) => {
    const res = await route.fetch();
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

module.exports = { CLOCK_STATE_ROUTE, withoutReminder, dropClockReminder };
