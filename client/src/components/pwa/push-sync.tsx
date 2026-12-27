/**
 * Mounted once at the app root: re-registers this device's push subscription for
 * whoever is signed in, and again whenever the service worker reports that the
 * browser rotated the subscription out from under us while a tab was open.
 *
 * AFTER THE SIGN-IN, not at the boot (meeting of 26/12/2026). The app root is there
 * before anybody signs in, so the question went out without a session, was answered
 * 401, and was never asked again: a person who signed in on that page had a device
 * the server did not know, and a second person on the same device received nothing
 * while the first one's alerts kept ringing there.
 *
 * The reasoning — why a subscription needs re-registering at all, and why the
 * service worker cannot do it itself — is in lib/push-sync.ts, which holds the
 * logic. This file is only the mount point.
 */
import * as React from "react";
import { useAuth } from "@/app/auth/auth-context";
import { syncPushSubscription } from "@/lib/push-sync";

export function PushSync() {
  const { status, user } = useAuth();
  const person = status === "authed" ? user?.user_id : undefined;

  React.useEffect(() => {
    if (!person) return;
    let live = true;
    void syncPushSubscription();

    if (typeof navigator === "undefined" || !navigator.serviceWorker) return;
    const onMessage = (event: MessageEvent) => {
      const msg = event.data as { type?: string } | null;
      if (!live || !msg || msg.type !== "PUSH_SUBSCRIPTION_CHANGED") return;
      // Re-read from the registration rather than trusting the posted copy:
      // whatever the worker ended up with is the truth, and it is one call away.
      void syncPushSubscription();
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () => {
      live = false;
      navigator.serviceWorker.removeEventListener("message", onMessage);
    };
  }, [person]);

  return null;
}
