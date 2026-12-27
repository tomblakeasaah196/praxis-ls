/**
 * Two active services on one card AND one flow would read as ONE chip in a
 * quote request (meeting 6, PR 2): the wizards fall back to their names, but the
 * tenant should know. A person may close it (FIL-07): it stays closed for them
 * for those services, and comes back for any other clash.
 */
import * as React from "react";
import type { serviceScope } from "@shared";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { useToast } from "@/components/ui/toast";
import { tr } from "@/lib/i18n";
import { fetchShellPrefs, saveShellPrefs } from "@/lib/preferences";
import { placementLabel } from "@/lib/quote-request-api";
import { errMsg, useResource } from "@/lib/use-resource";

type Clash = ReturnType<typeof serviceScope.collisions>[number];

/** The services that clash, whatever order they are listed in. */
const keyOf = (c: Clash) => `service-clash:${[...c.ids].sort().join(",")}`;

export function ServiceClashNotice({ clashes, nameOf }: { clashes: Clash[]; nameOf: (id: string) => string }) {
  const prefs = useResource(() => fetchShellPrefs(), [], { fresh: true });
  const [closedNow, setClosedNow] = React.useState<string[]>([]);
  const toast = useToast();
  // Nothing until the choice is read, so a closed banner does not flash up. A
  // failed read shows it: a warning is better seen twice than not at all.
  if (prefs.loading) return null;
  const closed = [...(prefs.data?.dismissedNotices ?? []), ...closedNow];
  const shown = clashes.filter((c) => !closed.includes(keyOf(c)));
  if (!shown.length) return null;

  async function dismiss() {
    const keys = shown.map(keyOf);
    setClosedNow((s) => [...s, ...keys]);
    try {
      await saveShellPrefs({ dismissedNotices: [...new Set([...closed, ...keys])].slice(-50) });
    } catch (e) {
      toast.error(errMsg(e));
    }
  }

  return (
    <Callout
      tone="warn"
      title={tr("Quote requests cannot tell these apart")}
      className="mb-4"
      action={
        <Button type="button" size="sm" variant="ghost" onClick={() => void dismiss()}>
          {tr("Dismiss")}
        </Button>
      }
    >
      <ul className="space-y-0.5">
        {shown.map((c) => (
          <li key={`${c.mode}-${c.flow}`}>
            <span className="font-medium">{placementLabel(c.mode, c.flow)}</span>: {c.ids.map(nameOf).join(", ")}
          </li>
        ))}
      </ul>
      <p className="mt-1">
        {tr("A client picks a card, then a flow. Services sharing both are offered by name instead. Change the card or the territory of one of them so each has its own place.")}
      </p>
    </Callout>
  );
}
