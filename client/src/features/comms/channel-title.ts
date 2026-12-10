import type { Channel } from "@/lib/smartcomm-api";
import { tr } from "@/lib/i18n";

/**
 * What a conversation is called, for the person looking at it.
 *
 * A DIRECT conversation is the OTHER person. Its stored `name` is what the one
 * who started it saw, so the one who was messaged read their own name on the
 * list, on the header and on the call they placed from it. The server resolves
 * the partner against the viewer (`partner_name`), and every place that shows
 * a channel's name goes through here.
 *
 * Its own module, not a function on the API client: the chat tests replace
 * that client wholesale, and this must be the real thing in them.
 */
export function channelTitle(c: Pick<Channel, "name" | "kind" | "partner_name"> | null | undefined): string {
  if (!c) return "";
  // An auditor's conversation is stored as "(Auditor) <name>" (SET-19). The
  // prefix is read in the reader's language; the name is the auditor's own.
  if (c.kind === "AUDITOR" && c.name && c.name.startsWith(AUDITOR_PREFIX)) {
    return `${tr(AUDITOR_PREFIX)} ${c.name.slice(AUDITOR_PREFIX.length).trim()}`;
  }
  return (c.kind === "DIRECT" && c.partner_name ? c.partner_name : c.name) || "";
}

/** What the server stores before an auditor's name (portal_auditor_chat.service PREFIX). */
export const AUDITOR_PREFIX = "(Auditor)";
