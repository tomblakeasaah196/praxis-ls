/**
 * What a compliance flag is about, in the reader's language: the server says it
 * in English (compliance_flag.labels.js), and the page and its cards draw it.
 */
import { documentTypeName } from "@/lib/names";
import { num } from "@/lib/format";
import { screenLang, tr, tv } from "@/lib/i18n";
import { serverWords } from "@/lib/server-words";

/** The rules whose title is the name of a document (compliance_flag.labels.js DOCUMENT_RULES). */
const ABOUT_A_DOCUMENT = /^(party|staff)\.(doc|scan)_/;
/** Records that go by a person's or a company's name, shown as it was typed. */
const BY_NAME = /^(client|supplier|employee):/;

/** "Taxpayer Card (NIU)", "Legal name", "Cost without proof": a type the company added is said as typed. */
export const flagTitle = (f: { rule_key: string; title: string }): string =>
  ABOUT_A_DOCUMENT.test(f.rule_key) ? documentTypeName(f.title) : serverWords(f.title);

/** The record a card or a waiver is on: a name, or "Cost on SLAS-OPS-2026-0001". */
export const recordTitle = (r: { entity_ref: string; name: string }): string =>
  BY_NAME.test(r.entity_ref) ? r.name : serverWords(r.name);

/**
 * What the rule adds to the title. The finance rules write theirs for the
 * record they scanned ("... on dossier 163df389-..., expected source:
 * GOVERNMENT_AUTHORITY"): in French it is what a person can use of it, the item
 * of the dictionary, what it asks for and the amount.
 */
export function flagDetail(f: { rule_key: string; detail: string | null }): string | null {
  if (!f.detail || screenLang() !== "fr") return f.detail;
  if (f.rule_key === "disbursement.tax_violation") return null; // the title says it all
  const [, amount] = /\((\d[\d.]*)\)/.exec(f.detail) ?? [];
  const sum = amount ? tv("Amount: {{amount}}.", { amount: num(amount) }) : "";
  if (f.rule_key === "cost_entry.missing_proof" || f.rule_key === "regie.aged_unjustified") return sum || null;
  if (!f.rule_key.startsWith("dictionary.proof_missing.")) return serverWords(f.detail);
  const [code] = /^#\w+/.exec(f.detail) ?? [];
  const asks = f.detail.includes("always requires a receipt") ? tr("A receipt is always required.") : tr("A written justification is required.");
  return [code && tv("Dictionary item {{code}}.", { code }), asks, sum].filter(Boolean).join(" ");
}
