/**
 * The page of a note: its words, and the row of marks under them.
 *
 * Loaded with the window, the first time My Notes is opened, so nobody waits for
 * it who does not write. It is bound to a session and not to a note id (note-sessions.ts),
 * and it reloads its words only when `epoch` says they were replaced from
 * outside: a save never touches what is being typed.
 *
 * What it can draw is exactly what `cleanDoc` in @praxis/shared stores. A mark
 * added here and not there would vanish at the first save.
 */
import * as React from "react";
import { EditorContent, useEditor, type Editor, type JSONContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Highlight from "@tiptap/extension-highlight";
import Link from "@tiptap/extension-link";
import Placeholder from "@tiptap/extension-placeholder";
import TaskItem from "@tiptap/extension-task-item";
import TaskList from "@tiptap/extension-task-list";
import Underline from "@tiptap/extension-underline";
import type { NoteDoc } from "@shared";
import { cn } from "@/lib/cn";
import { tr, trc, tv } from "@/lib/i18n";
import { Tooltip } from "@/components/ui/tooltip";
import { BoldIcon, BulletsIcon, HeadingIcon, HighlightIcon, StarIcon, TickBoxIcon } from "./note-icons";
import { StarLine, isStarred } from "./star-line";
import type { NoteSession } from "./note-sessions";
import "./notes.css";

const extensions = () => [
  StarterKit.configure({ heading: { levels: [2] }, blockquote: false, code: false, codeBlock: false, horizontalRule: false }),
  Underline,
  Highlight,
  Link.configure({ openOnClick: false, autolink: true, protocols: ["mailto", "tel"], HTMLAttributes: { rel: "noopener noreferrer", target: "_blank" } }),
  TaskList,
  TaskItem.configure({
    nested: true,
    a11y: { checkboxLabel: (node) => (node.textContent ? tv("Done: {{line}}", { line: node.textContent }) : tr("Done")) },
  }),
  Placeholder.configure({ placeholder: () => tr("Start writing") }),
  StarLine,
];

const MARKS: { key: string; label: () => string; Icon: (p: { filled?: boolean }) => React.JSX.Element; on: (e: Editor) => boolean; run: (e: Editor) => void }[] = [
  { key: "star", label: () => tr("Star This Line"), Icon: StarIcon, on: (e) => isStarred(e.state), run: (e) => e.chain().focus().toggleStarLine().run() },
  { key: "tick", label: () => tr("Tick Box"), Icon: TickBoxIcon, on: (e) => e.isActive("taskList"), run: (e) => e.chain().focus().toggleTaskList().run() },
  { key: "bullets", label: () => tr("Bullets"), Icon: BulletsIcon, on: (e) => e.isActive("bulletList"), run: (e) => e.chain().focus().toggleBulletList().run() },
  { key: "heading", label: () => trc("Heading", "note"), Icon: HeadingIcon, on: (e) => e.isActive("heading"), run: (e) => e.chain().focus().toggleHeading({ level: 2 }).run() },
  { key: "bold", label: () => tr("Bold"), Icon: BoldIcon, on: (e) => e.isActive("bold"), run: (e) => e.chain().focus().toggleBold().run() },
  { key: "highlight", label: () => trc("Highlight", "note"), Icon: HighlightIcon, on: (e) => e.isActive("highlight"), run: (e) => e.chain().focus().toggleHighlight().run() },
];
const KEYS: Record<string, string> = { star: "Alt+S", bold: "Ctrl+B" };

function Marks({ editor }: { editor: Editor }) {
  return (
    <div role="toolbar" aria-label={tr("Format")} className="flex items-center gap-0.5">
      {MARKS.map(({ key, label, Icon, on, run }) => {
        const active = on(editor);
        const star = Icon === StarIcon;
        return (
          <Tooltip key={key} content={KEYS[key] ? `${label()} (${KEYS[key]})` : label()}>
            <button
              type="button"
              aria-label={label()}
              aria-pressed={active}
              // The press must not take the cursor out of the note, or a phone
              // puts its keyboard away and the selection is lost.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => run(editor)}
              className={cn(
                "grid h-9 w-9 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11",
                active && "bg-accent text-foreground",
                star && "text-primary-mark hover:text-primary-mark",
              )}
            >
              <Icon {...(star ? { filled: active } : {})} />
            </button>
          </Tooltip>
        );
      })}
    </div>
  );
}

export default function NoteEditor({
  session,
  focus,
  onChange,
  before,
  status,
}: {
  session: NoteSession;
  /** Moves when the cursor should go into the note. */
  focus: number;
  onChange: (doc: NoteDoc) => void;
  /** Above the words, and scrolling with them: the title. */
  before: React.ReactNode;
  /** Beside the marks: whether it is saved. */
  status: React.ReactNode;
}) {
  const change = React.useRef(onChange);
  change.current = onChange;
  const editor = useEditor({
    extensions: extensions(),
    content: session.doc as JSONContent,
    editorProps: {
      attributes: { class: "note-doc text-base md:text-[15px]", role: "textbox", "aria-multiline": "true", "aria-label": tr("Note") },
    },
    onUpdate: ({ editor: e }) => change.current(e.getJSON() as NoteDoc),
  });

  const epoch = React.useRef(session.epoch);
  React.useEffect(() => {
    if (!editor || epoch.current === session.epoch) return;
    epoch.current = session.epoch;
    // `false`: words that came from the server are not something to save.
    editor.commands.setContent(session.doc as JSONContent, false);
  }, [editor, session.epoch, session.doc]);

  React.useEffect(() => {
    if (editor && focus > 0) editor.commands.focus("end");
  }, [editor, focus]);

  if (!editor) return null;
  return (
    <>
      <div
        role="presentation"
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
        // Under the last line is still the note: a press there writes at the end.
        onMouseDown={(e) => {
          if (e.target !== e.currentTarget) return;
          e.preventDefault();
          editor.commands.focus("end");
        }}
      >
        {before}
        <EditorContent editor={editor} />
      </div>
      <div className="flex shrink-0 items-center gap-2 border-t border-border px-2 py-1">
        <Marks editor={editor} />
        <span className="ml-auto min-w-0 pr-2 text-right text-xs text-muted-foreground">{status}</span>
      </div>
    </>
  );
}
