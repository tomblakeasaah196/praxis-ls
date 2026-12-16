import type { ChatCall, CommMessage, GroupEvent, ThreadLinks, ThreadPage } from "@/lib/smartcomm-api";

/**
 * Older pages of a conversation, held beside the latest one.
 *
 * ── WHY THIS EXISTS (8 Dec 2026) ─────────────────────────────────────────────
 *
 * A chat opened on its latest 50 messages and that was all of it: scrolling to
 * the top did nothing, and anything older was unreachable from the screen. The
 * thread now loads the page before the oldest message it holds as the reader
 * nears the top, the way every chat application does.
 *
 * ── TWO HALVES, ONE VIEW ─────────────────────────────────────────────────────
 *
 * The LATEST page stays what it was: one read, reloaded on every socket event
 * and on the 8-second poll, so ticks, reactions, edits and arrivals keep
 * landing exactly as before. Reloading every older page as well would multiply
 * that traffic by however far back the reader has gone. The HISTORY is the rest:
 * the older pages, and every message a reload pushed off the latest page, so a
 * reader looking at message 60 does not lose it when message 101 arrives.
 *
 * Merged by id, the latest copy winning: a message on both is the latest
 * page's, which is the fresh one. A copy only in the history keeps the state it
 * had when it was last on a page the screen re-reads.
 *
 * ── THE GAP ──────────────────────────────────────────────────────────────────
 *
 * If more than a page of messages lands between two reads (a laptop asleep, a
 * socket down through a busy hour), the new latest page shares nothing with the
 * history and there are messages between the two that nobody has fetched.
 * Drawing both would present that hole as a conversation. The history is
 * dropped instead, and the thread is the latest page again with Load Earlier
 * Messages above it: the honest state.
 */
export type ThreadHistory = {
  messages: CommMessage[];
  calls: ChatCall[];
  /** The group's change lines on the held pages (15400). Absent on a history
   *  built before they existed, so every read below treats it as optional. */
  events?: GroupEvent[];
  /** The link cards of the held pages, by URL (each page brings its own). */
  links: ThreadLinks;
  /** An older page than the oldest held exists. */
  hasMore: boolean;
};

const time = (iso?: string | null) => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(t) ? 0 : t;
};

/**
 * `older`, then `newer`, each message once. Where a message is on both, it
 * keeps its place and takes the copy from `prefer`.
 *
 * Never re-sorted. Every list here is already in the server's order (time,
 * then id, at microsecond precision this screen never sees), and the older
 * list is wholly before the newer one, so concatenating keeps that order
 * exactly where a sort on the JSON times could not.
 */
export function joinMessages(
  older: CommMessage[] | null | undefined,
  newer: CommMessage[] | null | undefined,
  prefer: "older" | "newer" = "newer",
): CommMessage[] {
  const a = older || [];
  const b = newer || [];
  const inB = new Map(b.map((m) => [m.message_id, m]));
  const inA = new Set(a.map((m) => m.message_id));
  if (prefer === "newer") return [...a.filter((m) => !inB.has(m.message_id)), ...b];
  return [...a, ...b.filter((m) => !inA.has(m.message_id))];
}

/** Every call in the lists, once, a later list's copy winning, by time. */
export function mergeCalls(...lists: (ChatCall[] | null | undefined)[]): ChatCall[] {
  const byId = new Map<string, ChatCall>();
  for (const list of lists) for (const c of list || []) byId.set(c.call_id, c);
  return [...byId.values()].sort((a, b) => time(a.started_at) - time(b.started_at));
}

/** Every change line in the lists, once, a later list's copy winning, by time. */
export function mergeEvents(...lists: (GroupEvent[] | null | undefined)[]): GroupEvent[] {
  const byId = new Map<string, GroupEvent>();
  for (const list of lists) for (const e of list || []) byId.set(e.event_id, e);
  return [...byId.values()].sort((a, b) => time(a.created_at) - time(b.created_at));
}

/** An older page has arrived: it joins the history, and says if there is another. */
export function addOlderPage(history: ThreadHistory | null, page: ThreadPage): ThreadHistory {
  return {
    messages: joinMessages(page.messages, history?.messages, "older"),
    calls: mergeCalls(history?.calls, page.calls),
    events: mergeEvents(history?.events, page.events),
    links: { ...history?.links, ...page.links },
    hasMore: !!page.has_more,
  };
}

/**
 * The latest page was re-read. What the previous read held joins the history,
 * so nothing a reload pushes off the latest page leaves the screen. Null when
 * there is no history to keep, or when keeping it would draw a gap.
 */
export function absorbLatest(
  history: ThreadHistory | null,
  previous: ThreadPage | null | undefined,
  next: ThreadPage | null | undefined,
): ThreadHistory | null {
  if (!history || !next) return history;
  if (previous && previous.group_id && next.group_id && previous.group_id !== next.group_id) return null;
  const held = joinMessages(history.messages, previous?.messages, "newer");
  if (next.has_more && next.messages.length) {
    const ids = new Set(held.map((m) => m.message_id));
    if (!next.messages.some((m) => ids.has(m.message_id))) return null;
  }
  return {
    ...history,
    messages: held,
    calls: mergeCalls(history.calls, previous?.calls),
    events: mergeEvents(history.events, previous?.events),
    links: { ...history.links, ...previous?.links },
  };
}

/** What the thread draws: the history under the latest page, latest winning. */
export function threadView(history: ThreadHistory | null, latest: ThreadPage | null | undefined) {
  // No history: exactly the latest page, as the thread was before paging.
  if (!history) {
    return {
      messages: latest?.messages || [],
      calls: latest?.calls || [],
      events: latest?.events || [],
      links: latest?.links || undefined,
      hasMore: !!latest?.has_more,
    };
  }
  return {
    messages: joinMessages(history.messages, latest?.messages, "newer"),
    calls: mergeCalls(history.calls, latest?.calls),
    events: mergeEvents(history.events, latest?.events),
    links: { ...history.links, ...latest?.links },
    hasMore: history.hasMore,
  };
}

/** Start loading the page before this one when the reader is this close to the top. */
export const LOAD_OLDER_PX = 320;

/**
 * A page re-read around a message the reader changed (a reaction, a star, an
 * edit, a delete) when that message is only in the history: the latest page's
 * reload cannot see it, so without this the change landed and the bubble did
 * not move. Fresh copies win; how far back the history goes does not change.
 */
export function refreshHeld(history: ThreadHistory | null, page: ThreadPage): ThreadHistory | null {
  if (!history) return history;
  const fresh = new Map(page.messages.map((m) => [m.message_id, m]));
  return {
    ...history,
    // In place: a page around one message also carries messages the history
    // does not hold (the latest page's), and those are not its to add.
    messages: history.messages.map((m) => fresh.get(m.message_id) || m),
    calls: mergeCalls(history.calls, page.calls),
    events: mergeEvents(history.events, page.events),
    links: { ...history.links, ...page.links },
  };
}

/**
 * A change somebody else made, from the realtime payload, applied to a held
 * message. The same object back when the message is not held, so a caller can
 * tell nothing moved.
 */
export function patchHeld(
  history: ThreadHistory | null,
  messageId: string | null | undefined,
  patch: Partial<CommMessage>,
): ThreadHistory | null {
  if (!history || !messageId || !history.messages.some((m) => m.message_id === messageId)) return history;
  return {
    ...history,
    messages: history.messages.map((m) => (m.message_id === messageId ? { ...m, ...patch, message_id: m.message_id } : m)),
  };
}
