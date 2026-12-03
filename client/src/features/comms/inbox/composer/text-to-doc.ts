/**
 * Plain text as the composer's paragraphs: what the assistant drafted,
 * translated or rewrote, a dictated note, or a covering note a record opened
 * the composer with.
 *
 * A blank line starts a new paragraph and a single newline is a line break
 * (a `hardBreak` node), the way a person typing in the editor makes them.
 *
 * It used to keep the single newlines INSIDE the text. The editor draws those
 * as line breaks, so the composer showed "Kind regards," and the name on two
 * lines, while HTML folds a newline into a space and the sent message ran the
 * sign-off into the sentence before it (Q-06, demo of 3 Dec 2026). The server
 * now draws a stray newline as a line break too (`compose.js`); this keeps the
 * document honest in the first place.
 */
import type { JSONContent } from "@tiptap/react";

export function textToParagraphs(text: string): JSONContent[] {
  const normal = String(text ?? "").replace(/\r\n?/g, "\n");
  return normal.split(/\n{2,}/).map((block) => {
    const lines = block.split("\n");
    // A lone newline at the edge of a block is the tail of a paragraph break,
    // not a line the writer meant to leave empty.
    while (lines.length > 1 && lines[0] === "") lines.shift();
    while (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
    const content: JSONContent[] = [];
    lines.forEach((line, i) => {
      if (i > 0) content.push({ type: "hardBreak" });
      if (line) content.push({ type: "text", text: line });
    });
    return { type: "paragraph", content };
  });
}
