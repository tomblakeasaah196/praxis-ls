/**
 * SERVICE TYPES ARE CHANGED ON LIVE ONLY (OPS-01, owner's decision, 23 Dec
 * 2026). An operations file asked for other fields in Test than in Live, so
 * Test now takes every service type from Live as it changes: its names,
 * reference letters, container setting, file form and milestone chain. The
 * server refuses a change made in Test (`SERVICE_TYPES_LIVE_ONLY`,
 * src/modules/operations/_shared/live-service-types.js); this is the screens'
 * half, so a button it would refuse is not offered in the first place.
 *
 * What stays Test's own keeps its buttons there: the costing lines of a
 * service, its website page, the scheduling policy, and giving a chain to open
 * files. Ask `useCan` for those, not `useLiveOnly`.
 *
 * Switching environment reloads the app, so reading the store at render is
 * enough; nothing here needs to subscribe.
 */
import * as React from "react";
import { Callout } from "@/components/ui/callout";
import { tr } from "@/lib/i18n";
import type { GrantAction } from "@/lib/nav-access";
import { tokenStore } from "@/lib/token-store";

export function serviceTypesReadOnly(): boolean {
  return tokenStore.getEnv() === "sandbox";
}

type Can = (action: GrantAction, otherModule?: string) => boolean;

/** Wrap a `useCan` predicate so every action answers no in Test. */
export function useLiveOnly(can: Can): Can {
  const readOnly = serviceTypesReadOnly();
  return React.useCallback(
    (action: GrantAction, otherModule?: string) => !readOnly && can(action, otherModule),
    [can, readOnly],
  );
}

/** Says why the buttons are missing, at the top of each screen that lost them. */
export function ServiceTypesLiveNote({ className }: { className?: string }) {
  if (!serviceTypesReadOnly()) return null;
  return (
    <Callout tone="info" className={className}>
      {tr("Service types are the same in Live and Test, and are changed in Live. Switch to Live to make changes.")}
    </Callout>
  );
}
