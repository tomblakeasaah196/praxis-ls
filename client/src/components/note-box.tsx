/**
 * The box a note is written in, and the note as it is read afterwards: on a
 * task, a lead, a meeting, a training and a client's query (owner, 25/12/2026:
 * "permit us use @ to tag colleagues so they see directly too").
 *
 * Typing `@` lists the colleagues who can open the record. Picking one writes
 * `@Their Name ` and nothing else: a note stays plain text, and the API reads
 * the names in it with the same `mentionDetect` this draws the chips with, so
 * what looks like a name is who was told. The list and its rows are the chat
 * composer's (features/comms/chat/mentions.tsx).
 *
 * The list opens UNDER the box and in the page's flow, not floating over it:
 * most notes are written in a dialog, whose edge would cut a floating one off.
 *
 * @example
 * <Field label={tr("Add Note")}>
 *   <NoteBox on="meeting" multiline value={body} onValueChange={setBody} rows={3} />
 * </Field>
 */
import * as React from "react";
import { mentionDetect } from "@praxis/shared";
import { cn } from "@/lib/cn";
import { tr } from "@/lib/i18n";
import { useAuth } from "@/app/auth/auth-context";
import { useNotePeople, type NoteOn } from "@/lib/note-people";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { MentionPicker } from "@/features/comms/chat/mentions";
import { mentionOptions, mentionOptionText, type MentionOption } from "@/features/comms/chat/mention-model";

type Box = HTMLInputElement & HTMLTextAreaElement;
type Shared = "id" | "placeholder" | "maxLength" | "disabled" | "aria-label" | "aria-labelledby" | "aria-describedby" | "aria-invalid" | "aria-required" | "className";

export type NoteBoxProps = Pick<React.InputHTMLAttributes<HTMLInputElement>, Shared> & {
  /** What the note is on. `null`: nobody can be named here, and the box is an ordinary one. */
  on: NoteOn | null;
  value: string;
  onValueChange: (value: string) => void;
  /** Several lines. One line otherwise, where Enter saves the form it is in. */
  multiline?: boolean;
  rows?: number;
  onBlur?: () => void;
};

export function NoteBox({ on, value, onValueChange, multiline = false, rows, onBlur, placeholder, ...rest }: NoteBoxProps) {
  const { user } = useAuth();
  const people = useNotePeople(on);
  // Naming yourself tells nobody.
  const others = React.useMemo(() => people.filter((p) => p.user_id !== user?.user_id), [people, user?.user_id]);

  const ref = React.useRef<Box>(null);
  const listId = React.useId().replace(/:/g, "") + "-names";
  /** Where the caret is, null when the box is not being typed in. */
  const [caret, setCaret] = React.useState<number | null>(null);
  const [active, setActive] = React.useState(0);
  /** The `@` whose list Esc closed: it stays closed until another one is typed. */
  const [closedAt, setClosedAt] = React.useState<number | null>(null);
  /** Where the caret goes once a picked name is in the box. */
  const landing = React.useRef<number | null>(null);

  const typed = caret === null || !others.length ? null : mentionDetect.activeQuery(value.slice(0, caret));
  const start = typed ? typed.start : null;
  const options = React.useMemo(
    () => (typed ? mentionOptions(others, typed.query, { allowAll: false }) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the query is the only part of `typed` the rows depend on
    [others, typed?.query, start],
  );
  const open = options.length > 0 && closedAt !== start;
  const at = Math.min(active, options.length - 1);

  React.useEffect(() => setActive(0), [typed?.query, start]);
  React.useEffect(() => {
    if (start === null) setClosedAt(null);
  }, [start]);

  React.useLayoutEffect(() => {
    if (landing.current === null || !ref.current) return;
    ref.current.setSelectionRange(landing.current, landing.current);
    landing.current = null;
  }, [value]);

  // In a dialog or on a phone the list can open below the fold.
  React.useEffect(() => {
    if (open) document.getElementById(`${listId}-${at}`)?.scrollIntoView?.({ block: "nearest" });
  }, [open, at, listId]);

  // Esc closes the list and not the dialog the note is written in. The dialog
  // hears it on the document in the capture phase, before any handler here, so
  // this listens one step earlier, and only while the list is open.
  React.useEffect(() => {
    if (!open) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      setClosedAt(start);
    };
    window.addEventListener("keydown", onEsc, true);
    return () => window.removeEventListener("keydown", onEsc, true);
  }, [open, start]);

  function pick(option: MentionOption) {
    if (start === null || caret === null) return;
    const name = `${mentionOptionText(option)} `;
    // A space already there is the one after the name.
    const after = value.slice(caret).replace(/^ /, "");
    landing.current = start + name.length;
    setCaret(landing.current);
    onValueChange(value.slice(0, start) + name + after);
    ref.current?.focus();
  }

  const box = {
    ...rest,
    ref,
    value,
    placeholder: placeholder ?? (others.length ? tr("Add a note. Type @ to mention a colleague.") : tr("Add a note")),
    onChange: (e: React.ChangeEvent<Box>) => {
      setCaret(e.target.selectionStart);
      onValueChange(e.target.value);
    },
    // The caret moved without a key being typed: an arrow, a click, a tap.
    onSelect: (e: React.SyntheticEvent<Box>) => setCaret(e.currentTarget.selectionStart),
    onBlur: () => {
      setCaret(null);
      onBlur?.();
    },
    onKeyDown: (e: React.KeyboardEvent<Box>) => {
      // Enter that ends an accent or a composed letter is not a choice.
      if (!open || e.nativeEvent.isComposing) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        setActive((at + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length);
      } else if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        pick(options[at]);
      }
    },
    ...(others.length
      ? {
          "aria-autocomplete": "list" as const,
          "aria-controls": open ? listId : undefined,
          "aria-activedescendant": open ? `${listId}-${at}` : undefined,
        }
      : {}),
  };

  return (
    <div className="w-full min-w-0">
      {multiline ? <Textarea {...box} rows={rows} /> : <Input {...box} />}
      {open ? (
        <div className="mt-1 overflow-hidden rounded-[10px] border border-border bg-popover text-popover-foreground shadow-sm [&>ul]:border-b-0">
          <MentionPicker id={listId} options={options} active={at} onPick={pick} onHover={setActive} />
        </div>
      ) : null}
    </div>
  );
}

/**
 * A note as it is read, with the names in it drawn as names. The caller keeps
 * the paragraph around it. The chat's chips (mention-text.tsx) open a person's
 * card and draw `@all`; a note has neither: it names people, one by one.
 *
 * Every piece is an element, never a bare text node, so a page translator that
 * swaps text for its own nodes cannot crash it when a name turns into a chip.
 */
export function NoteText({ on, text }: { on: NoteOn | null; text: string | null | undefined }) {
  const { user } = useAuth();
  const said = String(text || "");
  // Only a note with an @ in it can name anybody: the others ask for nothing.
  const people = useNotePeople(said.includes("@") ? on : null);
  const named = people.length ? mentionDetect.findMentions(said, people, { allowAll: false }) : [];
  const out: React.ReactNode[] = [];
  let from = 0;
  for (const m of named) {
    if (m.start > from) out.push(<span key={from}>{said.slice(from, m.start)}</span>);
    const me = !!user && m.user_ids.includes(user.user_id);
    out.push(
      <span key={m.start} data-mention={m.user_ids.join(" ")} data-mention-me={me ? "true" : undefined} className={cn("chat-mention", me && "chat-mention-me")}>
        {m.raw}
      </span>,
    );
    from = m.end;
  }
  if (from < said.length) out.push(<span key={from}>{said.slice(from)}</span>);
  return <>{out}</>;
}
