/**
 * Which Smart Comms conversation is on screen right now, so a notification
 * about it does not pop up over it (owner request, 8 Dec 2026: "closest to
 * WhatsApp"). WhatsApp never toasts the chat you are reading: the message is
 * already in front of you, and when you have scrolled up the thread's own
 * jump arrow counts it. A pop-up there covered that arrow and repeated the
 * bubble beside it.
 *
 * Only the pop-up and its sound are skipped. The notification row is still
 * written and the badge still reloads; the thread reads it, and takes its alert
 * out of the bell, the moment it is seen (`tryMarkRead` in team-chat.tsx).
 *
 * Module state, not context: the shell that pops notifications up and the
 * thread that is open are far apart in the tree, and there is one screen.
 */
let openId: string | null = null;

/** The thread calls this on mount and with `null` on unmount. Returns the cleanup. */
export function markConversationOpen(groupId: string): () => void {
  openId = groupId;
  return () => {
    if (openId === groupId) openId = null;
  };
}

/** True when `linkUrl` opens the conversation that is open in a visible tab. */
export function isConversationOnScreen(linkUrl?: string | null): boolean {
  if (!openId || !linkUrl) return false;
  if (typeof document !== "undefined" && document.visibilityState === "hidden") return false;
  try {
    const u = new URL(linkUrl, "http://x");
    return u.pathname.replace(/\/+$/, "") === "/comms" && u.searchParams.get("channel") === openId;
  } catch {
    /* @silent:parse — a link that is not a URL is not this conversation: it pops up. */
    return false;
  }
}
