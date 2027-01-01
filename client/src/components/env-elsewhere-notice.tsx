/**
 * Says so when another Praxis window switches TEST or LIVE (live QA-7,
 * 08/12/2026).
 *
 * The last environment chosen anywhere is in localStorage, which every window of
 * the origin shares, the installed app included. `token-store` holds each window
 * to the environment its banner shows, through reloads too, so a switch elsewhere
 * no longer moves this window's requests; this notice is the other half, so
 * nobody wonders why two windows disagree. It draws nothing until it speaks,
 * through the toast.
 *
 * Mounted once, inside `<ToastProvider>` in `main.tsx`.
 */
import * as React from "react";
import { useToast } from "@/components/ui/toast";
import { tr } from "@/lib/i18n";
import { ENV_ELSEWHERE_EVENT } from "@/lib/token-store";

export function EnvElsewhereNotice() {
  const toast = useToast();
  React.useEffect(() => {
    const onElsewhere = (e: Event) => {
      const { theirs } = (e as CustomEvent<{ ours: string; theirs: string }>).detail;
      toast.info(
        theirs === "live"
          ? tr("Another Praxis window switched to LIVE. This window stays in TEST.")
          : tr("Another Praxis window switched to TEST. This window stays in LIVE."),
        { duration: 12000 },
      );
    };
    window.addEventListener(ENV_ELSEWHERE_EVENT, onElsewhere);
    return () => window.removeEventListener(ENV_ELSEWHERE_EVENT, onElsewhere);
  }, [toast]);
  return null;
}
