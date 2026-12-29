/** A note as plain words, for a chat message or an email. */
import { myNote } from "@shared";
import { placeWords } from "./quote-line";

const MARK = { text: "", heading: "", bullet: "• ", number: "", todo: "☐ " };

export function plainText(doc: unknown, { onlyStarred = false } = {}): string {
  const out: string[] = [];
  // The number each indent has got to; a line that is not numbered starts it again.
  const count: number[] = [];
  for (const l of myNote.linesOf(doc)) {
    count.length = l.depth + 1;
    count[l.depth] = l.kind === "number" ? (count[l.depth] || 0) + 1 : 0;
    if (onlyStarred && !l.starred) continue;
    if (!l.text) {
      if (out.length && out[out.length - 1]) out.push("");
      continue;
    }
    const mark = l.kind === "number" ? `${count[l.depth]}. ` : l.kind === "todo" && l.done ? "☑ " : MARK[l.kind];
    // A heading stands apart from what is above it.
    if (l.kind === "heading" && !onlyStarred && out.length && out[out.length - 1]) out.push("");
    out.push(`${onlyStarred ? "" : "  ".repeat(Math.max(0, l.depth - 1))}${mark}${l.text}${l.from ? ` (${placeWords(l.from)})` : ""}`);
  }
  return out.join("\n").trimEnd();
}
export const hasStarred = (doc: unknown): boolean => myNote.linesOf(doc).some((l) => l.starred);
