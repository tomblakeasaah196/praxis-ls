/** A line taken from a document keeps it, leads back to it, and stops being one when it is emptied. */
import { afterEach, expect, it, vi } from "vitest";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { myNote } from "@shared";
import { QuoteLine } from "./quote-line";

const ID = "0f8c1c9e-5a44-4d1c-9f0e-2b8a7c3d1e11";
const from = { name: "Customs Code", page: 46, to: `/library/documents?focus=${ID}&page=46` };
const open = vi.fn();
let editor: Editor;
const write = (attrs: object) => {
  editor = new Editor({ extensions: [StarterKit, QuoteLine.configure({ open })], content: { type: "doc", content: [{ type: "paragraph", attrs, content: [{ type: "text", text: "The sentence" }] }] } });
  return editor;
};
const lines = () => myNote.linesOf(myNote.cleanDoc(editor.getJSON())).map((l) => [l.text, l.from?.page ?? null]);
afterEach(() => editor.destroy());

it("names its document under it, opens the page, and none of that is in the note", () => {
  write({ from });
  const under = editor.view.dom.querySelector<HTMLButtonElement>("button.note-from")!;
  expect(under.textContent).toBe("Customs Code, page 46");
  under.click();
  expect(open).toHaveBeenCalledWith(from);
  expect(lines()).toEqual([["The sentence", 46]]);
});

it("has nothing to press when the document has no address", () => {
  write({ from: { name: "Attached", page: 2 } });
  expect(editor.view.dom.querySelector("button.note-from")).toBeNull();
  expect(editor.view.dom.querySelector("span.note-from")).toHaveTextContent("Attached, page 2");
});

it("leaves the next line alone, and is an ordinary line once its words are gone", () => {
  write({ from }).chain().setTextSelection(13).splitBlock().insertContent("mine").run();
  expect(lines()).toEqual([["The sentence", 46], ["mine", null]]);
  editor.chain().deleteRange({ from: 1, to: 13 }).insertContentAt(1, "other words").run();
  editor.commands.setTextSelection({ from: 1, to: 12 });
  editor.commands.deleteSelection();
  editor.commands.insertContentAt(1, "typed after");
  expect(lines()[0]).toEqual(["typed after", null]);
});

it("is copied with its document, and never takes one a page made up", () => {
  write({ from });
  const html = editor.getHTML();
  editor.commands.setContent(html);
  expect(lines()).toEqual([["The sentence", 46]]);
  editor.commands.setContent('<p data-from="{oops">a</p><p data-from=\'{"name":"X","page":1,"to":"https://x.example"}\'>b</p>');
  expect(myNote.linesOf(editor.getJSON()).map((l) => l.from)).toEqual([null, { name: "X", page: 1 }]);
});
