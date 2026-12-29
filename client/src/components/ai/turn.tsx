/**
 * One turn in the thread, and everything hung off it.
 *
 * THE ANATOMY, top to bottom, and why each part is there:
 *
 *   trace     A quiet "Trace · 4 steps ▸" disclosure ABOVE the answer. Above,
 *             not below, because it is the route taken to get there and reads in
 *             that order — and collapsed, because on a good answer nobody opens
 *             it. It renders only when the backend sends steps.
 *   answer    Markdown, through the app's own renderer. No bubble on the
 *             assistant side: a bordered box around every reply turns a
 *             conversation into a stack of cards, and the reply is the page's
 *             content, not an object on it. The USER's turn keeps a bubble —
 *             it is the thing that needs distinguishing from the page.
 *   actions   Proposed writes, as editable forms with an explicit confirm. This
 *             is the product's central safety property and it is drawn like it:
 *             a bordered card, a sentence saying what will happen, and a button
 *             the human presses.
 *   sources   The records the answer stands on, as chips that navigate. An
 *             assistant that says "three invoices are overdue" and makes you go
 *             and find them has moved the work, not done it.
 *   toolbar   Copy, Listen, Retry, Canvas, and feedback.
 *
 * WHEN THE TOOLBAR SHOWS. Always on the LAST assistant turn, on hover or
 * keyboard focus for earlier ones. Permanently-visible controls under every
 * turn make a long thread look like a settings screen; permanently-hidden ones
 * are undiscoverable and unreachable by keyboard. The last turn is the one
 * being acted on, so it is the one that shows without being asked.
 */
import * as React from "react";
import { AccessLink } from "@/components/ui/access-link";
import { cn } from "@/lib/cn";
import { Markdown } from "@/components/markdown";
import { ActionForm } from "@/components/action-form";
import { Tooltip } from "@/components/ui/tooltip";
import { CheckIcon } from "@/components/ui/icons";
import { submitAiFeedback, type AiVisualTable } from "@/lib/ai-api";
import { useToast } from "@/components/ui/toast";
import { errMsg } from "@/lib/use-resource";
import { tn, tr, trc, tv } from "@/lib/i18n";
import { serverWords } from "@/lib/server-words";
import {
  artifactTitle,
  documentBody,
  extractSources,
  extractTables,
  isLongForm,
  mergeSources,
  type AiSource,
  type AiTable,
} from "./grounding";
import {
  CanvasIcon,
  CopyIcon,
  ListenIcon,
  PraxisMark,
  RetryIcon,
  SourceIcon,
  StopIcon,
  ThumbDownIcon,
  ThumbUpIcon,
  TraceIcon,
} from "./icons";
import { useSpeech } from "./speech";
import { AnswerPages } from "./answer-pages";
import { AI_MODES } from "./context";
import { AREAS } from "@/app/layout/areas";
import { actionDone, actionWords, scopeWords, sourceWords, statusWords, stepWords } from "./words";
import type { AiTurn } from "./thread";
import type { AiActionRun } from "@/lib/ai-api";

/**
 * Everything one answer can put in the right pane.
 *
 * BOTH, NOT EITHER — and this is the bug that made Canvas look dead. The old
 * shape was a union: check for a table, return it, and only reach the artifact
 * branch if there wasn't one. So any answer containing a single table could
 * never become an artifact, which is every drafted document this product
 * produces — a memo whose §2 is a position table, a proforma with line items.
 * "Draft a memo for the finance department" came back with a table in it and
 * Canvas said *Nothing on the canvas*, correctly, for a reason no user could
 * possibly infer.
 *
 * They were never alternatives. They are two views of one answer: the prose as
 * a document, the rows as data. An answer can have neither, either, or both.
 */
export type TurnOutput = {
  /** Every table in the answer, in order, each labelled by its own heading. */
  tables: AiTable[];
  /** The answer as a document, when it is long enough to be one. */
  artifact: {
    title: string;
    text: string;
    /** The stored answer it came from, so the report reads its records again. */
    messageId?: string | null;
    /** That answer's own tables, for the words the report prints them in. */
    records?: AiVisualTable[];
  } | null;
};

export function outputFor(turn: AiTurn): TurnOutput {
  if (turn.role !== "assistant" || turn.failed)
    return { tables: [], artifact: null };
  return {
    tables: extractTables(turn.text),
    // The canvas gets the DOCUMENT, not the conversation around it. The thread
    // still shows the whole reply — the hand-over sentence and the "would you
    // like me to…" offer belong there, and only there.
    artifact: isLongForm(turn.text)
      ? {
          title: artifactTitle(turn.text),
          text: documentBody(turn.text),
          messageId: turn.messageId ?? null,
          records: turn.visuals?.tables,
        }
      : null,
  };
}

/** True when this answer has anything worth opening the pane for. */
export const hasOutput = (o: TurnOutput) => o.tables.length > 0 || !!o.artifact;

export function AiTurnView({
  turn,
  isLast,
  busy,
  onRetry,
  onConfirmAction,
  confirming,
  doneActions,
  onOpenCanvas,
  compact,
  onAsk,
}: {
  turn: AiTurn;
  isLast: boolean;
  busy?: boolean;
  onRetry?: (turn: AiTurn) => void;
  onConfirmAction: (run: AiActionRun, payload: Record<string, unknown>) => void | Promise<unknown>;
  confirming: string | null;
  doneActions: Record<string, boolean>;
  /** Absent in the drawer, which has no canvas — the button hides rather than
   *  opening a pane that is not there. */
  onOpenCanvas?: (turn: AiTurn, output: TurnOutput) => void;
  compact?: boolean;
  /** Ask a suggested follow-up question in this thread. */
  onAsk?: (question: string) => void;
}) {
  if (turn.role === "user") return <UserTurn turn={turn} />;
  return (
    <AssistantTurn
      turn={turn}
      isLast={isLast}
      busy={busy}
      onRetry={onRetry}
      onConfirmAction={onConfirmAction}
      confirming={confirming}
      doneActions={doneActions}
      onOpenCanvas={onOpenCanvas}
      compact={compact}
      onAsk={onAsk}
    />
  );
}

/**
 * The user's turn.
 *
 * Right-aligned, filled with the brand accent, capped at 85% so it never spans
 * the column — an asymmetric thread is readable at a glance in a way a
 * left-aligned one is not, and this is the one place `--primary` as a large
 * fill is exactly right.
 *
 * The meta line under it appears ONLY when the question was qualified: scoped to
 * an area, or asked in a mode other than Ask. Printing "All my work · Ask" under
 * every question is noise; printing "Finance · Analyse" under the one that was
 * scoped is a record of what was actually asked, which matters when the answer
 * is surprising.
 */
function UserTurn({ turn }: { turn: AiTurn }) {
  const mode = AI_MODES.find((m) => m.value === turn.mode);
  const scoped = turn.scope && turn.scope !== "all";
  const qualified = scoped || (mode && mode.value !== "ask");
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-primary px-3.5 py-2 text-sm text-primary-foreground">
        {turn.text}
      </div>
      {qualified && (
        <div className="micro text-muted-foreground">
          {[
            // The area's name, never its key: "wms" was printed here (audit A9).
            scoped ? scopeWords(AREAS.find((a) => a.key === turn.scope) ?? { key: turn.scope!, label: turn.scope! }) : null,
            mode && mode.value !== "ask" ? trc(mode.label, "mode") : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </div>
      )}
    </div>
  );
}

function AssistantTurn({
  turn,
  isLast,
  busy,
  onRetry,
  onConfirmAction,
  confirming,
  doneActions,
  onOpenCanvas,
  compact,
  onAsk,
}: {
  turn: AiTurn;
  isLast: boolean;
  busy?: boolean;
  onRetry?: (turn: AiTurn) => void;
  onConfirmAction: (run: AiActionRun, payload: Record<string, unknown>) => void | Promise<unknown>;
  confirming: string | null;
  doneActions: Record<string, boolean>;
  onOpenCanvas?: (turn: AiTurn, output: TurnOutput) => void;
  compact?: boolean;
  onAsk?: (question: string) => void;
}) {
  const sources = React.useMemo(
    () => mergeSources(extractSources(turn.text), turn.sources),
    [turn.text, turn.sources],
  );
  const output = React.useMemo(() => outputFor(turn), [turn]);
  const pending = (turn.actions ?? []).filter(
    (a) => !doneActions[a.action_run_id],
  );
  const done = (turn.actions ?? []).filter((a) => doneActions[a.action_run_id]);

  return (
    <div className="group/turn flex gap-2.5">
      {/* Mark gutter. Hidden in the drawer, where 28px of width is a real cost
          and there is no ambiguity about who is speaking anyway. */}
      {!compact && (
        <span
          aria-hidden
          className={cn(
            "mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-md",
            turn.failed
              ? "bg-bad-fill/12 text-bad"
              : "bg-primary/12 text-primary-ink",
          )}
        >
          <PraxisMark width={13} height={13} />
        </span>
      )}

      <div className="min-w-0 flex-1">
        {turn.trace && turn.trace.length > 0 && (
          <TraceDisclosure steps={turn.trace} />
        )}

        {turn.status && <StatusLine text={statusWords(turn.status)} />}

        {/* An empty body is normal while the assistant is still reading: the
            status line above is carrying the turn until the reply starts. */}
        {turn.text && (
          <div
            className={cn(
              "text-sm",
              turn.failed &&
                "rounded-lg border border-bad/30 bg-bad-fill/8 px-3 py-2 text-bad",
            )}
          >
            {turn.failed ? serverWords(turn.text) : <Markdown text={turn.text} />}
          </div>
        )}

        {/* The answer's Overview and Table pages, its Open buttons and its
            follow-up questions: drawn from the data on the server, never
            from numbers in the prose. */}
        {!turn.failed && turn.visuals && (
          <AnswerPages
            visuals={turn.visuals}
            messageId={turn.messageId}
            compact={compact}
            isLast={isLast}
            busy={busy}
            onAsk={onAsk}
          />
        )}

        {pending.length > 0 && (
          <div className="mt-2.5 space-y-2">
            {pending.map((a) => (
              <ActionCard
                key={a.action_run_id}
                action={a}
                busy={confirming === a.action_run_id}
                onConfirm={(payload) => onConfirmAction(a, payload)}
              />
            ))}
          </div>
        )}

        {done.length > 0 && (
          <div className="mt-2 space-y-1">
            {done.map((a) => (
              <div
                key={a.action_run_id}
                className="flex items-center gap-1.5 text-micro text-ok"
              >
                <CheckIcon width={12} height={12} />
                <span>{actionDone(a.action_key)}</span>
              </div>
            ))}
          </div>
        )}

        {sources.length > 0 && <GroundingFooter sources={sources} />}

        {!turn.failed && (
          <TurnToolbar
            turn={turn}
            isLast={isLast}
            busy={busy}
            output={output}
            onOpenCanvas={onOpenCanvas}
            onRetry={onRetry}
          />
        )}
        {turn.failed && onRetry && (
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
            <button
              type="button"
              onClick={() => onRetry(turn)}
              disabled={busy}
              className="inline-flex items-center gap-1.5 text-micro font-medium text-primary-ink hover:underline disabled:opacity-50"
            >
              <RetryIcon width={12} height={12} /> {tr("Try again")}
            </button>
            {/* A misconfigured vendor chain and a dropped connection look the
                same from here, and retrying fixes only one of them (audit G4).
                The button stays on both; the message itself now says when
                trying again will not help, so it is not said twice (A13). */}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * The reasoning trace.
 *
 * Collapsed by default and styled down to `micro` on purpose: this is provenance
 * for the moment you doubt an answer, not a feature to show off. `<details>`
 * rather than a state toggle, so it is keyboard-operable and expandable before
 * hydration for free.
 */
function TraceDisclosure({ steps }: { steps: string[] }) {
  return (
    <details className="group/trace mb-1.5">
      <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-md py-0.5 text-micro text-muted-foreground transition-colors hover:text-foreground [&::-webkit-details-marker]:hidden">
        <TraceIcon />
        <span>
          {tn(steps.length, "Trace · {{n}} step", "Trace · {{n}} steps")}
        </span>
        <svg
          viewBox="0 0 24 24"
          width={11}
          height={11}
          fill="none"
          stroke="currentColor"
          strokeWidth={2.4}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
          className="transition-transform group-open/trace:rotate-90"
        >
          <path d="M9 6l6 6-6 6" />
        </svg>
      </summary>
      <ol className="mt-1.5 space-y-1 border-l border-border pl-3 text-micro text-muted-foreground">
        {steps.map((s, i) => (
          <li key={i} className="relative">
            <span
              aria-hidden
              className="absolute -left-[15px] top-[5px] h-1.5 w-1.5 rounded-full bg-border"
            />
            {stepWords(s)}
          </li>
        ))}
      </ol>
    </details>
  );
}

/**
 * A proposed write, awaiting a human.
 *
 * Wrapped rather than replaced: `ActionForm` already renders the payload as an
 * editable, schema-driven form with reference dropdowns, and re-implementing
 * that would be the audit's favourite failure. What this adds is the FRAME —
 * the sentence naming the action, and the reminder that it runs as you. The
 * frame is the part that makes the form feel like a decision rather than
 * another field to fill in.
 */
function ActionCard({
  action,
  busy,
  onConfirm,
}: {
  action: AiActionRun;
  busy?: boolean;
  onConfirm: (payload: Record<string, unknown>) => void | Promise<unknown>;
}) {
  return (
    <div className="overflow-hidden rounded-lg border border-warn/35 bg-warn-fill/[0.06]">
      <div className="flex items-start gap-2 border-b border-warn/25 px-3 py-2">
        <span
          aria-hidden
          className="mt-[3px] grid h-4 w-4 shrink-0 place-items-center rounded-full bg-warn-fill/20 text-warn"
        >
          <svg
            viewBox="0 0 24 24"
            width={10}
            height={10}
            fill="none"
            stroke="currentColor"
            strokeWidth={2.6}
            strokeLinecap="round"
            aria-hidden
          >
            <path d="M12 8v5M12 17h.01" />
          </svg>
        </span>
        <div className="min-w-0">
          <div className="text-label font-semibold text-foreground">
            {tv("Praxis wants to {{do}}", { do: actionWords(action.action_key) })}
          </div>
          <p className="micro mt-0.5 text-muted-foreground">
            {tr("Check the values, then confirm. It runs with your permissions, as you.")}
          </p>
        </div>
      </div>
      <div className="px-3 py-2">
        <ActionForm action={action} busy={busy} onConfirm={onConfirm} />
      </div>
    </div>
  );
}

/**
 * What the answer stands on.
 *
 * Internal references are `<Link>`s so they route without a reload; external
 * ones open in a new tab with the usual `rel`. The chips are small, quiet and
 * numerous by design — this is a footnote, and a footnote that competes with
 * the text is a badly set page.
 */
function GroundingFooter({ sources }: { sources: AiSource[] }) {
  return (
    <div className="mt-2.5 border-t border-border/70 pt-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="micro shrink-0 text-muted-foreground">{tr("Based on")}</span>
        {sources.map((s) =>
          s.kind === "external" ? (
            <a
              key={s.href}
              href={s.href}
              target="_blank"
              rel="noreferrer noopener"
              className="inline-flex max-w-[15rem] items-center gap-1 rounded-md border border-border px-1.5 py-0.5 text-micro text-muted-foreground transition-colors hover:border-primary hover:text-primary-ink"
            >
              <SourceIcon width={11} height={11} className="shrink-0" />
              <span className="truncate">{sourceWords(s)}</span>
            </a>
          ) : (
            <AccessLink
              key={s.href}
              to={s.href}
              // The source is named either way; it opens only for someone who
              // can open that screen.
              whenDenied="text"
              className={cn(
                "inline-flex max-w-[15rem] items-center gap-1 rounded-md border px-1.5 py-0.5 text-micro transition-colors hover:border-primary hover:text-primary-ink",
                s.kind === "report"
                  ? "border-brand-blue/30 bg-brand-blue/8 text-brand-blue-ink"
                  : "border-border text-muted-foreground",
              )}
            >
              <SourceIcon width={11} height={11} className="shrink-0" />
              <span className="truncate">{sourceWords(s)}</span>
            </AccessLink>
          ),
        )}
      </div>
    </div>
  );
}

/** One icon button in the toolbar. Icon-only, so the label is the tooltip AND
 *  the accessible name — never only the tooltip. */
function ToolButton({
  label,
  onClick,
  active,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Tooltip content={label}>
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        aria-label={label}
        aria-pressed={active}
        className={cn(
          "tap-24 grid h-7 w-7 place-items-center rounded-md transition-colors disabled:opacity-40",
          active
            ? "bg-accent text-primary-ink"
            : "text-muted-foreground hover:bg-accent hover:text-foreground",
        )}
      >
        {children}
      </button>
    </Tooltip>
  );
}

function TurnToolbar({
  turn,
  isLast,
  busy,
  output,
  onOpenCanvas,
  onRetry,
}: {
  turn: AiTurn;
  isLast: boolean;
  busy?: boolean;
  output: TurnOutput;
  onOpenCanvas?: (turn: AiTurn, output: TurnOutput) => void;
  onRetry?: (turn: AiTurn) => void;
}) {
  const [copied, setCopied] = React.useState(false);
  const [vote, setVote] = React.useState<"up" | "down" | null>(null);
  const toast = useToast();

  /**
   * Record a vote against THIS answer: its stored id, its conversation and the
   * question it answered. It was sent with none of them (`conversationId` was
   * never on a turn), so a bad answer could not be traced back to what was
   * asked (audit A6). A failure says so: the vote is undone and a toast names it.
   */
  function record(next: "up" | "down") {
    submitAiFeedback({
      conversation_id: turn.conversationId || undefined,
      message_id: turn.messageId || undefined,
      question: turn.question,
      answer: turn.text,
      vote: next,
      action_keys: turn.actions?.map((a) => a.action_key),
    }).catch((e) => {
      setVote(null);
      toast.error(tv("Could not record your feedback. {{reason}}", { reason: errMsg(e) }));
    });
  }
  const speech = useSpeech((why) => toast.error(why));
  const speaking = speech.speakingId === turn.id;

  async function copy() {
    try {
      await navigator.clipboard.writeText(turn.text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      /* Clipboard denied (insecure context, or the user said no). The button
         simply does not confirm — there is nothing useful to say about it. */
    }
  }

  return (
    <div
      className={cn(
        "-ml-1 mt-1 flex items-center gap-0.5 transition-opacity",
        // Always on for the turn being acted on; revealed on hover or keyboard
        // focus for the rest, so the thread stays quiet without going dark.
        isLast
          ? "opacity-100"
          : "opacity-0 focus-within:opacity-100 group-hover/turn:opacity-100 max-md:opacity-100",
      )}
    >
      <ToolButton
        label={copied ? tr("Copied") : tr("Copy")}
        onClick={copy}
        active={copied}
      >
        {copied ? <CheckIcon width={14} height={14} /> : <CopyIcon />}
      </ToolButton>

      {speech.supported && (
        <ToolButton
          label={speaking ? trc("Stop", "speech") : tr("Listen")}
          onClick={() => void speech.toggle(turn.id, turn.text)}
          active={speaking}
        >
          {speaking ? <StopIcon /> : <ListenIcon />}
        </ToolButton>
      )}

      {onRetry && (
        <ToolButton
          label={tr("Ask again")}
          onClick={() => onRetry(turn)}
          disabled={busy || !isLast}
        >
          <RetryIcon />
        </ToolButton>
      )}

      {hasOutput(output) && onOpenCanvas && (
        <ToolButton
          label={output.tables.length ? tr("Open the tables") : tr("Open in canvas")}
          onClick={() => onOpenCanvas(turn, output)}
        >
          <CanvasIcon />
        </ToolButton>
      )}

      <span aria-hidden className="mx-0.5 h-4 w-px bg-border" />

      <ToolButton
        label={tr("Good answer")}
        active={vote === "up"}
        onClick={() => {
          const next = vote === "up" ? null : "up";
          setVote(next);
          if (next) record(next);
        }}
      >
        <ThumbUpIcon />
      </ToolButton>
      <ToolButton
        label={tr("Bad answer")}
        active={vote === "down"}
        onClick={() => {
          const next = vote === "down" ? null : "down";
          setVote(next);
          if (next) record(next);
        }}
      >
        <ThumbDownIcon />
      </ToolButton>
    </div>
  );
}

/**
 * What the assistant is doing, while it is doing it.
 *
 * WHY IT LOOKS NOTHING LIKE THE ANSWER, deliberately: muted, small, one line,
 * italic, no markdown. The failure this replaces was the model's working-out
 * rendered in the reply's own typeface, so "Let me pull the dossier 360° view"
 * was indistinguishable from a finding — and eight rounds of it read as an
 * answer to a question about pricing. It has to be legible as scaffolding or it
 * becomes the thing it is describing.
 *
 * ONE LINE, REPLACED. Not a growing log: a log of steps is the trace, it is
 * already built, and it belongs in the disclosure above where it can be opened
 * on purpose and ignored the rest of the time.
 *
 * `aria-live="polite"` rather than `assertive` — a screen reader user should
 * hear that work is happening at a natural break, not have every lookup
 * interrupt them.
 */
function StatusLine({ text }: { text: string }) {
  return (
    <div
      className="mb-1.5 flex items-start gap-2"
      role="status"
      aria-live="polite"
    >
      <span aria-hidden className="mt-1 flex shrink-0 gap-0.5">
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            className="h-1 w-1 animate-pulse rounded-full bg-primary/50"
            style={{
              animationDelay: `${i * 160}ms`,
              animationDuration: "1.1s",
            }}
          />
        ))}
      </span>
      <span className="micro italic text-muted-foreground">{text}</span>
    </div>
  );
}

/**
 * The thinking indicator.
 *
 * Three dots on a baseline rather than a spinner: a spinner is a page loading, a
 * pulse is somebody composing a reply. Reduced-motion users get the text alone,
 * which is why the label is real text and not `sr-only`.
 */
export function AiThinking({ compact }: { compact?: boolean }) {
  return (
    <div className="flex items-center gap-2.5" role="status">
      {!compact && (
        <span
          aria-hidden
          className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-primary/12 text-primary-ink"
        >
          <PraxisMark width={13} height={13} />
        </span>
      )}
      <span className="micro text-muted-foreground">{tr("Praxis is working…")}</span>
      <span aria-hidden className="flex gap-1">
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary/50"
            style={{
              animationDelay: `${i * 160}ms`,
              animationDuration: "1.1s",
            }}
          />
        ))}
      </span>
    </div>
  );
}
