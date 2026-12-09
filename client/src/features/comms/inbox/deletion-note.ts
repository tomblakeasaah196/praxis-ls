/**
 * What a deletion did, as one sentence per thing counted (Smart Comms audit M8).
 *
 * Kept apart from `index.tsx` so the screen file exports only its component.
 */
import { tr, tv } from "@/lib/i18n";

/** "1 conversation" or "3 conversations", whole and translatable. */
function counted(n: number, one: string, many: string): string {
  return n === 1 ? tr(one) : tv(many, { n });
}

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
}: {
  conversations?: number;
  messages?: number;
  kept?: number;
}): string {
  const parts: string[] = [];
  if (conversations !== undefined) {
    parts.push(counted(conversations, "1 conversation deleted.", "{{n}} conversations deleted."));
  }
  if (messages !== undefined) {
    parts.push(counted(messages, "1 message deleted.", "{{n}} messages deleted."));
  }
  if (kept > 0) {
    parts.push(counted(kept, "1 message kept in the compliance archive.", "{{n}} messages kept in the compliance archive."));
  }
  return parts.join(" ");
}
