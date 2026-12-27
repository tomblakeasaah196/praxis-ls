/** The customs regimes as a list to choose from (`customs-regime-select.tsx`). */
import { localName } from "@/lib/i18n";
import type { DictRef } from "@/lib/masterdata-api";
import { regimeLabel } from "./paper-words";

export type RegimeChoice = { value: string; label: string };

/** The company's list as this field shows it, with the regime already answered even when it is retired since. */
export const regimeChoices = (rows: DictRef[] | null | undefined, kept?: RegimeChoice | null): RegimeChoice[] => {
  const all = (rows || []).map((r) => ({ value: r.code, label: regimeLabel(r.code, r.name_en, r.name_fr) }));
  return kept?.value && !all.some((c) => c.value === kept.value) ? [...all, kept] : all;
};

/** One choice of a file's form, as this field shows it. */
export const fromOption = (o: { value: string; label_en?: string | null; label_fr?: string | null }): RegimeChoice => ({
  value: o.value,
  label: localName(o.label_en, o.label_fr) || o.value,
});
