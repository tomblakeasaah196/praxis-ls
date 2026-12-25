/**
 * A line that became a task: the paragraph carries the task's id, so it moves
 * with the line, and after its words stands how the task is getting on.
 *
 * What it says is the task as the reader may see it today (`GET
 * /my-notes/:id/tasks`), handed in through `showTasks`. It is drawn beside the
 * text and is no part of it: nothing here is ever saved, copied or searched.
 */
import { Extension } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import type { EditorState } from "@tiptap/pm/state";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

/** What a line says about its task. `tone` is one of notes.css's. */
export type TaskSays = { words: string; about: string; tone: string };
export type LineAt = { pos: number; text: string; task: string | null };

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    taskLine: {
      /** The line became this task. Found by its words when it has moved since. */
      setLineTask: (line: LineAt, task: string) => ReturnType;
      showTasks: (says: ReadonlyMap<string, TaskSays>, open: (task: string) => void) => ReturnType;
    };
  }
}

/** The line the cursor is in, or the first one selected. */
export function lineAt(state: EditorState): LineAt | null {
  let found: LineAt | null = null;
  const { from, to } = state.selection;
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (found || !node.isTextblock) return !found;
    if (node.textContent.trim()) found = { pos, text: node.textContent.trim(), task: (node.attrs.task as string | null) || null };
    return false;
  });
  return found;
}

type Shown = { says: ReadonlyMap<string, TaskSays>; open: (task: string) => void };
type Kept = Shown & { drawn: DecorationSet };
const KEY = new PluginKey<Kept>("taskLine");

function chip(task: string, { says, open }: Shown): HTMLElement {
  const it = says.get(task) as TaskSays;
  const el = document.createElement("button");
  el.type = "button";
  el.className = "note-task";
  el.contentEditable = "false";
  el.dataset.tone = it.tone;
  el.textContent = it.words;
  el.setAttribute("aria-label", it.about);
  el.addEventListener("mousedown", (e) => e.preventDefault());
  el.addEventListener("click", () => open(task));
  return el;
}

function draw(doc: Node, shown: Shown): DecorationSet {
  const out: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    const task = node.attrs.task as string | null;
    // Nothing until it is known how the task is: a line never says it wrongly.
    if (task && shown.says.has(task)) {
      out.push(Decoration.widget(pos + node.nodeSize - 1, () => chip(task, shown), { side: 1, ignoreSelection: true, key: `${task}:${shown.says.get(task)?.words}:${shown.says.get(task)?.about}` }));
    }
    return false;
  });
  return DecorationSet.create(doc, out);
}

export const TaskLine = Extension.create({
  name: "taskLine",

  addGlobalAttributes() {
    return [
      {
        types: ["paragraph", "heading"],
        attributes: {
          task: {
            default: null,
            keepOnSplit: false,
            parseHTML: (el) => el.getAttribute("data-task"),
            renderHTML: (attrs) => (attrs.task ? { "data-task": attrs.task } : {}),
          },
        },
      },
    ];
  },

  addCommands() {
    return {
      setLineTask:
        (line, task) =>
        ({ state, tr, dispatch }) => {
          let at = state.doc.nodeAt(line.pos)?.textContent.trim() === line.text ? line.pos : -1;
          if (at < 0) {
            state.doc.descendants((node, pos) => {
              if (at < 0 && node.isTextblock && !node.attrs.task && node.textContent.trim() === line.text) at = pos;
              return at < 0 && !node.isTextblock;
            });
          }
          if (at < 0) return false;
          if (dispatch) tr.setNodeAttribute(at, "task", task);
          return true;
        },
      showTasks:
        (says, open) =>
        ({ tr, dispatch }) => {
          if (dispatch) tr.setMeta(KEY, { says, open }).setMeta("addToHistory", false);
          return true;
        },
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<Kept>({
        key: KEY,
        state: {
          init: (_, { doc }) => {
            const shown = { says: new Map<string, TaskSays>(), open: () => undefined };
            return { ...shown, drawn: draw(doc, shown) };
          },
          apply(tr, was) {
            const shown = tr.getMeta(KEY) as Shown | undefined;
            if (!shown && !tr.docChanged) return was;
            const now = shown ?? was;
            return { says: now.says, open: now.open, drawn: draw(tr.doc, now) };
          },
        },
        props: { decorations: (state) => KEY.getState(state)?.drawn },
      }),
    ];
  },
});
