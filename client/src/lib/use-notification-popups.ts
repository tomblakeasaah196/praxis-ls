/**
 * Every new notification pops up (owner decision, meeting 03/12/2026, B-11:
 * the CEO had to open the bell to find out anything had happened).
 *
 * Two ways a notification reaches an open tab, and both pop up:
 *
 *   · LIVE: the server announces it on the user's socket the moment it is
 *     written (use-live-notifications). The shell calls `popUp` for it.
 *   · CATCH-UP: the 60-second badge poll finds MORE unread than last time
 *     (the socket was down, the tab was asleep). The newest unread are read
 *     and any not already shown pop up. The first count READ from the server
 *     is the baseline (`null` until then): a backlog is the bell's job, not a
 *     burst of pop-ups on load. The first live version took the 0 shown before
 *     the first answer as the baseline, so every page load popped the newest
 *     three unread up as if new (found on the live site, 04/12/2026).
 *
 * Two exceptions: a chat message in the conversation open on screen does not
 * pop up, as in WhatsApp (lib/open-conversation.ts); and nothing does while this
 * person shows a window in a call, where the others would read it
 * (lib/window-shown.ts).
 *
 * The pop-up is small, says what arrived, and opens it. Only an INTERRUPT also
 * makes a sound: that is the user's own per-category choice resolved on the
 * server (rules/notification-interrupt.js), not a judgement made here.
 */
import * as React from "react";
import { useToast } from "@/components/ui/toast";
import { tenant } from "./api-client";
import { tr, tv } from "./i18n";
import { notificationLink } from "./notification-link";
import { isConversationOnScreen } from "./open-conversation";
import { alertOf } from "./server-words";
import { useCanOpenRoute } from "./route-access";
import { playOnce, tierFor } from "./notif-sound";
import type { LiveNotification } from "./use-live-notifications";
import { aWindowIsShown, listenForShownWindows } from "./window-shown";

/** Fired when a notification pops up: the moment to offer alerts on this
 *  device (components/pwa/push-enrolment-banner.tsx). */
export const NOTIFICATION_ARRIVED_EVENT = "praxis:notification-arrived";

export type PopUpNotification = Pick<
  LiveNotification,
  "notification_id" | "title" | "body" | "title_fr" | "body_fr" | "event_type_key" | "link_url" | "entity_ref" | "priority" | "interrupt"
>;

/** How many the catch-up shows at once: a mail sync landing twenty is a bell
 *  to open, not twenty toasts. */
const CATCH_UP_MAX = 3;
/** Ids already shown, bounded: a tab stays open for a working week. */
const SEEN_CAP = 300;

export function useNotificationPopups(
  unreadCount: number | null,
  openInApp: (url: string) => void,
): (n: PopUpNotification) => void {
  const toast = useToast();
  const seen = React.useRef(new Set<string>());
  const openRef = React.useRef(openInApp);
  openRef.current = openInApp;
  // A notification about a screen this person cannot open is not shown at all
  // (owner, 08/12/2026: "he should not even see the module at all"). The bell
  // and the catch-up read below are cut on the server; the LIVE one arrives on
  // the socket as it was written, so it is asked here. Held in a ref so a
  // changed grant does not rebuild `popUp`.
  const canOpen = useCanOpenRoute();
  const canOpenRef = React.useRef(canOpen);
  canOpenRef.current = canOpen;

  const popUp = React.useCallback(
    (n: PopUpNotification) => {
      const id = n?.notification_id;
      if (!id || seen.current.has(id)) return;
      const target = notificationLink(n);
      if (target && !canOpenRef.current(target.url)) return;
      if (seen.current.size >= SEEN_CAP) seen.current.delete(seen.current.values().next().value as string);
      seen.current.add(id);
      // A message in the chat being read is already on screen (lib/open-conversation.ts).
      if (isConversationOnScreen(n.link_url)) return;
      const tier = tierFor(n);
      playOnce(tier, id);
      // Others may be looking at this very window: it waits in the bell.
      if (aWindowIsShown()) return;
      // A preview, not the whole message: the pop-up points at the thing. A
      // colon, never a dash (CLAUDE.md rule six).
      // On one line there: a dot stands between the two an alert may have.
      const said = alertOf(n);
      const line = said.body.replace(/\n/g, " · ");
      // One colon to a line: a French headline may already have its own.
      const preview = !line ? said.title : /\s: /.test(said.title) ? `${said.title}. ${line}` : tv("{{label}}: {{value}}", { label: said.title, value: line });
      toast.info(preview.length > 140 ? `${preview.slice(0, 139)}…` : preview, {
        open: target ? { label: tr("Open"), onOpen: () => openRef.current(target.url) } : undefined,
        duration: tier === "silent" ? 6_000 : 9_000,
      });
      window.dispatchEvent(new CustomEvent(NOTIFICATION_ARRIVED_EVENT));
    },
    [toast],
  );

  React.useEffect(listenForShownWindows, []);

  const last = React.useRef<number | null>(null);
  React.useEffect(() => {
    if (unreadCount === null) return;
    const before = last.current;
    last.current = unreadCount;
    if (before === null || unreadCount <= before) return;
    const fresh = Math.min(CATCH_UP_MAX, unreadCount - before);
    void tenant<LiveNotification[]>(`/notifications?unread=true&limit=${fresh}`)
      .then((rows) => {
        if (!Array.isArray(rows)) return;
        // Oldest first, so they stack in the order they happened.
        for (const n of [...rows].reverse()) popUp(n);
      })
      .catch(() => {
        /* @silent:teardown — the badge already moved; the pop-up is the extra. */
      });
  }, [unreadCount, popUp]);

  return popUp;
}
