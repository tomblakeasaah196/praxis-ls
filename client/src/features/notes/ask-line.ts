/**
 * A line of a note that ends with a question mark: under it stands a place for
 * "Ask Praxis AI" and its answer (ask-praxis.tsx).
 *
 * The place is drawn beside the text and is no part of it, as the state of a
 * task is (task-line.ts): nothing in it is ever saved, copied or searched. It
 * goes with its question: moved, it keeps its answer; written otherwise, it is
 * another question with none yet.
 */
import { Extension } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

/** `el`: where to draw, under the line. */
export type Question = { key: string; words: string; el: HTMLElement };

/** As long as the server reads (schemas/reference.js, `ask`). */
const MOST = 300;
/** "Why?" alone is no question a text could answer. */
const LEAST = 8;

/** The question a line asks, or null. A sentence taken from a document asks nothing. */
export function questionOf(node: Node): string | null {
  if (!node.isTextblock || node.attrs.from) return null;
  const words = node.textContent.replace(/\s+/g, " ").trim();
  return /\?["”»)\s]*$/.test(words) && words.length >= LEAST ? words.slice(-MOST) : null;
}

const KEY = new PluginKey<DecorationSet>("askLine");

export const AskLine = Extension.create<{ onQuestions: (list: Question[]) => void }>({
  name: "askLine",

  addOptions: () => ({ onQuestions: () => undefined }),

  addProseMirrorPlugins() {
    const { onQuestions } = this.options;
    let list: Question[] = [];

    const draw = (doc: Node): DecorationSet => {
      const had = new Map(list.map((q) => [q.key, q]));
      const out: Decoration[] = [];
      list = [];
      doc.descendants((node, pos) => {
        if (!node.isTextblock) return true;
        const words = questionOf(node);
        if (!words) return false;
        // The same question twice is two places.
        const key = `${words}#${list.filter((q) => q.words === words).length}`;
        const known = had.get(key);
        const q = known ?? { key, words, el: document.createElement("div") };
        if (!known) {
          q.el.className = "note-ask";
          q.el.contentEditable = "false";
        }
        list.push(q);
        out.push(Decoration.widget(pos + node.nodeSize, () => q.el, { side: -1, key, ignoreSelection: true, stopEvent: () => true }));
        return false;
      });
      return DecorationSet.create(doc, out);
    };

    return [
      new Plugin<DecorationSet>({
        key: KEY,
        state: {
          init: (_, { doc }) => draw(doc),
          apply: (tr, was) => (tr.docChanged ? draw(tr.doc) : was),
        },
        props: { decorations: (state) => KEY.getState(state) },
        view: () => {
          let said = "";
          let gone = false;
          const tell = () => {
            const now = list.map((q) => q.key).join("\n");
            if (now === said) return;
            said = now;
            // Not while the screen is being drawn: the editor is made during a render.
            queueMicrotask(() => !gone && onQuestions(list));
          };
          tell();
          return {
            update: tell,
            destroy: () => {
              gone = true;
            },
          };
        },
      }),
    ];
  },
});
