/**
 * What a deletion did, as one sentence per thing counted (Smart Comms audit M8).
 *
 * Kept apart from `index.tsx` so the screen file exports only its component.
 */
import { tn } from "@/lib/i18n";

/**
 * What a deletion did, in words that say what was counted (audit M8). "5
 * deleted." counted messages in one place and conversations in another, and
 * the messages kept in the compliance archive were promised in the confirm
 * and never reported.
 */
export function deletionNote({
  conversations,
  messages,
  kept = 0,
  drafts = 0,
}: {
  conversations?: number;
  messages?: number;
  kept?: number;
  /** Old drafts taken off the Trash screen. */
  drafts?: number;
}): string {
  const parts: string[] = [];
  if (conversations !== undefined) {
    parts.push(tn(conversations, "{{n}} conversation deleted.", "{{n}} conversations deleted."));
  }
  if (messages !== undefined) {
    parts.push(tn(messages, "{{n}} message deleted.", "{{n}} messages deleted."));
  }
  if (drafts > 0) {
    parts.push(tn(drafts, "{{n}} old draft taken off the list.", "{{n}} old drafts taken off the list."));
  }
  if (kept > 0) {
    parts.push(tn(kept, "{{n}} message kept in the compliance archive.", "{{n}} messages kept in the compliance archive."));
  }
  return parts.join(" ");
}
