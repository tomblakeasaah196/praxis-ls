/**
 * What a compliance flag is about, in the reader's language: the server says it
 * in English (compliance_flag.labels.js), and the page and its cards draw it.
 */
import type { BoardFlag } from "@/lib/compliance-api";
import { documentTypeName } from "@/lib/names";
import { screenLang } from "@/lib/i18n";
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

/** What the rule adds to the title: the server's own sentence. One about a charge names it in English first. */
export function flagDetail({ detail, charge }: Pick<BoardFlag, "detail" | "charge">): string | null {
  if (!detail || screenLang() !== "fr") return detail;
  const { label_en: en, label_fr: fr } = charge ?? {};
  return serverWords(en && fr && detail.startsWith(en) ? fr + detail.slice(en.length) : detail);
}
