/** Words the Account Opening Form's screens share: languages, countries, groups of countries. */
import { tr } from "@/lib/i18n";
import type { FormLanguage } from "@/lib/client-applications-api";
import { countryNameOf } from "@/components/operations/place-meta";

/** The form's languages, each in its own name. */
export const LANG_LABEL: Record<FormLanguage, string> = { en: "English", fr: "Français", de: "Deutsch" };

/** Groups a line may name instead of listing every country in them. */
export const GROUPS = ["OHADA", "CEMAC", "EU"] as const;

export function placeName(code: string): string {
  if (code === "OHADA") return tr("OHADA Countries");
  if (code === "CEMAC") return tr("CEMAC Countries");
  if (code === "EU") return tr("European Union");
  return countryNameOf(code) || code;
}
export const placeNames = (codes: readonly string[]) => codes.map(placeName).join(", ");
