/**
 * A record in the words a person knows it by, in the reader's language.
 *
 * The server names a numbered record by its number ("SLAS-CST-2026-0004") and
 * one that has no number yet by what it is for, in English ("Draft transit
 * order for Probe SARL, SLAS-OPS-2026-0001"): workspace.repo REF_NUMBER.
 */
import { screenLang, tr, trc, tv } from "./i18n";

// @french:keep the first of each pair is what the server wrote, looked for and never shown
const NAMED: [string, string][] = [
  ["Draft quotation for ", "Draft quotation for {{who}}"],
  ["Draft costing for ", "Draft costing for {{who}}"],
  ["Draft transit order for ", "Draft transit order for {{who}}"],
  ["Draft delivery note for ", "Draft delivery note for {{who}}"],
  ["Draft invoice for ", "Draft invoice for {{who}}"],
  ["Draft credit note for ", "Draft credit note for {{who}}"],
  ["Draft supplier invoice from ", "Draft supplier invoice from {{who}}"],
  ["Budget reconciliation of ", "Budget reconciliation of {{who}}"],
];
const namedBy = (label: string) => NAMED.find(([start]) => label.startsWith(start));

/** Does the label already say what the record is? "Costing Draft costing for…" says it twice. */
export const saysItsKind = (label: string) => label.startsWith("Draft ") || !!namedBy(label);

export function recordLabel(label: string): string {
  const named = namedBy(label);
  return named ? tv(named[1], { who: label.slice(named[0].length) }) : tr(label);
}

/** What a reference points at: "transit_order:7a…" is "Transit order". A costing
 *  here is the sheet, not the module it is made in. */
export function recordKind(ref?: string | null): string {
  const type = String(ref || "").split(":")[0].replace(/[._]+/g, " ").trim();
  if (!type) return "";
  const words = capital(type);
  const said = trc(words, "sheet");
  // The kinds only the bell names are in small letters, in the middle of its sentences.
  return said === words && screenLang() === "fr" ? capital(trc(words, "record")) : said;
}

/** The approval a record is waiting in, for one with no name of its own: "Sanction approval" is a name Praxis gives,
 *  in small letters in the bell's sentences, and one a company typed stays as it is. */
export const approvalName = (name?: string | null): string => (name ? capital(trc(name, "record")) : "");

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-/i;

/** The document behind a ledger entry: "treasury_transfer:TR-0002" is "Treasury transfer TR-0002". An id names
 *  nothing to a person, so then only the kind is said. A number that came without its kind is shown as it is. */
export function sourceDocument(ref?: string | null): string {
  const text = String(ref || "");
  if (!/^[a-z_]+:./.test(text)) return text;
  const number = text.slice(text.indexOf(":") + 1);
  return ID.test(number) ? recordKind(text) : `${recordKind(text)} ${number}`;
}
