/**
 * Listens for the server's "this is the build I serve" (APP-01) and, a while
 * after the app has opened, asks the service worker to fetch the rest of the
 * build in the background. Draws nothing. See lib/build-watch.ts.
 */
import * as React from "react";
import { useAuth } from "@/app/auth/auth-context";
import { getCommsSocket } from "@/lib/comms-socket";
import { askToWarm, onBuildAnnounced } from "@/lib/build-watch";

/** Long enough that the first screen has loaded and settled on a phone. */
const WARM_AFTER_MS = 20_000;

export function BuildWatcher() {
  const { status, user } = useAuth();
  const authed = status === "authed" && !!user;

  React.useEffect(() => {
    if (!authed) return;
    const s = getCommsSocket();
    const onBuild = (p: { build?: string | null }) => onBuildAnnounced(p);
    s.on("app:build", onBuild);
    return () => {
      s.off("app:build", onBuild);
    };
  }, [authed]);

  React.useEffect(() => {
    const t = window.setTimeout(() => {
      const idle = (window as Window & { requestIdleCallback?: (cb: () => void) => number }).requestIdleCallback;
      if (idle) idle(() => askToWarm());
      else askToWarm();
    }, WARM_AFTER_MS);
    return () => window.clearTimeout(t);
  }, []);

  return null;
}
