/**
 * The word at the end of a question's road (road-outcome.ts) comes from the
 * verb on its button, in the reader's language, and is left out when unknown.
 */
import { afterEach, describe, expect, it } from "vitest";
import i18n, { tr } from "@/lib/i18n";
import { roadOutcome } from "./road-outcome";

afterEach(() => void i18n.changeLanguage("en"));

const CASES: [string, boolean, string, string | null, string | null][] = [
  // label, destructive, end, English word, French word
  ["Delete Rule", true, "lost", "Deleted", "Supprimé"],
  ["Cancel File", true, "lost", "Cancelled", "Annulé"],
  ["Approve", false, "done", "Approved", "Approuvé"],
  ["Send Back", false, "plain", "Sent Back", "Renvoyé"],
  ["Send for Approval", false, "done", "Submitted", "Soumis"],
  // "Terminer" is End and Complete in French: the colour of the question decides.
  ["Complete", false, "done", "Completed", "Terminé"],
  ["Close Without Saving", true, "unsaved", "Saved", "Enregistré"],
  ["Discard Changes", true, "unsaved", "Saved", "Enregistré"],
  // No word rather than one that may be wrong.
  ["Leave Group", true, "careful", null, null],
  ["Copy Access", false, "plain", null, null],
];

describe("roadOutcome", () => {
  it.each(CASES)("%s (destructive: %s)", async (label, destructive, end, english, french) => {
    await i18n.changeLanguage("en");
    expect(roadOutcome(tr(label), destructive)).toEqual({ end, word: english });
    await i18n.changeLanguage("fr");
    expect(roadOutcome(tr(label), destructive)).toEqual({ end, word: french });
  });
});
