/**
 * Where an alert takes the reader (owner, 31/12/2026).
 *
 * Pressing "Website message MSG-7E9KNTH3" in the bell opened Mail and left the
 * reader to find the email: the list stayed on their own mailbox while the
 * email was in info@, and with Mail already open nothing happened at all. An
 * alert now goes where the email is: its mailbox, its folder, its row, and the
 * email itself on the right.
 */
import type { MailFolder, MailStream, ThreadDetail } from "@/lib/mail-api";

/** What an address asks Mail to open: a conversation, or a mailbox ("12 more new messages in info@"). */
export type Asked = { thread: string | null; followUp: boolean; mailbox: string | null };

/** Taken off the address once read, so a reload or Back does not open it again. */
const KEYS = ["thread", "followup", "mailbox"];

export function askedIn(search: string): Asked | null {
  const p = new URLSearchParams(search);
  const thread = p.get("thread");
  const mailbox = p.get("mailbox");
  if (!thread && !mailbox) return null;
  return { thread, mailbox, followUp: Boolean(thread) && p.get("followup") === "1" };
}

export function withoutAsked(search: string): string {
  const p = new URLSearchParams(search);
  for (const key of KEYS) p.delete(key);
  return p.toString();
}

export type Place = { connectionId: string; folder: MailFolder; stream?: MailStream };

export const inboxOf = (connectionId: string, stream: MailStream = "HUMAN"): Place => ({ connectionId, folder: "INBOX", stream });

/** The folders the rail has a row for. A draft on a conversation is in Drafts, not in a folder of it. */
const FOLDERS = new Set<string>(["INBOX", "SENT", "ARCHIVE", "SPAM", "TRASH"]);

/**
 * The folder a conversation is read in: where the newest email somebody wrote
 * to us is, because that is the one the alert is about. One we only ever wrote
 * in is where our own newest email is.
 */
export function placeOf(t: ThreadDetail): Place {
  const filed = t.messages.filter((m) => FOLDERS.has(m.folder));
  const newest = (list: typeof filed) =>
    list.reduce<(typeof filed)[number] | null>((a, m) => (a && (a.received_at ?? "") >= (m.received_at ?? "") ? a : m), null);
  const folder = (newest(filed.filter((m) => m.direction === "IN")) ?? newest(filed))?.folder ?? "INBOX";
  // Inbox and Notices are one folder on the server, split by who writes.
  return folder === "INBOX" ? inboxOf(t.email_connection_id, t.stream) : { connectionId: t.email_connection_id, folder };
}
