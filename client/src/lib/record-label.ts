/**
 * A record in the words a person knows it by, in the reader's language.
 *
 * The server names a numbered record by its number ("SLAS-CST-2026-0004") and
 * one that has no number yet by what it is for, in English ("Draft transit
 * order for Probe SARL, SLAS-OPS-2026-0001"): workspace.repo REF_NUMBER.
 */
import { tr, trc, tv } from "./i18n";

// @french:keep the first of each pair is what the server wrote, looked for and never shown
const DRAFT_FOR: [string, string][] = [
  ["Draft quotation for ", "Draft quotation for {{who}}"],
  ["Draft costing for ", "Draft costing for {{who}}"],
  ["Draft transit order for ", "Draft transit order for {{who}}"],
  ["Draft delivery note for ", "Draft delivery note for {{who}}"],
];

/** Does the label already say what the record is? "Costing Draft costing for…" says it twice. */
export const saysItsKind = (label: string) => label.startsWith("Draft ");

export function recordLabel(label: string): string {
  const draft = DRAFT_FOR.find(([start]) => label.startsWith(start));
  return draft ? tv(draft[1], { who: label.slice(draft[0].length) }) : tr(label);
}

/** What a reference points at: "transit_order:7a…" is "Transit order". A costing
 *  here is the sheet, not the module it is made in. */
export function recordKind(ref?: string | null): string {
  const type = String(ref || "").split(":")[0].replace(/[._]+/g, " ").trim();
  return type ? trc(type.charAt(0).toUpperCase() + type.slice(1), "sheet") : "";
}
