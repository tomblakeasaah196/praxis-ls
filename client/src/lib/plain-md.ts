/**
 * Stored markdown, made ready for the formatted-text editor.
 *
 * Adverts and procedures are stored as markdown and used to be edited as
 * markdown, `##` signs and all (Empower QA HIR-49). They now open in the same
 * kind of editor as an email. Its grammar (`lib/contract-md`) separates blocks
 * by a blank line, while a text drafted by AI, or typed by hand in the old box,
 * often runs a heading straight into its paragraph and a sentence straight into
 * its list. Opened as they were, those would come back as one paragraph with
 * the signs still showing.
 *
 * So this puts the blank lines in, and nothing else: no word moves.
 */
const HEADING = /^#{1,6}\s+/;
const BULLET = /^\s*[-*]\s+/;
const ORDERED = /^\s*\d+[.)]\s+/;

const kindOf = (line: string) =>
  !line.trim() ? "blank" : HEADING.test(line) ? "heading" : BULLET.test(line) ? "bullet" : ORDERED.test(line) ? "ordered" : "text";

export function spacedMd(md: string | null | undefined): string {
  const lines = String(md || "").replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let prev = "blank";
  for (const raw of lines) {
    const kind = kindOf(raw);
    const line = kind === "bullet" || kind === "ordered" ? raw.trim() : raw;
    if (kind !== "blank" && prev !== "blank" && (kind !== prev || kind === "heading")) out.push("");
    out.push(line);
    prev = kind;
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
