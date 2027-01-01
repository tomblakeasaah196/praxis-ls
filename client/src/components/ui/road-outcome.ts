/**
 * Where the road of a question leads (road-scene.tsx), read from the button that
 * says yes: "Delete Rate Card" ends at Deleted, "Approve" at Approved.
 *
 * The verb decides, as it does for a button's icon (button.tsx), so a question
 * written tomorrow gets its road without a line of code. The verb is looked for
 * in the ENGLISH label whatever the reader's language is (`englishFor`). A verb
 * that is not here has a road and no word at the end of it: nothing is said that
 * may be wrong.
 */
import { englishFor, tr, trc } from "@/lib/i18n";

/**
 * `lost`    something goes: a stop sign, and the container goes with it
 * `careful` irreversible, and nothing is lost: a warning sign, the truck drives on
 * `done`    a tick
 * `plain`   the end of the road, no sign
 * `unsaved` the road is not finished: what was typed is not saved yet
 */
export type RoadEnd = "lost" | "careful" | "done" | "plain" | "unsaved";
export type RoadOutcome = { end: RoadEnd; word: string | null };

/** Questions about work that is not saved: the safe answer is the main button. */
const UNSAVED = /^(?:close|leave) without saving$|^discard changes$/i;

/** The first that fits wins, so the longer one stands before the shorter. */
const TAKES: [RegExp, () => string][] = [
  [/^(?:delete|erase)\b/i, () => trc("Deleted", "road")],
  [/^(?:remove|detach|take off|take it off|take out)\b/i, () => trc("Removed", "road")],
  [/^(?:withdraw|take back|take it back)\b/i, () => trc("Withdrawn", "road")],
  [/^cancel\b/i, () => trc("Cancelled", "road")],
  [/^discard\b/i, () => trc("Discarded", "road")],
  [/^reject\b/i, () => trc("Rejected", "road")],
  [/^refuse\b/i, () => trc("Refused", "road")],
  [/^decline\b/i, () => trc("Declined", "road")],
  [/^revoke\b/i, () => trc("Revoked", "road")],
  [/^archive\b/i, () => trc("Archived", "road")],
  [/^deactivate\b/i, () => trc("Deactivated", "road")],
  [/^turn off\b/i, () => trc("Turned Off", "road")],
  [/^stop\b/i, () => trc("Stopped", "road")],
  [/^suspend\b/i, () => trc("Suspended", "road")],
  [/^block\b/i, () => trc("Blocked", "road")],
  [/^pause\b/i, () => trc("Paused", "road")],
  [/^unpublish\b/i, () => trc("Unpublished", "road")],
  [/^disconnect\b/i, () => trc("Disconnected", "road")],
  [/^close\b/i, () => trc("Closed", "road")],
  [/^end\b/i, () => trc("Ended", "road")],
  [/^send back\b/i, () => trc("Sent Back", "road")],
  [/^sign out\b/i, () => trc("Signed Out", "road")],
];
const GIVES: [RegExp, () => string][] = [
  [/^(?:confirm and post|post)\b/i, () => trc("Posted", "road")],
  [/^approve\b/i, () => trc("Approved", "road")],
  [/^validate\b/i, () => trc("Validated", "road")],
  [/^complete\b/i, () => trc("Completed", "road")],
  [/^(?:submit|send for approval)\b/i, () => trc("Submitted", "road")],
  // "Send Again" is "Renvoyer" in French, as "Send Back" is: it gets no word.
  [/^send\b(?! back| again)/i, () => trc("Sent", "road")],
  [/^publish\b/i, () => trc("Published", "road")],
  [/^(?:activate|reactivate)\b/i, () => trc("Activated", "road")],
  [/^turn on\b/i, () => trc("Turned On", "road")],
  [/^save\b/i, () => trc("Saved", "road")],
  [/^confirm\b/i, () => trc("Confirmed", "road")],
  [/^issue\b/i, () => trc("Issued", "road")],
  [/^record\b/i, () => trc("Recorded", "road")],
  [/^create\b/i, () => trc("Created", "road")],
  [/^add\b/i, () => trc("Added", "road")],
  [/^restore\b/i, () => trc("Restored", "road")],
  [/^reopen\b/i, () => trc("Reopened", "road")],
  [/^resume\b/i, () => trc("Resumed", "road")],
  [/^start\b/i, () => trc("Started", "road")],
  [/^verify\b/i, () => trc("Verified", "road")],
  [/^unlock\b/i, () => trc("Unlocked", "road")],
];

export function roadOutcome(confirmLabel: string, destructive = false): RoadOutcome {
  const english = [...englishFor(confirmLabel), confirmLabel].map((label) => label.trim());
  if (english.some((label) => UNSAVED.test(label))) return { end: "unsaved", word: tr("Saved") };
  const wordIn = (verbs: [RegExp, () => string][]) => verbs.find(([verb]) => english.some((label) => verb.test(label)))?.[1]() ?? null;
  // One French word can stand for two English ones (Complete and End are both
  // "Terminer"): a red question looks for what goes first, any other for what comes.
  const taken = () => wordIn(TAKES);
  const given = () => wordIn(GIVES);
  if (destructive) {
    const word = taken();
    return word ? { end: "lost", word } : { end: "careful", word: given() };
  }
  const word = given();
  return word ? { end: "done", word } : { end: "plain", word: taken() };
}
