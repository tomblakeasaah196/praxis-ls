/**
 * A page made into what a voice says: its sentences in order, each in its
 * language, without the heading and the page number every page repeats.
 *
 * The page decides the language, from its own words: an English annex of a French
 * law is read by an English voice. Where a page is in both, each sentence does.
 */
import { findWords } from "@shared";
import { sentences } from "@praxis/shared/text/sentences";
import { whichLanguage } from "@praxis/shared/text/which-language";
import { asSaid } from "./words";

export type Language = "fr" | "en";
/** `nth`: which of the places on the page that say the same, so the right one is lit. */
export type Piece = { page: number; words: string; nth: number; said: string; lang: Language };

/** A browser's voice stops in the middle of a long breath, and only this much is lit at once. */
const BREATH = findWords.MAX_QUERY;
/** Lines at the head and the foot of a page that may be the same on each. */
const REPEATED = 4;
/** "12", "- 12 -", "Page 12 / 210". */
const PAGE_NUMBER = /^\W*(?:page\s*)?\d{1,4}(?:\s*(?:\/|of|sur|de)\s*\d{1,4})?\W*$/i;
/** Its number changes from page to page, and it is no page number. */
const HEADING = /^\W*(?:art|sect|chap|tit|part|liv|book|annex|§|\d+\s*[.)°])/i;

const bare = (line: string) => findWords.fold(line).text.replace(/\d+/g, "#").trim();
const same = (a: string, b: string) => a === b || (!HEADING.test(a) && bare(a) === bare(b));

/** The page without what its neighbour repeats: blanked, so every word stays where it was. */
function withoutRepeats(text: string, neighbour: string): string {
  const lines = text.split("\n");
  const filled = (list: string[]) => list.map((l, i) => [l.trim(), i] as const).filter(([l]) => l);
  const mine = filled(lines);
  const theirs = filled(neighbour.split("\n"));
  const drop = new Set<number>();
  for (const [own, other] of [[mine, theirs], [[...mine].reverse(), [...theirs].reverse()]]) {
    for (let i = 0; i < REPEATED && own[i]; i += 1) {
      if (!PAGE_NUMBER.test(own[i][0]) && !(other[i] && same(own[i][0], other[i][0]))) break;
      drop.add(own[i][1]);
    }
  }
  // The same page twice, or one with nothing else on it: it is what there is to read.
  if (drop.size >= mine.length) return text;
  return lines.map((l, i) => (drop.has(i) ? " ".repeat(l.length) : l)).join("\n");
}

/** A heading alone on its line, or the title over one: a voice stops there before the text goes on. */
function paused(words: string): string {
  const lines = words.split("\n").map((l) => l.trim()).filter(Boolean);
  return lines
    .map((line, i) => {
      const next = lines[i + 1];
      const alone = next && line.length <= 60 && /[\p{L}\d)]$/u.test(line) && /^\p{Lu}/u.test(next);
      return alone && (HEADING.test(line) || HEADING.test(next)) ? `${line}.` : line;
    })
    .join("\n");
}

/** A long sentence in breaths, cut where it pauses, else between two words. */
function breaths(text: string, start: number, end: number): [number, number][] {
  const out: [number, number][] = [];
  let from = start;
  while (end - from > BREATH) {
    const part = text.slice(from, from + BREATH);
    const pause = Math.max(...[", ", "; ", ": ", ",\n", ";\n", ":\n"].map((p) => part.lastIndexOf(p)));
    const space = Math.max(part.lastIndexOf(" "), part.lastIndexOf("\n"));
    const cut = pause > BREATH / 3 ? pause + 1 : space > 0 ? space : BREATH;
    out.push([from, from + cut]);
    from += cut;
  }
  out.push([from, end]);
  return out;
}

/** `known`: the language of the file, for a page too short to tell. */
export function piecesOf(page: number, text: string, neighbour: string, known: Language): Piece[] {
  const own = withoutRepeats(text, neighbour);
  const ofPage = whichLanguage(own);
  let last = ofPage ?? known;
  return sentences(own).flatMap(({ start, end }) => {
    if (!ofPage) last = whichLanguage(own.slice(start, end)) ?? last;
    return breaths(own, start, end).flatMap(([from, to]) => {
      const words = own.slice(from, to).trim();
      const said = asSaid(paused(words));
      if (!/[\p{L}\d]/u.test(said)) return [];
      const at = from + own.slice(from, to).search(/\S/);
      const nth = findWords.occurrences(text, words).filter((o) => o.from < at).length;
      return [{ page, words, nth, said, lang: last }];
    });
  });
}
