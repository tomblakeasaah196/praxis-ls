/**
 * Back to Help · Step 4 (doc/HELP_CENTER.md §3): the way back to the step a
 * reader left when they followed its link to a screen. Bottom of the screen on
 * a desktop; above the floating button on a phone.
 *
 * Shown while the reader is on the screen the link opened (or a record under
 * it), gone once they press it or dismiss it. It returns to where they were
 * reading: the Help Center page at that step, or the panel at that step.
 */
import * as React from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { tr, tv } from "@/lib/i18n";
import { helpHref } from "./help-api";
import { WAY_BACK_EVENT, clearWayBack, openHelp, readWayBack, type WayBack } from "./help-bus";

const pathOf = (to: string) => to.split(/[?#]/)[0].replace(/\/+$/, "") || "/";

export function BackToHelp() {
  const location = useLocation();
  const navigate = useNavigate();
  const [way, setWay] = React.useState<WayBack | null>(() => readWayBack());

  React.useEffect(() => {
    const sync = () => setWay(readWayBack());
    window.addEventListener(WAY_BACK_EVENT, sync);
    return () => window.removeEventListener(WAY_BACK_EVENT, sync);
  }, []);

  if (!way) return null;
  const here = pathOf(location.pathname);
  const there = pathOf(way.to);
  if (here.startsWith("/help") || !(here === there || here.startsWith(`${there}/`))) return null;

  const label = way.step ? tv("Back to Help · Step {{n}}", { n: way.step }) : tr("Back to Help");
  const goBack = () => {
    clearWayBack();
    if (way.from === "panel") openHelp({ id: way.id, step: way.step });
    else navigate(helpHref(way.id, way.step));
  };

  return (
    <div className="fixed bottom-[calc(max(6rem,var(--fab-floor,0px))+4.5rem)] left-1/2 z-40 flex -translate-x-1/2 items-center gap-1 rounded-full border border-border bg-card py-1 pl-1 pr-1 shadow-lg md:bottom-6">
      <button
        type="button"
        onClick={goBack}
        className="rounded-full px-3 py-1.5 text-sm font-medium text-primary-ink transition-colors hover:bg-accent"
      >
        {label}
      </button>
      <button
        type="button"
        onClick={clearWayBack}
        aria-label={tr("Dismiss Back to Help")}
        className="grid h-7 w-7 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      >
        <svg viewBox="0 0 24 24" width={14} height={14} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" aria-hidden>
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </div>
  );
}

export default BackToHelp;
