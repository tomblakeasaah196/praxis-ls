/** The company's own lists as choices (`standard-select.tsx`): customs regimes, Incoterms, weight units. */
import { customsRegime } from "@praxis/shared";
import type { SelectOption } from "@/components/ui/select";
import { localName, tr } from "@/lib/i18n";
import type { DictRef } from "@/lib/masterdata-api";
import type { FieldOption } from "@/lib/operations-api";
import { directionLabel, regimeLabel } from "./paper-words";

/** The lists a form's question may be answered from. */
export type StandardKind = "CUSTOMS_REGIME" | "INCOTERM" | "WEIGHT_UNIT";

export type StandardChoice = {
  value: string;
  label: string;
  /** When to use it, in the reader's language. */
  hint?: string;
  /** A regime: "IMPORT" or "EXPORT", the heading it stands under. */
  direction?: string | null;
  /** An Incoterm for sea and inland waterway alone, which stands under a heading of its own. */
  seaOnly?: boolean;
  /** Its codes and both names: found by any of them. */
  keywords?: string;
};

/** The list this question is answered from, if it is one of the company's. */
export const standardKindOf = (f: { facet_role?: string | null; column_name?: string | null }): StandardKind | null =>
  f.facet_role === "CUSTOMS_REGIME" || f.facet_role === "INCOTERM" ? f.facet_role : f.column_name === "weight_unit" ? "WEIGHT_UNIT" : null;

/** One value of a list. */
export const standardChoice = (r: DictRef): StandardChoice => {
  const name = localName(r.name_en, r.name_fr);
  return {
    value: r.code,
    label: r.kind === "CUSTOMS_REGIME" ? regimeLabel(r.code, r.name_en, r.name_fr, r.extra?.camcis) : r.kind === "INCOTERM" ? `${r.code} (${name})` : name,
    hint: localName(r.extra?.when_en, r.extra?.when_fr) || undefined,
    direction: r.kind === "CUSTOMS_REGIME" ? customsRegime.direction(r.code, r.extra) : undefined,
    seaOnly: r.extra?.sea_only === true,
    keywords: [r.code, r.extra?.camcis, r.name_en, r.name_fr].filter(Boolean).join(" "),
  };
};

/** The company's regimes as this field shows them, with the one already answered even when it is retired since. */
export const regimeChoices = (rows: DictRef[] | null | undefined, kept?: StandardChoice | null): StandardChoice[] => {
  const all = (rows || []).map(standardChoice);
  return kept?.value && !all.some((c) => c.value === kept.value) ? [...all, kept] : all;
};

/** One choice of a file's form, as this field shows it. */
export const fromOption = (o: FieldOption): StandardChoice => ({
  value: o.value,
  label: localName(o.label_en, o.label_fr) || o.value,
  hint: localName(o.hint_en, o.hint_fr) || undefined,
  direction: o.direction,
  seaOnly: o.sea_only,
  keywords: [o.value, o.label_en, o.label_fr].filter(Boolean).join(" "),
});

/** Imports, then exports, then what says neither; any transport, then sea alone: the headings of the open list. */
export const asSelectOptions = (choices: StandardChoice[]): SelectOption[] => {
  const sea = choices.some((c) => c.seaOnly);
  const heading = (c: StandardChoice) =>
    c.direction ? directionLabel(c.direction) : sea ? (c.seaOnly ? tr("Sea and Inland Waterway Only") : tr("Any Transport")) : undefined;
  const rank = (c: StandardChoice) => (c.direction === "IMPORT" ? 0 : c.direction === "EXPORT" ? 1 : c.seaOnly ? 3 : 2);
  return [...choices]
    .sort((a, b) => rank(a) - rank(b))
    .map((c) => ({ value: c.value, label: c.label, hint: c.hint, keywords: c.keywords, group: heading(c) }));
};
