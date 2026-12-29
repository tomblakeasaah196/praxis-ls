/**
 * A line taken from a document: the paragraph carries the document's name, the
 * page and the way back to it, so they move with the line, and under its words
 * stands "Customs Code, page 46", which opens that page.
 *
 * What stands under it is drawn beside the text and is no part of it, as the
 * state of a task is (task-line.ts). A line emptied of its words is an ordinary
 * line again: what is typed there next is not in the document.
 */
import { Extension } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { myNote, type NoteFrom } from "@shared";
import { tv } from "@/lib/i18n";

const KEY = new PluginKey<DecorationSet>("quoteLine");

/** "Customs Code, page 46", as it is said wherever a line's document is named. */
export const placeWords = ({ name, page }: NoteFrom): string => tv("{{name}}, page {{page}}", { name, page });

function under(from: NoteFrom, open: (from: NoteFrom) => void): HTMLElement {
  const el = document.createElement(from.to ? "button" : "span");
  el.className = "note-from";
  el.contentEditable = "false";
  el.textContent = placeWords(from);
  if (el instanceof HTMLButtonElement) {
    el.type = "button";
    el.setAttribute("aria-label", tv("Open {{name}} at page {{page}}", { name: from.name, page: from.page }));
    el.addEventListener("mousedown", (e) => e.preventDefault());
    el.addEventListener("click", () => open(from));
  }
  return el;
}

function draw(doc: Node, open: (from: NoteFrom) => void): DecorationSet {
  const out: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    const from = node.attrs.from as NoteFrom | null;
    if (from) out.push(Decoration.widget(pos + node.nodeSize - 1, () => under(from, open), { side: 2, ignoreSelection: true, key: `${from.name}:${from.page}:${from.to ?? ""}` }));
    return false;
  });
  return DecorationSet.create(doc, out);
}

/** What a pasted line says it came from, or null: another note's line, never something a page made up. */
function read(el: HTMLElement): NoteFrom | null {
  try {
    return myNote.cleanFrom(JSON.parse(el.getAttribute("data-from") || "null"));
  } catch {
    /* @silent:parse — not one of ours: an ordinary line. */
    return null;
  }
}

export const QuoteLine = Extension.create<{ open: (from: NoteFrom) => void }>({
  name: "quoteLine",

  addOptions: () => ({ open: () => undefined }),

  addGlobalAttributes() {
    return [
      {
        types: ["paragraph", "heading"],
        attributes: {
          from: {
            default: null,
            keepOnSplit: false,
            parseHTML: read,
            renderHTML: (attrs) => (attrs.from ? { "data-from": JSON.stringify(attrs.from) } : {}),
          },
        },
      },
    ];
  },

  addProseMirrorPlugins() {
    const { open } = this.options;
    return [
      new Plugin<DecorationSet>({
        key: KEY,
        state: {
          init: (_, { doc }) => draw(doc, open),
          apply: (tr, was) => (tr.docChanged ? draw(tr.doc, open) : was),
        },
        appendTransaction: (trs, _was, now) => {
          if (!trs.some((t) => t.docChanged)) return null;
          const { tr } = now;
          now.doc.descendants((node, pos) => {
            if (!node.isTextblock) return true;
            if (node.attrs.from && !node.content.size) tr.setNodeAttribute(pos, "from", null);
            return false;
          });
          return tr.docChanged ? tr : null;
        },
        props: { decorations: (state) => KEY.getState(state) },
      }),
    ];
  },
});
