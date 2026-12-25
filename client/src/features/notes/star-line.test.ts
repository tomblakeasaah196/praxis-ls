/** A star belongs to its line: it follows it, and it survives the server's cleaning. */
import { afterEach, describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import TaskItem from "@tiptap/extension-task-item";
import TaskList from "@tiptap/extension-task-list";
import { myNote } from "@shared";
import { StarLine, isStarred } from "./star-line";

let editor: Editor;
const write = (html: string) => {
  editor = new Editor({ extensions: [StarterKit, TaskList, TaskItem.configure({ nested: true }), StarLine], content: html });
  return editor;
};
afterEach(() => editor.destroy());
/** Each line, with a star before the starred ones. */
const lines = () => {
  const out: string[] = [];
  editor.state.doc.descendants((n) => {
    if (n.isTextblock) out.push((n.attrs.starred ? "★" : "") + n.textContent);
  });
  return out;
};

describe("a star on a line", () => {
  it("goes on the line the cursor is in, and comes off again", () => {
    write("<p>one</p><p>two</p>").commands.setTextSelection(7);
    editor.commands.toggleStarLine();
    expect(lines()).toEqual(["one", "★two"]);
    expect(isStarred(editor.state)).toBe(true);
    editor.commands.toggleStarLine();
    expect(lines()).toEqual(["one", "two"]);
  });

  it("goes on every line selected, and off only when all have one", () => {
    write('<p data-starred="true">one</p><p>two</p>').commands.selectAll();
    editor.commands.toggleStarLine();
    expect(lines()).toEqual(["★one", "★two"]);
    editor.commands.toggleStarLine();
    expect(lines()).toEqual(["one", "two"]);
  });

  it("stays with its line through Enter, a tick box and a heading", () => {
    write('<p data-starred="true">pay</p>').commands.setTextSelection(4);
    editor.commands.splitBlock();
    expect(lines()).toEqual(["★pay", ""]);
    editor.chain().setTextSelection(2).toggleTaskList().run();
    expect(lines()[0]).toBe("★pay");
    editor.chain().toggleTaskList().toggleHeading({ level: 2 }).run();
    expect(lines()[0]).toBe("★pay");
  });

  it("is kept by what the server stores", () => {
    write('<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p data-starred="true">pay</p></li></ul>');
    const stored = myNote.cleanDoc(editor.getJSON());
    editor.commands.setContent(stored as never);
    expect(lines()[0]).toBe("★pay");
  });
});
