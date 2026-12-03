/**
 * The words the contract screens share (14830): the kinds, where a value
 * comes from, the field groups. One map each, so the list, the editor, the
 * Configure page and My HR cannot name the same thing two ways.
 *
 * Chrome is Title Case (CLAUDE.md, sixth rule). Every value goes through
 * `tr()` at the point of display, keyed on the English here.
 */
import type { ContractFieldSource } from "@/lib/hr-api";
import { currentLocale } from "@/lib/i18n";

/** Every kind the engine draws, in the order a person thinks of them. */
export const CONTRACT_KINDS = [
  "EMPLOYMENT",
  "INTERNSHIP",
  "CONSULTANCY",
  "AMENDMENT",
  "OFFER_LETTER",
  "CONFIRMATION",
  "TERMINATION",
] as const;
export type ContractKind = (typeof CONTRACT_KINDS)[number];

export const KIND_LABEL: Record<string, string> = {
  EMPLOYMENT: "Employment Contract",
  INTERNSHIP: "Internship Agreement",
  CONSULTANCY: "Consultancy Agreement",
  AMENDMENT: "Contract Amendment",
  OFFER_LETTER: "Offer Letter",
  CONFIRMATION: "Certificate of Employment",
  TERMINATION: "Termination Letter",
};

/** The other party, as the wording names them. */
export const PARTY_LABEL: Record<string, string> = {
  EMPLOYMENT: "Employee",
  INTERNSHIP: "Intern",
  CONSULTANCY: "Consultant",
  AMENDMENT: "Employee",
  OFFER_LETTER: "Employee",
  CONFIRMATION: "Employee",
  TERMINATION: "Employee",
};

/** Where a value came from, as the chip beside the field says it. */
export const SOURCE_LABEL: Record<NonNullable<ContractFieldSource>, string> = {
  contract: "Typed Here",
  employee: "Employee File",
  company: "Company",
  settings: "Contract Defaults",
  default: "Standard",
  computed: "Calculated",
  frozen: "Fixed at Issue",
};

/** The Details panel's sections, in reading order. */
export const GROUP_ORDER = [
  "position",
  "term",
  "pay",
  "internship",
  "consultancy",
  "amendment",
  "letter",
  "employee",
  "company",
  "other",
] as const;

export const GROUP_LABEL: Record<string, string> = {
  position: "Position",
  term: "Term",
  pay: "Pay and Hours",
  internship: "Internship",
  consultancy: "Engagement",
  amendment: "What Changes",
  letter: "Letter",
  employee: "The Person",
  company: "The Company",
  other: "Protective Terms",
};

/** The field a model may draft, per kind (hr_contract.draft DRAFT_FIELD). */
export const DRAFT_FIELD: Record<string, "duties" | "objectives" | "scope" | undefined> = {
  EMPLOYMENT: "duties",
  OFFER_LETTER: "duties",
  INTERNSHIP: "objectives",
  CONSULTANCY: "scope",
};

export const STATUS_TONE: Record<string, "ok" | "warn" | "mute" | "blue"> = {
  DRAFT: "mute",
  ISSUED: "blue",
  SIGNED: "ok",
  ENDED: "warn",
};

export const STATUS_LABEL: Record<string, string> = {
  DRAFT: "Draft",
  ISSUED: "Issued",
  SIGNED: "Signed",
  ENDED: "Ended",
};

/** The interface's own language, for naming a field. The contract's language
 *  is a different thing: a French operator drafting an English contract still
 *  reads "Date d'effet" in the panel. */
export const uiLang = (): "en" | "fr" => (currentLocale() === "fr-FR" ? "fr" : "en");

/** A catalog field's name in the interface's language. */
export const fieldName = (def: { label: { en: string; fr: string } } | undefined, key: string): string =>
  def ? def.label[uiLang()] || def.label.en : key;
