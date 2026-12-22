/** Types for which-language.js: French or English, or null when it cannot be told. */
export function whichLanguage(value: string | null | undefined): "en" | "fr" | null;
export function scoreLanguage(value: string | null | undefined): { fr: number; en: number };
export const MIN_SIGNAL: number;
export const MARGIN: number;
