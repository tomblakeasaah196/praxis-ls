/**
 * The pure half of team chat's WhatsApp behaviour (owner decisions,
 * 8 Dec 2026): which chat goes first, and what the thread draws in what order.
 * Kept apart from `team-chat.tsx` so it is testable without a socket, a router
 * or a DOM. The why of each rule is in that file's header.
 */
import type {
  ChatCall,
  Channel,
  CommAttachment,
  CommMessage,
  GroupEvent,
  PostedAttachment,
} from "@/lib/smartcomm-api";
import type { QueuedSend } from "./composer";

/**
 * The call events the server pushes to a PERSON (smartcomm.call.service
 * `rtToUser`): a call starting, connecting or ending. Any of them moves a chat
 * in the list and puts a line in its thread.
 */
export const CALL_EVENTS = [
  "call:ringing",
  "call:ringing_sent",
  "call:accepted",
  "call:ended",
  "call:no_answer",
  "call:cancelled",
  "call:declined",
  // A call that came while the person was on another one: it never rings.
  "call:busy",
  // A group's: it calls me, somebody came or went, it is over.
  "call:group_ringing",
  "call:group_progress",
  "call:group_ended",
] as const;

const at = (iso?: string | null): number => {
  if (!iso) return -Infinity;
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? -Infinity : t;
};

/** When a chat last had something happen in it, as far as this screen knows. */
export function activityOf(c: Channel, bumpedAt?: string | null): number {
  return Math.max(
    at(c.last_activity_at),
    at(c.last_message?.created_at),
    at(c.last_call?.started_at),
    at(bumpedAt),
    at(c.created_at),
  );
}

/**
 * Pinned first, then newest activity first. The server already sorts this
 * way; sorting again here is what lets a message you JUST sent move its chat
 * before the list's reload comes back. A stable sort, so chats with no
 * activity keep the server's order between them.
 */
export function orderChannels(channels: Channel[], bumped: Record<string, string> = {}): Channel[] {
  return channels
    .map((c, i) => ({ c, i, t: activityOf(c, bumped[c.group_id]) }))
    .sort(
      (a, b) =>
        Number(!!b.c.is_pinned) - Number(!!a.c.is_pinned) ||
        (b.t === a.t ? a.i - b.i : b.t > a.t ? 1 : -1),
    )
    .map((x) => x.c);
}

/** A message this screen has sent and the server has not confirmed. */
export type PendingSend = QueuedSend & {
  created_at: string;
  state: "SENDING" | "FAILED";
  /** Why a FAILED send failed, in the server's words (audit K18). */
  reason?: string;
};

function attachmentOf(a: PostedAttachment): CommAttachment {
  if (a.attachment_kind === "ERP") {
    return { attachment_kind: "ERP", erp_kind: a.erp_kind, erp_id: a.erp_id, erp_label: a.erp_label || null };
  }
  return {
    attachment_kind: a.attachment_kind,
    vault_id: a.vault_id || null,
    media_id: a.media_id || null,
    media_kind: a.kind || null,
    filename: a.filename || null,
    content_type: a.content_type || null,
    size_bytes: a.size_bytes ?? null,
    width: a.width ?? null,
    height: a.height ?? null,
    duration_ms: a.duration_ms ?? null,
    waveform: a.waveform ?? null,
    is_voice_note: a.is_voice_note ?? null,
  };
}

/** The bubble a pending send draws: the reader's own, at the time they sent it. */
export function pendingAsMessage(p: PendingSend, meId: string, groupId: string): CommMessage {
  return {
    message_id: `pending:${p.client_ref}`,
    group_id: groupId,
    sender_user_id: meId,
    body: p.body || null,
    created_at: p.created_at,
    reply_to_message_id: p.reply_to,
    client_ref: p.client_ref,
    attachments: p.attachments.map(attachmentOf),
    reactions: [],
  };
}

export type TimelineItem =
  | { kind: "message"; key: string; at: string | null; message: CommMessage }
  | { kind: "call"; key: string; at: string; call: ChatCall }
  | { kind: "event"; key: string; at: string; event: GroupEvent }
  | { kind: "pending"; key: string; at: string; pending: PendingSend };

/**
 * Messages, calls and a group's change lines in the order they happened, then
 * whatever is still
 * sending, at the bottom where the reader put it.
 *
 * A pending send the server has already stored (its `client_ref` is on a
 * message of the page) is dropped here, so the bubble is never drawn twice and
 * never blinks out between "the post answered" and "the reload landed".
 */
export function buildTimeline(
  messages: CommMessage[],
  calls: ChatCall[],
  pending: PendingSend[],
  events: GroupEvent[] = [],
): TimelineItem[] {
  const out: TimelineItem[] = [];
  // Calls and change lines are both "things that happened between messages":
  // one sorted list of them, slotted in before the first message after each.
  type Between = Extract<TimelineItem, { kind: "call" | "event" }>;
  const between: Between[] = [
    ...calls.map((c): Between => ({ kind: "call", key: `call:${c.call_id}`, at: c.started_at, call: c })),
    ...events.map((e): Between => ({ kind: "event", key: `event:${e.event_id}`, at: e.created_at, event: e })),
  ].sort((a, b) => at(a.at) - at(b.at));
  let ci = 0;
  for (const m of messages) {
    while (ci < between.length && at(between[ci].at) <= at(m.created_at)) out.push(between[ci++]);
    out.push({ kind: "message", key: m.message_id, at: m.created_at || null, message: m });
  }
  for (; ci < between.length; ci++) out.push(between[ci]);
  const stored = new Set(messages.map((m) => m.client_ref).filter(Boolean));
  for (const p of pending) {
    if (stored.has(p.client_ref)) continue;
    out.push({ kind: "pending", key: `pending:${p.client_ref}`, at: p.created_at, pending: p });
  }
  return out;
}

/**
 * "14:02", the same as the bubbles. Pinned to en-GB and 24 hours (audit K15):
 * with the workstation's locale, a US machine read "02:02 PM" beside a call
 * line that said "14:02".
 */
export function timeShort(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false });
}
