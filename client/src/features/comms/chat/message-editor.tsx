import * as React from "react";
import { EditorContent, Extension, useEditor, type Editor } from "@tiptap/react";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { mentionDetect } from "@praxis/shared";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import { tr } from "@/lib/i18n";
import { parseMessage, serializeMessage } from "./message-format";
import type { MentionPerson } from "./mention-model";

/** The name being typed after `@`, as editor positions: what a pick replaces. */
export type MentionQuery = { from: number; to: number; query: string };

/** What the composer wires in for @mentions. All of it optional. */
export type MentionWiring = {
  /** The people a name can resolve to, read on every redraw. */
  people: React.MutableRefObject<MentionPerson[]>;
  /** Moves when `people` changes, so the highlight is redrawn. */
  version: string;
  onQuery: (query: MentionQuery | null) => void;
  /** The picker takes ↑ ↓ Enter Tab Esc while it is open: true when it did. */
  onKey: (event: KeyboardEvent) => boolean;
  /** For a screen reader: the open list, and which row is the choice. */
  listboxId?: string | null;
  activeId?: string | null;
};

const MENTION_KEY = new PluginKey("chatMentionHighlight");

/** The `@` being typed at the caret, if any, in document positions. */
function queryAt(state: EditorState): MentionQuery | null {
  const { selection } = state;
  if (!selection.empty) return null;
  const { $from } = selection;
  if (!$from.parent.isTextblock) return null;
  const before = $from.parent.textBetween(0, $from.parentOffset, undefined, "\ufffc");
  const q = mentionDetect.activeQuery(before);
  if (!q) return null;
  return { from: $from.start() + q.start, to: $from.pos, query: q.query };
}

/**
 * A recognised name is drawn as a chip while it is typed, by the same rule the
 * bubble and the server use. A decoration, not a node: the document stays
 * text, so drafts, the Markdown codec and an edit of an old message are
 * untouched, and backspacing into a name simply stops it being one.
 */
function mentionHighlight(people: React.MutableRefObject<MentionPerson[]>) {
  return Extension.create({
    name: "chatMentionHighlight",
    addProseMirrorPlugins() {
      return [
        new Plugin({
          key: MENTION_KEY,
          props: {
            decorations(state) {
              const list = people.current;
              if (!list.length) return null;
              const decos: Decoration[] = [];
              state.doc.descendants((node, pos) => {
                if (!node.isTextblock) return true;
                const text = node.textBetween(0, node.content.size, undefined, "\ufffc");
                for (const m of mentionDetect.findMentions(text, list)) {
                  decos.push(Decoration.inline(pos + 1 + m.start, pos + 1 + m.end, { class: "chat-mention" }));
                }
                return false;
              });
              return decos.length ? DecorationSet.create(state.doc, decos) : null;
            },
          },
        }),
      ];
    },
  });
}

export function MessageEditor({
  reset,
  onChange,
  onSend,
  onEditLast,
  onCancel,
  disabled,
  editorRef,
  mention,
}: {
  /** New object only for external replacements (draft load, edit, successful send). */
  reset: { body: string };
  onChange: (text: string) => void;
  onSend: () => void;
  onEditLast?: () => void;
  onCancel?: () => void;
  disabled?: boolean;
  editorRef: React.MutableRefObject<Editor | null>;
  mention?: MentionWiring;
}) {
  const callbacks = React.useRef({ onChange, onSend, onEditLast, onCancel, mention });
  callbacks.current = { onChange, onSend, onEditLast, onCancel, mention };
  // Read by the highlight on every redraw; the composer's list lands after
  // the editor exists, so the plugin holds this ref and not the array.
  const fallbackPeople = React.useRef<MentionPerson[]>([]);
  const peopleRef = mention?.people || fallbackPeople;
  const editor = useEditor(
    {
      extensions: [
        StarterKit.configure({
          heading: false,
          blockquote: false,
          codeBlock: false,
          horizontalRule: false,
          bold: false,
          italic: false,
          strike: false,
          code: false,
        }),
        Placeholder.configure({ placeholder: tr("Write a message…") }),
        mentionHighlight(peopleRef),
      ],
      content: parseMessage(reset.body),
      onUpdate: ({ editor: current }) => {
        callbacks.current.onChange(serializeMessage(current.getJSON()));
        callbacks.current.mention?.onQuery(queryAt(current.state));
      },
      onSelectionUpdate: ({ editor: current }) =>
        callbacks.current.mention?.onQuery(queryAt(current.state)),
      onBlur: () => callbacks.current.mention?.onQuery(null),
      editorProps: {
        attributes: {
          role: "textbox",
          "aria-multiline": "true",
          "aria-label": tr("Write a message"),
          class:
            "min-h-10 max-h-32 overflow-y-auto px-3 py-2 text-sm focus:outline-none [&_ul]:list-disc [&_ol]:list-decimal [&_ul]:pl-5 [&_ol]:pl-5 [&_p.is-editor-empty:first-child]:before:content-[attr(data-placeholder)] [&_p.is-editor-empty:first-child]:before:text-muted-foreground [&_p.is-editor-empty:first-child]:before:float-left [&_p.is-editor-empty:first-child]:before:h-0 [&_p.is-editor-empty:first-child]:before:pointer-events-none [&.ProseMirror-focused_p.is-editor-empty:first-child]:before:content-none",
        },
        handleKeyDown: (view, event) => {
          if (event.isComposing || view.composing || event.keyCode === 229)
            return false;
          // The @ picker, while it is open, owns the keys that choose from it.
          if (callbacks.current.mention?.onKey(event)) {
            event.preventDefault();
            return true;
          }
          if (event.key === "Enter") {
            event.preventDefault();
            if (!event.shiftKey) callbacks.current.onSend();
            else {
              const current = editorRef.current;
              if (current?.isActive("listItem")) {
                if (!current.commands.splitListItem("listItem"))
                  current.commands.liftListItem("listItem");
              } else current?.commands.splitBlock();
            }
            return true;
          }
          if (
            event.key === "ArrowUp" &&
            !view.state.doc.textContent.trim() &&
            callbacks.current.onEditLast
          ) {
            event.preventDefault();
            callbacks.current.onEditLast();
            return true;
          }
          if (event.key === "Escape" && callbacks.current.onCancel) {
            callbacks.current.onCancel();
            return true;
          }
          return false;
        },
      },
    },
    [],
  );
  React.useEffect(() => {
    editorRef.current = editor;
    return () => {
      editorRef.current = null;
    };
  }, [editor, editorRef]);
  React.useEffect(() => {
    if (editor && serializeMessage(editor.getJSON()) !== reset.body)
      editor.commands.setContent(parseMessage(reset.body), false);
  }, [editor, reset]);
  React.useEffect(() => {
    // `false`: without it tiptap reports an update, so opening a conversation
    // counted as typing. The saved draft was then never put back, and wiped.
    editor?.setEditable(!disabled, false);
  }, [editor, disabled]);
  // The members arrived or changed: redraw the highlight with them.
  const peopleVersion = mention?.version ?? "";
  React.useEffect(() => {
    if (editor && !editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta(MENTION_KEY, peopleVersion));
  }, [editor, peopleVersion]);
  // The combobox half of the picker, on the editable element itself.
  const listboxId = mention?.listboxId || null;
  const activeId = mention?.activeId || null;
  React.useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const dom = editor.view.dom;
    if (listboxId) {
      dom.setAttribute("aria-controls", listboxId);
      dom.setAttribute("aria-autocomplete", "list");
    } else {
      dom.removeAttribute("aria-controls");
      dom.removeAttribute("aria-autocomplete");
    }
    if (activeId) dom.setAttribute("aria-activedescendant", activeId);
    else dom.removeAttribute("aria-activedescendant");
  }, [editor, listboxId, activeId]);
  return (
    <EditorContent
      editor={editor}
      className="min-w-0 flex-1 rounded-2xl border border-input bg-background focus-within:ring-2 focus-within:ring-ring"
    />
  );
}
