/**
 * The prompt that asks a user to turn push on, outside Settings, where they
 * will actually see it; and the line that says so when this device blocks it.
 *
 * ── WHY THIS EXISTS ────────────────────────────────────────────────────────
 *
 * Push has been fully built here for a long time: VAPID, key rotation, per-tenant
 * icons, an email fallback. The opt-in for it is a toggle inside
 * Notifications → Preferences, which is two navigations from anywhere anyone
 * works. So almost nobody has a registered device, and the entire push
 * pipeline (the one thing that reaches a person who is not looking at the
 * app) delivers to nobody.
 *
 * ── WHEN IT ASKS (owner decision, meeting 03/12/2026, B-11) ─────────────────
 *
 * "Ask for permission at a sensible moment, explain it in one line." The
 * sensible moment is a notification arriving in the app: the person has just
 * seen what an alert is, and the offer is to get that same thing when Praxis is
 * closed. It used to appear on page load, before anything had happened, and
 * "Not now" hid it for ever, which is how the CEO came to have no alerts.
 * "Not now" now waits two weeks.
 *
 * `Notification.requestPermission()` can be answered "denied", and denied is
 * close to permanent: we cannot ask again, and recovery means the user finding
 * browser site settings on their own. So the browser prompt is only ever raised
 * by a deliberate click on a control that has already said what it is for.
 *
 * ── WHEN IT IS BLOCKED ──────────────────────────────────────────────────────
 *
 * A device that has blocked notifications for this site is told so, in one
 * line, with what to do: the person otherwise believes alerts are on and simply
 * never comes. Do Not Disturb and Focus modes cannot be seen from a web page,
 * so the line names them too.
 *
 * It renders nothing when there is nothing to say: not supported, already
 * subscribed, no VAPID keypair on the deployment, or snoozed.
 */
import * as React from "react";
import { enablePushOnThisDevice, pushSupported } from "@/lib/push-sync";
import { useToast } from "@/components/ui/toast";
import { tr } from "@/lib/i18n";
import { NOTIFICATION_ARRIVED_EVENT } from "@/lib/use-notification-popups";

const SNOOZE_KEY = "praxis.push-enrol-snoozed-until";
/** The old "dismissed for ever" key. Read once and dropped. */
const LEGACY_DISMISS_KEY = "praxis.push-enrol-dismissed";
const SNOOZE_MS = 14 * 24 * 60 * 60_000;

function snoozed(): boolean {
  try {
    if (localStorage.getItem(LEGACY_DISMISS_KEY)) localStorage.removeItem(LEGACY_DISMISS_KEY);
    const until = Number(localStorage.getItem(SNOOZE_KEY));
    return Number.isFinite(until) && until > Date.now();
  } catch {
    /* @silent:storage — unreadable storage means we cannot tell whether they
       said "not now". Erring toward NOT nagging. */
    return true;
  }
}

function snooze(): void {
  try {
    localStorage.setItem(SNOOZE_KEY, String(Date.now() + SNOOZE_MS));
  } catch {
    /* @silent:storage — it will simply ask again at the next arrival. */
  }
}

const BellGlyph = () => (
  <svg
    width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden
  >
    <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
    <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
  </svg>
);

type Mode = "offer" | "blocked";

/** What to show at an arrival, or null for nothing. */
async function modeNow(): Promise<Mode | null> {
  if (!pushSupported() || snoozed()) return null;
  if (Notification.permission === "denied") return "blocked";
  if (Notification.permission === "granted") {
    // Granted and subscribed: nothing to fix. Granted but no subscription is a
    // lapse the boot sync (push-sync) repairs on its own.
    return null;
  }
  try {
    const reg = await navigator.serviceWorker.ready;
    if (await reg.pushManager.getSubscription()) return null;
  } catch {
    /* @silent:teardown — no service worker registration to inspect, so
       there is nothing this banner could switch on. */
    return null;
  }
  return "offer";
}

export function PushEnrolmentBanner() {
  const toast = useToast();
  const [mode, setMode] = React.useState<Mode | null>(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    let live = true;
    const onArrive = () => {
      void modeNow().then((m) => {
        if (live && m) setMode((cur) => cur ?? m);
      });
    };
    window.addEventListener(NOTIFICATION_ARRIVED_EVENT, onArrive);
    return () => {
      live = false;
      window.removeEventListener(NOTIFICATION_ARRIVED_EVENT, onArrive);
    };
  }, []);

  if (!mode) return null;

  const close = () => {
    setMode(null);
    snooze();
  };

  async function enable() {
    setBusy(true);
    const res = await enablePushOnThisDevice();
    setBusy(false);
    if (res.ok) {
      setMode(null);
      toast.success(tr("This device will now get alerts, even when the app is closed."));
      return;
    }
    if (res.reason === "denied") {
      // Nothing to retry: only browser settings can undo this. Say what to do.
      setMode("blocked");
      return;
    }
    if (res.reason === "unconfigured") {
      close();
      toast.info(tr("Push isn't set up on this workspace yet."));
      return;
    }
    // "dismissed" or "failed": both recoverable, so the banner stays.
    toast.error(tr("Couldn't turn on alerts. Try again in a moment."));
  }

  return (
    <div
      role="region"
      aria-label={mode === "blocked" ? tr("Alerts Blocked") : tr("Turn On Alerts")}
      className="fixed inset-x-3 bottom-3 z-40 mx-auto max-w-md rounded-xl border border-border bg-card p-3 shadow-lg sm:inset-x-auto sm:left-4"
    >
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex-none text-primary-ink">
          <BellGlyph />
        </span>
        <div className="min-w-0 flex-1">
          {mode === "blocked" ? (
            <p className="text-sm text-foreground">
              {tr("This device blocks alerts from this app. Allow notifications for this site in your browser settings, and check Do Not Disturb or Focus.")}
            </p>
          ) : (
            <p className="text-sm text-foreground">
              {tr("Get alerts like this on this device, even when the app is closed.")}
            </p>
          )}
          <div className="mt-2.5 flex items-center gap-2">
            {mode === "offer" && (
              <button
                type="button"
                onClick={enable}
                disabled={busy}
                className="rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {busy ? tr("Turning on…") : tr("Turn On Alerts")}
              </button>
            )}
            <button
              type="button"
              onClick={close}
              className="rounded-md px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              {mode === "blocked" ? tr("Got It") : tr("Not Now")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
