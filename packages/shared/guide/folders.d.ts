/** Types for folders.js: the Help Center's family and module folders (doc/HELP_CENTER.md §5.5, §7.5). */
export const START: "start";
export const START_LABEL: { en: string; fr: string };
export const TOPICS: "topics";
export const TOPICS_LABEL: { en: string; fr: string };
export const FAMILY_LABEL: Readonly<Record<string, string>>;
export function familyLabel(key: string): string;
export function videoLinksOf(chapter: unknown): string[];
export function familyOfArea(
  area: { key: string; basePath: string; to?: string; family?: string; sections: { key: string; to?: string }[] },
  access: { groups?: string[]; byGroup?: Record<string, string[]> },
  model: unknown,
): string | null;
export function catalogueAccess(catalogue: { module_key: string; group_key: string }[]): { groups: string[]; byGroup: Record<string, string[]> };
