/** What is said of a draft that was begun in another mail program (MAI-33). */
import { tr, tv } from "@/lib/i18n";
import type { DraftContinues } from "@/lib/mail-api";

/** Where it was written. The program is named when the draft says it. */
export const writtenIn = (program?: string | null) =>
  (program ? tv("Written in {{program}}", { program }) : tr("Written outside Praxis"));

/** Discarding what was written here leaves the mailbox's own draft where it is. */
export const stays = (from: DraftContinues) =>
  (from.status !== "LIVE" ? "" : from.written_in
    ? tv("The draft in {{program}} stays as it is.", { program: from.written_in })
    : tr("The draft in the mailbox stays as it is."));
