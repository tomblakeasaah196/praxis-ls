import * as React from "react";
import { useTranslation } from "react-i18next";
import "./account-opening-i18n";
import type { AoLang } from "@/lib/account-opening-api";

/**
 * The form's words in the language the APPLICANT chose: English, French or
 * German. English and French are the site's own trees; German is the `de`
 * subtree (see account-opening-copy.ts), read through the English tree so the
 * site's Title Case, which knows English and French, never touches it.
 *
 * The keys are this form's own, under `site.accountOpening`; `w("next")`.
 */
export function useWords(lang: AoLang) {
  const { t } = useTranslation();
  return React.useCallback(
    (key: string, vars?: Record<string, unknown>): string =>
      lang === "de"
        ? t(`site.accountOpening.de.${key}`, { lng: "en", ...vars })
        : t(`site.accountOpening.${key}`, { lng: lang, ...vars }),
    [t, lang],
  );
}

export type Words = ReturnType<typeof useWords>;

/** The language a visitor first sees: the browser's when it is one of the three, else the company's. */
export function firstLanguage(companyDefault: AoLang | null | undefined): AoLang {
  try {
    const nav = (navigator.languages && navigator.languages[0]) || navigator.language || "";
    const two = nav.slice(0, 2).toLowerCase();
    if (two === "de" || two === "fr" || two === "en") return two;
  } catch {
    /* @silent:fallback no navigator (a test, a crawler): the company's language */
  }
  return companyDefault === "fr" || companyDefault === "de" ? companyDefault : "en";
}

/** A country's name in the applicant's language, from the browser's own data. */
export function countryName(code: string, lang: AoLang): string {
  try {
    return new Intl.DisplayNames([lang], { type: "region" }).of(code) || code;
  } catch {
    return code;
  }
}
