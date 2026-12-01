/**
 * The candidate page's rich text: a small editor for notes, interview remarks
 * and email templates, and a viewer that renders what they saved.
 *
 * ── WHY NOT THE MAIL COMPOSER'S EDITOR ──────────────────────────────────────
 *
 * The composer's extension set is a contract with the mail serializer
 * (composer/use-editor.ts): fonts, colours, tables, images, ERP blocks. A note
 * needs a fraction of that, and every extra mark is one the server's sanitiser
 * (candidate.service RICH) would then strip, which reads as the editor losing
 * formatting. So this is StarterKit with headings, code blocks and rules off,
 * plus underline and links: exactly the tags the server keeps.
 *
 * ── MENTIONS ────────────────────────────────────────────────────────────────
 *
 * Typing `@` opens a list of colleagues under the editor, filtered by what is
 * typed after it, the way the composer's `/` menu works. Picking one writes
 * "@Full Name" in bold and records the person. On save, a person counts as
 * mentioned only while their "@Name" is still in the text, so deleting the
 * words un-mentions them; nobody is notified about a name that was removed.
 *
 * ── THE VIEWER NEVER INJECTS HTML ───────────────────────────────────────────
 *
 * Saved HTML is rendered through a read-only TipTap instance: it is PARSED
 * into the editor's schema and drawn as nodes, so anything outside the schema
 * cannot reach the page even if the server's sanitiser ever let it through.
 * No `dangerouslySetInnerHTML` anywhere on the candidate page.
 */
import * as React from "react";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Underline from "@tiptap/extension-underline";
import Link from "@tiptap/extension-link";
import Placeholder from "@tiptap/extension-placeholder";
import { tr } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import type { Person } from "@/lib/candidate-api";

const PROSE =
  "text-sm text-foreground [&_p]:my-1.5 [&_ul]:my-1.5 [&_ol]:my-1.5 [&_ul]:list-disc [&_ol]:list-decimal [&_ul]:pl-5 [&_ol]:pl-5 [&_a]:text-primary-ink [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground";

const extensions = (placeholder?: string) => [
  StarterKit.configure({ heading: false, codeBlock: false, horizontalRule: false }),
  Underline,
  Link.configure({
    openOnClick: false,
    autolink: true,
    protocols: ["http", "https", "mailto", "tel"],
    HTMLAttributes: { rel: "noopener noreferrer", target: "_blank" },
  }),
  ...(placeholder ? [Placeholder.configure({ placeholder })] : []),
];

/** The mentions still present in the text. */
function liveMentions(editor: Editor | null, picked: Map<string, Person>): string[] {
  if (!editor) return [];
  const text = editor.getText();
  return [...picked.values()].filter((p) => text.includes(`@${p.full_name}`)).map((p) => p.user_id);
}

function ToolButton({
  label,
  active,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={cn(
        "inline-flex h-8 min-w-8 items-center justify-center rounded-md px-1.5 text-sm text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        active && "bg-accent text-foreground",
      )}
    >
      {children}
    </button>
  );
}

export type RichEditorHandle = {
  getHtml: () => string;
  getText: () => string;
  clear: () => void;
  focus: () => void;
  /** Type `text` at the caret, as if the person had. */
  insert: (text: string) => void;
};

export const RichEditor = React.forwardRef<
  RichEditorHandle,
  {
    initialHtml?: string;
    placeholder?: string;
    ariaLabel: string;
    /** Offer @mentions from this list. Omit to switch mentions off. */
    people?: Person[];
    onMentionsChange?: (userIds: string[]) => void;
    onChange?: (html: string, text: string) => void;
    minHeight?: string;
    disabled?: boolean;
  }
>(function RichEditor(
  { initialHtml = "", placeholder, ariaLabel, people, onMentionsChange, onChange, minHeight = "6rem", disabled },
  ref,
) {
  const picked = React.useRef(new Map<string, Person>());
  const [menu, setMenu] = React.useState<{ query: string; index: number } | null>(null);
  const menuRef = React.useRef(menu);
  menuRef.current = menu;
  const callbacks = React.useRef({ onChange, onMentionsChange });
  callbacks.current = { onChange, onMentionsChange };
  const peopleRef = React.useRef(people);
  peopleRef.current = people;

  const matchesFor = React.useCallback((query: string) => {
    const list = peopleRef.current || [];
    const q = query.trim().toLowerCase();
    return list
      .filter((p) => !q || p.full_name.toLowerCase().includes(q) || (p.email || "").toLowerCase().startsWith(q))
      .slice(0, 6);
  }, []);

  const pickRef = React.useRef<(p: Person) => void>(() => undefined);

  const editor = useEditor({
    extensions: extensions(placeholder),
    content: initialHtml,
    editable: !disabled,
    editorProps: {
      attributes: {
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": ariaLabel,
        class: cn(
          "px-3 py-2 focus:outline-none",
          PROSE,
          "[&_p.is-editor-empty:first-child]:before:pointer-events-none [&_p.is-editor-empty:first-child]:before:float-left [&_p.is-editor-empty:first-child]:before:h-0 [&_p.is-editor-empty:first-child]:before:text-muted-foreground [&_p.is-editor-empty:first-child]:before:content-[attr(data-placeholder)]",
        ),
        style: `min-height:${minHeight}`,
      },
      handleKeyDown: (_view, event) => {
        const m = menuRef.current;
        if (!m) return false;
        const matches = matchesFor(m.query);
        if (!matches.length) return false;
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          const step = event.key === "ArrowDown" ? 1 : -1;
          setMenu({ ...m, index: (m.index + step + matches.length) % matches.length });
          return true;
        }
        if (event.key === "Enter" || event.key === "Tab") {
          event.preventDefault();
          pickRef.current(matches[Math.min(m.index, matches.length - 1)]);
          return true;
        }
        if (event.key === "Escape") {
          setMenu(null);
          return true;
        }
        return false;
      },
    },
    onUpdate: ({ editor: e }) => {
      callbacks.current.onChange?.(e.getHTML(), e.getText());
      callbacks.current.onMentionsChange?.(liveMentions(e, picked.current));
      if (!peopleRef.current) return;
      const { state } = e;
      const before = state.doc.textBetween(Math.max(0, state.selection.from - 40), state.selection.from, "\n", "\0");
      const hit = /(?:^|\s)@([^\s@]{0,30})$/.exec(before);
      setMenu(hit ? { query: hit[1], index: 0 } : null);
    },
  });

  pickRef.current = (p: Person) => {
    if (!editor) return;
    const { state } = editor;
    const before = state.doc.textBetween(Math.max(0, state.selection.from - 40), state.selection.from, "\n", "\0");
    const hit = /(?:^|\s)(@[^\s@]{0,30})$/.exec(before);
    const from = hit ? state.selection.from - hit[1].length : state.selection.from;
    picked.current.set(p.user_id, p);
    editor
      .chain()
      .focus()
      .deleteRange({ from, to: state.selection.from })
      .insertContent([
        { type: "text", text: `@${p.full_name}`, marks: [{ type: "bold" }] },
        { type: "text", text: " " },
      ])
      .run();
    setMenu(null);
    callbacks.current.onMentionsChange?.(liveMentions(editor, picked.current));
  };

  React.useImperativeHandle(
    ref,
    () => ({
      getHtml: () => editor?.getHTML() || "",
      getText: () => editor?.getText() || "",
      clear: () => {
        editor?.commands.clearContent(true);
        picked.current.clear();
        callbacks.current.onMentionsChange?.([]);
      },
      focus: () => editor?.commands.focus("end"),
      insert: (text: string) => {
        editor?.chain().focus().insertContent(text).run();
      },
    }),
    [editor],
  );

  React.useEffect(() => {
    editor?.setEditable(!disabled);
  }, [editor, disabled]);

  const matches = menu ? matchesFor(menu.query) : [];
  const listId = React.useId();

  return (
    <div className={cn("relative rounded-lg border border-border bg-background", disabled && "opacity-60")}>
      <div className="flex flex-wrap items-center gap-0.5 border-b border-border px-1.5 py-1" role="toolbar" aria-label={tr("Formatting")}>
        <ToolButton label={tr("Bold")} active={editor?.isActive("bold")} onClick={() => editor?.chain().focus().toggleBold().run()}>
          <span className="font-bold">B</span>
        </ToolButton>
        <ToolButton label={tr("Italic")} active={editor?.isActive("italic")} onClick={() => editor?.chain().focus().toggleItalic().run()}>
          <span className="italic">I</span>
        </ToolButton>
        <ToolButton label={tr("Underline")} active={editor?.isActive("underline")} onClick={() => editor?.chain().focus().toggleUnderline().run()}>
          <span className="underline">U</span>
        </ToolButton>
        <ToolButton label={tr("Bulleted List")} active={editor?.isActive("bulletList")} onClick={() => editor?.chain().focus().toggleBulletList().run()}>
          <svg viewBox="0 0 24 24" width={16} height={16} fill="none" stroke="currentColor" strokeWidth={1.8} aria-hidden>
            <path d="M9 6h11M9 12h11M9 18h11" />
            <circle cx="4.5" cy="6" r="1" fill="currentColor" />
            <circle cx="4.5" cy="12" r="1" fill="currentColor" />
            <circle cx="4.5" cy="18" r="1" fill="currentColor" />
          </svg>
        </ToolButton>
        <ToolButton label={tr("Numbered List")} active={editor?.isActive("orderedList")} onClick={() => editor?.chain().focus().toggleOrderedList().run()}>
          <span className="num text-xs">1.</span>
        </ToolButton>
        <ToolButton label={tr("Quote")} active={editor?.isActive("blockquote")} onClick={() => editor?.chain().focus().toggleBlockquote().run()}>
          <span aria-hidden>&ldquo;</span>
        </ToolButton>
        {people && (
          <ToolButton
            label={tr("Mention Someone")}
            onClick={() => {
              editor?.chain().focus().insertContent(" @").run();
            }}
          >
            <span aria-hidden>@</span>
          </ToolButton>
        )}
      </div>
      <EditorContent editor={editor} />
      {menu && matches.length > 0 && (
        <ul
          id={listId}
          role="listbox"
          aria-label={tr("People")}
          className="absolute left-2 right-2 top-full z-30 mt-1 max-h-64 overflow-auto rounded-lg border bg-popover p-1 shadow-[var(--shadow-l)] sm:right-auto sm:w-80"
        >
          {matches.map((p, i) => (
            <li key={p.user_id} role="option" aria-selected={i === menu.index}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pickRef.current(p)}
                className={cn(
                  "flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-sm",
                  i === menu.index ? "bg-accent text-foreground" : "text-foreground hover:bg-accent",
                )}
              >
                <span className="min-w-0 truncate">{p.full_name}</span>
                {!p.has_access && <span className="shrink-0 micro">{tr("Gets 14-day view")}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
});

/** Saved rich text, drawn through the editor's schema (see the header). */
export function RichView({ html, className }: { html: string; className?: string }) {
  const editor = useEditor({ extensions: extensions(), content: html, editable: false }, [html]);
  return (
    <div className={cn(PROSE, "[&_.ProseMirror]:outline-none", className)}>
      <EditorContent editor={editor} />
    </div>
  );
}
