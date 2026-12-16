/**
 * Opening one message of a conversation, however far back it is (owner,
 * 16 Dec 2026: "clicking an image here does not link to the exact message
 * scrolling to it so we can see it").
 *
 * A shared photo's "Show in Chat", a reply's quote and a notification all land
 * here. The thread holds the latest page and whatever older pages the reader
 * scrolled back through (thread-pages.ts). A message on those pages is scrolled
 * to at once. One older than all of them is fetched in ONE read that reaches
 * back to it from the oldest message held (`through_id`), so it joins the held
 * pages with no gap, and is scrolled to when it is drawn. Either way it is
 * marked for a moment so the eye finds it.
 *
 * The pure half lives here, testable without a DOM; team-chat.tsx does the
 * scrolling.
 */

/** How long the message is marked once the thread lands on it. */
export const FLASH_MS = 2200;

/** The address of one message: the chat page reads both params. */
export function messageHref(groupId: string, messageId: string): string {
  return `/comms?channel=${encodeURIComponent(groupId)}&message=${encodeURIComponent(messageId)}`;
}

export type JumpPlan =
  /** On a page the thread holds: scroll to it. */
  | { kind: "scroll" }
  /** Older than every held page: read back to it from the oldest held message. */
  | { kind: "fetch"; beforeId: string | null };

export function planJump(heldIds: readonly string[], messageId: string): JumpPlan {
  if (heldIds.includes(messageId)) return { kind: "scroll" };
  return { kind: "fetch", beforeId: heldIds.length ? heldIds[0] : null };
}

/**
 * The pane's new scrollTop to put a message a third of the way down, so the
 * message before it is on screen too (the jump to a mention does the same).
 * Measured from the two rectangles, so only the thread pane moves and never
 * the page around it (scrollIntoView would move both).
 */
export function scrollTopFor(
  pane: { scrollTop: number; top: number; clientHeight: number },
  target: { top: number },
): number {
  return Math.max(0, pane.scrollTop + target.top - pane.top - pane.clientHeight / 3);
}

/** The thread's node for one message (`data-message-id` on the bubble). */
export function messageSelector(id: string): string {
  const safe = typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(id) : id.replace(/["\\]/g, "\\$&");
  return `[data-message-id="${safe}"]`;
}
