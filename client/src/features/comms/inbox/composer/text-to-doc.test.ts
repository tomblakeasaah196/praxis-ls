/**
 * Q-06 (demo of 3 Dec 2026): the space around "Kind regards" in a sent email
 * must be the space the composer showed.
 *
 * Text the assistant drafts, translates or rewrites arrives as plain text. It
 * used to become paragraphs whose single newlines stayed inside the text: the
 * editor draws those as line breaks, HTML folds them into spaces, and the
 * sign-off ran into the sentence before it in the message that left. These
 * pin the document shape; `tests/unit/mail-compose.test.js` pins the server.
 */
import { afterEach, describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { textToParagraphs } from "./text-to-doc";

const LETTER = "Dear Marie,\n\nThank you for your application.\n\nKind regards,\nAda Recruiter";

describe("textToParagraphs", () => {
  it("a blank line is a new paragraph and a single newline is a line break", () => {
    expect(textToParagraphs(LETTER)).toEqual([
      { type: "paragraph", content: [{ type: "text", text: "Dear Marie," }] },
      { type: "paragraph", content: [{ type: "text", text: "Thank you for your application." }] },
      {
        type: "paragraph",
        content: [{ type: "text", text: "Kind regards," }, { type: "hardBreak" }, { type: "text", text: "Ada Recruiter" }],
      },
    ]);
  });

  it("never leaves a newline inside a text node, which the server would otherwise have to guess at", () => {
    const nodes = textToParagraphs("one\ntwo\r\nthree\n\nfour\r\n\r\nfive");
    const texts = nodes.flatMap((p) => (p.content || []).filter((n) => n.type === "text").map((n) => n.text || ""));
    expect(texts.every((t) => !/[\r\n]/.test(t))).toBe(true);
    expect(nodes).toHaveLength(3);
  });

  it("CRLF text from a model is read the same as LF", () => {
    expect(textToParagraphs(LETTER.replace(/\n/g, "\r\n"))).toEqual(textToParagraphs(LETTER));
  });

  it("three newlines are one paragraph break, not a break plus a stray empty line", () => {
    expect(textToParagraphs("Thanks.\n\n\nKind regards,\nAda")).toEqual(textToParagraphs("Thanks.\n\nKind regards,\nAda"));
  });

  it("an empty text is one empty paragraph, as before", () => {
    expect(textToParagraphs("")).toEqual([{ type: "paragraph", content: [] }]);
  });
});

describe("what the composer draws from it", () => {
  let editor: Editor | null = null;
  afterEach(() => {
    editor?.destroy();
    editor = null;
  });

  it("shows the sign-off on its own line as a real <br>, which is what the server sends", () => {
    editor = new Editor({ extensions: [StarterKit] });
    editor.commands.setContent(textToParagraphs(LETTER));
    expect(editor.getHTML()).toBe(
      "<p>Dear Marie,</p><p>Thank you for your application.</p><p>Kind regards,<br>Ada Recruiter</p>",
    );
  });
});
