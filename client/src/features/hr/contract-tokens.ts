/**
 * `{field}` tokens inside a clause, as the editor shows them (14830).
 *
 * A token is plain text in the stored wording (`{job_title}`), which is what
 * keeps the grammar closed (lib/contract-md) and the round trip exact. In the
 * editor it is drawn as a chip, named by its label on hover, and red when the
 * catalog does not know it, so a typo is visible before the review says so.
 *
 * It also deletes as ONE thing. Backspace after the closing brace removes the
 * whole token instead of turning `{job_title}` into `{job_titl`, which is the
 * common way a token got broken by somebody tidying a sentence.
 */
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

const TOKEN = /\{([a-z0-9_]+)\}/g;
const BEFORE = /\{[a-z0-9_]+\}$/;
const AFTER = /^\{[a-z0-9_]+\}/;

/**
 * The classes a token chip is drawn with. Tokens, not raw palette colours, and
 * only the tones that declare `<alpha-value>`: `bg-primary/10` compiles to
 * nothing (components/ui/index-row explains why), so a chip drawn with it
 * would be plain text that merely looked styled in the source.
 */
export const TOKEN_CLASS = "rounded bg-brand-blue/10 px-0.5 font-medium text-brand-blue-ink";
export const UNKNOWN_TOKEN_CLASS = "rounded bg-bad-fill/10 px-0.5 font-medium text-bad";

export function contractTokens(labelOf: (key: string) => string | null) {
  return Extension.create({
    name: "contractTokens",
    addProseMirrorPlugins() {
      return [
        new Plugin({
          key: new PluginKey("contractTokens"),
          props: {
            decorations(state) {
              const decos: Decoration[] = [];
              state.doc.descendants((node, pos) => {
                if (!node.isText || !node.text) return;
                TOKEN.lastIndex = 0;
                let m: RegExpExecArray | null;
                while ((m = TOKEN.exec(node.text))) {
                  const label = labelOf(m[1]);
                  decos.push(
                    Decoration.inline(pos + m.index, pos + m.index + m[0].length, {
                      class: label ? TOKEN_CLASS : UNKNOWN_TOKEN_CLASS,
                      title: label || m[1],
                    }),
                  );
                }
              });
              return DecorationSet.create(state.doc, decos);
            },
            handleKeyDown(view, event) {
              if (event.key !== "Backspace" && event.key !== "Delete") return false;
              const { from, empty } = view.state.selection;
              if (!empty) return false;
              const doc = view.state.doc;
              if (event.key === "Backspace") {
                const start = Math.max(0, from - 64);
                const before = doc.textBetween(start, from, "\n", "\n");
                const hit = BEFORE.exec(before);
                if (!hit) return false;
                view.dispatch(view.state.tr.delete(from - hit[0].length, from));
                return true;
              }
              const end = Math.min(doc.content.size, from + 64);
              const after = doc.textBetween(from, end, "\n", "\n");
              const hit = AFTER.exec(after);
              if (!hit) return false;
              view.dispatch(view.state.tr.delete(from, from + hit[0].length));
              return true;
            },
          },
        }),
      ];
    },
  });
}
