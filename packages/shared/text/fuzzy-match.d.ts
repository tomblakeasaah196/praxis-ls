/** Types for fuzzy-match.js: the forgiving in-page list filter. */
export function similarity(a: string, b: string): number;
export function fuzzyMatches(query: string, texts: Array<string | null | undefined>): boolean;
export const FUZZY_THRESHOLD: number;
