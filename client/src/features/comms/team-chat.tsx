/**
 * Team chat: the list of conversations and the one that is open.
 *
 * ── TWO PANES, AND WHAT LEFT (tenant clean-up, 17 Nov 2026) ─────────────────
 *
 * After the mail and Setup screens were cut down, the tenant asked for the
 * same here. Three answers shaped this file:
 *
 *   The info panel is gone. It was a third pane, open by default, that held
 *   the conversation's name, the partner's status, a member count and a second
 *   call button. The header already had the name, the status and the call
 *   button; a group now shows its member count there too.
 *
 *   The list is Search and New. The four filter pills (All, Unread, In-house,
 *   Groups) and the per-device Chat Appearance control are gone. Unread
 *   conversations already carry a count and an accent time, and the list is
 *   short enough to search.
 *
 *   New is one dialog. It used to ask "in-house, group or email", then open a
 *   second dialog that asked "direct or group" again. Now you pick people: one
 *   is a direct message, several is a group you name. Email is written from
 *   the Mailbox tab.
 *
 * Conversation rides in the URL (?channel=…).
 *
 * ── CLOSER TO WHATSAPP (owner decisions, 8 Dec 2026) ────────────────────────
 *
 *   The list is ordered by last ACTIVITY: a message or a call moves its chat to
 *   the top, under the pinned ones. The server sorts (smartcomm.repo), and the
 *   list re-sorts locally so a message you just sent moves its chat before the
 *   server has answered. A call that is the newest thing previews as "Missed
 *   voice call", and a missed call counts in the badge.
 *
 *   The thread follows the conversation unless you scrolled up on purpose. It
 *   used to stop following once a chat had 50 messages: the page is the latest
 *   50, and the follow was keyed on the COUNT, which stops changing at 50. Read
 *   receipts had the same bug (mark-read was keyed on the count too). Both are
 *   keyed on the last item now.
 *
 *   Sending is instant: the bubble appears with a clock, becomes ✓ when stored,
 *   ✓✓ when it reached them, and ✓✓ in the accent colour when they saw it.
 *   "Saw it" means the thread is open, the tab is in front and they are at the
 *   bottom, so mark-read is called only then. The composer keeps focus.
 */
import * as React from "react";
import { screenLang, tr, trc, tv } from "@/lib/i18n";
import { messageWords } from "./chat/message-words";
import { Callout } from "@/components/ui/callout";
import { dateFmt } from "@/lib/format";
import { Link, useSearchParams } from "react-router-dom";
import { useCan, useCanOpenRoute } from "@/lib/route-access";
import { useAiEnabled } from "@/components/ai-actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal, Field } from "@/components/ui/modal";
import { ErrorState, Spinner } from "@/components/ui/states";
import { useResource, errMsg } from "@/lib/use-resource";
import { useAuth } from "@/app/auth/auth-context";
import { cn } from "@/lib/cn";
import { INDEX_ROW_IDLE, INDEX_ROW_OPEN } from "@/components/ui/index-row";
import { PlusIcon, PhoneIcon, ArrowLeftIcon } from "@/components/ui/icons";
import { chatCallLabel } from "./call/call-labels";
import { useImmersive } from "@/lib/immersive";
import { useCommsSurface, useCommsCompact } from "./drawer/comms-surface";
import { useCallInChat } from "./call/group-here";
import { GroupCallKey, RowCallLine, RowJoinKey, RowMarksAbove } from "./call/group-start";
import { ThreadCallStrip } from "./call/thread-call-strip";
import { useCallCapabilities } from "./call/call-capabilities";
import { useBranding } from "@/app/branding/branding-context";
import { PeoplePicker } from "./chat/people-picker";
import { ConversationMenu } from "./chat/conversation-menu";
import { GroupInfoDialog } from "./chat/group-info";
import { wordsOf } from "./chat/page-links";
import { MessageHistoryDialog } from "./chat/message-history";
import { CertifyDialog } from "./certificate/certify-dialog";
import * as api from "@/lib/smartcomm-api";
import { channelTitle } from "./channel-title";
import { isRefusedChannel } from "./refused-channel";
import { useToast } from "@/components/ui/toast";
import { getCommsSocket, useCommsChannel } from "@/lib/comms-socket";
import { useOnline, lastSeenText } from "./presence";
import { dial, useCall } from "./call/call-session";
import { PinnedCallSummary } from "./call/pinned-call-summary";
import { Composer, type QueuedSend } from "./chat/composer";
import { MessageBubble } from "./chat/message-bubble";
import { MessageGuard } from "./chat/message-guard";
import { PersonAvatarButton, PersonCardDialog, type PersonTarget } from "./person-card";
import { ForwardDialog } from "./chat/forward-dialog";
import { MessageInfoDialog } from "./chat/message-info";
import { CallLine, DayDivider, GroupEventLine, JumpToLatest } from "./chat/thread-aids";
import { FLASH_MS, messageSelector, planJump, scrollTopFor } from "./chat/jump-to-message";
import { JumpToMention, MentionProvider, type MentionContextValue, type MentionPerson } from "./chat/mentions";
import {
  CALL_EVENTS,
  buildTimeline,
  orderChannels,
  pendingAsMessage,
  timeShort,
  type PendingSend,
} from "./chat/timeline";
import { NEAR_BOTTOM_PX, startsNewDay, useLatestTracker } from "./chat/thread-days";
import {
  LOAD_OLDER_PX,
  absorbLatest,
  addOlderPage,
  patchHeld,
  refreshHeld,
  threadView,
  type ThreadHistory,
} from "./chat/thread-pages";
import { LOAD_MORE_PX, useChannelPages } from "./channel-pages";
import { useDebounced } from "@/lib/use-debounced";
import { isConversationOnScreen, markConversationOpen } from "@/lib/open-conversation";
import { alertsRead, readAlert } from "@/lib/alerts-read";
import { useLiveNotifications } from "@/lib/use-live-notifications";
import { ColourAvatar as Avatar } from "./chat/colour-avatar";

function fmtRelative(iso?: string | null) {
  if (!iso) return "";
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  // French says how long ago, « il y a 16 h »: « 16 h » alone is four in the afternoon.
  if (mins < 1) return tr("now");
  if (mins < 60) return trc("{{n}}m", "ago", { n: mins });
  const h = Math.floor(mins / 60);
  if (h < 24) return trc("{{n}}h", "ago", { n: h });
  const d = Math.floor(h / 24);
  if (d < 7) return trc("{{n}}d", "ago", { n: d });
  // The reader's language, never the workstation's: "11 Sep", « 11 sept. ».
  return new Date(iso).toLocaleDateString(screenLang() === "fr" ? "fr-FR" : "en-GB", {
    month: "short",
    day: "numeric",
  });
}

/**
 * Start a conversation: pick people.
 *
 * ONE person is a direct message and needs nothing else. SEVERAL is a group,
 * and a group needs a name, so the name field appears with the second tick.
 * There is no "direct or group?" question because the selection already
 * answers it, and no way to make a group of one by mistake.
 */
function NewChatModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const [name, setName] = React.useState("");
  /* The people picked, with their names: a later search may no longer show
     them, and a direct message is named after its person. */
  const [picked, setPicked] = React.useState<api.Colleague[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const toggle = (person: api.Colleague) =>
    setPicked((list) =>
      list.some((p) => p.user_id === person.user_id)
        ? list.filter((p) => p.user_id !== person.user_id)
        : [...list, person],
    );
  const selected = picked.map((p) => p.user_id);
  const group = selected.length > 1;
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body = group
        ? { name: name.trim(), kind: "DEPARTMENT" as const, member_ids: selected }
        : {
            name: picked[0]?.full_name || picked[0]?.email || tr("Direct message"),
            kind: "DIRECT" as const,
            member_ids: selected.slice(0, 1),
          };
      const ch = await api.createChannel(body);
      onCreated(ch.group_id);
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }
  const canSubmit = selected.length === 1 || (group && !!name.trim());
  return (
    <Modal open onClose={onClose} title={tr("New Conversation")}>
      <form className="space-y-4" onSubmit={submit}>
        <Field label={tr("People")}>
          <PeoplePicker
            selected={picked}
            onToggle={toggle}
            avatar={(c) => <Avatar name={c.full_name} src={c.avatar_ref} size="sm" />}
          />
        </Field>
        {group && (
          <Field label={tr("Group Name")} required>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={tr("Ops: Douala corridor")}
            />
          </Field>
        )}
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={busy}
          >
            {tr("Cancel")}
          </Button>
          <Button type="submit" loading={busy} disabled={!canSubmit || busy}>
            {group ? tr("Start Group") : tr("Start Chat")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function PinIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width={12}
      height={12}
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      aria-hidden
    >
      <path d="M12 17v5M9 3h6l-1 7 3 3H7l3-3z" />
    </svg>
  );
}

/**
 * What the channel row previews: the words when there are words, otherwise what
 * the message carries. A media-only message has `body = NULL`, so reading the
 * body alone left a voice note previewing as "No messages yet".
 */
function channelPreview(c: api.Channel): string {
  const lm = c.last_message;
  if (!lm) return tr("No messages yet");
  if (lm.body) return wordsOf(messageWords(lm.body));
  if (lm.has_voice_note) return tr("Voice note");
  if (lm.has_erp) return tr("Shared a record");
  if (lm.first_media_kind === "IMAGE") {
    return (lm.attachment_count || 1) > 1 ? tr("Photos") : tr("Photo");
  }
  if (lm.first_media_kind === "VIDEO") return tr("Video");
  if ((lm.attachment_count || 0) > 0) return tr("Attachment");
  if (lm.media_vault_id) return tr("Attachment");
  return tr("No messages yet");
}

export function ChannelRow({
  c,
  active,
  senderName,
  meId,
  onClick,
}: {
  c: api.Channel;
  active: boolean;
  meId: string;
  /** Display name of the last message's sender, "You" when it was the viewer. */
  senderName?: string | null;
  onClick: () => void;
}) {
  const unread = c.unread || 0;
  // A call going on here is the news, ahead of the last message.
  const groupCall = useCallInChat(c.group_id, c.group_call);
  /* Who said it, on group channels: in a DIRECT conversation there are two
   * people and the avatar already says which half is which, but "Voice note"
   * under "Ops Task Force" is useless without a name on it. */
  const showSender = c.kind !== "DIRECT" && !!c.last_message && !!senderName;
  const isDirect = c.kind === "DIRECT" && !!c.partner_user_id;
  /* Presence (guide §4.11): the dot is the socket — live, not a guess. When
   * the partner is OFFLINE the row says when they were last here, day-first;
   * when they're ONLINE the row is a normal chat row (the green dot carries
   * the news). Hook is unconditional — the row is one component for both. */
  const partnerOnline = useOnline(isDirect ? c.partner_user_id : null);
  const offlineSince = isDirect && !partnerOnline ? lastSeenText(c.partner_last_seen_at) : "";
  /* A call that is newer than the last message is the news, WhatsApp's way:
     "Missed voice call", in the destructive tone when it was missed. */
  const lastCall =
    c.last_call &&
    (!c.last_message?.created_at ||
      new Date(c.last_call.started_at).getTime() > new Date(c.last_message.created_at).getTime())
      ? c.last_call
      : null;
  const callLabel = lastCall ? chatCallLabel(lastCall, meId || null) : null;
  const preview = callLabel
    ? callLabel.text
    : showSender
      ? tv("{{label}}: {{value}}", { label: senderName, value: channelPreview(c) })
      : offlineSince || channelPreview(c);
  /* What waits for the reader here. */
  const marks = (
    <>
      {/* Somebody named the reader in what is unread here. */}
      {unread > 0 && c.mention_unread && (
        <span
          role="img"
          aria-label={tr("You were mentioned")}
          title={tr("You were mentioned")}
          data-mark="mentioned"
          className="chat-unread-dot grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full text-[10px] font-bold text-primary-foreground"
        >
          @
        </span>
      )}
      {unread > 0 && (
        <span
          className="chat-unread-dot grid h-[18px] min-w-[18px] shrink-0 place-items-center rounded-full px-1 text-[9px] font-bold text-primary-foreground"
        >
          {unread}
        </span>
      )}
    </>
  );
  return (
    <div className="relative">
    <button
      type="button"
      onClick={onClick}
      // The current item of a set, said to assistive technology as IndexRow says it.
      aria-current={active ? "true" : undefined}
      className={cn(
        "relative flex w-full items-center gap-2.5 rounded-2xl px-2.5 py-2.5 text-left transition-colors",
        // The open conversation is marked the way every other list in the
        // product marks its open row (IndexRow): the tinted ground and the name
        // in the accent. It used `bg-primary/10 ring-primary/25`, and neither compiles:
        // `--primary` is a plain colour variable, which takes no opacity. So
        // the open row had NO ground, and its ring fell back to Tailwind's
        // default blue, on a white-label product. Seen 17 Nov 2026, when the
        // Client inbox beside it marked its open row and this one did not.
        active ? INDEX_ROW_OPEN : INDEX_ROW_IDLE,
      )}
    >
      <Avatar
        name={channelTitle(c)}
        src={c.kind === "DIRECT" ? c.partner_avatar_ref : c.avatar_ref}
      />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-1">
          <span
            className={cn(
              "flex items-center gap-1 truncate text-[12.5px]",
              unread > 0 && "font-semibold",
              active ? "text-primary-ink" : unread > 0 ? "text-foreground" : "text-muted-foreground",
            )}
          >
            {isDirect && (
              <span
                className={cn(
                  "h-1.5 w-1.5 shrink-0 rounded-full",
                  partnerOnline ? "bg-[rgb(var(--ok))]" : "bg-[rgb(var(--ink-3))]",
                )}
                aria-hidden
              />
            )}
            <span className="truncate">{channelTitle(c)}</span>
            {/* Set from the conversation menu (Pin). Named for a screen
                reader, which cannot see the glyph. */}
            {c.is_pinned && (
              <span role="img" aria-label={tr("Pinned")} title={tr("Pinned")} className="shrink-0 text-primary-ink" data-mark="pinned">
                <PinIcon />
              </span>
            )}
          </span>
          <span
            className={cn(
              "flex shrink-0 items-center gap-1.5 text-[10px]",
              unread > 0
                ? "font-semibold text-primary-ink"
                : "text-muted-foreground",
            )}
          >
            {groupCall && <RowMarksAbove groupId={c.group_id} call={groupCall}>{marks}</RowMarksAbove>}
            {fmtRelative(c.last_activity_at || c.last_message?.created_at)}
          </span>
        </span>
        {groupCall ? (
          <RowCallLine groupId={c.group_id} call={groupCall}>{marks}</RowCallLine>
        ) : (
        <span className="mt-0.5 flex items-center justify-between gap-1">
          <span
            className={cn(
              "flex min-w-0 items-center gap-1 text-[11.5px]",
              callLabel?.missed
                ? "text-destructive"
                : unread > 0
                  ? "text-foreground"
                  : "text-muted-foreground",
            )}
          >
            {callLabel && <PhoneIcon width={11} height={11} className="shrink-0" aria-hidden />}
            <span className="truncate">{preview}</span>
          </span>
          {marks}
        </span>
        )}
      </span>
    </button>
    {/* The avatar opens the person card, WhatsApp's way. A sibling laid over
        the row's avatar, not a child of the row: a button cannot hold one. */}
    {isDirect && c.partner_user_id && (
      <PersonAvatarButton
        target={{ userId: c.partner_user_id, initial: { full_name: channelTitle(c), avatar_ref: c.partner_avatar_ref ?? null } }}
        label={channelTitle(c)}
        className="absolute left-2.5 top-1/2 h-10 w-10 -translate-y-1/2"
      >
        <span className="sr-only">{channelTitle(c)}</span>
      </PersonAvatarButton>
    )}
    {groupCall && (
      <RowJoinKey groupId={c.group_id} name={channelTitle(c)} call={groupCall} className="absolute right-2.5 top-[34px]" />
    )}
    </div>
  );
}

/** The honest presence line (guide §4.11): a LIVE dot that is the socket —
 *  green only while a socket is connected — and, under it, when the socket
 *  is gone, the last beat in the house day-first form. A dot with no signal
 *  behind it is a lie, so the green is conditional on the socket, never on
 *  the timestamp. */
/** The header's photo and name, as one button when there is something to open. */
function HeaderDoor({
  onOpen,
  label,
  isGroup,
  children,
}: {
  onOpen: (() => void) | null;
  label: string;
  isGroup: boolean;
  children: React.ReactNode;
}) {
  if (!onOpen) return <div className="flex min-w-0 flex-1 items-center gap-3">{children}</div>;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={isGroup ? tv("Group Info for {{name}}", { name: label }) : tv("About {{name}}", { name: label })}
      data-header-info
      className="flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {children}
    </button>
  );
}

function PartnerPresence({
  userId,
  lastSeenAt,
}: {
  userId: string;
  lastSeenAt?: string | null;
}) {
  const online = useOnline(userId);
  return (
    <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
      <span
        className={cn(
          "h-2 w-2 rounded-full",
          online ? "bg-[rgb(var(--ok))]" : "bg-[rgb(var(--ink-3))]",
        )}
        aria-hidden
      />
      <span aria-live="polite">
        {online ? tr("Online now") : lastSeenText(lastSeenAt)}
      </span>
    </span>
  );
}

export function TeamChatPage() {
  /* The thread's backdrop is the tenant's own hero image when their branding
     has one. A per-device wallpaper and accent used to override it from a Chat
     Appearance control; that control left with the clean-up, so the chat wears
     the tenant's brand and nothing else. */
  const { branding } = useBranding();
  // The "where is my email?" pointer is offered only to someone who has Mail.
  const canOpen = useCanOpenRoute();
  const canOpenMail = canOpen("/comms/mail");
  // POST /smartcomm/channels (a new conversation) is `create` on MOD-64T.
  const can = useCan("MOD-64T");
  const wallpaper = branding?.hero?.imageUrl || null;
  const { user } = useAuth();
  const meId =
    (user as { user_id?: string; id?: string } | null)?.user_id ||
    (user as { id?: string } | null)?.id ||
    "";
  const [params, setParams] = useSearchParams();
  const activeId = params.get("channel");
  const [creating, setCreating] = React.useState(false);
  const [q, setQ] = React.useState("");
  /* The reader's conversations, a page at a time, and a search across all of
     them rather than the ones on screen (channel-pages.ts, 8 Dec 2026). The
     search waits for a pause in the typing; until it answers, the box filters
     what is already loaded, so the list reacts on the first keystroke. */
  const typed = q.trim();
  const term = useDebounced(typed, 300);
  const channels = useChannelPages("");
  const found = useChannelPages(term, term !== "");
  const searching = typed !== "";
  const listing = searching ? found : channels;
  /** Chats the reader just sent into, with when: they move to the top at once,
   *  before the list's reload confirms it. */
  const [bumped, setBumped] = React.useState<Record<string, string>>({});
  /** Moves each time a call starts, connects or ends anywhere: the open thread
   *  reloads on it, to draw the call line. */
  const [callTick, setCallTick] = React.useState(0);

  /* Names come from the server with what they name (audit K2): a list row's
     last message carries its sender's name, a thread's messages theirs. The
     page used to load fifty colleagues and look everyone up in them, so the
     fifty-first person's messages read "Someone". */

  const all = channels.rows;
  const unreadTotal = all.reduce((s, c) => s + (c.unread || 0), 0);

  /* ── LIVE UNREAD, AT THE LIST LEVEL ───────────────────────────────────────
   *
   * The server publishes `comms:message` to the channel's room only, and the
   * open thread is the sole joiner — so without this, a message arriving in
   * any channel the reader is NOT viewing never moves this list's badges, and
   * the Ops Task Force counter sits stale until something is sent from here.
   * Join every member channel (membership-checked server-side, idempotent with
   * the thread's own join) and reload the list on arrival. The 15s interval is
   * the reconciler for a socket that was down when the message landed — the
   * same live-plus-poll bargain the thread itself already makes.
   *
   * Keyed on the joined id string, not the array: a reload returns a fresh
   * array with the same membership, and re-joining every room on each of those
   * would churn the socket for nothing. */
  const reloadRef = React.useRef(() => {});
  reloadRef.current = () => {
    channels.reload();
    if (term) found.reload();
  };
  const channelKey = all.map((c) => c.group_id).join(",");
  React.useEffect(() => {
    const ids = channelKey ? channelKey.split(",") : [];
    if (!ids.length) return;
    const s = getCommsSocket();
    const onMessage = () => reloadRef.current();
    const join = () => {
      for (const id of ids) s.emit("channel:join", id);
    };
    s.on("comms:message", onMessage);
    if (s.connected) join();
    s.on("connect", join);
    return () => {
      s.off("comms:message", onMessage);
      s.off("connect", join);
      for (const id of ids) s.emit("channel:leave", id);
    };
  }, [channelKey]);
  React.useEffect(() => {
    const t = window.setInterval(() => reloadRef.current(), 15000);
    return () => window.clearInterval(t);
  }, []);
  /* A call moves its chat too (owner decision, 8 Dec 2026). Call events go to
     each PERSON's room, which every socket of theirs joined at connect, so
     these arrive whichever conversation is open. */
  React.useEffect(() => {
    const s = getCommsSocket();
    const onCall = () => {
      reloadRef.current();
      setCallTick((n) => n + 1);
    };
    for (const e of CALL_EVENTS) s.on(e, onCall);
    return () => {
      for (const e of CALL_EVENTS) s.off(e, onCall);
    };
  }, []);
  /* Everything held: the reader's pages and the search's, once each. The
     thread header and the forward picker look conversations up in it, and a
     search hit can be one nobody has scrolled to. */
  const known = React.useMemo(() => {
    const ids = new Set(all.map((c) => c.group_id));
    return [...all, ...found.rows.filter((c) => !ids.has(c.group_id))];
  }, [all, found.rows]);
  const ordered = React.useMemo(() => orderChannels(known, bumped), [known, bumped]);
  /* While a search is typed: what the server found for it, plus what already
     matches on screen (the server matches names; the screen also matches the
     last message's preview). The server's answer for an older term is not a
     match for this one, so it counts only once the term has caught up. */
  const hits = React.useMemo(
    () => new Set(term === typed ? found.rows.map((c) => c.group_id) : []),
    [found.rows, term, typed],
  );
  const mine = React.useMemo(() => new Set(all.map((c) => c.group_id)), [all]);
  const filtered = ordered.filter((c) => {
    if (!searching) return mine.has(c.group_id);
    if (hits.has(c.group_id)) return true;
    const hay = `${channelTitle(c)} ${channelPreview(c)}`.toLowerCase();
    return hay.includes(typed.toLowerCase());
  });
  const stillSearching = searching && (term !== typed || found.loading);

  /* An open conversation on a phone takes the whole screen: the shell hides
     its chrome and this card loses its frame (lib/immersive.ts). The list
     keeps the shell, so Mailbox, Clients and Calls are one tap away. */
  // The drawer is its own full screen on a phone; the page under it keeps its chrome.
  const { compact, inDrawer } = useCommsSurface();
  useImmersive(!!activeId && !inDrawer);

  const select = (id: string) => {
    const n = new URLSearchParams(params);
    n.set("channel", id);
    // A message link belongs to the conversation it named.
    n.delete("message");
    setParams(n);
  };

  /* The open conversation was refused (see refused-channel.ts): leave it,
     reload the list so a group this person was removed from goes too, and say
     what happened. `replace`, so Back does not walk into the refusal again. */
  const toast = useToast();
  const leaveRefused = () => {
    setParams((prev) => {
      const n = new URLSearchParams(prev);
      n.delete("channel");
      n.delete("summary");
      return n;
    }, { replace: true });
    channels.reload();
    toast.info(tr("That conversation is not open to you. You may have been removed from it."));
  };

  return (
    <section className="animate-fade-in flex min-h-0 flex-1 flex-col">
      {/* Size from the shell's remaining space, never from a guessed viewport offset. */}
      <div
        className={cn(
          "chat-shell grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)] grid-cols-1 overflow-hidden rounded-2xl border border-border bg-card",
          // In the drawer (COMMS-02) the phone's one pane, at any screen width.
          !compact && "md:grid-cols-[320px_minmax(0,1fr)]",
          activeId && !compact && "max-md:rounded-none max-md:border-0 max-md:!shadow-none",
        )}
      >
        {/* conversation list */}
        <div
          className={cn(
            "flex min-h-0 flex-col overflow-hidden border-border",
            !compact && "md:border-r",
            activeId ? (compact ? "hidden" : "hidden md:flex") : "flex",
          )}
        >
          <div className="flex items-center justify-between px-4 py-3 border-b border-border">
            <div className="flex items-center gap-2">
              <h2 className="font-display text-[15px] font-medium">{tr("Chats")}</h2>
              {unreadTotal > 0 && (
                <span className="grid h-[18px] min-w-[18px] place-items-center rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground">
                  {unreadTotal > 99 ? "99+" : unreadTotal}
                </span>
              )}
            </div>
            {can("create") && (
              <div className="flex items-center gap-1.5">
                {/* A sleek accent-gradient pill in place of the solid orange block —
                    icon-only on a phone, icon + label from md up (WS feedback that a
                    bare "+" read as a generic "add"). */}
                <button
                  type="button"
                  onClick={() => setCreating(true)}
                  title={tr("New Conversation")}
                  aria-label={tr("New Conversation")}
                  className="chat-new-btn inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-[13px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:px-3.5"
                >
                  <PlusIcon width={16} height={16} />
                  <span className={compact ? "hidden" : "hidden md:inline"}>{trc("New", "conversation")}</span>
                </button>
              </div>
            )}
          </div>
          <div className="px-3 py-2">
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={tr("Search conversations…")}
              aria-label={tr("Search conversations")}
            />
          </div>
          <div
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-3"
            onScroll={(event) => {
              const el = event.currentTarget;
              // Near the bottom: the next page, of the list or of the search.
              if (el.scrollHeight - el.scrollTop - el.clientHeight < LOAD_MORE_PX && !listing.moreFailed) {
                void listing.loadMore();
              }
            }}
          >
            {channels.loading ? (
              <div className="space-y-1 p-2">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-14 animate-pulse rounded-xl border border-border bg-accent/40"
                  />
                ))}
              </div>
            ) : channels.error ? (
              <div className="p-4">
                <ErrorState message={channels.error} />
              </div>
            ) : filtered.length ? (
              <div className="space-y-px">
                {filtered.map((c) => {
                  const senderId = c.last_message?.sender_user_id || null;
                  const isMine = !!meId && !!senderId && senderId === meId;
                  return (
                    <ChannelRow
                      key={c.group_id}
                      c={c}
                      active={activeId === c.group_id}
                      meId={meId}
                      senderName={
                        isMine ? tr("You") : senderId ? c.last_message?.sender_name || null : null
                      }
                      onClick={() => select(c.group_id)}
                    />
                  );
                })}
                {/* More below. It loads on its own as the reader nears the
                    end; the button is for a keyboard, a screen reader, and a
                    load that failed. */}
                {listing.hasMore && !stillSearching && (
                  <div className="flex justify-center pt-2">
                    {listing.loadingMore ? (
                      <span role="status" className="inline-flex items-center gap-2 py-1 text-xs text-muted-foreground">
                        <Spinner className="h-3.5 w-3.5" />
                        {tr("Loading more conversations…")}
                      </span>
                    ) : (
                      <span className="inline-flex flex-col items-center gap-1">
                        {listing.moreFailed && (
                          <span role="alert" className="text-xs text-muted-foreground">
                            {tr("More conversations did not load.")}
                          </span>
                        )}
                        <Button variant="ghost" size="sm" onClick={() => void listing.loadMore()}>
                          {listing.moreFailed ? tr("Try Again") : tr("Load More Conversations")}
                        </Button>
                      </span>
                    )}
                  </div>
                )}
                {searching && found.error && (
                  <div className="px-2 pt-2">
                    <ErrorState message={found.error} />
                  </div>
                )}
              </div>
            ) : stillSearching ? (
              <div role="status" className="flex items-center justify-center gap-2 px-4 py-12 micro">
                <Spinner className="h-3.5 w-3.5" />
                {tr("Searching…")}
              </div>
            ) : searching && found.error ? (
              <div className="p-4">
                <ErrorState message={found.error} />
              </div>
            ) : (
              <div className="space-y-2 px-4 py-12 text-center micro">
                <p>
                  {q ? tr("No conversations match.") : tr("No conversations yet")}
                </p>
                {/* The question this answers is "where is my email?", and it is
                    asked here because the header says Inbox. One sentence and a
                    link beats the chip that used to sit above and go nowhere. */}
                {!q && canOpenMail && (
                  <p>
                    {tr("This is in-house chat.")}{" "}
                    <Link to="/comms/mail" className="font-medium text-foreground underline underline-offset-2">
                      {tr("Your email is in Mail.")}
                    </Link>
                  </p>
                )}
              </div>
            )}
          </div>
        </div>

        {/* thread */}
        <div
          className={cn(
            "flex min-h-0 min-w-0 flex-col overflow-hidden",
            activeId ? "flex" : compact ? "hidden" : "hidden md:flex",
            // The home indicator, edge to edge; zero while the keyboard is up.
            "max-md:pb-[var(--immersive-safe-bottom,env(safe-area-inset-bottom))]",
          )}
        >
          {activeId ? (
            <Thread
              key={activeId}
              channelId={activeId}
              meId={meId}
              channels={known}
              onBack={() => {
                const n = new URLSearchParams(params);
                n.delete("channel");
                setParams(n);
              }}
              onLeft={() => {
                // Left the group: close it (Back must not walk into it again)
                // and drop it from the list.
                setParams((prev) => {
                  const n = new URLSearchParams(prev);
                  n.delete("channel");
                  n.delete("summary");
                  return n;
                }, { replace: true });
                reloadRef.current();
              }}
              onSent={() => reloadRef.current()}
              onActivity={() =>
                setBumped((b) => ({ ...b, [activeId]: new Date().toISOString() }))
              }
              callTick={callTick}
              onRefused={leaveRefused}
              wallpaper={wallpaper}
            />
          ) : (
            <div className="flex flex-1 items-center justify-center p-6 text-center micro">
              {tr("Pick a conversation to start.")}
            </div>
          )}
        </div>

      </div>

      {creating && (
        <NewChatModal
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            channels.reload();
            select(id);
          }}
        />
      )}
    </section>
  );
}

function Thread({
  channelId,
  meId,
  channels,
  onBack,
  onLeft,
  onSent,
  onActivity,
  callTick = 0,
  onRefused,
  wallpaper,
}: {
  channelId: string;
  meId: string;
  /** Every channel the viewer is in — the forward picker's options. */
  channels: api.Channel[];
  onBack: () => void;
  /** The reader left this group from its menu. */
  onLeft: () => void;
  onSent: () => void;
  /** The reader sent something here: move this chat to the top now. */
  onActivity?: () => void;
  /** Moves when a call starts or ends anywhere: reload for the call line. */
  callTick?: number;
  /** The server will never show this person this conversation. */
  onRefused: () => void;
  /** The tenant's hero image, when their branding has one. */
  wallpaper?: string | null;
}) {
  // The back arrow is the way out of a conversation in the drawer too (COMMS-02).
  const compact = useCommsCompact();
  // Posting in this conversation is `create` on MOD-64T. Someone who may only
  // read it is not handed a composer whose every send is refused.
  const can = useCan("MOD-64T");
  const aiEnabled = useAiEnabled();
  const detail = useResource(() => api.getChannel(channelId), [channelId]);
  /* WHO THIS IS, FROM THE LIST FIRST.
   *
   * The header used to wait on `getChannel` for the name, the status and the
   * call button, while the list one pane to the left already held the same
   * record. For as long as that second request was in flight, or if it failed,
   * the header read "Conversation" with no way to call. Nobody noticed, because
   * the info panel drew its own call button from the list's copy; when the
   * panel was removed (17 Nov 2026) the browser suite could no longer dial.
   *
   * So the header is drawn from the list's record at once, and the detail
   * replaces it when it lands. A detail without a `kind` is not a detail. */
  const fromList = React.useMemo(
    () => channels.find((c) => c.group_id === channelId) || null,
    [channels, channelId],
  );
  const ch = { data: detail.data && detail.data.kind ? detail.data : fromList };
  const thread = useResource(() => api.getThread(channelId), [channelId]);
  /* A refusal is final for this conversation: stop asking, and hand it up so
     the page leaves it. Through a ref so the parent's inline arrow does not
     re-fire the effect on every render. */
  const refused = isRefusedChannel(thread.errorCode) || isRefusedChannel(detail.errorCode);
  const onRefusedRef = React.useRef(onRefused);
  onRefusedRef.current = onRefused;
  React.useEffect(() => {
    if (refused) onRefusedRef.current();
  }, [refused]);
  // The phone icon only where calls are on and this person may dial (F10).
  const canDial = useCallCapabilities()?.can_dial === true;
  // The caller's call-summary drafts for this conversation, pinned above the
  // composer (owner decision O3). `?summary=<call>` opens one: that is where
  // the summary notification lands.
  const [params, setParams] = useSearchParams();
  const openSummary = params.get("summary");
  const setOpenSummary = React.useCallback((callId: string | null) => {
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if (callId) next.set("summary", callId);
      else next.delete("summary");
      return next;
    }, { replace: true });
  }, [setParams]);
  const { summaryTick } = useCall();
  const reloadThread = thread.reload;
  React.useEffect(() => {
    if (summaryTick) reloadThread();
  }, [summaryTick, reloadThread]);
  React.useEffect(() => {
    if (callTick) reloadThread();
  }, [callTick, reloadThread]);
  const followedInitially = React.useRef(false);
  const nearBottom = React.useRef(true);
  /** The reader just sent: follow to the bottom even if they had scrolled up. */
  const forceFollow = React.useRef(false);
  const scrollerRef = React.useRef<HTMLDivElement | null>(null);
  const contentRef = React.useRef<HTMLDivElement | null>(null);
  /* ── OLDER MESSAGES (8 Dec 2026) ──────────────────────────────────────────
   *
   * `thread` is the latest page and stays exactly what it was: re-read on every
   * event and on the poll. The pages before it, and anything a re-read pushed
   * off it, are the history (chat/thread-pages.ts says why it is split).
   *
   * The history lives in a ref and is reconciled with each new latest page
   * inside the memo, rather than in an effect, so a message a re-read pushes
   * off the latest page is never missing from the screen for a frame: a frame
   * without it is a scroll jump under somebody reading. The reconcile is
   * idempotent, so a second run of the memo changes nothing. */
  const historyRef = React.useRef<ThreadHistory | null>(null);
  const seenLatest = React.useRef<api.ThreadPage | null>(null);
  const [historyTick, setHistoryTick] = React.useState(0);
  const view = React.useMemo(() => {
    if (thread.data && thread.data !== seenLatest.current) {
      historyRef.current = absorbLatest(historyRef.current, seenLatest.current, thread.data);
      seenLatest.current = thread.data;
    }
    return threadView(historyRef.current, thread.data);
    // `historyTick` is the signal that an older page joined the ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thread.data, historyTick]);
  const msgs = view.messages;
  const calls = view.calls;
  const hasOlder = view.hasMore;
  const [older, setOlder] = React.useState<"idle" | "loading" | "failed">("idle");
  const olderBusy = React.useRef(false);
  /** The oldest bubble on screen and where it stood, while an older page is
   *  drawn above it: the layout effect below keeps it where the reader saw it. */
  const anchor = React.useRef<{ el: Element; top: number } | null>(null);
  const loadOlder = React.useCallback(async () => {
    const oldest = msgs[0];
    if (olderBusy.current || !hasOlder || !oldest) return;
    olderBusy.current = true;
    setOlder("loading");
    try {
      const page = await api.getThread(channelId, { beforeId: oldest.message_id });
      // Measured now, after the wait, not before it: the reader may have
      // scrolled while the page was on its way.
      const bubble = contentRef.current?.querySelector("[data-message-bubble]");
      anchor.current = bubble ? { el: bubble, top: bubble.getBoundingClientRect().top } : null;
      historyRef.current = addOlderPage(historyRef.current, page);
      setHistoryTick((n) => n + 1);
      setOlder("idle");
    } catch {
      /* @silent:network — said above the thread: "Earlier messages did not load", with Try Again */
      setOlder("failed");
    } finally {
      olderBusy.current = false;
    }
  }, [channelId, msgs, hasOlder]);
  const loadOlderRef = React.useRef(loadOlder);
  loadOlderRef.current = loadOlder;
  const olderRef = React.useRef(older);
  olderRef.current = older;
  /* Keep the reader's place. Measured on the bubble, not on scrollHeight: a
     browser with scroll anchoring has already moved the pane by the time this
     runs, and one without has not, and the bubble's own position is right in
     both (the difference is zero where the browser did it). */
  React.useLayoutEffect(() => {
    const a = anchor.current;
    const el = scrollerRef.current;
    anchor.current = null;
    if (!a || !el || !a.el.isConnected) return;
    const moved = a.el.getBoundingClientRect().top - a.top;
    if (moved) el.scrollTop += moved;
  }, [view]);
  /** A change from the realtime payload, onto a message only the history holds. */
  const patchHistory = React.useCallback((id: string | undefined, patch: Partial<api.CommMessage>) => {
    const next = patchHeld(historyRef.current, id, patch);
    if (next === historyRef.current) return;
    historyRef.current = next;
    setHistoryTick((n) => n + 1);
  }, []);
  /** The reader changed an older message: re-read the page that ends with it. */
  const refreshAround = React.useCallback(
    async (id: string) => {
      if (!historyRef.current || thread.data?.messages.some((m) => m.message_id === id)) return;
      const at = msgs.findIndex((m) => m.message_id === id);
      const newer = at >= 0 ? msgs[at + 1] : undefined;
      if (!newer) return;
      try {
        const page = await api.getThread(channelId, { beforeId: newer.message_id });
        historyRef.current = refreshHeld(historyRef.current, page);
        setHistoryTick((n) => n + 1);
      } catch (err) {
        // Class E (degraded read): the change itself landed, and the bubble
        // shows it on the next open. Visible to us, not swallowed.
        console.warn("[comms] older message refresh failed", err);
      }
    },
    [channelId, msgs, thread.data],
  );

  /* ── SENDING, WHATSAPP'S WAY ──────────────────────────────────────────────
   *
   * The composer hands a message over and is done; it is drawn here at once
   * with a clock. Sends go out one after another on one chain, so three
   * messages typed in a burst arrive in the order they were typed. A failure
   * leaves the bubble in place, marked "Not sent", with Retry (the same
   * client_ref, so a send that DID land is not posted twice) and Delete. */
  const [pending, setPending] = React.useState<PendingSend[]>([]);
  const sendChain = React.useRef<Promise<unknown>>(Promise.resolve());
  const reloadRef = React.useRef(reloadThread);
  reloadRef.current = reloadThread;
  const transmit = React.useCallback(
    (p: QueuedSend) => {
      sendChain.current = sendChain.current.then(async () => {
        try {
          await api.postMessage(channelId, p.body, {
            attachments: p.attachments,
            reply_to: p.reply_to,
            client_ref: p.client_ref,
          });
          // The bubble stays as it is until the read brings the stored copy
          // (buildTimeline drops it then), so it never blinks.
          reloadRef.current();
          onSentRef.current();
        } catch (e) {
          // Said on the bubble itself: "Not sent", WHY (audit K18: it said
          // only "Not sent", so a refusal read like a dropped network), and Retry.
          const reason = errMsg(e);
          setPending((list) =>
            list.map((x) => (x.client_ref === p.client_ref ? { ...x, state: "FAILED", reason } : x)),
          );
        }
      });
    },
    [channelId],
  );
  const queueSend = React.useCallback(
    (send: QueuedSend) => {
      forceFollow.current = true;
      setPending((list) => [...list, { ...send, created_at: new Date().toISOString(), state: "SENDING" }]);
      onActivityRef.current?.();
      transmit(send);
    },
    [transmit],
  );
  const retrySend = React.useCallback(
    (ref: string) => {
      const item = pendingRef.current.find((x) => x.client_ref === ref);
      if (!item) return;
      forceFollow.current = true;
      setPending((list) => list.map((x) => (x.client_ref === ref ? { ...x, state: "SENDING", reason: undefined } : x)));
      transmit(item);
    },
    [transmit],
  );
  const pendingRef = React.useRef(pending);
  pendingRef.current = pending;
  const onActivityRef = React.useRef(onActivity);
  onActivityRef.current = onActivity;
  // Forget the pending copies the server now holds, so the list stays short.
  React.useEffect(() => {
    const stored = new Set(msgs.map((m) => m.client_ref).filter(Boolean));
    setPending((list) => (list.some((x) => stored.has(x.client_ref)) ? list.filter((x) => !stored.has(x.client_ref)) : list));
  }, [msgs]);
  const groupEvents = view.events;
  const timeline = React.useMemo(
    () => buildTimeline(msgs, calls, pending, groupEvents),
    [msgs, calls, pending, groupEvents],
  );
  const [infoFor, setInfoFor] = React.useState<api.CommMessage | null>(null);
  const [historyFor, setHistoryFor] = React.useState<api.CommMessage | null>(null);
  /** Print and Authenticate, from the conversation menu. */
  const [certifying, setCertifying] = React.useState(false);
  /** The sender whose name was tapped: their person card. */
  const [personFor, setPersonFor] = React.useState<PersonTarget | null>(null);
  /** Group Info (16 Dec 2026), opened from the header and the menu. */
  const [infoOpen, setInfoOpen] = React.useState(false);
  const openInfo: (() => void) | null = !ch.data || ch.data.kind === "AUDITOR"
    ? null
    : ch.data.kind === "DIRECT"
      ? ch.data.partner_user_id
        ? () =>
            setPersonFor({
              userId: ch.data?.partner_user_id as string,
              initial: { full_name: channelTitle(ch.data), avatar_ref: ch.data?.partner_avatar_ref ?? null },
            })
        : null
      : () => setInfoOpen(true);

  /* ── @MENTIONS (16 Dec 2026) ───────────────────────────────────────────────
   * Who `@` can name here: the members, fetched once per conversation and
   * again when who is in it changes. Not in a direct conversation, where the
   * only other person is already the one being written to. */
  const kind = ch.data?.kind || null;
  const memberCount = ch.data?.member_count ?? null;
  const members = useResource(
    () => (kind && kind !== "DIRECT" ? api.listMembers(channelId) : Promise.resolve([] as api.ChannelMember[])),
    [channelId, kind, memberCount],
  );
  const mentionPeople = React.useMemo<MentionPerson[]>(
    () =>
      (Array.isArray(members.data) ? members.data : [])
        .filter((m) => !!m.full_name)
        .map((m) => ({ user_id: m.user_id, name: m.full_name as string, avatar_ref: m.avatar_ref ?? null })),
    [members.data],
  );
  const composerPeople = React.useMemo(
    () => mentionPeople.filter((p) => p.user_id !== meId),
    [mentionPeople, meId],
  );
  const mentionCtx = React.useMemo<MentionContextValue>(
    () => ({
      people: mentionPeople,
      meId,
      onOpenPerson: (p) =>
        setPersonFor({ userId: p.user_id, initial: { full_name: p.name, avatar_ref: p.avatar_ref ?? null } }),
    }),
    [mentionPeople, meId],
  );
  /** One card per distinct URL in this page, from the tenant's own preview cache. */
  const linkPreviews = view.links;

  /**
   * Which message's action rail a touch device is currently showing.
   *
   * State lives HERE rather than in each bubble, and that placement is the whole
   * design: one open rail at a time is what makes "tap the message" unambiguous.
   * Tapping a second message closes the first, so a thread cannot accumulate
   * fifteen emoji strips, and the reader always knows which message the bar
   * belongs to. An Escape key and a tap outside clear it, because a control that
   * can only be dismissed by finding the right message to tap again is a modal
   * that forgot to trap anything.
   */
  const [revealedId, setRevealedId] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!revealedId) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setRevealedId(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [revealedId]);
  // Changing channel while a rail is open must not leave the id pointing at a
  // message in the channel that is no longer on screen.
  React.useEffect(() => setRevealedId(null), [channelId]);

  const composerBusy = React.useRef(false);
  const [editingMessage, setEditingMessage] = React.useState<api.CommMessage | null>(null);
  const [replyTo, setReplyTo] = React.useState<api.CommMessage | null>(null);
  const [forwarding, setForwarding] = React.useState<api.CommMessage | null>(null);

  // Live updates (socket.io). Any channel event refreshes the thread; a peer's
  // typing shows a transient indicator. The 8s poll below stays as a fallback
  // for when the socket can't connect.
  const [typingName, setTypingName] = React.useState<string | null>(null);
  const typingTimer = React.useRef<number | null>(null);
  // This conversation is on screen: its own messages do not pop up over it.
  React.useEffect(() => (channelId ? markConversationOpen(channelId) : undefined), [channelId]);
  const { setTyping } = useCommsChannel(channelId, {
    "comms:message": () => {
      thread.reload();
      onSent();
    },
    // An older message only the history holds is patched from the payload:
    // the reload below re-reads the latest page and cannot see it.
    "comms:message_edited": (p: { message?: api.CommMessage }) => {
      if (p?.message) {
        const { body, edited_at } = p.message;
        patchHistory(p.message.message_id, { body, edited_at });
      }
      thread.reload();
    },
    "comms:message_deleted": (p: { message_id?: string }) => {
      patchHistory(p?.message_id, { deleted_at: new Date().toISOString(), body: null });
      thread.reload();
    },
    // Someone's device received, or someone read: the ticks on what I sent move.
    // My own read changes nothing on my screen, so it is not a reason to reload.
    "comms:receipt": (p: { user_id?: string }) => {
      if (p?.user_id && p.user_id === meId) return;
      thread.reload();
    },
    "comms:reaction": (p: { message_id?: string; reactions?: api.CommMessage["reactions"] }) => {
      if (p?.reactions) patchHistory(p.message_id, { reactions: p.reactions });
      thread.reload();
    },
    // A voice note's transcript lands after the message it belongs to — the
    // clip is posted immediately and transcribed afterwards, deliberately.
    // This is what makes the words appear under a bubble somebody is already
    // looking at rather than on their next reload.
    "comms:transcript": () => thread.reload(),
    // The group changed (its people, admins, name, description or photo): the
    // header, Group Info and the grey line in the thread all move (16 Dec 2026).
    "comms:channel_updated": () => {
      detail.reload();
      thread.reload();
      onSentRef.current();
    },
    "channel:typing": (p: { user_id?: string }) => {
      if (!p?.user_id || p.user_id === meId) return;
      setTypingName(namesRef.current.get(p.user_id) || tr("Someone"));
      if (typingTimer.current) window.clearTimeout(typingTimer.current);
      typingTimer.current = window.setTimeout(() => setTypingName(null), 3000);
    },
  });

  /* Who is who in this conversation, from the server's own payload (audit K2):
   * the senders on the pages held, and a direct conversation's other person.
   * Read through a ref by the typing handler, which the socket keeps. */
  const names = React.useMemo(() => {
    const m = new Map<string, string>();
    for (const x of msgs) if (x.sender_user_id && x.sender_name) m.set(x.sender_user_id, x.sender_name);
    if (ch.data?.partner_user_id && ch.data.partner_name) m.set(ch.data.partner_user_id, ch.data.partner_name);
    return m;
  }, [msgs, ch.data?.partner_user_id, ch.data?.partner_name]);
  const namesRef = React.useRef(names);
  namesRef.current = names;

  /* Through a ref, not the prop: `onSent` is an inline arrow in the parent, so
   * depending on it would re-mark-read on every parent render, and the reload
   * it triggers IS a parent render. */
  const onSentRef = React.useRef(onSent);
  onSentRef.current = onSent;

  /**
   * Follow the conversation, but only when the reader is already at the bottom,
   * or has just sent something (WhatsApp jumps to your own message).
   *
   * Scrolling unconditionally is the defect every chat has had at least once:
   * somebody reading back through yesterday gets yanked to the end each time a
   * colleague types, and there is no way to finish reading a paragraph.
   *
   * KEYED ON THE LAST ITEM, NOT THE COUNT. The thread is the latest page of 50,
   * so in any conversation longer than that a new message pushes the oldest
   * out and the count stays 50. Keyed on `msgs.length`, this stopped following
   * for good in exactly the conversations people use most. A layout effect, so
   * the new message is never painted once below the fold first.
   */
  const lastKey = timeline.length ? timeline[timeline.length - 1].key : "";
  React.useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!el || !lastKey) return;
    // Only move this pane. scrollIntoView also moves the shell/ancestors.
    if (!followedInitially.current || nearBottom.current || forceFollow.current) {
      el.scrollTop = el.scrollHeight;
      followedInitially.current = true;
      forceFollow.current = false;
      nearBottom.current = true;
      latestPinned.current();
    }
  }, [lastKey]);

  // The fallback poll, while the conversation is one this person may read.
  // Never after a refusal: that was the 1,091-request loop (refused-channel.ts).
  const reloadThread8s = thread.reload;
  React.useEffect(() => {
    if (refused) return undefined;
    const t = window.setInterval(() => reloadThread8s(), 8000);
    return () => window.clearInterval(t);
  }, [reloadThread8s, refused]);

  // Reply quotes resolve against the page the reader has. A reply to something
  // older than the loaded window renders without its quote rather than
  // fetching one message at a time while scrolling.
  const byId = React.useMemo(
    () => new Map(msgs.map((m) => [m.message_id, m])),
    [msgs],
  );
  const latest = useLatestTracker(
    scrollerRef,
    msgs,
    (m) => !!meId && m.sender_user_id === meId,
    channelId,
    contentRef,
  );
  const latestPinned = React.useRef(latest.pinned);
  latestPinned.current = latest.pinned;

  /**
   * JUMP TO MY MENTION. The messages that name the reader and were not yet
   * read when the conversation opened, plus any that arrive while it is open,
   * less the ones the reader has since had on screen. The read watermark is
   * taken ONCE, at open: opening the thread marks it read straight away, and
   * a mention three screens up is still unread to the person who has not
   * scrolled to it.
   */
  const [openedReadAt, setOpenedReadAt] = React.useState<string | null | undefined>(undefined);
  const watermark = fromList ? fromList.last_read_at ?? null : detail.data?.kind ? detail.data.last_read_at ?? null : undefined;
  React.useEffect(() => {
    if (openedReadAt === undefined && watermark !== undefined) setOpenedReadAt(watermark);
  }, [openedReadAt, watermark]);
  const [mentionSeen, setMentionSeen] = React.useState<ReadonlySet<string>>(() => new Set());
  const unreadMentions = React.useMemo(() => {
    if (openedReadAt === undefined) return [];
    const after = openedReadAt ? Date.parse(openedReadAt) : null;
    return msgs.filter(
      (m) =>
        m.mentions_me === true &&
        !m.deleted_at &&
        m.sender_user_id !== meId &&
        !mentionSeen.has(m.message_id) &&
        (after === null || Date.parse(m.created_at || "") > after),
    );
  }, [msgs, openedReadAt, mentionSeen, meId]);
  const markMentionSeen = React.useCallback((ids: string[]) => {
    if (!ids.length) return;
    setMentionSeen((prev) => {
      if (ids.every((id) => prev.has(id))) return prev;
      const next = new Set(prev);
      for (const id of ids) next.add(id);
      return next;
    });
  }, []);
  // On screen counts as seen: a mention the reader scrolled past is not
  // offered again.
  const unreadMentionKey = unreadMentions.map((m) => m.message_id).join(",");
  React.useEffect(() => {
    const root = scrollerRef.current;
    if (!root || !unreadMentionKey || typeof IntersectionObserver === "undefined") return undefined;
    const io = new IntersectionObserver(
      (entries) =>
        markMentionSeen(
          entries
            .filter((e) => e.isIntersecting)
            .map((e) => (e.target as HTMLElement).dataset.messageId || "")
            .filter(Boolean),
        ),
      { root, threshold: 0.6 },
    );
    for (const id of unreadMentionKey.split(",")) {
      const el = root.querySelector(`[data-message-id="${CSS.escape(id)}"]`);
      if (el) io.observe(el);
    }
    return () => io.disconnect();
  }, [unreadMentionKey, markMentionSeen]);
  const jumpToMention = React.useCallback(() => {
    const root = scrollerRef.current;
    const first = unreadMentions[0];
    if (!root || !first) return;
    const el = root.querySelector(`[data-message-id="${CSS.escape(first.message_id)}"]`);
    if (el) {
      // Only this pane moves (see the follow effect above): a third of the way
      // down, so the message before it is on screen too.
      root.scrollTop += el.getBoundingClientRect().top - root.getBoundingClientRect().top - root.clientHeight / 3;
    }
    markMentionSeen([first.message_id]);
  }, [unreadMentions, markMentionSeen]);

  /* ── OPEN ONE MESSAGE (16 Dec 2026) ────────────────────────────────────────
   *
   * A shared photo's Show in Chat, a reply's quote and a notification land on
   * the message they are about (chat/jump-to-message.ts says how). A message
   * the thread holds is scrolled to; an older one is read back to from the
   * oldest held message in one page, joined to the history like any older
   * page, and scrolled to once it is drawn. */
  const toast = useToast();
  const [flashId, setFlashId] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!flashId) return undefined;
    const t = window.setTimeout(() => setFlashId(null), FLASH_MS);
    return () => window.clearTimeout(t);
  }, [flashId]);
  const scrollToMessage = React.useCallback((id: string): boolean => {
    const root = scrollerRef.current;
    const el = root?.querySelector(messageSelector(id));
    if (!root || !el) return false;
    const pane = root.getBoundingClientRect();
    root.scrollTop = scrollTopFor(
      { scrollTop: root.scrollTop, top: pane.top, clientHeight: root.clientHeight },
      { top: el.getBoundingClientRect().top },
    );
    // Reading back now: a new arrival must not pull the reader away from it.
    nearBottom.current = false;
    setFlashId(id);
    return true;
  }, []);
  /** A message fetched for a jump, scrolled to once the page that holds it is drawn. */
  const pendingJump = React.useRef<string | null>(null);
  React.useLayoutEffect(() => {
    const id = pendingJump.current;
    if (id && scrollToMessage(id)) pendingJump.current = null;
  }, [view, scrollToMessage]);
  const jumpTo = React.useCallback(
    async (id: string) => {
      const plan = planJump(msgs.map((m) => m.message_id), id);
      if (plan.kind === "scroll") {
        scrollToMessage(id);
        return;
      }
      // One older read at a time: two would each be "before the oldest held"
      // and join the history out of order.
      for (let i = 0; olderBusy.current && i < 50; i++) {
        await new Promise((r) => window.setTimeout(r, 100));
      }
      olderBusy.current = true;
      setOlder("loading");
      try {
        const page = await api.getThread(channelId, { beforeId: plan.beforeId, throughId: id });
        if (!page.messages.some((m) => m.message_id === id)) throw new Error("not on the page");
        pendingJump.current = id;
        historyRef.current = addOlderPage(historyRef.current, page);
        setHistoryTick((n) => n + 1);
        setOlder("idle");
      } catch {
        /* @silent:network — said in a toast: the message could not be opened */
        setOlder("idle");
        toast.info(tr("That message could not be opened. It may have been deleted."));
      } finally {
        olderBusy.current = false;
      }
    },
    [channelId, msgs, scrollToMessage, toast],
  );
  const jumpToRef = React.useRef(jumpTo);
  jumpToRef.current = jumpTo;
  /* `?message=<id>`: where a notification, the person card and Group Info
   * land. Consumed once the thread has loaded (after the first follow to the
   * bottom; the pane is keyed on the conversation, so this is always its
   * thread), and taken off the address so a reload or Back does not jump again. */
  const linkedMessage = params.get("message");
  const threadLoaded = !!thread.data;
  React.useEffect(() => {
    if (!linkedMessage || !threadLoaded) return;
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete("message");
      return next;
    }, { replace: true });
    void jumpToRef.current(linkedMessage);
  }, [linkedMessage, threadLoaded, setParams]);

  /**
   * READ MEANS SEEN (owner decision, 8 Dec 2026). The sender's ticks turn the
   * accent colour when this is called, so it is called only when the reader
   * can actually see the newest message: the thread open, the tab in front,
   * and the thread at the bottom. A chat left open in a background tab, or
   * scrolled up through last week, reads nothing; coming back to it (tab in
   * front again, or scrolling down, or the ⌄ button) does.
   *
   * Keyed on the newest thing from the server, a message or a call (a missed
   * call is unread too), and on nothing of the reader's own pending sends.
   * It used to be keyed on `msgs.length` and fire on every arrival, seen or
   * not, which also stopped at 50 messages.
   */
  const serverItems = timeline.filter((i) => i.kind !== "pending");
  const lastServerKey = serverItems.length ? serverItems[serverItems.length - 1].key : "none";
  const markedFor = React.useRef<string | null>(null);
  // Only once the thread has answered: marking a conversation read that this
  // person cannot open is one more refused request, for nothing.
  const loaded = !!thread.data;
  const canSee = React.useCallback(
    () => loaded && document.visibilityState !== "hidden" && nearBottom.current,
    [loaded],
  );
  const tryMarkRead = React.useCallback(() => {
    if (!canSee()) return;
    if (markedFor.current === lastServerKey) return;
    markedFor.current = lastServerKey;
    api
      .markRead(channelId)
      /* …and then say so upstairs. Marking read without reloading the list
         left the channel's own badge standing after the messages had been
         read — the second half of the stale-counter complaint. */
      .then((read) => {
        alertsRead(read);
        onSentRef.current();
      })
      .catch(() => {
        /* @silent:storage — an unsent read marker costs a stale unread badge until
           the next open, never a message */
        markedFor.current = null;
      });
  }, [channelId, lastServerKey, canSee]);
  React.useEffect(() => {
    if (thread.loading && !msgs.length) return;
    tryMarkRead();
  }, [tryMarkRead, latest.atBottom, thread.loading, msgs.length]);
  /* A message is on screen, and read, before its alert is written, so the alert
     of the chat somebody is reading would wait in their bell. It is read as it
     arrives, by the same rule: only when they can see the message. A summary to
     review is not a message, and stays. */
  useLiveNotifications((n) => {
    if (!isConversationOnScreen(n.link_url) || /[?&]summary=/.test(n.link_url ?? "") || !canSee()) return;
    readAlert(n.notification_id)
      .then(() => alertsRead({ alerts: 1 }))
      .catch(() => {
        /* @silent:storage — it stays in the bell, where opening it reads it */
      });
  });
  React.useEffect(() => {
    const again = () => tryMarkRead();
    document.addEventListener("visibilitychange", again);
    window.addEventListener("focus", again);
    return () => {
      document.removeEventListener("visibilitychange", again);
      window.removeEventListener("focus", again);
    };
  }, [tryMarkRead]);

  return (
    <>
      <div className="flex shrink-0 items-center gap-2.5 border-b border-border bg-card/70 px-3 py-2.5 backdrop-blur-sm max-md:gap-1.5 max-md:pl-1 max-md:pt-[calc(0.625rem+env(safe-area-inset-top))]">
        {/* The way out of a full-screen conversation, back to the list and the
            shell. Android's system back does the same, because opening a
            conversation pushed `?channel=` onto the history. */}
        <button
          type="button"
          className={cn(
            "grid h-10 w-10 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            !compact && "md:hidden",
          )}
          onClick={onBack}
          aria-label={tr("Back to chats")}
          title={tr("Back to chats")}
        >
          <ArrowLeftIcon width={20} height={20} />
        </button>
        {/* The photo and the name are one door (16 Dec 2026), the way WhatsApp
            has it: a group's opens Group Info, a direct conversation's opens the
            other person's card. An auditor's conversation has neither. */}
        <HeaderDoor onOpen={openInfo} label={channelTitle(ch.data)} isGroup={!!ch.data && ch.data.kind !== "DIRECT"}>
          <Avatar
            name={channelTitle(ch.data)}
            src={ch.data?.kind === "DIRECT" ? ch.data?.partner_avatar_ref : ch.data?.avatar_ref}
            size="sm"
          />
        {/* Name, and — for a DIRECT thread — a WhatsApp-style presence line under
            it. The "· direct" kind label is gone: product jargon has no place in
            the one line a person reads to know whom they are talking to. */}
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold">
            {channelTitle(ch.data) || tr("Conversation")}
          </div>
          {ch.data?.kind === "DIRECT" && ch.data.partner_user_id && (
            <PartnerPresence
              userId={ch.data.partner_user_id}
              lastSeenAt={ch.data.partner_last_seen_at}
            />
          )}
          {/* A group says how many people are in it. This is the one fact the
              info panel held that the header did not. */}
          {ch.data && ch.data.kind !== "DIRECT" && ch.data.member_count != null && (
            <span className="text-[11px] text-muted-foreground">
              {ch.data.member_count === 1
                ? tv("{{n}} member", { n: ch.data.member_count })
                : tv("{{n}} members", { n: ch.data.member_count })}
            </span>
          )}
        </div>
        </HeaderDoor>
        {/* THE call button: one, here. It was also an item in a ⋮ menu beside
            it and a pill in the info panel, three ways to do one thing on one
            screen. The partner is resolved server-side
            from the channel; the UI only names the channel (guide D8). */}
        {ch.data?.kind === "DIRECT" && canDial && (
          <button
            type="button"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={tr("Start a voice call")}
            title={tr("Start a voice call")}
            onClick={() => {
              if (ch.data) void dial(ch.data.group_id, channelTitle(ch.data), ch.data.partner_avatar_ref ?? null);
            }}
          >
            <PhoneIcon width={18} height={18} />
          </button>
        )}
        {ch.data && ch.data.kind !== "DIRECT" && <GroupCallKey channel={ch.data} running={fromList?.group_call} />}
        {/* The conversation menu (audit K4): Group Info, pin and leave. */}
        {ch.data && (
          <ConversationMenu
            channel={ch.data}
            onChanged={() => {
              detail.reload();
              onSent();
            }}
            onLeft={onLeft}
            onOpenInfo={openInfo || undefined}
            onCertify={() => setCertifying(true)}
          />
        )}
      </div>
      {ch.data && ch.data.kind !== "DIRECT" && (
        <GroupInfoDialog
          channel={ch.data}
          meId={meId}
          open={infoOpen}
          onClose={() => setInfoOpen(false)}
          onChanged={() => {
            detail.reload();
            thread.reload();
            onSent();
          }}
          onLeft={onLeft}
        />
      )}

      {/* The call of this conversation: the ring banner, then the live strip (O4). */}
      <ThreadCallStrip groupId={channelId} running={fromList?.group_call} />

      <div
        ref={scrollerRef}
        onScroll={(event) => {
          const el = event.currentTarget;
          nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
          latest.onScroll(el);
          // Near the top: the page before. Not before the first follow to the
          // bottom (the pane opens at scrollTop 0), and not again on its own
          // after a failure, which Try Again answers instead.
          if (el.scrollTop < LOAD_OLDER_PX && followedInitially.current && olderRef.current === "idle") {
            void loadOlderRef.current();
          }
        }}
        className={cn(
          "chat-thread-bg min-h-0 flex-1 space-y-2.5 overflow-y-auto overscroll-contain px-3 py-4 sm:px-6",
          wallpaper && "chat-thread-bg--photo",
        )}
        style={
          wallpaper
            ? ({ "--chat-thread-image": `url("${wallpaper}")` } as React.CSSProperties)
            : undefined
        }
        // A tap on the empty scroller — beside a bubble, in the gap between two —
        // is the reader saying "not this one". The bubbles themselves stop nothing,
        // so this only fires for the background.
        onPointerDown={(event) => {
          if (!revealedId) return;
          // Bubbles handle their own taps (see `message-bubble.tsx`), and the
          // pointer event from one of those arrives here too, because events
          // bubble. Without this guard the ancestor would clear what the child
          // just set, in the same tick, and the rail would never appear at all —
          // the single most likely way to get this interaction wrong.
          const target = event.target as HTMLElement | null;
          if (target?.closest?.("[data-message-bubble]")) return;
          setRevealedId(null);
        }}
      >
        {thread.loading && msgs.length === 0 && !pending.length ? (
          <div className="micro">{tr("Loading…")}</div>
        ) : thread.error && !pending.length ? (
          <ErrorState message={thread.error} />
        ) : timeline.length ? (
          <>
          {/* The way to what came before. It loads on its own as the reader
              nears the top; the button is for a keyboard, a screen reader,
              and a load that failed. */}
          {hasOlder && (
            <div className="flex justify-center">
              {older === "loading" ? (
                <span
                  role="status"
                  className="inline-flex items-center gap-2 rounded-full bg-card/90 px-3 py-1 text-xs text-muted-foreground shadow-sm"
                >
                  <Spinner className="h-3.5 w-3.5" />
                  {tr("Loading earlier messages…")}
                </span>
              ) : (
                <span className="inline-flex items-center gap-2 rounded-full bg-card/90 px-1 py-0.5 shadow-sm">
                  {older === "failed" && (
                    <span role="alert" className="pl-2 text-xs text-muted-foreground">
                      {tr("Earlier messages did not load.")}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => void loadOlder()}
                    className="rounded-full px-3 py-1 text-xs font-medium text-primary-ink transition-colors hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {older === "failed" ? tr("Try Again") : tr("Load Earlier Messages")}
                  </button>
                </span>
              )}
            </div>
          )}
          {/* One wrapper the tracker can watch grow (a photo filling in). The
              members ride along so a name after @ is drawn as a chip. */}
          <MentionProvider value={mentionCtx}>
          <div ref={contentRef} className="space-y-2.5">
            {timeline.map((item, i) => (
              <React.Fragment key={item.key}>
                {startsNewDay(item.at, timeline[i - 1]?.at) && item.at && (
                  <DayDivider iso={item.at} />
                )}
                {item.kind === "call" ? (
                  <CallLine
                    call={item.call}
                    meId={meId || null}
                    time={timeShort(item.call.started_at)}
                    peer={ch.data?.kind === "DIRECT"
                      ? { groupId: ch.data.group_id, name: channelTitle(ch.data), photo: ch.data.partner_avatar_ref ?? null }
                      : null}
                  />
                ) : item.kind === "event" ? (
                  <GroupEventLine event={item.event} meId={meId || null} time={timeShort(item.event.created_at)} />
                ) : item.kind === "pending" ? (
                  // Each message behind its own boundary: one that cannot be
                  // drawn becomes a short note, not a crashed screen.
                  <MessageGuard resetKey={`pending:${item.pending.client_ref}`} mine>
                  <MessageBubble
                    message={pendingAsMessage(item.pending, meId, channelId)}
                    mine
                    meId={meId}
                    repliedTo={item.pending.reply_to ? byId.get(item.pending.reply_to) || null : null}
                    onReply={() => {}}
                    onForward={() => {}}
                    onChanged={() => {}}
                    links={linkPreviews}
                    pending={{
                      state: item.pending.state,
                      reason: item.pending.reason,
                      onRetry: () => retrySend(item.pending.client_ref),
                      onDiscard: () =>
                        setPending((list) => list.filter((x) => x.client_ref !== item.pending.client_ref)),
                    }}
                  />
                  </MessageGuard>
                ) : (
                  <MessageGuard
                    resetKey={`${item.message.message_id}:${item.message.edited_at || ""}`}
                    mine={!!meId && item.message.sender_user_id === meId}
                  >
                  <MessageBubble
                    message={item.message}
                    mine={!!meId && item.message.sender_user_id === meId}
                    meId={meId}
                    senderName={
                      item.message.sender_user_id
                        ? item.message.sender_name || names.get(item.message.sender_user_id) || tr("Someone")
                        : null
                    }
                    repliedTo={item.message.reply_to_message_id ? byId.get(item.message.reply_to_message_id) || null : null}
                    onEdit={(message) => { if (!composerBusy.current) setEditingMessage(message); }}
                    onReply={(message) => { if (!composerBusy.current) setReplyTo(message); }}
                    onForward={setForwarding}
                    onInfo={setInfoFor}
                    onHistory={setHistoryFor}
                    onSenderOpen={
                      item.message.sender_user_id && item.message.sender_user_id !== meId
                        ? () =>
                            setPersonFor({
                              userId: item.message.sender_user_id as string,
                              initial: { full_name: item.message.sender_name || names.get(item.message.sender_user_id as string) || undefined },
                            })
                        : undefined
                    }
                    onChanged={() => { thread.reload(); onSent(); void refreshAround(item.message.message_id); }}
                    onQuoteOpen={(id) => void jumpTo(id)}
                    flash={flashId === item.message.message_id}
                    links={linkPreviews}
                    revealed={revealedId === item.message.message_id}
                    onToggleReveal={() =>
                      setRevealedId((current) => (current === item.message.message_id ? null : item.message.message_id))
                    }
                    onReacted={() => setRevealedId(null)}
                  />
                  </MessageGuard>
                )}
              </React.Fragment>
            ))}
          </div>
          </MentionProvider>
          </>
        ) : (
          <div className="flex h-full items-center justify-center micro">
            {/* "Say hello" only to someone who can (audit K16). */}
            {can("create") ? tr("No messages yet: say hello.") : tr("No messages yet.")}
          </div>
        )}
      </div>
      <JumpToMention
        count={unreadMentions.length}
        stacked={!latest.atBottom && timeline.length > 0}
        onJump={jumpToMention}
      />
      <JumpToLatest
        show={!latest.atBottom && timeline.length > 0}
        unseen={latest.unseen}
        onJump={() => {
          nearBottom.current = true;
          latest.jump();
        }}
      />

      {typingName && (
        <div className="px-4 pb-1 text-[11px] italic text-muted-foreground">
          {tv("{{name}} is typing…", { name: typingName })}
        </div>
      )}

      <PinnedCallSummary
        drafts={thread.data?.pending_call_summaries || []}
        openCallId={openSummary}
        onOpenChange={setOpenSummary}
        onChanged={() => {
          setOpenSummary(null);
          thread.reload();
          onSent();
        }}
        refreshKey={summaryTick}
      />

      {ch.data?.kind === "AUDITOR" && ch.data.auditor_ended ? (
        <div className="border-t border-border px-4 py-3">
          <Callout tone="info">
            {ch.data.auditor_until
              ? tv("This auditor's access ended on {{date}}. The conversation is kept, read only.", { date: dateFmt(ch.data.auditor_until) })
              : tr("This auditor's access has ended. The conversation is kept, read only.")}
          </Callout>
        </div>
      ) : can("create") && (
      <Composer
        mentionPeople={composerPeople}
        allowMentionAll={!!kind && kind !== "DIRECT"}
        noRecords={ch.data?.kind === "AUDITOR"}
        cleanUp={aiEnabled}
        channelId={channelId}
        editingMessage={editingMessage}
        onBusyChange={(busy) => { composerBusy.current = busy; }}
        onCancelEdit={() => setEditingMessage(null)}
        onEditLast={() => {
          const last = [...msgs].reverse().find((m) => m.sender_user_id === meId && !!m.body && !m.deleted_at);
          if (last) setEditingMessage(last);
        }}
        replyTo={
          replyTo
            ? {
              message_id: replyTo.message_id,
              body: replyTo.body,
              sender: replyTo.sender_user_id
                ? replyTo.sender_name || names.get(replyTo.sender_user_id) || null
                : null,
            }
            : null
        }
        onCancelReply={() => setReplyTo(null)}
        onTyping={setTyping}
        onSent={() => { thread.reload(); onSent(); }}
        onQueue={queueSend}
      />
      )}
      {/* A role that may read and not write is told so, once, where the box
          would be (audit K16): an empty space said nothing about why. */}
      {!can("create") && (
        <p role="note" className="border-t border-border px-4 py-3 text-center text-xs text-muted-foreground">
          {tr("You can read this conversation but not write in it.")}
        </p>
      )}

      <MessageInfoDialog message={infoFor} onClose={() => setInfoFor(null)} />
      {historyFor && <MessageHistoryDialog messageId={historyFor.message_id} onClose={() => setHistoryFor(null)} />}
      {certifying && ch.data && (
        <CertifyDialog
          source={{ kind: "CHAT", groupId: channelId }}
          name={channelTitle(ch.data)}
          lastAt={msgs[msgs.length - 1]?.created_at}
          onClose={() => setCertifying(false)}
        />
      )}
      <PersonCardDialog target={personFor} onClose={() => setPersonFor(null)} />

      <ForwardDialog
        message={forwarding}
        currentChannelId={channelId}
        onClose={() => setForwarding(null)}
        onForwarded={onSent}
      />
    </>
  );
}
