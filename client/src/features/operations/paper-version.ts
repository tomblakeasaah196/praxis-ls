/** What a paper of the file says about its version: shared by the transit order and the delivery note (SIG-01). */
import { tv } from "@/lib/i18n";
import type { PaperVersions } from "@/lib/operations-api";

/** Signed, or out for signature: the server refuses every change to it. */
export const isLocked = (paper?: PaperVersions | null): boolean => Boolean(paper?.locked);

/** "Version 2", once a signed one has been corrected. */
export const versionLine = (paper?: PaperVersions | null): string | null =>
  paper && paper.version > 1 ? tv("Version {{n}}", { n: String(paper.version) }) : null;
