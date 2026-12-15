/**
 * ONE CLOCK (owner's decision, 15 Dec 2026): attendance is the same in Live and
 * Test, and Test is read-only. The server reads every attendance route from
 * LIVE and refuses a manager change in Test (`ATTENDANCE_LIVE_ONLY`,
 * src/modules/hr/attendance/attendance.env.js); this is the screen's half, so
 * a button the server would refuse is not offered in the first place.
 *
 * The employee's own clock is not touched by this: it writes in both modes,
 * because it is the same clock in both.
 *
 * Switching environment reloads the app, so reading the store at render is
 * enough; nothing here needs to subscribe.
 */
import * as React from "react";
import { tokenStore } from "@/lib/token-store";
import type { GrantAction } from "@/lib/nav-access";

export function attendanceReadOnly(): boolean {
  return tokenStore.getEnv() === "sandbox";
}

type Can = (action: GrantAction, otherModule?: string) => boolean;

/** Wrap a `useCan("MOD-14")` predicate so every action answers no in Test. */
export function useLiveOnly(can: Can): Can {
  const readOnly = attendanceReadOnly();
  return React.useCallback(
    (action: GrantAction, otherModule?: string) => !readOnly && can(action, otherModule),
    [can, readOnly],
  );
}
