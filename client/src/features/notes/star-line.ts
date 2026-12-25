/**
 * A star on a line: the paragraph or heading carries `starred`, so it moves
 * with the line when it is cut, dragged or turned into a tick box, and stays
 * with the first half when the line is split.
 *
 * Every star is drawn in one column at the left edge, whatever the line's own
 * indent (notes.css). Pressing that column on a line stars it, which is why the
 * press is read from where it lands and not from a button of its own: a button
 * inside the text would be one more thing the cursor has to step over.
 */
import { Extension } from "@tiptap/core";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

/** The width of the star column, which is the editor's left padding (notes.css). */
export const STAR_COLUMN_PX = 40;

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    starLine: {
      /** Star the lines the selection touches, or take their stars off when all have one. */
      toggleStarLine: () => ReturnType;
    };
  }
}

type Line = { pos: number; starred: boolean };
function linesBetween(state: EditorState, from: number, to: number): Line[] {
  const out: Line[] = [];
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isTextblock) return true;
    out.push({ pos, starred: node.attrs.starred === true });
    return false;
  });
  return out;
}
const setStars = (tr: Transaction, lines: Line[], starred: boolean) => lines.forEach((l) => tr.setNodeAttribute(l.pos, "starred", starred));

export const isStarred = (state: EditorState): boolean => {
  const lines = linesBetween(state, state.selection.from, state.selection.to);
  return lines.length > 0 && lines.every((l) => l.starred);
};

export const StarLine = Extension.create({
  name: "starLine",

  addGlobalAttributes() {
    return [
      {
        types: ["paragraph", "heading"],
        attributes: {
          starred: {
            default: false,
            keepOnSplit: false,
            parseHTML: (el) => el.getAttribute("data-starred") === "true",
            renderHTML: (attrs) => (attrs.starred ? { "data-starred": "true" } : {}),
          },
        },
      },
    ];
  },

  addCommands() {
    return {
      toggleStarLine:
        () =>
        ({ state, tr, dispatch }) => {
          const lines = linesBetween(state, tr.selection.from, tr.selection.to);
          if (!lines.length) return false;
          if (dispatch) setStars(tr, lines, !lines.every((l) => l.starred));
          return true;
        },
    };
  },

  addKeyboardShortcuts() {
    return { "Alt-s": () => this.editor.commands.toggleStarLine() };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey("starLine"),
        props: {
          // The line being written shows its empty star, for a finger, which
          // has no hover to find it by.
          decorations(state) {
            const { $head } = state.selection;
            if (!$head.parent.isTextblock) return null;
            const pos = $head.before();
            return DecorationSet.create(state.doc, [Decoration.node(pos, pos + $head.parent.nodeSize, { class: "note-line" })]);
          },
          handleDOMEvents: {
            mousedown(view, event) {
              const box = view.dom.getBoundingClientRect();
              if (!view.editable || event.button !== 0 || event.clientX > box.left + STAR_COLUMN_PX) return false;
              const at = view.posAtCoords({ left: box.left + STAR_COLUMN_PX + 4, top: event.clientY });
              if (!at) return false;
              const [line] = linesBetween(view.state, at.pos, at.pos);
              if (!line) return false;
              event.preventDefault();
              const { tr } = view.state;
              setStars(tr, [line], !line.starred);
              view.dispatch(tr);
              return true;
            },
          },
        },
      }),
    ];
  },
});
