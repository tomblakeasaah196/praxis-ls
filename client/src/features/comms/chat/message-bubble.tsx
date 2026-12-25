/**
 * One message.
 *
 * ── WHAT HANGS OFF A BUBBLE, AND WHY IT IS NOT ALL ALWAYS VISIBLE ─────────
 *
 * Reply, react, star, edit, delete, forward. Six actions on every message would
 * bury the message; all six behind one menu costs two clicks for the two people
 * actually use. So the reaction bar and the reply arrow appear on hover (and on
 * focus — keyboard users are not a second-class path), and the rest live in a
 * menu.
 *
 * ── DELETE IS THE ONE THAT NEEDS A CONFIRM, AND NOT A NATIVE ONE ──────────
 *
 * `useConfirm()`, never `window.confirm`. A native dialog renders in OS chrome
 * titled "app.praxis-ls.com says", which discards the tenant's white-labelling
 * at the exact moment the product is asking someone to destroy something, and
 * it blocks the event loop — which in this very feature would mean a draft
 * autosave landing after the delete. See CLAUDE.md.
 *
 * ── A DELETED MESSAGE STILL OCCUPIES ITS PLACE ────────────────────────────
 *
 * `softDeleteMessage` nulls the body and stamps `deleted_at`; the row stays.
 * The bubble renders "This message was deleted" rather than vanishing, because
 * a conversation where a reply survives and the thing it replied to silently
 * disappears reads as the product having lost it.
 *
 * ── THE TICKS, AND A MESSAGE THAT IS NOT SENT YET ─────────────────────────
 *
 * WhatsApp's four states (owner decisions, 8 Dec 2026): a clock while the send
 * is in flight, one grey tick when the server has it, two grey ticks when it has
 * reached the other person's device, two ticks in the accent colour when they
 * have seen it. In a group, "the other person" is every member. The state is
 * worked out on the server (smartcomm.receipts.js); this only draws it.
 *
 * A message that is still sending, or that failed, is drawn HERE too, from a
 * local copy the thread holds (`pending`), so it appears the moment Enter is
 * pressed. It has no actions: you cannot react to, reply to or forward a
 * message nobody else has. A failed one says so under the bubble with Retry and
 * Delete, the way WhatsApp does, rather than as a toast that is gone before
 * the reader has found which message it meant.
 */
import * as React from "react";
import { cn } from "@/lib/cn";
import { tr, trc, tv } from "@/lib/i18n";
import { messageWords } from "./message-words";
import { DropdownMenu, DropdownItem, DropdownSeparator } from "@/components/ui/dropdown-menu";
import { ReactionBar, ReactionChips } from "@/components/ui/emoji-picker";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { errMsg } from "@/lib/use-resource";
import * as api from "@/lib/smartcomm-api";
import { tokenStore } from "@/lib/token-store";
import type { CommMessage, CommAttachment } from "@/lib/smartcomm-api";
import { Attachments } from "./attachments";
import { MessageText } from "./message-text";
import { LinkCards } from "./link-card";
import type { LinkPreview } from "@/lib/smartcomm-api";
import { useCan } from "@/lib/route-access";
// "14:02", en-GB and 24 hours, the same as the call lines (audit K15).
import { timeShort } from "./timeline";

/** Where a message of the reader's own stands. `SENDING`/`FAILED` are local:
 *  the server has not answered yet, or answered with an error. */
export type TickState = "SENDING" | "FAILED" | "SENT" | "DELIVERED" | "READ";

// @prose:keep spoken status names (aria-label and title), not chrome: "Not sent" is also the
// sentence-case status under a failed bubble, and the two must read the same.
const TICK_LABEL: Record<TickState, string> = {
  SENDING: "Sending",
  FAILED: "Not sent",
  SENT: "Sent",
  DELIVERED: "Delivered",
  READ: "Read",
};

/** One tick path, in a 16px box. Two of them, offset, are the double tick. */
const TICK = "M1.5 8.5l3 3L11 5";

/**
 * Own messages only: ticks on somebody else's message would be telling them
 * what they already know. Drawn, not typed: a "✓" glyph is whatever the
 * reader's font makes of it, and two of them never sat together the same way
 * twice. `data-tick` names the state for tests and for anyone reading the DOM.
 */
export function DeliveryTicks({ state }: { state?: TickState | null }) {
  if (!state) return null;
  const label = trc(TICK_LABEL[state], "message");
  const common = "ml-0.5 inline-block shrink-0";
  if (state === "SENDING") {
    return (
      <svg viewBox="0 0 16 16" width={13} height={13} className={cn(common, "opacity-70")} role="img" aria-label={label} data-tick={state}>
        <title>{label}</title>
        <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path d="M8 4.5V8l2.5 1.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    );
  }
  if (state === "FAILED") {
    return (
      <svg viewBox="0 0 16 16" width={13} height={13} className={cn(common, "text-destructive")} role="img" aria-label={label} data-tick={state}>
        <title>{label}</title>
        <circle cx="8" cy="8" r="6.5" fill="currentColor" />
        <path d="M8 4.5v4.2M8 11.2v.3" stroke="var(--card)" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    );
  }
  const double = state !== "SENT";
  return (
    <svg
      viewBox={double ? "0 0 21 16" : "0 0 16 16"}
      width={double ? 17 : 13}
      height={13}
      role="img"
      aria-label={label}
      data-tick={state}
      className={cn(common, state === "READ" ? "text-primary-ink" : "opacity-70")}
    >
      <title>{label}</title>
      <path d={TICK} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      {double && (
        <path d={TICK} transform="translate(5 0)" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      )}
    </svg>
  );
}

export function MessageBubble({
  message,
  mine,
  senderName,
  repliedTo,
  meId,
  onReply,
  onForward,
  onChanged,
  onEdit,
  /** This tenant's cached previews for the URLs in this message. */
  links,
  /** Touch only: whether this bubble's action rail is currently shown. */
  revealed = false,
  onToggleReveal,
  onReacted,
  onInfo,
  onHistory,
  pending,
  onSenderOpen,
  onQuoteOpen,
  flash = false,
}: {
  message: CommMessage;
  mine: boolean;
  senderName?: string | null;
  /** The message this one replies to, when it is on the same page. */
  repliedTo?: CommMessage | null;
  meId?: string;
  onReply: (m: CommMessage) => void;
  onForward: (m: CommMessage) => void;
  onChanged: () => void;
  onEdit?: (message: CommMessage) => void;
  links?: Record<string, LinkPreview>;
  revealed?: boolean;
  onToggleReveal?: () => void;
  onReacted?: () => void;
  /** Message Info: who has this message, and who has read it. Own messages. */
  onInfo?: (m: CommMessage) => void;
  /** Message History: the original words of an edited or deleted message (Approve on Chat). */
  onHistory?: (m: CommMessage) => void;
  /** The sender's name opens their person card (a group's bubbles). */
  onSenderOpen?: () => void;
  /** A tap on the quote opens the message it quotes, however far back. */
  onQuoteOpen?: (messageId: string) => void;
  /** The thread just opened this message: marked for a moment. */
  flash?: boolean;
  /**
   * A message the server has not confirmed yet: drawn from the thread's local
   * copy, with no actions, and with Retry and Delete once it has failed.
   */
  pending?: { state: "SENDING" | "FAILED"; reason?: string; onRetry: () => void; onDiscard: () => void } | null;
}) {
  const toast = useToast();
  // What this reply quotes: the message itself when the reader holds it, else
  // the server's copy of it (16 Dec 2026), so a reply to something weeks back
  // still shows what it answers, and a tap opens it.
  const quote = quoteOf(repliedTo, message);
  // A message that names the reader (@them or @all) is marked, so it is found
  // when scrolling back through a busy group. Never one's own.
  const mentionsMe = !mine && !pending && !message.deleted_at && message.mentions_me === true;
  const [confirm, confirmElement] = useConfirm();
  // MOD-64T: replying and forwarding post a message (`create`); changing or
  // deleting one, even your own, is `edit`. Star and react are `view`.
  const can = useCan("MOD-64T");

  const attachments = message.attachments || [];
  // A posted call summary's body is the summary in plain words, for the chat
  // list, search and notifications. The card above already shows it, so the
  // bubble printed it twice (met while filming Smart Comms, 09/12/2026).
  const cardSaysIt = attachments.some((a) => a.attachment_kind === "CALL" && !!a.call_card);
  // A message about a task reads as its words, then the task under them.
  const wordsFirst = attachments.some((a) => a.attachment_kind === "TASK");
  const words = message.body && !cardSaysIt ? <MessageText body={messageWords(message.body)} mine={false} /> : null;
  const deleted = !!message.deleted_at;
  const tick: TickState | null = pending
    ? pending.state
    : (message.delivery as TickState | null | undefined) || null;

  async function react(emoji: string) {
    try {
      await api.react(message.message_id, emoji);
      onChanged();
      // A reaction was the thing the rail existed for. On a phone it then gets
      // out of the way, rather than sitting over the next message the reader is
      // already reaching for.
      onReacted?.();
    } catch (e) {
      toast.error(errMsg(e) || tr("Couldn't add that reaction."));
    }
  }

  async function remove() {
    const ok = await confirm({
      title: tr("Delete this message for everyone?"),
      // Plain words (audit K17): it used to name "certified exports of this
      // channel", which no screen offers.
      body: tr("Everyone in the conversation will see “This message was deleted” in its place. The original stays in the locked history."),
      confirmLabel: tr("Delete Message"),
      cancelLabel: tr("Keep It"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.deleteMessage(message.message_id);
      onChanged();
    } catch (e) {
      toast.error(errMsg(e) || tr("Couldn't delete that message."));
    }
  }

  async function toggleStar() {
    try {
      await api.star(message.message_id);
      onChanged();
    } catch (e) {
      toast.error(errMsg(e) || tr("Couldn't star that message."));
    }
  }

  async function promote(attachment: CommAttachment) {
    if (!attachment.media_id) return;
    try {
      const res = await api.promoteMedia(attachment.media_id);
      // Chat is real in both modes, so its files go to the LIVE vault even from
      // TEST (smartcomm.env.js). Said so in TEST, where a person would otherwise
      // look for the file in the TEST vault and not find it.
      // One name for it everywhere (audit K19): the Vault.
      const inTest = tokenStore.getEnv() === "sandbox";
      toast.success(
        res.already
          ? inTest ? tr("Already in the LIVE Vault.") : tr("Already in the Vault.")
          : inTest ? tr("Saved to the LIVE Vault.") : tr("Saved to the Vault."),
      );
      onChanged();
    } catch (e) {
      toast.error(errMsg(e) || tr("Couldn't save that to the Vault."));
    }
  }

  const myReactions = (message.reactions || [])
    .filter((r) => meId && (r.users || []).includes(meId))
    .map((r) => r.emoji);

  /**
   * Tap the message to get its actions, on a device with no hover.
   *
   * WHY `onPointerDown`/`onPointerUp` AND NOT `onClick`. Not to dodge a lint
   * rule — to describe the real gesture. `no-static-element-interactions` and
   * `click-events-have-key-events` are right about a `<div onClick>`: a click a
   * keyboard cannot produce is an affordance with half a user in it. Here the
   * other half of every gesture is already covered by CSS — hover on a mouse,
   * `group-focus-within` on a keyboard — and this handler exists only for the
   * finger, which has no hover to wait for. A pointer pair is also the only way
   * to tell a TAP from a SCROLL: a `click` on a bubble fires after a flick that
   * started on it in some browsers, which would mean an action rail appearing on
   * every message a reader swipes past. The 12px and the button check below are
   * what make the gesture mean "I meant this message".
   *
   * One rail at a time is not this component's business — `team-chat.tsx` owns
   * which message is open, so fifty bubbles cannot all be revealed at once.
   */
  const press = React.useRef<{ x: number; y: number } | null>(null);
  function onPointerDown(event: React.PointerEvent) {
    if (!onToggleReveal) return;
    // An ALLOWLIST of pointer types, not a check for `=== "mouse"`: a synthetic or
    // oddly-sourced event with no pointer type must not open anything, and the
    // promise this component makes is that it only ever answers a finger.
    if (event.pointerType !== "touch" && event.pointerType !== "pen") return;
    press.current = { x: event.clientX, y: event.clientY };
  }
  function onPointerUp(event: React.PointerEvent) {
    const start = press.current;
    press.current = null;
    if (!start || !onToggleReveal) return;
    if (event.pointerType !== "touch" && event.pointerType !== "pen") return;
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 12) return;
    // A tap that landed on something already actionable belongs to that thing.
    // Without this, tapping a link or an already-visible reaction button would
    // also toggle the rail, and on a phone "close the rail" and "open the link"
    // would be the same tap — which reads as the link being broken.
    const el = event.target as HTMLElement | null;
    if (el?.closest?.("a,button,input,textarea,select,[role='button'],[role='menuitem']")) return;
    onToggleReveal();
  }

  return (
    <div
      data-message-bubble
      /**
       * The reveal state, readable from the DOM rather than by parsing a Tailwind
       * class string. The same reason the composer marks a chip with
       * `[data-mention-id]`: when a visual state is the entire behaviour, a test
       * that has to match `opacity-0 group-hover:opacity-100 …` breaks on a
       * cosmetic edit, and a reader who cannot see the rail has no way to tell
       * whether it is hidden or simply empty.
       */
      data-revealed={revealed ? "true" : undefined}
      // Where the thread's jump-to-mention lands, and what it counts.
      data-message-id={pending ? undefined : message.message_id}
      data-mentions-me={mentionsMe ? "true" : undefined}
      // The message a link, a quote or a shared photo just opened (index.css).
      data-flash={flash ? "true" : undefined}
      // `animate-rise-in` is a 0.2s soft slide+fade, once, on mount. The list is
      // keyed by message_id, so a poll that returns the same messages does not
      // remount them and only a genuinely NEW message animates in. Reduced-motion
      // is honoured by the global kill in index.css.
      className={cn("group relative flex animate-rise-in", mine ? "justify-end" : "justify-start")}
      data-send-state={pending ? pending.state : undefined}
      onPointerDown={pending ? undefined : onPointerDown}
      onPointerUp={pending ? undefined : onPointerUp}
      onPointerCancel={() => {
        press.current = null;
      }}
    >
      <div className={cn("max-w-[78%] min-w-0", mine && "flex flex-col items-end")}>
        {/* The hover rail.
            REVEALED BY CSS, not by state. Mouse and keyboard handlers on this
            wrapper would be interaction handlers on a non-interactive element
            (jsx-a11y/no-static-element-interactions), and the workaround — a
            role and a tabindex on every bubble — would put fifty stops in the
            tab order of a conversation. `group-focus-within` gives keyboard
            users the identical affordance for free, and no re-render per hover.
            The rail stays in the DOM; it is eight buttons, and lazy-mounting it
            is what created the accessibility problem in the first place. */}
        {!deleted && !pending && (
          <div
            className={cn(
              "mb-1 flex items-center gap-1 opacity-0 transition-opacity",
              "pointer-events-none group-hover:pointer-events-auto group-focus-within:pointer-events-auto",
              "group-hover:opacity-100 group-focus-within:opacity-100",
              // On a touch device the rail is NOT permanently visible. It used to
              // be — `[@media(hover:none)]:opacity-100` — because hiding it behind
              // a hover that a finger cannot produce left reactions unreachable.
              // The fix for an unreachable control is a reachable gesture, not a
              // permanent strip of six emoji over every message in the thread;
              // `revealed` is that gesture, and the space stays reserved so
              // revealing it never shifts the bubble under the reader's finger.
              revealed && "opacity-100 pointer-events-auto",
              mine ? "flex-row-reverse" : "flex-row",
            )}
          >
            <ReactionBar onReact={react} mine={myReactions} />
            {can("create") && (
              <button
                type="button"
                onClick={() => onReply(message)}
                aria-label={tr("Reply to this message")}
                title={tr("Reply")}
                className="grid h-7 w-7 place-items-center rounded-full border border-border bg-popover text-muted-foreground shadow-[var(--shadow-m)] hover:text-foreground"
              >
                ↩
              </button>
            )}
            {/* No `label`: Radix names the menu from its trigger, which carries
                an aria-label. Overriding it here would be the wrong lever —
                see the header of dropdown-menu.tsx. */}
            <DropdownMenu
              trigger={
                <button
                  type="button"
                  aria-label={tr("Message actions")}
                  className="grid h-7 w-7 place-items-center rounded-full border border-border bg-popover text-muted-foreground shadow-[var(--shadow-m)] hover:text-foreground"
                >
                  ⋯
                </button>
              }
            >
              {/* Reply is the ↩ button beside this menu, so it is not offered
                  a second time inside it. */}
              {can("create") && (
                <DropdownItem onSelect={() => onForward(message)}>{tr("Forward")}</DropdownItem>
              )}
              {/* @access:open a star is the reader's own bookmark: POST /messages/:id/star needs only Chat view. */}
              <DropdownItem onSelect={toggleStar}>
                {message.starred_by_me ? tr("Remove Star") : tr("Star")}
              </DropdownItem>
              {mine && onInfo && (
                <DropdownItem onSelect={() => onInfo(message)}>{tr("Message Info")}</DropdownItem>
              )}
              {message.edited_at && onHistory && can("approve") && (
                <DropdownItem onSelect={() => onHistory(message)}>{tr("Message History")}</DropdownItem>
              )}
              {mine && message.body && onEdit && can("edit") && (
                <>
                  <DropdownSeparator />
                  <DropdownItem onSelect={() => onEdit?.(message)}>
                    {tr("Edit")}
                  </DropdownItem>
                </>
              )}
              {mine && can("edit") && (
                <DropdownItem destructive onSelect={remove}>{tr("Delete")}</DropdownItem>
              )}
            </DropdownMenu>
          </div>
        )}

        <div
          className={cn(
            // The finish (tint, tail, ambient shadow) lives on the .msg-bubble
            // classes in index.css so the accent tint can be a color-mix of the
            // TENANT's --primary over the theme's base; the spacing stays here.
            "text-sm",
            deleted
              ? "msg-bubble msg-bubble--deleted px-3.5 py-2.5"
              : mine
                ? "msg-bubble msg-bubble--mine px-3.5 py-2.5"
                : "msg-bubble msg-bubble--theirs px-3.5 py-2.5",
            mentionsMe && "msg-mentions-me",
          )}
        >
          {!mine && !deleted && senderName && (
            onSenderOpen ? (
              <button
                type="button"
                onClick={onSenderOpen}
                aria-label={tv("About {{name}}", { name: senderName })}
                className="mb-0.5 block text-left text-[11px] font-semibold text-primary-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {senderName}
              </button>
            ) : (
              <div className="mb-0.5 text-[11px] font-semibold text-primary-ink">{senderName}</div>
            )
          )}

          {quote && !deleted && (
            <QuoteBlock
              quote={quote}
              onOpen={onQuoteOpen && !pending ? () => onQuoteOpen(quote.message_id) : undefined}
            />
          )}

          {deleted ? (
            <>
              <span className="italic">{tr("This message was deleted")}</span>
              {onHistory && can("approve") && (
                <button
                  type="button"
                  onClick={() => onHistory(message)}
                  className="ml-2 rounded text-xs font-semibold text-primary-ink underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {tr("Message History")}
                </button>
              )}
            </>
          ) : (
            <>
              {wordsFirst && words}
              {attachments.length > 0 && (
                <div className={cn(words && (wordsFirst ? "mt-2" : "mb-1.5"))}>
                  <Attachments
                    attachments={attachments}
                    // Save to Vault files the photo as a document everyone with
                    // the Vault sees: `edit` on Chat, as the route asks (K5).
                    onPromote={can("edit") ? promote : undefined}
                    // Both bubbles are now a tint of the accent over the theme's
                    // base surface (see .msg-bubble--mine/--theirs), so children
                    // read on a SURFACE in both cases — which also retires the old
                    // "--muted-foreground on solid --primary is 1.01:1 in dark"
                    // hazard that the `tone` split was invented for.
                    tone="surface"
                  />
                </div>
              )}
              {/* mine={false} on the words: the ground is a tinted surface, not a
                  solid accent fill, so text and links take the surface
                  (primary-ink) styling. */}
              {!wordsFirst && words}
              {message.link_urls?.length ? (
                <LinkCards urls={message.link_urls} links={links} tone="surface" />
              ) : null}
            </>
          )}

          {!deleted && (
            <div
              className={cn(
                "mt-1 flex items-center justify-end gap-1 text-[10px] text-muted-foreground",
              )}
            >
              {message.auto && <span className="mr-auto pr-2">{tr("Automatic message")}</span>}
              {message.starred_by_me && <span aria-label={tr("Starred")} title={tr("Starred")}>★</span>}
              {message.edited_at && <span>{tr("(edited)")}</span>}
              <span>{timeShort(message.created_at)}</span>
              {mine && <DeliveryTicks state={tick} />}
            </div>
          )}
        </div>

        {pending?.state === "FAILED" && (
          <div className="mt-1 flex items-center gap-2 text-[11px]" role="status">
            <span className="font-medium text-destructive">{tr("Not sent")}</span>
            {/* Why, in the server's words (audit K18): a refusal is not a
                dropped network, and Retry will not fix it. */}
            {pending.reason && <span className="text-muted-foreground">{pending.reason}</span>}
            <button
              type="button"
              onClick={pending.onRetry}
              className="rounded font-semibold text-primary-ink underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {tr("Retry")}
            </button>
            {/* @access:open drops the reader's own unsent message from this device's outbox; nothing reaches the server. */}
            <button
              type="button"
              onClick={pending.onDiscard}
              className="rounded text-muted-foreground underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {tr("Delete")}
            </button>
          </div>
        )}

        {!deleted && !pending && (
          <ReactionChips reactions={message.reactions || []} meId={meId} onToggle={react} />
        )}
      </div>
      {confirmElement}
    </div>
  );
}

/** The quoted message, from the held copy first, else the thread read's preview. */
type Quote = { message_id: string; body: string | null; deleted: boolean; sender_name: string | null; has_attachment: boolean };
function quoteOf(repliedTo: CommMessage | null | undefined, message: CommMessage): Quote | null {
  if (repliedTo) {
    return {
      message_id: repliedTo.message_id,
      body: repliedTo.deleted_at ? null : repliedTo.body || null,
      deleted: !!repliedTo.deleted_at,
      sender_name: repliedTo.sender_name || null,
      has_attachment: !!(repliedTo.attachments && repliedTo.attachments.length),
    };
  }
  const p = message.reply_to;
  if (!p) return null;
  return { message_id: p.message_id, body: p.body, deleted: p.deleted, sender_name: p.sender_name || null, has_attachment: p.has_attachment };
}

/**
 * The quote at the top of a reply. A button when it can open the message it
 * quotes: the whole block is the target, the way every messaging app has it.
 */
function QuoteBlock({ quote, onOpen }: { quote: Quote; onOpen?: () => void }) {
  const text = quote.deleted ? tr("This message was deleted") : quote.body ? messageWords(quote.body) : tr("Attachment");
  const inner = (
    <>
      {quote.sender_name && <span className="block truncate font-semibold text-primary-ink">{quote.sender_name}</span>}
      <span className="line-clamp-2 break-words">{text}</span>
    </>
  );
  // Both bubbles are tinted SURFACES (not a solid accent fill), so the quote
  // uses the accent bar + muted text in either case.
  const box = "mb-1.5 block w-full rounded-md border-l-2 border-primary/60 bg-primary/10 py-1 pl-2 pr-2 text-left text-[11px] text-muted-foreground";
  if (!onOpen) return <div className={box}>{inner}</div>;
  return (
    <button
      type="button"
      data-quote-open
      onClick={onOpen}
      aria-label={tr("Show the message this replies to")}
      className={cn(box, "transition-colors hover:bg-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}
    >
      {inner}
    </button>
  );
}
