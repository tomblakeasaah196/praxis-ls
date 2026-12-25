/**
 * What My Notes does with the words, beside marking them: a line made into a
 * task, speaking instead of typing, and Tidy Up.
 *
 * Making a task is offered in LIVE and to who may add one; speaking and Tidy Up
 * where the company has Praxis AI. Everything else in a note is for everybody.
 */
import * as React from "react";
import type { Editor } from "@tiptap/react";
import { withChunkReload } from "@/lib/chunk-reload";
import { tr } from "@/lib/i18n";
import { useCan } from "@/lib/route-access";
import { errMsg } from "@/lib/use-resource";
import { useAiEnabled } from "@/components/ai-actions";
import { Button } from "@/components/ui/button";
import { ClipboardIcon, MicIcon, SparklesIcon, StopIcon } from "@/components/ui/icons";
import { useToast } from "@/components/ui/toast";
import { isBlankNote, keepTidied, putBack, tidyUp, type NoteSession } from "./note-sessions";
import { startSpeaking, stopSpeaking, useSpeech } from "./note-speech";
import { inLive } from "./on-screen";
import { lineAt, type LineAt } from "./task-line";
import { useGoTo } from "./task-lines";
import { ToolButton } from "./tool-button";

const TaskDialog = React.lazy(
  withChunkReload(() => import(/* @guide:pressed */ "@/features/workspace/tasks/task-dialog").then((m) => ({ default: m.TaskDialog }))),
);

function MakeTask({ editor, session }: { editor: Editor; session: NoteSession }) {
  const can = useCan("MOD-00A");
  const toast = useToast();
  const go = useGoTo();
  // Fixed at the press: the note goes on saving behind the form, and must not refill it.
  const [asked, setAsked] = React.useState<{ line: LineAt; initial: { title: string; dossier_id: string | null } } | null>(null);
  if (!inLive() || !can("create")) return null;
  const press = () => {
    const at = lineAt(editor.state);
    if (!at) toast.info(tr("Put the cursor on the line to make into a task."));
    else if (at.task) go(`task:${at.task}`);
    else {
      const file = session.links.find((l) => l.ref.startsWith("dossier:"));
      setAsked({ line: at, initial: { title: at.text.slice(0, 300), dossier_id: file ? file.ref.slice("dossier:".length) : null } });
    }
  };
  return (
    <>
      <ToolButton label={tr("Make a Task")} onPress={press} disabled={session.tidying}>
        <ClipboardIcon width={18} height={18} />
      </ToolButton>
      {asked && (
        <React.Suspense fallback={null}>
          <TaskDialog
            open
            onClose={() => setAsked(null)}
            initial={asked.initial}
            onSaved={(id) => {
              setAsked(null);
              if (id) editor.commands.setLineTask(asked.line, id);
            }}
          />
        </React.Suspense>
      )}
    </>
  );
}

function Speak({ session }: { session: NoteSession }) {
  const speech = useSpeech();
  const here = speech.key === session.key;
  const on = here && (speech.state === "listening" || speech.state === "starting");
  return (
    <ToolButton
      label={on ? tr("Stop and Write It Down") : tr("Speak")}
      hint={on ? undefined : tr("Speak: your words are written at the cursor")}
      onPress={() => (on ? stopSpeaking() : void startSpeaking(session.key))}
      disabled={session.tidying || (!on && speech.state !== "off")}
      className={on ? "bg-[rgb(var(--bad-fill)/0.14)] text-bad hover:text-bad" : undefined}
    >
      {on ? <StopIcon width={18} height={18} /> : <MicIcon width={18} height={18} />}
    </ToolButton>
  );
}

function TidyUp({ session }: { session: NoteSession }) {
  const toast = useToast();
  const speech = useSpeech();
  const press = async () => {
    try {
      if (!(await tidyUp(session.key))) toast.info(tr("There was nothing to put right. Your note is as you wrote it."));
    } catch (e) {
      toast.error(errMsg(e));
    }
  };
  return (
    <ToolButton
      label={tr("Tidy Up")}
      hint={tr("Tidy Up: Praxis AI corrects the spelling and puts the lines in order")}
      onPress={() => void press()}
      disabled={session.tidying || speech.key === session.key || isBlankNote(session.key)}
    >
      <SparklesIcon width={18} height={18} />
    </ToolButton>
  );
}

export function NoteTools({ editor, session }: { editor: Editor; session: NoteSession }) {
  const ai = useAiEnabled();
  return (
    <div role="toolbar" aria-label={tr("With This Note")} className="flex shrink-0 items-center gap-0.5 border-l border-border pl-1">
      <MakeTask editor={editor} session={session} />
      {ai && <Speak session={session} />}
      {ai && <TidyUp session={session} />}
    </div>
  );
}

/** What Tidy Up did, and the two ways to answer it (owner, 25/12/2026). */
export function TidyBar({ session }: { session: NoteSession }) {
  const toast = useToast();
  const [busy, setBusy] = React.useState(false);
  if (session.tidying) {
    return (
      <div role="status" className="flex shrink-0 items-center gap-2 border-t border-border bg-accent/50 px-4 py-2.5 text-sm text-foreground">
        <SparklesIcon width={16} height={16} className="shrink-0 animate-pulse text-primary-mark" />
        {tr("Praxis AI is putting your note in order…")}
      </div>
    );
  }
  if (!session.tidy || session.tidy.kept) return null;
  const run = async (what: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await what();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div role="status" className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 border-t border-border bg-accent/50 px-4 py-2 text-sm text-foreground">
      <SparklesIcon width={16} height={16} className="shrink-0 text-primary-mark" />
      <span className="min-w-0 flex-1 leading-tight">{tr("Tidied by Praxis AI")}</span>
      <span className="flex gap-1.5">
        <Button size="sm" disabled={busy} onClick={() => void run(() => keepTidied(session.key))}>
          {tr("Keep")}
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => putBack(session.key, toast.info))}>
          {tr("Put Mine Back")}
        </Button>
      </span>
    </div>
  );
}
