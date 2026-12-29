/** Finding typed words in a page's text. See find-words.js. */
export type FoundOn = { page: number; count: number };
export const MAX_QUERY: number;
export function fold(text: string | null | undefined): { text: string; at: number[] };
export function occurrences(text: string | null | undefined, query: string | null | undefined): { from: number; to: number }[];
export function inPages(pages: readonly { page: number; words: string }[] | null | undefined, query: string | null | undefined): FoundOn[];
