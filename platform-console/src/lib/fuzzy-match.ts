/**
 * The forgiving in-page list filter, as the tenant app's access editor and Help
 * Center use it: case and accents ignored, every typed word must match a word of
 * the text, by prefix, by substring (three letters or more) or at 80% alike, so
 * "custmer" finds "Customer" (doc/HELP_CENTER.md decision 36).
 *
 * A COPY of packages/shared/text/fuzzy-match.js and of the accent fold it reads
 * (packages/shared/schemas/search.js). The console does not build against
 * @praxis/shared (no alias, no Zod), so fuzzy-match.test.ts holds this copy to
 * the original: the Help Videos search finds what the app's finds.
 */
const FOLD_FROM = "àáâãäåāăąçćĉċčďđèéêëēĕėęěĝğġģĥħìíîïĩīĭįıĵķĺļľŀłñńņňòóôõöøōŏőœŕŗřśŝşšţťŧùúûüũūŭůűųŵýÿŷźżžæ";
const FOLD_TO = "aaaaaaaaacccccddeeeeeeeeegggghhiiiiiiiiijklllllnnnnoooooooooorrrsssstttuuuuuuuuuuwyyyzzza";
const FOLD = new Map([...FOLD_FROM].map((ch, i) => [ch, FOLD_TO[i]]));

export function fold(s: string | null | undefined): string {
  let out = "";
  for (const ch of String(s == null ? "" : s).toLowerCase()) out += FOLD.get(ch) || ch;
  return out.replace(/[’']/g, "'").replace(/\s+/g, " ").trim();
}

/** How alike two words are, 0 to 1: one minus the edit distance over the longer length. */
export function similarity(a: string, b: string): number {
  if (a === b) return 1;
  const longest = Math.max(a.length, b.length);
  if (!longest) return 1;
  // Edit distance where two neighbours swapped ("clinet") is one edit, not two.
  let before: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const cur = [i];
    for (let j = 1; j <= b.length; j += 1) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        cur[j] = Math.min(cur[j], before[j - 2] + 1);
      }
    }
    before = prev;
    prev = cur;
  }
  return 1 - prev[b.length] / longest;
}

export const FUZZY_THRESHOLD = 0.8;

const words = (s: string): string[] => fold(s).split(/[^a-z0-9]+/).filter(Boolean);

function wordMatches(typed: string, word: string): boolean {
  if (word.startsWith(typed)) return true;
  if (typed.length >= 3 && word.includes(typed)) return true;
  if (similarity(typed, word) >= FUZZY_THRESHOLD) return true;
  return word.length > typed.length && similarity(typed, word.slice(0, typed.length)) >= FUZZY_THRESHOLD;
}

/** Does `query` match any of `texts`? An empty query matches everything. */
export function fuzzyMatches(query: string, texts: Array<string | null | undefined>): boolean {
  const typed = words(query);
  if (!typed.length) return true;
  const pool = texts.flatMap((t) => (t ? words(t) : []));
  return typed.every((t) => pool.some((w) => wordMatches(t, w)));
}
