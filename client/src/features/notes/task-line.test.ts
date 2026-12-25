/** A line that became a task keeps it, and says how it is getting on without being changed by it. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { myNote } from "@shared";
import { TaskLine, lineAt } from "./task-line";

const TASK = "0f8c1c9e-5a44-4d1c-9f0e-2b8a7c3d1e11";
let editor: Editor;
const update = vi.fn();
const write = (html: string) => {
  editor = new Editor({ extensions: [StarterKit, TaskLine], content: html, onUpdate: update });
  return editor;
};
afterEach(() => {
  editor.destroy();
  update.mockClear();
});
const tasks = () => myNote.linesOf(myNote.cleanDoc(editor.getJSON())).map((l) => [l.text, l.task]);

describe("a line that became a task", () => {
  it("is the one the cursor is in, and nothing on an empty line", () => {
    write("<p>one</p><p></p><p>two</p>").commands.setTextSelection(8);
    expect(lineAt(editor.state)).toMatchObject({ text: "two", task: null });
    editor.commands.setTextSelection(6);
    expect(lineAt(editor.state)).toBeNull();
  });

  it("carries the task into what the server stores, and Enter does not copy it", () => {
    write("<p>one</p><p>Call the transporter</p>").commands.setTextSelection(10);
    editor.commands.setLineTask(lineAt(editor.state)!, TASK);
    expect(tasks()).toEqual([["one", null], ["Call the transporter", TASK]]);
    editor.chain().setTextSelection(editor.state.doc.content.size - 1).splitBlock().insertContent("next").run();
    expect(tasks()).toEqual([["one", null], ["Call the transporter", TASK], ["next", null]]);
  });

  it("is found by its words when lines were added above it meanwhile", () => {
    write("<p>Call the transporter</p>").commands.setTextSelection(3);
    const line = lineAt(editor.state)!;
    editor.commands.insertContentAt(0, "<p>above</p>");
    editor.commands.setLineTask(line, TASK);
    expect(tasks()).toEqual([["above", null], ["Call the transporter", TASK]]);
    expect(editor.commands.setLineTask({ ...line, text: "gone" }, TASK)).toBe(false);
  });

  it("says how the task is once it is known, opens it, and is no part of the note", () => {
    write(`<p data-task="${TASK}">Call the transporter</p>`);
    const chip = () => editor.view.dom.querySelector<HTMLButtonElement>(".note-task");
    expect(chip()).toBeNull();
    const open = vi.fn();
    editor.commands.showTasks(new Map([[TASK, { words: "To Do", about: "Open the task", tone: "mute" }]]), open);
    expect(chip()).toHaveTextContent("To Do");
    editor.commands.showTasks(new Map([[TASK, { words: "Done", about: "Open the task", tone: "ok" }]]), open);
    expect(chip()).toHaveTextContent("Done");
    chip()!.click();
    expect(open).toHaveBeenCalledWith(TASK);
    expect(editor.getText()).toBe("Call the transporter");
    // Drawing it is not writing: the note is not saved for it.
    expect(update).not.toHaveBeenCalled();
  });
});
