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
import type { NoteDoc, NoteFrom } from "@shared";
import { cn } from "@/lib/cn";
import { tr, trc, tv } from "@/lib/i18n";
import { useAiEnabled } from "@/components/ai-actions";
import { AskLine, type Question } from "./ask-line";
import { AskUnder } from "./ask-praxis";
import { BoldIcon, BulletsIcon, HeadingIcon, HighlightIcon, StarIcon, TickBoxIcon } from "./note-icons";
import { takeWords } from "./note-speech";
import { NoteTools, TidyBar } from "./note-tools";
import { QuoteLine } from "./quote-line";
import { useOpenFrom, useTaskLines } from "./task-lines";
import { StarLine, isStarred } from "./star-line";
import { TaskLine } from "./task-line";
import { ToolButton } from "./tool-button";
import type { NoteSession } from "./note-sessions";
import "./notes.css";

const extensions = (openFrom: (from: NoteFrom) => void, onQuestions: ((list: Question[]) => void) | null) => [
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
  TaskLine,
  QuoteLine.configure({ open: openFrom }),
  ...(onQuestions ? [AskLine.configure({ onQuestions })] : []),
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

function Marks({ editor, locked }: { editor: Editor; locked: boolean }) {
  return (
    <div role="toolbar" aria-label={tr("Format")} className="flex min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]">
      {MARKS.map(({ key, label, Icon, on, run }) => {
        const active = on(editor);
        const star = Icon === StarIcon;
        return (
          <ToolButton
            key={key}
            label={label()}
            hint={KEYS[key] ? `${label()} (${KEYS[key]})` : undefined}
            pressed={active}
            disabled={locked}
            onPress={() => run(editor)}
            className={star ? "text-primary-mark hover:text-primary-mark" : undefined}
          >
            <Icon {...(star ? { filled: active } : {})} />
          </ToolButton>
        );
      })}
    </div>
  );
}

/**
 * Spoken words go where the cursor is, with a space where one is missing. The
 * note is not focused for it: on a phone that would bring the keyboard up over
 * what was just said.
 */
function writeAtCursor(editor: Editor, lines: string[]): void {
  const { $to } = editor.state.selection;
  const left = $to.parent.textBetween(0, $to.parentOffset);
  const right = $to.parent.textBetween(Math.min($to.parentOffset, $to.parent.content.size), $to.parent.content.size);
  const words = lines.map((text) => ({ type: "text", text }));
  words[0].text = `${left && !/\s$/.test(left) ? " " : ""}${words[0].text}`;
  words[words.length - 1].text += right && !/^\s/.test(right) ? " " : "";
  // From the end of what is selected: speaking adds, and never replaces.
  let chain = editor.chain().setTextSelection($to.pos).insertContent(words[0]);
  for (const w of words.slice(1)) chain = chain.splitBlock().insertContent(w);
  chain.scrollIntoView().run();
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
  /** Beside the marks: whether it is saved. None where the bar above says it. */
  status?: React.ReactNode;
}) {
  const change = React.useRef(onChange);
  change.current = onChange;
  const open = useOpenFrom();
  const openFrom = React.useRef(open);
  openFrom.current = open;
  const ai = useAiEnabled();
  const [questions, setQuestions] = React.useState<readonly Question[]>([]);
  const editor = useEditor({
    extensions: extensions((from) => openFrom.current(from), ai ? setQuestions : null),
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

  const { key, tidying } = session;
  React.useEffect(() => {
    editor?.setEditable(!tidying, false);
  }, [editor, tidying]);
  React.useEffect(() => (editor ? takeWords(key, (lines) => writeAtCursor(editor, lines)) : undefined), [editor, key]);
  useTaskLines(editor, session);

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
        <EditorContent editor={editor} aria-busy={tidying} className={cn("transition-opacity", tidying && "opacity-50")} />
        <AskUnder questions={questions} />
      </div>
      <TidyBar session={session} />
      <div className="flex shrink-0 items-center gap-1 border-t border-border px-2 py-1">
        <Marks editor={editor} locked={tidying} />
        <NoteTools editor={editor} session={session} />
        {status && <span className="ml-auto min-w-0 pl-1 pr-2 text-right text-xs leading-tight text-muted-foreground">{status}</span>}
      </div>
    </>
  );
}
