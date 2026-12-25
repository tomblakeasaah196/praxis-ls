/**
 * @mentions in a chat: the picker the composer opens on `@`, and the name
 * chips a bubble draws (owner request, 16 Dec 2026).
 *
 * ── THE BODY IS PLAIN TEXT ─────────────────────────────────────────────────
 *
 * Picking a person writes `@Their Name ` into the message and nothing else. Who
 * that names is decided by `mentionDetect` from @praxis/shared, against the
 * conversation's members, on both sides: the server to tell them (and to break
 * their mute), the bubble here to draw the chip. A draft reloaded tomorrow, a
 * notification and a certified export all read what a person would have typed.
 *
 * ── WHO MAY BE NAMED ───────────────────────────────────────────────────────
 *
 * The members of THIS conversation. Naming someone outside it would notify a
 * person who cannot open the message, so the picker never offers them and the
 * server never resolves them. `@all` is everyone but the writer, for any
 * member (owner decision); it does not break anyone's mute, a name does.
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { MentionContext, everyoneMention, type MentionContextValue, type MentionOption } from "./mention-model";

export type { MentionContextValue, MentionOption, MentionPerson } from "./mention-model";

export function MentionProvider({ value, children }: { value: MentionContextValue; children: React.ReactNode }) {
  return <MentionContext.Provider value={value}>{children}</MentionContext.Provider>;
}

const initialsOf = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase() || "").join("") || "?";

/**
 * The list the composer shows above the box while a name is being typed.
 *
 * Focus never moves into it: the reader keeps typing, ↑ ↓ move the choice,
 * Enter or Tab take it and Esc closes it (the editor routes those keys here,
 * see `message-editor.tsx`). A press on a row does not take focus either, so
 * on a phone the keyboard stays up. The editor carries `aria-controls` and
 * `aria-activedescendant`, which is how a screen reader hears the choice move.
 */
export function MentionPicker({
  id,
  options,
  active,
  onPick,
  onHover,
}: {
  id: string;
  options: MentionOption[];
  active: number;
  onPick: (option: MentionOption) => void;
  onHover: (index: number) => void;
}) {
  return (
    <ul
      id={id}
      role="listbox"
      aria-label={tr("Mention Someone")}
      data-mention-picker
      className="max-h-56 overflow-y-auto border-b border-border px-2 py-1.5"
    >
      {options.map((o, i) => {
        const label = o.kind === "all" ? everyoneMention() : o.person.name;
        return (
          <li
            key={o.kind === "all" ? "@all" : o.person.user_id}
            id={`${id}-${i}`}
            role="option"
            aria-selected={i === active}
            // Keep the caret in the box (see Send's onMouseDown in composer.tsx).
            onMouseDown={(e) => e.preventDefault()}
            onMouseEnter={() => onHover(i)}
            onClick={() => onPick(o)}
            // Focus normally stays in the editor, which routes the keys here;
            // a row that did get focus still takes Enter and Space.
            tabIndex={-1}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onPick(o);
              }
            }}
            className={cn(
              "flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm",
              i === active ? "bg-accent text-accent-foreground" : "hover:bg-accent/60",
            )}
          >
            <span
              aria-hidden
              className="grid h-7 w-7 shrink-0 place-items-center overflow-hidden rounded-full bg-primary/15 text-[11px] font-semibold text-primary-ink"
            >
              {o.kind === "all" ? (
                "@"
              ) : o.person.avatar_ref ? (
                <img src={o.person.avatar_ref} alt="" className="h-full w-full object-cover" />
              ) : (
                initialsOf(o.person.name)
              )}
            </span>
            <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
            {o.kind === "all" && (
              <span className="shrink-0 text-xs text-muted-foreground">{tr("Everyone in this conversation")}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The @ over the thread: messages that name the reader and that they have not
 * had on screen yet. Each press takes them to the oldest of those, a third of
 * the way down the pane, and it goes when there are none left. It sits above
 * the jump-to-latest arrow when both are up, as WhatsApp stacks them.
 */
export function JumpToMention({
  count,
  stacked,
  onJump,
}: {
  count: number;
  /** The jump-to-latest arrow is showing: sit above it. */
  stacked: boolean;
  onJump: () => void;
}) {
  if (count <= 0) return null;
  const label =
    count === 1
      ? tr("1 mention of you, jump to it")
      : tv("{{count}} mentions of you, jump to the first", { count });
  return (
    <div className="relative h-0 shrink-0">
      <button
        type="button"
        onClick={onJump}
        aria-label={label}
        title={label}
        data-jump-mention
        className={cn(
          "chat-unread-dot absolute right-3 z-[1] grid h-10 w-10 place-items-center rounded-full text-base font-bold text-primary-foreground shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          stacked ? "bottom-[3.75rem]" : "bottom-3",
        )}
      >
        <span aria-hidden>@</span>
        {count > 1 && (
          <span className="absolute -top-1.5 -right-1 grid h-[18px] min-w-[18px] place-items-center rounded-full border border-border bg-card px-1 text-[9px] font-bold text-primary-ink">
            {count > 99 ? "99+" : count}
          </span>
        )}
      </button>
    </div>
  );
}
