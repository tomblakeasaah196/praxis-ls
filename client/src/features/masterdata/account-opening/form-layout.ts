/**
 * Editing a company's Account Opening Form: what the editor holds, and what it
 * saves (15750).
 *
 * The server stores only what the company CHANGED from the standard form, so
 * `{}` is the standard form and a field the product adds later appears on every
 * form by itself. The editor holds the whole list, in order; `layoutOf` works
 * out the difference, always the same way for the same form, so "is there
 * anything to publish" is a comparison of two of them.
 */
import {
  clientApplication,
  type AccountOpeningDocumentLayout,
  type AccountOpeningItem,
  type AccountOpeningLayout,
  type AccountOpeningQuestionLayout,
  type AccountOpeningQuestionType,
  type AccountOpeningStep,
  type ClientApplicationPaymentMethod,
} from "@shared";
import type { DocumentType, FormLanguage, LangText } from "@/lib/client-applications-api";

export const standard = clientApplication.form;
export type StandardDocument = (typeof standard.DOCUMENTS)[number];

export type Draft = {
  fields: Record<string, AccountOpeningItem>;
  /** Every paper, the standard ones included, in the order they are asked for. */
  documents: AccountOpeningDocumentLayout[];
  questions: AccountOpeningQuestionLayout[];
  /** Null: every method the company can take. */
  payment_methods: ClientApplicationPaymentMethod[] | null;
};

export const standardDocument = (key: string): StandardDocument | undefined => standard.DOCUMENTS.find((d) => d.key === key);

/** The papers with every standard one in its place, those of some countries only saying which. */
const allPapers = (documents: AccountOpeningDocumentLayout[]) =>
  standard.withStandard(documents).map((d) => {
    const only = standardDocument(d.key)?.countries;
    return only && !d.countries ? { ...d, countries: [...only] } : d;
  });

export function draftOf(layout: AccountOpeningLayout): Draft {
  return {
    fields: { ...(layout.fields || {}) },
    documents: allPapers(layout.documents || []),
    questions: [...(layout.questions || [])],
    payment_methods: layout.payment_methods || null,
  };
}

/**
 * A paper of the company's own taken off the form. If it was a standard one
 * under another name, the standard one is asked again, and is on the list at once.
 */
export const withoutPaper = (draft: Draft, key: string): Draft => ({ ...draft, documents: allPapers(draft.documents.filter((d) => d.key !== key)) });

const sameCountries = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((c) => b.includes(c));

/** Only what says something: no empty name, and nothing equal to the standard form. */
function tidy(it: AccountOpeningItem, std: { required?: boolean | "COUNTRY"; label?: LangText; countries?: string[] }): AccountOpeningItem {
  const out: AccountOpeningItem = {};
  const label = standard.text(Object.fromEntries(standard.LANGS.map((l) => [l, it.label?.[l]?.trim() === std.label?.[l] ? "" : it.label?.[l]])));
  const hint = standard.text(it.hint);
  const names = (it.names || []).map((n) => ({ countries: n.countries, label: standard.text(n.label) })).filter((n): n is { countries: string[]; label: LangText } => !!n.label);
  if (it.off) out.off = true;
  if (typeof it.required === "boolean" && it.required !== std.required) out.required = it.required;
  if (label) out.label = label;
  if (hint) out.hint = hint;
  // Every country is worth saying only of a line the standard form limits to some.
  if (it.countries && !sameCountries(it.countries, std.countries || [])) out.countries = it.countries;
  if (names.length) out.names = names;
  return out;
}

export function layoutOf(draft: Draft): AccountOpeningLayout {
  const out: AccountOpeningLayout = {};
  const fields: Record<string, AccountOpeningItem> = {};
  for (const f of standard.FIELDS) {
    const own = draft.fields[f.key];
    const kept = own ? tidy(own, f) : {};
    if (Object.keys(kept).length) fields[f.key] = kept;
  }
  if (Object.keys(fields).length) out.fields = fields;

  const documents = draft.documents.map((d) => {
    const std = standardDocument(d.key);
    return { key: d.key, ...(d.type_id ? { type_id: d.type_id } : {}), ...tidy(d, std || { required: true }) };
  });
  const asStandard = documents.length === standard.DOCUMENTS.length && documents.every((d, i) => d.key === standard.DOCUMENTS[i].key && Object.keys(d).length === 1);
  if (!asStandard) out.documents = documents;

  if (draft.questions.length) {
    out.questions = draft.questions.map((q) => ({
      id: q.id, step: q.step, type: q.type, ...tidy(q, { required: false }), label: standard.text(q.label) || {},
      ...(q.type === "CHOICE" ? { options: (q.options || []).map((o) => ({ id: o.id, label: standard.text(o.label) || {} })) } : {}),
    }));
  }
  if (draft.payment_methods && draft.payment_methods.length < clientApplication.PAYMENT_METHODS.length) out.payment_methods = draft.payment_methods;
  return out;
}

export const sameLayout = (a: AccountOpeningLayout, b: AccountOpeningLayout) => JSON.stringify(a) === JSON.stringify(b);

/* ── Names ───────────────────────────────────────────────────────────────── */

/** What a line is called in a language: its own name, else the standard one. */
export function nameOf(it: AccountOpeningItem | undefined, std: LangText | null, lang: FormLanguage): string {
  return std ? standard.renamed(it?.label, lang) || std[lang] || "" : standard.say(it?.label, lang);
}

/* ── New lines ───────────────────────────────────────────────────────────── */

const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const code = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => LETTERS[b % LETTERS.length]).join("");

export const newQuestion = (step: AccountOpeningStep): AccountOpeningQuestionLayout => ({ id: `q_${code(8).toLowerCase()}`, step, type: "TEXT", label: {} });
export const newOption = () => ({ id: `o_${code(6).toLowerCase()}`, label: {} as LangText });

/** A question given another type keeps its words; a list of choices starts with two. */
export const asType = (q: AccountOpeningQuestionLayout, type: AccountOpeningQuestionType): AccountOpeningQuestionLayout => ({
  ...q,
  type,
  options: type === "CHOICE" ? (q.options?.length ? q.options : [newOption(), newOption()]) : q.options,
});

/** Whose paper it is: the countries the document list says, else those Praxis knows it from. None is everybody's. */
export function countriesOf(type: DocumentType): string[] {
  if (type.applies_to_countries?.length) return [...type.applies_to_countries];
  if (type.exempt_outside_country) return [type.exempt_outside_country];
  return [...(standard.KNOWN_DOCUMENTS[type.code]?.countries || [])];
}

/**
 * A paper from the company's document list, ready to ask for: named in the
 * form's three languages where Praxis knows it, and only of the countries the
 * list says it is for (the ACF is a Cameroonian company's).
 */
export function documentFrom(type: DocumentType | null, lang: FormLanguage): AccountOpeningDocumentLayout {
  const key = `D_${code(8)}`;
  if (!type) return { key, label: {} };
  const known = standard.KNOWN_DOCUMENTS[type.code];
  const countries = countriesOf(type);
  return {
    key,
    type_id: type.document_type_id,
    label: known ? { ...known.label } : { [lang]: type.name },
    ...(known?.hint ? { hint: { ...known.hint } } : {}),
    ...(countries.length ? { countries } : {}),
  };
}

/** The entries of the document list the form does not ask for yet, those a client needs first. */
export function notOnForm(draft: Draft, types: DocumentType[]): DocumentType[] {
  const covered = new Set(draft.documents.map((d) => standard.paperType(d)).filter(Boolean));
  const used = new Set(draft.documents.map((d) => d.type_id).filter(Boolean));
  return types.filter((t) => !covered.has(t.code) && !covered.has(standard.paperOf(t.name)) && !used.has(t.document_type_id));
}

/** Which line a problem the shared rules found is on: a field's key, a paper's, or a question's id. */
export function lineOf(path: readonly PropertyKey[], layout: AccountOpeningLayout): string | null {
  const [part, at] = path;
  if (part === "fields") return String(at);
  if (part === "documents" && typeof at === "number") return layout.documents?.[at]?.key || null;
  if (part === "questions" && typeof at === "number") return layout.questions?.[at]?.id || null;
  return part === "payment_methods" ? "payment.method" : null;
}

/** Move a line up or down among the ones it is asked with. */
export function moved<T>(list: T[], from: number, to: number): T[] {
  if (from < 0 || to < 0 || to >= list.length) return list;
  const out = [...list];
  const [it] = out.splice(from, 1);
  out.splice(to, 0, it);
  return out;
}
