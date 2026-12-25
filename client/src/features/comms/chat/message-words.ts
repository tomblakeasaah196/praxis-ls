/**
 * The words Praxis itself writes into a stored message, in the reader's own
 * language: "Forwarded: …" in front of a forwarded text, "[Updated call
 * summary]" after a corrected one. They are stored in English and said in the
 * language of whoever reads them, so a colleague never meets the sender's.
 * Everything else in the text is what a person wrote and stays as it is.
 *
 * For what is DRAWN. An editor, a copy and a search work on the stored text.
 */
import { tr, tv } from "@/lib/i18n";

/** How a forward is stored. Messages forwarded from a French screen before this carry « Transféré ». */
const FORWARDED = /^(?:Forwarded|Transféré)(?:: ([^]*))?$/;
const STORED = "Forwarded";
const UPDATED = /\[Updated call summary\]$/;

export function forwardedText(body?: string | null): string {
  return [STORED, body].filter(Boolean).join(": ");
}

export function messageWords(body: string): string {
  const text = UPDATED.test(body) ? body.replace(UPDATED, `[${tr("Updated call summary")}]`) : body;
  const [all, words] = FORWARDED.exec(text) ?? [];
  if (!all) return text;
  return words ? tv("{{label}}: {{value}}", { label: tr("Forwarded"), value: words }) : tr("Forwarded");
}
