/**
 * The console's Support list (owner, 21/12/2026): what the list endpoint adds
 * to a ticket row (support.service.js LIST_SELECT), and whose turn it is.
 */
import type { SupportTicket, TicketStatus } from "./types";

/** What the list endpoint adds to a ticket row (support.service.js LIST_SELECT). */
export type SupportListRow = SupportTicket & {
  reply_count?: number | null;
  note_count?: number | null;
  last_reply_at?: string | null;
  last_reply_side?: "TENANT" | "PRAXIS" | null;
  attachment_count?: number | null;
};

export const RESOLVED: TicketStatus[] = ["SHIPPED", "DECLINED"];

/** Praxis owes the next word: open, and nobody answered or the organisation spoke last. */
export const waitingOnPraxis = (t: SupportListRow) =>
  !RESOLVED.includes(t.status) && (!t.last_reply_side || t.last_reply_side === "TENANT");
