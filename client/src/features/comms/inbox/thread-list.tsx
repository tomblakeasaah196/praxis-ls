/**
 * The conversation list — one row per conversation, not per message.
 *
 * ── WHY A ROW IS A CONVERSATION ─────────────────────────────────────────────
 *
 * Because that is the unit a person works in. "Have we answered Maersk about
 * the demurrage?" is a question about an exchange, not about a message, and a
 * list that shows nine rows for one exchange makes the operator do the
 * reconstruction the software should have done. `unread_count` and `is_starred`
 * on the row are the CALLER's, so this list looks different for two people
 * reading the same shared mailbox — as it must.
 *
 * ── SELECTION IS A SET, AND BULK ACTIONS REPORT THEIR FAILURES ──────────────
 *
 * Selecting forty conversations and archiving them is one request. The server
 * applies them one at a time and returns which failed, and this surfaces that
 * rather than showing a success toast over a partial result — an archive that
 * silently dropped two is worse than one that says which two.
 *
 * ── ON A PHONE, SELECTION STARTS WITH A LONG PRESS ──────────────────────────
 *
 * Below `lg` the row's checkbox is not drawn until something is selected: it
 * cost every card about 40px of a 375px width for an action taken a few times a
 * day, and squeezed the sender and subject on every row (tenant review, 27 Nov
 * 2026). Holding a row for `LONG_PRESS_MS` selects it, the checkboxes appear,
 * and while anything is selected a tap toggles a row instead of opening it.
 * Clearing the selection puts the list back. The checkbox stays in the
 * accessibility tree throughout (visually hidden, not removed), and `x` still
 * selects from the keyboard, so nobody depends on a gesture they cannot make.
 */
import * as React from "react";
import { cn } from "@/lib/cn";
import { FlagIcon } from "@/components/ui/icons";
import { INDEX_ROW_IDLE, INDEX_ROW_OPEN } from "@/components/ui/index-row";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Pill } from "@/components/ui/pill";
import { EmptyState, LoadingRow } from "@/components/ui/states";
import { fmtRelative } from "@/lib/format";
import { tn, tr, trc, tv } from "@/lib/i18n";
import { serverWords } from "@/lib/server-words";
import { useIsDesktop } from "@/lib/use-media-query";
import { useCan } from "@/lib/route-access";
import type { MailArrange } from "@/lib/preferences";
import { hasLetters, recordKind } from "./arrange";
import { isUnknownSender, type BulkOp, type MailFolder, type Thread } from "@/lib/mail-api";

/** How long a press has to be held before it selects rather than opens. */
export const LONG_PRESS_MS = 450;
/** A finger that travels further than this is scrolling, not holding. */
const LONG_PRESS_SLOP_PX = 10;

/**
 * The flag, as a button rather than an icon with a click handler on a span.
 * It was a star until 22/12/2026: the filter that collects these is Outlook's
 * "Flagged", and one thing under two names is two things to a reader.
 */
function Flag({
  on,
  onToggle,
  subject,
}: {
  on: boolean;
  onToggle: () => void;
  subject: string;
}) {
  return (
    // @access:open drawn only where the list was given onStar, which it is for a reader who may edit
    <button
      type="button"
      aria-pressed={on}
      // See the note on the row's checkbox: the list is one tab stop and `s`
      // is what reaches this from the keyboard.
      tabIndex={-1}
      aria-label={
        on ? tv("Remove Flag {{subject}}", { subject }) : tv("Flag {{subject}}", { subject })
      }
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      className={cn(
        "shrink-0 rounded p-0.5 transition-colors",
        on ? "text-warning" : "text-muted-foreground opacity-40 hover:opacity-100",
      )}
    >
      <FlagIcon width={16} height={16} fill={on ? "currentColor" : "none"} />
    </button>
  );
}

/**
 * Who the conversation is with: everyone except our own mailbox. Shown on
 * hover over the row's name, so "who is in this" is one glance away.
 *
 * `Array.isArray`, not `|| []`. A non-array truthy value (exactly what an
 * uncast citext[] column sent) passes `|| []` and then throws on `.filter`,
 * and that one throw took down the whole Mailbox screen. The API layer
 * normalises this now; the guard stays because a row renderer should never be
 * the thing that costs somebody their workspace.
 */
function counterparties(t: Thread): string[] {
  const mine = String(t.mailbox_address || "").toLowerCase();
  const all = Array.isArray(t.participants) ? t.participants : [];
  const others = all.filter((p) => p !== mine);
  return others.length ? others : all;
}

/**
 * WHO WROTE LAST, by name (MBX-02, owner decision 16 Dec 2026), as Outlook's
 * row does. The row used to list the people in the conversation and a time,
 * so "2 days ago" never said whether the client was waiting on us or we on
 * them. "You" when the reader sent the newest message; a colleague by their
 * name; the other side by the name their mail carried, else the name our
 * records have for the address (the server resolves both), else the WHOLE
 * address. Never its left half: "log1" names nobody and reads as a fault
 * (owner, 21 Dec 2026), where "log1@cvci-export.com" at least says who.
 */
function lastWriter(t: Thread, byName = false): string {
  if (t.last_sender_is_me && !byName) return tr("You");
  const name = String(t.last_sender_name || "").trim();
  if (name) return name;
  if (t.last_direction === undefined && t.last_from_name) return t.last_from_name;
  const address = String(t.last_from || "").trim();
  if (address) return isUnknownSender(address) ? tr("Unknown sender") : address;
  return counterparties(t)[0] || "";
}

/**
 * The name on the row is the one the list is arranged by, or the order reads as
 * a fault: under "By To" the person written to, and under "By From" the
 * reader's own name rather than "You", which has no place in an alphabet.
 */
function rowName(t: Thread, sort?: MailArrange["sort"]): string {
  if (sort === "to" && t.last_to_name) return tv("To: {{name}}", { name: t.last_to_name });
  return lastWriter(t, sort === "from");
}

/**
 * ── THE MARKERS, AS GLYPHS RATHER THAN WORDS ────────────────────────────────
 *
 * VIP and "has an attachment" were `<Pill>`s reading "VIP" and "Attachment" on
 * a fourth line of every row. "Attachment" is ~90px of a 380px list pane spent
 * saying what a paperclip says, on the rows most likely to also carry a long
 * subject — and the pane is resizable down to 280px.
 *
 * The glyphs are the SAME characters `folder-rail.tsx` draws on its saved
 * views, for the reason that file gives about the star: a marker and the lane
 * that collects it have to read as one feature or they are two. Each one keeps
 * a `title` and an `sr-only` word, so nothing is carried by the glyph alone.
 */
function RowMarks({ thread }: { thread: Thread }) {
  return (
    <>
      {thread.is_vip && (
        <span className="shrink-0 text-xs leading-none text-warning" title={tr("VIP")}>
          <span aria-hidden>◆</span>
          <span className="sr-only">{tr("VIP")}</span>
        </span>
      )}
      {thread.has_attachment && (
        <span
          className="shrink-0 text-xs leading-none text-muted-foreground"
          title={tr("Carries a file")}
        >
          <span aria-hidden>◫</span>
          <span className="sr-only">{tr("Carries a file")}</span>
        </span>
      )}
      {/* The classifier's reason on hover: a verdict a person cannot
          interrogate is one they will not trust. Kept as a word, because
          unlike the other two it is a CLAIM the product made about the
          conversation rather than a fact about it. */}
      {thread.stream === "SYSTEM" && (
        <span className="shrink-0" title={serverWords(thread.stream_reason) || undefined}>
          <Pill tone="mute">{tr("Notice")}</Pill>
        </span>
      )}
    </>
  );
}

export function ThreadRow({
  thread,
  selected,
  active,
  focused,
  onOpen,
  onSelect,
  onStar,
  onFocus,
  touchSelect = false,
  selecting = false,
  sort,
  showMailbox = false,
}: {
  thread: Thread;
  selected: boolean;
  active: boolean;
  /** Does the list's roving tabindex rest on this row? See `ThreadList`. */
  focused: boolean;
  onOpen: () => void;
  /** Absent for a role without MOD-72 `edit`: every bulk verb asks for it, so
   *  a reader is not handed a checkbox with nothing to do (audit M12). */
  onSelect?: (on: boolean) => void;
  /** Absent for a role without MOD-72 `edit`: starring is POST
   *  /mail/threads/:id/star, which asks for it, so no star is drawn. */
  onStar?: (on: boolean) => void;
  /** The row took focus by itself (a click, or Tab into the list). */
  onFocus: () => void;
  /** The phone's model: the checkbox is hidden and a long press selects. */
  touchSelect?: boolean;
  /** Something in the list is selected, so a tap toggles rather than opens. */
  selecting?: boolean;
  /** What the list is arranged by: it decides the name on the row. */
  sort?: MailArrange["sort"];
  /** Say which of our addresses received it: the list holds several mailboxes (MLB-04). */
  showMailbox?: boolean;
}) {
  const unread = thread.unread_count > 0;
  const subject = thread.subject || tr("(no subject)");
  const ref = React.useRef<HTMLButtonElement>(null);

  /* The long press. A timer started on pointer-down, cancelled by lifting,
   * leaving or moving past the slop (that is a scroll). When it fires it
   * selects, and the click the lift is about to produce is swallowed so the
   * conversation does not also open. */
  const press = React.useRef<{ timer: number; x: number; y: number; fired: boolean } | null>(null);
  const cancelPress = () => {
    if (press.current) window.clearTimeout(press.current.timer);
    if (press.current && !press.current.fired) press.current = null;
  };
  React.useEffect(() => () => cancelPress(), []);
  const pressHandlers = touchSelect && onSelect
    ? {
        onPointerDown: (e: React.PointerEvent) => {
          // A touch and a primary mouse button are 0; a right or middle
          // button is not a hold. (`?? 0`: some synthetic events carry none.)
          if ((e.button ?? 0) !== 0) return;
          cancelPress();
          const state = { timer: 0, x: e.clientX, y: e.clientY, fired: false };
          state.timer = window.setTimeout(() => {
            state.fired = true;
            onSelect(true);
            // A short buzz where the device offers one: the press registered.
            navigator.vibrate?.(15);
          }, LONG_PRESS_MS);
          press.current = state;
        },
        onPointerMove: (e: React.PointerEvent) => {
          const p = press.current;
          if (!p || p.fired) return;
          if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > LONG_PRESS_SLOP_PX) cancelPress();
        },
        onPointerUp: cancelPress,
        onPointerCancel: cancelPress,
        onPointerLeave: cancelPress,
        // Android raises the context menu on the same hold; it is the gesture
        // we are using, so it must not also open the browser's menu.
        onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
      }
    : {};
  const onRowClick = () => {
    if (press.current?.fired) {
      press.current = null;
      return;
    }
    if (touchSelect && selecting && onSelect) onSelect(!selected);
    else onOpen();
  };
  const showCheckbox = !touchSelect || selecting;

  /* Move the real DOM focus when the cursor lands here, and bring the row into
   * view. `block: "nearest"` rather than "center": holding ↓ through a
   * fifty-row list should scroll by a row at the edge, not jump the pane by
   * half a screen on every press. Guarded on `focused` so a row does not steal
   * focus from the reading pane or the search box on an ordinary re-render. */
  React.useEffect(() => {
    if (!focused) return;
    const el = ref.current;
    if (!el || el === document.activeElement) return;
    if (!el.closest("ul")?.contains(document.activeElement)) return;
    el.focus();
    el.scrollIntoView({ block: "nearest" });
  }, [focused]);

  return (
    <li>
      <div
        className={cn(
          // `py-row` is the density preference (lib/density.ts), not a number
          // chosen here. The mail list was the one list in the app ignoring it:
          // `py-2.5` plus FOUR stacked lines — who, subject, preview, and a row
          // of pills — measured ~100px, so a 1080p screen under three bars of
          // chrome held six of a fifty-row list. Two lines at the density the
          // reader already chose is 48 / 52 / 60px.
          // Below `sm` each row is a card: a rounded, bordered tile with a gap
          // between tiles, so the list reads as a set of conversations rather
          // than one long ruled table. From `sm` up it is the flush ruled row
          // it always was.
          "relative mx-2 my-1.5 flex items-center gap-2 rounded-lg border border-border px-3 py-2.5 transition-colors sm:mx-0 sm:my-0 sm:rounded-none sm:border-x-0 sm:border-b sm:border-t-0 sm:px-3 sm:py-row",
          // One meaning of "this is the open one", INDEX_ROW_OPEN. The card's own
          // ground is the closed row's only: a `bg-*` utility beats the component
          // class, and `sm:bg-transparent` here left the open mail with no ground
          // at all on a desktop (and no hover: `sm:` comes after `hover:`).
          // `hover:bg-muted/60` here compiled to nothing for the same reason the
          // open state did — see index-row.tsx. Dropped to the opacity-free
          // utility so the row actually has a hover state.
          active ? INDEX_ROW_OPEN : cn("max-sm:bg-card", INDEX_ROW_IDLE),
        )}
      >
        {/* tabIndex -1 on both: the list is ONE tab stop (see `ThreadList`),
            and `x` and `s` reach these from the keyboard. Three focusables per
            row made a fifty-row list 150 presses deep. */}
        {onSelect && (
        <span className={showCheckbox ? "contents" : "sr-only"}>
          <Checkbox
            checked={selected}
            onCheckedChange={onSelect}
            tabIndex={-1}
            label={
              <span className="sr-only">
                {tr("Select")} {subject}
              </span>
            }
          />
        </span>
        )}
        {onStar && (
          <Flag
            on={thread.is_starred}
            onToggle={() => onStar(!thread.is_starred)}
            subject={subject}
          />
        )}
        <button
          ref={ref}
          type="button"
          onClick={onRowClick}
          onFocus={onFocus}
          {...pressHandlers}
          tabIndex={focused ? 0 : -1}
          className={cn(
            "min-w-0 flex-1 text-left focus-visible:outline-none",
            // A held finger must not start a text selection or the iOS callout.
            touchSelect && "select-none [-webkit-touch-callout:none]",
          )}
          aria-current={active ? "true" : undefined}
          aria-keyshortcuts={hasLetters(sort) ? "Enter" : "Enter x s"}
        >
          <div className="flex min-w-0 items-center justify-between gap-2">
            <span
              className={cn(
                "min-w-0 truncate text-sm",
                // The weight says unread, so the open one is told by colour alone.
                unread && "font-semibold",
                active ? "text-primary-ink" : unread ? "text-foreground" : "text-muted-foreground",
              )}
              title={counterparties(thread).join(", ") || undefined}
            >
              {rowName(thread, sort)}
            </span>
            <span className="flex shrink-0 items-center gap-1.5">
              <RowMarks thread={thread} />
              <span className="num text-xs text-muted-foreground">
                {fmtRelative(thread.last_message_at)}
              </span>
            </span>
          </div>
          {/* Subject and preview on ONE line, the subject carrying the weight.
              They were two, and the preview is the line a reader skims past:
              it earns a share of a line, not a line of its own. */}
          {/* Below `sm` the subject and preview wrap onto their own lines inside
              the card: a long subject is truncated to the card, not pushed past
              the screen edge (the old `shrink-0` on it did exactly that). From
              `sm` the preview shares the subject's line, as before. */}
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
            {thread.entity_ref && (
              <span className="shrink-0" title={thread.entity_label || undefined}>
                <Pill tone="blue">{thread.entity_label || tr(recordKind(thread.entity_ref))}</Pill>
              </span>
            )}
            <span
              className={cn(
                "min-w-0 max-w-full truncate text-sm",
                unread ? "font-medium text-foreground" : "text-muted-foreground",
              )}
            >
              {subject}
            </span>
            {thread.message_count > 1 && (
              <span className="num shrink-0 text-xs text-muted-foreground">
                {thread.message_count}
              </span>
            )}
            {thread.preview && (
              <span className="block w-full min-w-0 truncate text-xs text-muted-foreground sm:inline sm:w-auto sm:flex-1">
                {thread.preview}
              </span>
            )}
          </div>
          {showMailbox && thread.mailbox_address && (
            <div className="truncate text-xs text-muted-foreground">
              {tv("To: {{name}}", { name: thread.mailbox_address })}
            </div>
          )}
        </button>
      </div>
    </li>
  );
}

/**
 * The bulk verbs, each a verb (audit M13): "Spam" and "Trash" were nouns, and
 * the conversation's own menu already says **Move to Spam**. **Move to Inbox**
 * is offered only where a conversation can be brought back from: Spam, Trash
 * and Archive. `only` limits a verb to those folders.
 */
const BULK: { op: BulkOp; label: string; folder?: MailFolder; only?: MailFolder[] }[] = [
  { op: "read", label: "Mark Read" },
  { op: "unread", label: "Mark Unread" },
  { op: "move", label: "Move to Inbox", folder: "INBOX", only: ["SPAM", "TRASH", "ARCHIVE"] },
  { op: "move", label: "Archive", folder: "ARCHIVE" },
  { op: "move", label: "Move to Spam", folder: "SPAM" },
  { op: "move", label: "Move to Trash", folder: "TRASH" },
];

/**
 * Permanent deletion, offered only where deletion is what the person means.
 *
 * Everywhere else "Trash" is the destructive verb and it is reversible. In
 * Trash and Spam it is not available — moving a conversation from Trash to
 * Trash is a no-op — and "delete it properly" is the only thing left to want.
 * Restricting it to those two also matches the server: `emptyFolder`'s
 * allow-list is TRASH and SPAM by name.
 */
const DELETABLE = new Set<MailFolder>(["TRASH", "SPAM"]);

export function ThreadList({
  threads,
  loading,
  error,
  activeId,
  selected,
  onSelectedChange,
  onOpen,
  onStar,
  onBulk,
  folder,
  onEmptyFolder,
  bulkBusy,
  bulkFailures,
  onLoadMore,
  hasMore,
  emptyHint,
  filter,
  sort,
  showMailbox,
}: {
  threads: Thread[];
  loading: boolean;
  error?: string | null;
  activeId?: string | null;
  selected: Set<string>;
  onSelectedChange: (next: Set<string>) => void;
  onOpen: (t: Thread) => void;
  onStar: (t: Thread, on: boolean) => void;
  onBulk: (op: BulkOp, folder?: MailFolder) => void;
  /** Which folder is being listed — decides whether deletion is offered. */
  folder?: MailFolder;
  /** Empty the whole of Trash or Spam. Absent = not offered. */
  onEmptyFolder?: () => void;
  bulkBusy: boolean;
  bulkFailures: { email_thread_id: string; error: string }[];
  onLoadMore: () => void;
  hasMore: boolean;
  emptyHint: string;
  /**
   * The Filter control, drawn at the right of this bar while nothing is
   * selected. Passed in whole rather than as a value and a callback: the list
   * renders rows, and what narrows them is the page's business.
   */
  filter?: React.ReactNode;
  /** What the list is arranged by. */
  sort?: MailArrange["sort"];
  /** The list holds more than one mailbox: each row names its own. */
  showMailbox?: boolean;
}) {
  const touchSelect = !useIsDesktop();
  /* Every bulk verb goes to POST /mail/threads/bulk, which is MOD-72 `edit`.
   * Delete for ever asks for `delete` as well: the single-thread route asks
   * for it, and offering the same deletion in bulk to a role that may not
   * delete one conversation would be the same door left open. */
  const can = useCan("MOD-72");
  const allSelected = threads.length > 0 && selected.size === threads.length;
  const toggleAll = (on: boolean) =>
    onSelectedChange(
      on ? new Set(threads.map((t) => t.email_thread_id)) : new Set(),
    );
  const toggleOne = (id: string, on: boolean) => {
    const next = new Set(selected);
    if (on) next.add(id);
    else next.delete(id);
    onSelectedChange(next);
  };

  /* ── THE KEYBOARD, AND WHY THE LIST IS ONE TAB STOP ───────────────────────
   *
   * There was no keyboard navigation at all. Every row carried three
   * focusables — the checkbox, the star and the row itself — so reaching the
   * bottom of a fifty-row list was a hundred and fifty presses of Tab, and
   * there was no way to move down the list, open a conversation or star one
   * without a pointer. A mail client is the screen people live in; it is the
   * last one that should be mouse-only by construction.
   *
   * This is the standard composite-widget pattern: ONE tab stop for the whole
   * list, and a roving `tabIndex` that moves the real DOM focus between rows.
   * Arrow keys are the ARIA requirement; `j` and `k` are here because every
   * mail client has had them for twenty years and the people who use them do
   * not read release notes to find out.
   *
   *   ↓ / j      next conversation          Enter / o   open it
   *   ↑ / k      previous conversation      x           select it
   *   Home / End first / last               s           flag it
   *
   * `x` and `s` are what keeps the checkbox and the star operable after they
   * left the tab order, and `aria-keyshortcuts` on the row announces them, so
   * the tab-stop saving does not come out of a screen-reader user's pocket.
   *
   * The cursor is CLAMPED rather than stored by id: the list reloads under it
   * (the sync worker publishes `mail:new`), a folder change replaces every row,
   * and an index that outlived its row would move focus to whatever slid into
   * the slot. It also moves on `onFocus`, so clicking a row and then pressing ↓
   * continues from the row that was clicked.
   */
  const [cursor, setCursor] = React.useState(0);
  const at = threads.length === 0 ? -1 : Math.min(cursor, threads.length - 1);

  function onListKeyDown(e: React.KeyboardEvent<HTMLUListElement>) {
    // Never swallow a key somebody is typing into a control inside the list —
    // the "Load older" button lives in it, and so will anything added later.
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const move = (to: number) => {
      e.preventDefault();
      setCursor(Math.max(0, Math.min(to, threads.length - 1)));
    };
    const row = at >= 0 ? threads[at] : null;
    // Arranged by a name or a subject, a letter is a place in the list and the
    // page goes there (inbox/index.tsx), so j, k, o, x and s are letters again.
    if (hasLetters(sort) && /^[a-z]$/i.test(e.key)) return;
    switch (e.key) {
      case "ArrowDown":
      case "j":
        return move(at + 1);
      case "ArrowUp":
      case "k":
        return move(at - 1);
      case "Home":
        return move(0);
      case "End":
        return move(threads.length - 1);
      case "Enter":
      case "o":
        if (!row) return;
        e.preventDefault();
        return onOpen(row);
      case "x":
        if (!row || !can("edit")) return;
        e.preventDefault();
        return toggleOne(row.email_thread_id, !selected.has(row.email_thread_id));
      case "s":
        if (!row) return;
        e.preventDefault();
        return can("edit") ? onStar(row, !row.is_starred) : undefined;
      default:
        return;
    }
  }

  return (
    /* `h-full` is the last link in the height chain (see inbox/index.tsx): the
       pane above has a definite height from `lg` up, so this fills it and the
       <ul> below scrolls itself. Below `lg` the pane is auto-height, where
       `height: 100%` resolves to `auto` and the page scrolls as before. */
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        {/* Selecting is for the bulk verbs, every one of which is `edit`. */}
        {can("edit") && (
          <Checkbox
            checked={
              allSelected ? true : selected.size > 0 ? "indeterminate" : false
            }
            onCheckedChange={toggleAll}
            label={
              <span className="sr-only">{tr("Select all conversations")}</span>
            }
          />
        )}
        {selected.size > 0 ? (
          <>
            {/* One string, here and in the count below: the two share this
                span, and a page the browser has translated crashes when React
                takes away one of several texts in it (FRONTEND_GUIDE §3.5). */}
            <span className="num text-xs text-muted-foreground">
              {tn(selected.size, "1 selected", "{{n}} selected", "conversation")}
            </span>
            {can("edit") && BULK
              // "Move to Trash" while reading Trash is a no-op dressed as an
              // action; the same for Spam.
              .filter((b) => !(b.op === "move" && b.folder === folder))
              .filter((b) => !b.only || (folder !== undefined && b.only.includes(folder)))
              .map((b) => (
                <Button
                  key={b.label}
                  size="sm"
                  variant="outline"
                  disabled={bulkBusy}
                  onClick={() => onBulk(b.op, b.folder)}
                >
                  {trc(b.label, "bulk")}
                </Button>
              ))}
            {folder && DELETABLE.has(folder) && can("edit") && can("delete") && (
              <Button
                size="sm"
                variant="outline"
                disabled={bulkBusy}
                onClick={() => onBulk("delete")}
              >
                {tr("Delete for ever")}
              </Button>
            )}
          </>
        ) : (
          <>
            <span className="num text-xs text-muted-foreground">
              {hasMore
                ? tv("{{n}}+ conversations", { n: threads.length })
                : tn(threads.length, "{{n}} conversation", "{{n}} conversations")}
            </span>
            {/* The "Empty Trash" the product did not have — `thread.service`'s
                own words for the endpoint it shipped without a screen. */}
            {onEmptyFolder &&
              folder &&
              DELETABLE.has(folder) &&
              threads.length > 0 && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={bulkBusy}
                  onClick={onEmptyFolder}
                >
                  {folder === "TRASH" ? tr("Empty Trash") : tr("Empty Spam")}
                </Button>
              )}
            {filter && <span className="ml-auto flex items-center">{filter}</span>}
          </>
        )}
      </div>

      {/* A partial bulk result is stated, not swallowed. Each reason once:
          ten conversations refused for one reason is one sentence, not the
          same words ten times over (audit M11). */}
      {bulkFailures.length > 0 && (
        <div
          role="status"
          className="border-b border-border bg-warning/10 px-3 py-2 text-xs text-foreground"
        >
          {[
            bulkFailures.length === 1
              ? tr("1 conversation could not be updated:")
              : tv("{{n}} conversations could not be updated:", { n: bulkFailures.length }),
            ...new Set(bulkFailures.map((f) => serverWords(f.error))),
          ].join(" ")}
        </div>
      )}

      {/* THE pane that scrolls. `min-h-0 flex-1` only resolves against a parent
          with a definite height, which is what the chain documented in
          inbox/index.tsx now provides and did not before. */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
      <ul
        className="min-h-0 flex-1 overflow-y-auto"
        aria-label={tr("Conversations")}
        onKeyDown={onListKeyDown}
      >
        {threads.map((t, i) => (
          <ThreadRow
            key={t.email_thread_id}
            thread={t}
            selected={selected.has(t.email_thread_id)}
            active={activeId === t.email_thread_id}
            focused={i === at}
            onFocus={() => setCursor(i)}
            onOpen={() => onOpen(t)}
            onSelect={can("edit") ? (on) => toggleOne(t.email_thread_id, on) : undefined}
            onStar={can("edit") ? (on) => onStar(t, on) : undefined}
            touchSelect={touchSelect}
            selecting={selected.size > 0}
            sort={sort}
            showMailbox={showMailbox}
          />
        ))}
        {loading && <LoadingRow label={tr("Loading conversations…")} />}
        {!loading && !error && threads.length === 0 && (
          <li className="p-4">
            <EmptyState title={tr("Nothing here")} hint={emptyHint} />
          </li>
        )}
        {hasMore && !loading && (
          <li className="p-3 text-center">
            <Button size="sm" variant="outline" onClick={onLoadMore}>
              {tr("Load Older")}
            </Button>
          </li>
        )}
      </ul>
    </div>
  );
}
