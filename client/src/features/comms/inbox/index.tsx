/**
 * The inbox — folder rail, conversation list, conversation view.
 *
 * ── WHAT THIS REPLACES ──────────────────────────────────────────────────────
 *
 * The Mailbox tab's "Threads" table: one row per MESSAGE, in a DataList, with a
 * modal to read one. That was a message log, not an inbox. This is the model
 * PR-1A introduced — conversations, folders discovered from the server, a split
 * between human and machine mail, per-user read state, and search.
 *
 * ── SEARCH IS THE LIST, NOT A MODE ──────────────────────────────────────────
 *
 * One box, and no Search button: the list follows the box a moment after the
 * typing stops, and Enter runs it at once (27 Nov 2026). A second button, "By
 * Meaning", used to sit beside it and answer the same box from a semantic index
 * in a separate panel; it left with the mail simplification of 16 Nov 2026.
 *
 * Typing in the box narrows the same list the folder rail narrows. There is no
 * separate results screen, so every filter, every selection and every bulk
 * action keeps working on a search result exactly as it does on a folder. An
 * inbox that behaves differently once you type in the box is two inboxes to
 * build and two to maintain.
 *
 * ── OPTIMISM IS LIMITED TO WHAT CANNOT LIE ──────────────────────────────────
 *
 * Stars and read state flip locally before the server answers, because the user
 * pressed the button and waiting 200ms to see a star fill reads as broken. Moves
 * do NOT: a move can fail on the mail server, and a conversation that appears to
 * leave a folder and then comes back is worse than one that takes a moment to
 * go. Anything that can genuinely be refused waits for the answer.
 *
 * ── AN ALERT OPENS ITS EMAIL WHERE THE EMAIL IS (owner, 31/12/2026) ─────────
 *
 * `?thread=<id>` on the page's address is an alert that was pressed: in the
 * bell, on the phone or in a pop-up. The screen goes to that email's mailbox and
 * folder, with no search or filter left on, marks its row, opens it and marks it
 * read. It is read off the ROUTER's address each time one appears, because Mail
 * is often open already when the next alert is pressed. See `arrive.ts`.
 */
import * as React from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { pageShell } from "@/lib/layout";
import { tr, tv } from "@/lib/i18n";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { ArrowLeftIcon, PencilIcon, SearchIcon, XIcon } from "@/components/ui/icons";
import { useCommsSurface } from "../drawer/comms-surface";
import { useIsDesktop } from "@/lib/use-media-query";
import { ErrorState } from "@/components/ui/states";
import { SplitPane } from "@/components/ui/split-pane";
import { NewMessageDialog } from "./composer/new-message";
import { canWriteFrom } from "./composer/can-write-from";
import { useResource } from "@/lib/use-resource";
import { getCommsSocket } from "@/lib/comms-socket";
import { reportActionError } from "@/lib/action-error";
import { alertsRead } from "@/lib/alerts-read";
import { useDraftsChanged } from "@/lib/drafts-changed";
import { bringIntoSight, scrollerOf } from "@/lib/in-sight";
import * as api from "@/lib/mail-api";
import { fetchMailPrefs, saveMailArrange, type MailArrange } from "@/lib/preferences";
import { FolderRail, type RailSelection } from "./folder-rail";
import { useFolds, useMailboxRail } from "./mailbox-rail";
import { keepOpened } from "./keep-opened";
import { askedIn, inboxOf, placeOf, withoutAsked, type Asked } from "./arrive";
import { ThreadList } from "./thread-list";
import { ThreadFilter } from "./thread-filter";
import { NEWEST_FIRST, hasLetters } from "./arrange";
import { ThreadArrange } from "./thread-arrange";
import { ThreadView } from "./thread-view";
import { DraftList, OutboxList } from "./pending";
import { OldDrafts } from "./server-drafts";
import { deletionNote } from "./deletion-note";
import { useConfirm } from "@/components/ui/use-confirm";
import { useCan, useCanOpenRoute } from "@/lib/route-access";

const PAGE = 50;

/** How long the box waits after the last keystroke before the list follows
 *  it. Long enough not to fetch on every letter of "demurrage", short enough
 *  that nobody reaches for a Search button that is no longer there. */
export const SEARCH_PAUSE_MS = 700;

/** What an empty list means depends on why it is empty. Say the right thing. */
function emptyHintFor(sel: RailSelection, query: string): string {
  if (sel.all && !query.trim() && !sel.view) return tr("Nothing is unread. New mail from people shows here, whichever address it was sent to.");
  if (query.trim()) return `${tv("Nothing matches “{{typed}}”.", { typed: query.trim() })} ${tr("Try fewer words, or drop an operator like from: or has:.")}`;
  if (sel.view === "STARRED") return tr("Nothing in this folder is flagged.");
  if (sel.view === "MENTIONED") return tr("No email in this folder writes @ and your name.");
  if (sel.view === "UNREAD") return tr("Everything in this folder is read.");
  if (sel.view === "ATTACHMENT") return tr("No conversation in this folder carries a file.");
  if (sel.stream === "SYSTEM") return tr("No automated mail. Carrier notices and system reports will collect here.");
  if (sel.stream === "HUMAN") return tr("No mail from people yet.");
  if (sel.folder === "SENT") return tr("Nothing sent from this mailbox yet.");
  return tr("This folder is empty. If a mailbox was just connected, give the first sync a moment.");
}

export function InboxPage() {
  const mailboxes = useResource(() => api.myMailboxes(), []);
  // Setting a mailbox up is Email Setup's (MOD-64S), its own switch.
  const canOpen = useCanOpenRoute();
  const navigate = useNavigate();
  // Writing a new email is POST /mail/send (or a draft), `create` on MOD-72.
  const can = useCan("MOD-72");
  const [sel, setSel] = React.useState<RailSelection>({ folder: "INBOX", stream: "HUMAN" });
  const [query, setQuery] = React.useState("");
  const [applied, setApplied] = React.useState("");
  // The list follows the box once the typing pauses. Clearing the box is a
  // search too: an empty box shows the folder again.
  React.useEffect(() => {
    if (query === applied) return undefined;
    const t = window.setTimeout(() => setApplied(query), SEARCH_PAUSE_MS);
    return () => window.clearTimeout(t);
  }, [query, applied]);
  // In the drawer (COMMS-02) the phone's layout at any width: dropdowns for the
  // folders, one pane at a time.
  const { compact, inDrawer } = useCommsSurface();
  const isDesktop = useIsDesktop() && !compact;
  /* In the drawer the browser's address belongs to the page underneath, so the
   * open email is kept in the drawer's own address instead, as Chat keeps its
   * conversation: shrinking and enlarging comes back to the same email, and Open
   * Full Page opens it. */
  const at = useLocation();
  const [openId, setOpenId] = React.useState<string | null>(() =>
    inDrawer ? new URLSearchParams(at.search).get("thread") : null,
  );
  /* `&followup=1`, from the 48-hour reminder (MAI-09): the conversation opens
   * with a reply started and the follow-up drafted, for the reader to send,
   * change or drop. Held by conversation, so opening another one clears it. */
  const [followUp, setFollowUp] = React.useState<string | null>(null);
  /* What an alert asked for, until the screen has gone there; then the email it
   * opened, whose row stays in the list. `asOf` is when it was pressed: what is
   * read for it is read again, and not taken from a copy of a minute ago. */
  const [arriving, setArriving] = React.useState<Asked | null>(null);
  const [arrived, setArrived] = React.useState<string | null>(null);
  const [asOf, setAsOf] = React.useState(0);
  React.useEffect(() => {
    const asked = inDrawer ? null : askedIn(at.search);
    if (!asked) return;
    setAsOf(Date.now());
    setOpenId(asked.thread);
    setFollowUp(asked.followUp ? asked.thread : null);
    setArriving(asked);
    navigate({ search: withoutAsked(at.search), hash: at.hash }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inDrawer, at.search]);
  React.useEffect(() => {
    if (!inDrawer || new URLSearchParams(at.search).get("thread") === openId) return;
    navigate({ search: openId ? `?${new URLSearchParams({ thread: openId })}` : "" }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inDrawer, openId]);
  const [composeOpen, setComposeOpen] = React.useState(false);
  /* A draft being continued, from the Drafts list. Separate from `composeOpen`
   * because they are different intents and the dialog is titled differently:
   * "New message" opens a blank one, "Continue this draft" adopts the saved
   * `email_draft_id` so the next autosave updates it rather than forking. */
  const [resuming, setResuming] = React.useState<api.Draft | null>(null);
  /* What came with it, when it was begun in Outlook or on a phone. */
  const [begunOutside, setBegunOutside] = React.useState<api.ContinuedDraft | null>(null);
  const resume = (draft: api.Draft, from?: api.ContinuedDraft) => {
    setBegunOutside(from ?? null);
    setResuming(draft);
  };
  /* Counts up when the drafts may have changed: the lists below are drawn again. */
  const [draftsAt, setDraftsAt] = React.useState(0);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [busy, setBusy] = React.useState(false);
  const [bulkFailures, setBulkFailures] = React.useState<
    { email_thread_id: string; error: string }[]
  >([]);
  /** What a deletion actually did — see `emptyFolder`. */
  const [note, setNote] = React.useState<string | null>(null);
  const [limit, setLimit] = React.useState(PAGE);
  // Local overlay for the two optimistic flags, keyed by thread id. Cleared on
  // every reload, so the server's answer always wins in the end.
  const [flags, setFlags] = React.useState<
    Record<string, { unread_count?: number; is_starred?: boolean }>
  >({});
  /**
   * The three destructive verbs on this screen — bulk delete, delete one, empty
   * a folder — all used to ask with `window.confirm`. One hook serves all three:
   * see components/ui/use-confirm.tsx for why this shape rather than three
   * pieces of dialog state.
   */
  const [confirm, confirmDialog] = useConfirm();

  /* ── THE RAIL IS ALWAYS POINTED AT A MAILBOX ──────────────────────────────
   *
   * Folders, folder counts and the two stream totals all belong to ONE
   * connection — the rail has no "across every mailbox" shape to draw. So the
   * selection starting empty was not a neutral default, it was an empty rail:
   * every person landed on "No folders yet — sync the mailbox to discover
   * them" over a mailbox that had synced fine, and someone with a single
   * mailbox never got out of it, because the mailbox picker only appears once
   * there are two.
   *
   * The mailbox is therefore DERIVED, not stored: whatever the person picked,
   * or their primary mailbox until they pick. Derived rather than written back
   * into `sel` by an effect, so there is no first render with no mailbox and
   * no wasted fetch that answers for nothing. */
  const boxes = React.useMemo(() => mailboxes.data || [], [mailboxes.data]);
  const own = api.primaryMailbox(boxes)?.email_connection_id;
  const several = boxes.length > 1;
  /* ALL UNREAD (MLB-04) is the one list that names no mailbox: the server then
   * answers for every mailbox this person may open. `mailboxId` is still the
   * one they were in, which is what Compose writes from. */
  const all = Boolean(sel.all) && several;
  const mailboxId = sel.connectionId ?? own;
  const connectionId = all ? undefined : mailboxId;

  /* The numbers beside the addresses, for all the mailboxes in one request
   * (MLB-03). With one mailbox its own folders already say it. */
  const unread = useResource(() => (several ? api.unreadMail() : Promise.resolve(null)), [several]);
  /* On a computer each open mailbox reads its own folders in the column. Here
   * they are read for the phone, and for somebody with a single mailbox. */
  const [turn, setTurn] = React.useState(0);
  const railOf = useMailboxRail(all || (isDesktop && several) ? undefined : mailboxId, turn);
  const recount = () => {
    setTurn((n) => n + 1);
    unread.reload();
  };
  useDraftsChanged(recount);

  /* The Filter control narrows the folder that is OPEN: its flag is sent WITH
   * the folder, not instead of it. It used to be a rail row that cut across
   * every folder, which made "Flagged" a place and left nobody able to say
   * which folder they were looking at. See `thread-filter.tsx`. */
  /* The order, per folder and per person (MAI-03). What was chosen just now wins
   * over what was saved, so the list moves at once and not after the save. */
  const prefs = useResource(() => fetchMailPrefs(), []);
  const { isFolded, fold, show } = useFolds(prefs.data?.folded, !prefs.loading, own);
  const [arranged, setArranged] = React.useState<Partial<Record<string, MailArrange>>>({});
  const arrange = arranged[sel.folder] ?? prefs.data?.arrange?.[sel.folder] ?? NEWEST_FIRST;
  const [letter, setLetter] = React.useState<string | null>(null);
  const chooseArrange = (next: MailArrange) => {
    setArranged((cur) => ({ ...cur, [sel.folder]: next }));
    setLetter(null);
    saveMailArrange(sel.folder, next).catch(reportActionError);
  };
  // Another folder is another list: it starts at its beginning.
  React.useEffect(() => { setLetter(null); }, [connectionId, all, sel.folder, sel.stream]);

  /* PRESS B AND IT GOES TO B. Listened for on the page, not the list: somebody
   * who has just chosen "By From" has no row focused yet. Never while a field,
   * a menu or a dialog has the keyboard. */
  const letters = hasLetters(arrange.sort) && !sel.pending;
  React.useEffect(() => {
    if (!letters) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || !/^[a-z]$/i.test(e.key)) return;
      const at = e.target instanceof Element ? e.target : null;
      if (at?.closest("input, textarea, select, [contenteditable=true], [role=menu], [role=dialog]")) return;
      e.preventDefault();
      setLetter(e.key.toUpperCase());
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [letters]);

  /* Pressing All Unread again is opening it again: noted, because nothing else about the list changed. */
  const [visit, setVisit] = React.useState(0);
  const threads = useResource(
    () =>
      api.listThreads({
        q: applied || undefined,
        connection_id: connectionId,
        folder: sel.folder,
        stream: sel.stream,
        starred: sel.view === "STARRED" || undefined,
        unread: all || sel.view === "UNREAD" || undefined,
        has_attachment: sel.view === "ATTACHMENT" || undefined,
        mentioned: sel.view === "MENTIONED" || undefined,
        // Newest first is the server's own order, VIP on top: not asked for.
        ...(arrange.sort === "date" && arrange.dir === "desc" ? {} : arrange),
        starts_at: letters && letter ? letter : undefined,
        limit,
      }),
    [applied, connectionId, all, visit, sel.folder, sel.stream, sel.view, arrange.sort, arrange.dir, letters, letter, limit],
  );

  const thread = useResource(
    () => (openId ? api.getThread(openId) : Promise.resolve(null)),
    [openId, asOf],
  );

  /* The email an alert opened may be further down the folder than the page of
   * the list that was read. Its row is then asked for by itself and stands at
   * the end, where it is in the order: the list holds everything before it. */
  const beyond =
    arrived && !all && !sel.pending && !sel.view && !applied && !letter
      && threads.data && !threads.data.some((t) => t.email_thread_id === arrived)
      ? arrived : null;
  const lone = useResource(
    () => (beyond
      ? api.listThreads({ thread_id: beyond, connection_id: connectionId, folder: sel.folder, stream: sel.stream, limit: 1 })
      : Promise.resolve([])),
    [beyond, visit, connectionId, sel.folder, sel.stream],
  );

  /* Live refresh. The sync worker publishes `mail:new` when it ingests, and the
   * counts in the rail are as stale as the list is — so both reload. */
  const reload = React.useCallback(() => {
    setFlags({});
    setDraftsAt((n) => n + 1);
    threads.reload();
    lone.reload();
    recount();
    if (openId) thread.reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threads, lone, unread, thread, openId]);
  const reloadRef = React.useRef(reload);
  reloadRef.current = reload;
  React.useEffect(() => {
    const s = getCommsSocket();
    const onNew = () => reloadRef.current();
    s.on("mail:new", onNew);
    return () => {
      s.off("mail:new", onNew);
    };
  }, []);

  // Changing what is being listed drops the selection. Keeping a selection
  // across a folder change is how a bulk action lands on rows nobody can see.
  React.useEffect(() => {
    setSelected(new Set());
    setBulkFailures([]);
    setNote(null);
    setLimit(PAGE);
  }, [applied, connectionId, all, visit, sel.folder, sel.stream, sel.view, sel.pending, arrange.sort, arrange.dir, letter]);

  /* In a list of unread mail, what the reader opened stays where it was until
   * the list is opened again (`keep-opened.ts`). This is that memory: a new one
   * for every list, so nothing is carried from one to the next. */
  const hand = React.useMemo(
    () => ({ opened: new Set<string>(), shown: [] as api.Thread[] }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [applied, connectionId, all, visit, sel.folder, sel.stream, sel.view, arrange.sort, arrange.dir, letter],
  );
  const unreadOnly = all || sel.view === "UNREAD";
  const listed = React.useMemo(
    () => (unreadOnly && threads.data ? keepOpened(threads.data, hand.shown, hand.opened) : threads.data || []),
    [threads.data, unreadOnly, hand],
  );
  React.useEffect(() => { hand.shown = listed; }, [hand, listed]);

  const rows = React.useMemo(
    () => [...listed, ...((beyond && lone.data) || [])].map((t) => ({ ...t, ...(flags[t.email_thread_id] || {}) })),
    [listed, beyond, lone.data, flags],
  );

  /* GO WHERE THE EMAIL IS, once it has been read and the mailboxes are known. One
   * that was shared with the reader from a mailbox they are not in has no place
   * in their column: it opens over the list they were on. */
  React.useEffect(() => {
    const opened = thread.data;
    if (!arriving || !mailboxes.data) return;
    if (arriving.thread && !thread.error && opened?.email_thread_id !== arriving.thread) return;
    setArriving(null);
    const place = arriving.thread ? opened && placeOf(opened) : arriving.mailbox && inboxOf(arriving.mailbox);
    if (!place) return;
    if (boxes.some((b) => b.email_connection_id === place.connectionId)) {
      setSel(place);
      setQuery("");
      setApplied("");
      setLetter(null);
      setVisit(asOf);
      setArrived(arriving.thread);
      show(place.connectionId);
    }
    if (opened && arriving.thread) void markRead(arriving.thread, opened.messages.filter((m) => !m.is_read).length);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arriving, mailboxes.data, thread.data, thread.error]);

  /* Both of them in sight: its folder, in a column with several mailboxes open,
   * and its row, in a list longer than the screen. */
  const page = React.useRef<HTMLDivElement>(null);
  const inList = arrived !== null && rows.some((t) => t.email_thread_id === arrived);
  React.useEffect(() => {
    const within = page.current;
    if (!arrived || !within) return;
    within.querySelectorAll<HTMLElement>('[aria-current="true"]').forEach((row) => {
      const box = scrollerOf(row, within);
      if (box) bringIntoSight(box, row);
    });
  }, [arrived, inList, visit]);

  const rail = (compact: boolean) => (
    <FolderRail
      compact={compact}
      mailboxes={boxes}
      folders={railOf.folders}
      foldersKnown={railOf.known}
      selection={{ ...sel, all, connectionId: mailboxId }}
      onChange={(next) => {
        setSel(next);
        setOpenId(null);
        setArrived(null);
        if (!next.all) return;
        setVisit((n) => n + 1);
        unread.reload();
      }}
      humanUnread={railOf.streams.HUMAN}
      systemUnread={railOf.streams.SYSTEM}
      drafts={railOf.drafts}
      outboxWaiting={railOf.outboxWaiting}
      unread={unread.data}
      isFolded={isFolded}
      onFold={fold}
      turn={turn}
      waiting={mailboxes.loading && boxes.length === 0}
    />
  );

  /** `gone`: a conversation that leaves this list if it works, opened or not. */
  async function run(fn: () => Promise<unknown>, gone?: string) {
    setBusy(true);
    try {
      await fn();
      if (gone) hand.opened.delete(gone);
      reload();
    } catch (err) {
      reportActionError(err);
    } finally {
      setBusy(false);
    }
  }

  /** Star and read flip locally first — see the header. */
  function optimistic(id: string, patch: { unread_count?: number; is_starred?: boolean }) {
    setFlags((f) => ({ ...f, [id]: { ...(f[id] || {}), ...patch } }));
  }

  async function star(id: string, on: boolean) {
    optimistic(id, { is_starred: on });
    try {
      await api.setThreadStarred(id, on);
      recount();
    } catch (err) {
      optimistic(id, { is_starred: !on });
      reportActionError(err);
    }
  }

  /** Opening marks read, the way every mail client does. Optimistic, because a
   *  row that stays bold after you clicked it looks like the click was lost. The
   *  reader's alerts about it leave the bell with it, also when the email itself
   *  was read before: a colleague may have handed it over since. */
  async function markRead(id: string, unreadCount: number) {
    if (unreadCount) optimistic(id, { unread_count: 0 });
    try {
      alertsRead(await api.setThreadRead(id, true));
      if (unreadCount) recount();
    } catch (err) {
      if (!unreadCount) return; // @silent:storage only its alert is left, and it can be opened from there
      optimistic(id, { unread_count: unreadCount });
      reportActionError(err);
    }
  }

  function open(id: string) {
    setOpenId(id);
    hand.opened.add(id);
    void markRead(id, rows.find((t) => t.email_thread_id === id)?.unread_count ?? 0);
  }

  async function bulk(op: api.BulkOp, folder?: api.MailFolder) {
    if (!selected.size) return;
    // Deletion is the one bulk verb with no undo, so it is the one that asks.
    // A message sealed into the compliance archive is retained rather than
    // deleted — said here, before, rather than reported afterwards as a
    // surprise.
    if (op === "delete") {
      const n = selected.size;
      const ok = await confirm({
        title: n === 1
          ? tr("Delete 1 conversation for ever?")
          : tv("Delete {{n}} conversations for ever?", { n }),
        body: tr("This cannot be undone. Anything sealed into the compliance archive is kept and will be reported."),
        confirmLabel: n === 1 ? tr("Delete Conversation") : tv("Delete {{n}} Conversations", { n }),
        cancelLabel: tr("Keep Them"),
        destructive: true,
      });
      if (!ok) return;
    }
    setBusy(true);
    setBulkFailures([]);
    setNote(null);
    try {
      const res = await api.bulkThreads({ ids: [...selected], op, folder });
      alertsRead(res);
      setBulkFailures(res.failed || []);
      // Chosen and acted on: a row that was only kept for its reader goes too.
      selected.forEach((id) => hand.opened.delete(id));
      setSelected(new Set());
      if (op === "delete") {
        setNote(deletionNote({ conversations: res.succeeded, kept: res.retained_archived || 0 }));
      }
      reload();
    } catch (err) {
      reportActionError(err);
    } finally {
      setBusy(false);
    }
  }

  /** One conversation, for ever. The retained count is reported, never hidden. */
  async function deleteOne(id: string) {
    const ok = await confirm({
      title: tr("Delete this conversation for ever?"),
      body: tr("This cannot be undone. Anything sealed into the compliance archive is kept."),
      confirmLabel: tr("Delete Conversation"),
      cancelLabel: tr("Keep It"),
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    setNote(null);
    try {
      const res = await api.deleteThread(id);
      // Whole: one conversation went. Part of it kept: say how many messages
      // went and how many stayed, because the conversation is still there.
      setNote(
        res.thread_removed
          ? deletionNote({ conversations: 1 })
          : deletionNote({ messages: res.deleted, kept: res.retained_archived }),
      );
      // Only drop the open thread when the row itself went. A conversation
      // holding sealed messages survives, and closing the pane on it would say
      // "gone" about something that is still there.
      if (res.thread_removed) {
        setOpenId(null);
        hand.opened.delete(id);
      }
      reload();
    } catch (err) {
      reportActionError(err);
    } finally {
      setBusy(false);
    }
  }

  /**
   * Empty Trash or Spam.
   *
   * The report afterwards is the point, not the confirmation before it.
   * `emptyFolder` returns `retained_archived` — the messages under retention
   * that stayed — and a success toast over a partial result would tell somebody
   * their correspondence is gone when it is not.
   */
  async function emptyFolder(folder: "TRASH" | "SPAM") {
    // Only the mailbox on screen, and the question names it (audit M1): this
    // used to empty the folder in every mailbox the person could open.
    if (!connectionId) return;
    const address = boxes.find((b) => b.email_connection_id === connectionId)?.email_address || "";
    const ok = await confirm({
      title: folder === "TRASH"
        ? tv("Empty Trash for {{address}}?", { address })
        : tv("Empty Spam for {{address}}?", { address }),
      body: folder === "TRASH"
        ? `${tr("Every conversation in it is deleted for ever. This cannot be undone. Anything sealed into the compliance archive is kept.")} ${tr("Old drafts are taken off the list too.")}`
        : tr("Every conversation in it is deleted for ever. This cannot be undone. Anything sealed into the compliance archive is kept."),
      confirmLabel: folder === "TRASH" ? tr("Empty Trash") : tr("Empty Spam"),
      cancelLabel: tr("Leave It"),
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    setNote(null);
    try {
      const res = await api.emptyFolder(folder, connectionId);
      setNote(deletionNote({ conversations: res.threads_deleted ?? 0, kept: res.retained_archived, drafts: res.old_drafts || 0 }));
      setBulkFailures(res.failed || []);
      reload();
    } catch (err) {
      reportActionError(err);
    } finally {
      setBusy(false);
    }
  }

  if (mailboxes.error) return <ErrorState message={mailboxes.error} />;

  if (!mailboxes.loading && boxes.length === 0) {
    return (
      <div className={pageShell.wide}>
        <ErrorState
          message={tr("No mailbox is connected to your account yet.")}
          action={
            canOpen("/comms/setup") && (
              // In place, not a full reload of the app (audit M15).
              <Button size="sm" onClick={() => navigate("/comms/setup")}>
                {tr("Set Up My Mailbox")}
              </Button>
            )
          }
        />
      </div>
    );
  }

  // The two panes, drawn side by side on a page and one at a time in the drawer.
  const listPane = (
    <ThreadList
      threads={rows}
      loading={threads.loading}
      error={threads.error}
      activeId={openId}
      selected={selected}
      onSelectedChange={setSelected}
      onOpen={(t) => open(t.email_thread_id)}
      onStar={(t, on) => star(t.email_thread_id, on)}
      onBulk={bulk}
      folder={sel.folder}
      showMailbox={all}
      sort={arrange.sort}
      filter={
        <>
          <ThreadArrange value={arrange} onChange={chooseArrange} letter={letter} onLetter={setLetter} />
          <ThreadFilter
            value={{ view: sel.view }}
            onChange={(next) => {
              setSel((cur) => ({ ...cur, view: next.view }));
              setOpenId(null);
            }}
          />
        </>
      }
      onEmptyFolder={
        // POST /mail/folders/empty is MOD-72 `delete`.
        (sel.folder === "TRASH" || sel.folder === "SPAM") && can("delete") && connectionId
          ? () => emptyFolder(sel.folder as "TRASH" | "SPAM")
          : undefined
      }
      bulkBusy={busy}
      bulkFailures={bulkFailures}
      onLoadMore={() => setLimit((n) => n + PAGE)}
      hasMore={(threads.data || []).length >= limit}
      emptyHint={emptyHintFor({ ...sel, all }, applied)}
    />
  );
  const viewPane = (
    <ThreadView
      thread={thread.data ?? null}
      loading={thread.loading}
      error={thread.error}
      /* The same value the list gets, for the same reason: it decides
         which of Archive and the "Move to" items are real actions
         rather than no-ops. */
      folder={sel.folder}
      busy={busy}
      onClose={() => setOpenId(null)}
      onMove={(folder) =>
        openId && run(() => api.moveThread(openId, folder), openId)
      }
      onStream={(stream) =>
        openId && run(() => api.setThreadStream(openId, stream), openId)
      }
      onToggleRead={(read) =>
        openId && run(() => api.setThreadRead(openId, read).then(alertsRead))
      }
      onDelete={
        openId && (sel.folder === "TRASH" || sel.folder === "SPAM")
          ? () => deleteOne(openId)
          : undefined
      }
      onReplied={reload}
      onLinked={reload}
      followUp={followUp !== null && followUp === openId}
      onFollowUpStarted={() => setFollowUp(null)}
      mailboxes={boxes}
    />
  );

  return (
    /* ── THE HEIGHT CHAIN, AND WHY EVERY CLASS HERE IS `lg:` ────────────────
     *
     * From `lg` up this screen is a three-pane workstation: the folder rail,
     * the conversation list and the reading pane each scroll themselves, and
     * the page does not scroll at all. Below `lg` the panes stack and the page
     * scrolls, which is what the rail is laid out for and what every phone mail
     * client does.
     *
     * The chain runs <main> (already `min-h-0 flex-1 overflow-y-auto`) → the
     * hub's section → this div → the grid → the pane column → `SplitPane` →
     * `ThreadList` / `ThreadView`. A single `height: auto` link anywhere along
     * it and `flex-1` becomes `flex-basis: 0` against an unconstrained parent,
     * every `overflow-y-auto` below stops doing anything, and the panes go back
     * to growing to their content — which is the state this screen shipped in.
     * `min-h-0` on each link is not decoration: a flex item's default
     * `min-height: auto` refuses to shrink below its content, so one missing
     * `min-h-0` pushes the overflow back up to the page.
     */
    // `pb-20` below `lg`: the assistant's floating button sits over the bottom
    // right of a phone, and without room under the last conversation its time
    // and preview were unreachable behind it.
    <div ref={page} className={compact ? "flex flex-col gap-3" : "flex flex-col gap-3 pb-20 lg:min-h-0 lg:flex-1 lg:pb-0"}>
      {confirmDialog}
      {/* The page's NAME, for anything that navigates by heading: a screen
          reader's heading list, the h1-per-page rule the layout gate asserts
          elsewhere, and the browser's own "skip to heading". The mailbox has
          never had one — the hub draws a tab bar and the inbox starts at the
          folder rail — and the right fix is not a <PageHeader>, which would put
          a title and a paragraph back above a list this change spent its whole
          effort getting the chrome off. `sr-only` costs no pixels and the
          registry already has the word. */}
      <h1 className="sr-only">{tr("Mail")}</h1>

      {/* ── ONE COMMAND STRIP ───────────────────────────────────────────────
       *
       * Compose and the search box, on one line. They were two full-width rows
       * — a right-aligned button alone on the first, the search form on the
       * second — under a hub tab bar that was itself a copy of the tab bar six
       * inches above it. Four strips of chrome stood between the top of the
       * screen and the first conversation, and at 1080p that left room for six
       * rows of a fifty-row list.
       *
       * Compose goes FIRST, at the left edge, because it is the only command
       * here that is not about the list: a mail client's write button is the one
       * control people go to without reading, and the far right of a row that
       * also holds a search field is where it is hardest to find. */}
      <div className="flex shrink-0 items-center gap-2">
        {/* Compose is drawn FIRST at desktop, labelled, at the left edge (the
            reason is above). On a phone it is a square pen at the END of the
            search row, the same height as the field, so its right edge lines
            up with the folder dropdown below it: one row for "find or write",
            one row for "where am I" (tenant review, 27 Nov 2026). One button,
            moved by `order`, so there are never two Compose buttons in the
            accessibility tree. */}
        {can("create") && (
        <Button
          size="sm"
          onClick={() => setComposeOpen(true)}
          // Any mailbox this person can write from, ERROR included: a failed
          // sync does not stop a send (see `canWriteFrom`).
          disabled={!boxes.some(canWriteFrom)}
          title={
            boxes.some(canWriteFrom)
              ? tr("Write a new email")
              : tr("Connect a mailbox first")
          }
          aria-label={tr("Compose")}
          icon={<PencilIcon width={16} height={16} />}
          className={compact ? "order-last h-10 w-10 shrink-0 px-0" : "order-last h-10 w-10 shrink-0 px-0 lg:order-first lg:h-9 lg:w-auto lg:px-3"}
        >
          <span className={compact ? "hidden" : "hidden lg:inline"}>{tr("Compose")}</span>
        </Button>
        )}

        {!sel.pending && (
          <form
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              // The keyboard's search key, or Enter: run it now rather than
              // waiting out the pause.
              setApplied(query);
            }}
            className="relative min-w-0 flex-1"
          >
            {/* No Search button. The list follows the box a moment after the
                typing stops (`SEARCH_PAUSE_MS`), and Enter runs it at once. The
                button was a second row on a phone for something the keyboard
                already does. */}
            <SearchIcon
              width={16}
              height={16}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              type="search"
              enterKeyHint="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={tr("Search mail: from:maersk has:attachment demurrage")}
              aria-label={tr("Search mail")}
              className="min-w-0 pl-9 pr-9 [&::-webkit-search-cancel-button]:hidden"
            />
            {(query || applied) && (
              <button
                type="button"
                aria-label={tr("Clear search")}
                title={tr("Clear search")}
                onClick={() => {
                  setQuery("");
                  setApplied("");
                }}
                className="absolute right-1 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <XIcon width={16} height={16} />
              </button>
            )}
          </form>
        )}
      </div>

      <div className={compact ? "grid gap-4" : "grid gap-4 lg:min-h-0 lg:flex-1 lg:grid-cols-[220px_1fr]"}>
        {/* The rail scrolls ITSELF now rather than sticking to the top of a
            scrolling page. `lg:sticky lg:top-4` was the workaround for the
            missing height chain: it kept the rail on screen while the page
            carried everything else past it, and a tenant with thirty labels
            still could not reach the bottom of it. */}
        {/* Below `lg` the rail is two dropdowns on one row, not eight rows
            stacked over the list. Chosen in JavaScript rather than with
            `hidden lg:block`, so a screen reader is not handed two copies of
            every folder. */}
        {isDesktop ? (
          <aside className="lg:min-h-0 lg:overflow-y-auto lg:pr-1">{rail(false)}</aside>
        ) : (
          rail(true)
        )}

        <div className="flex min-w-0 flex-col gap-3 lg:min-h-0">
          {note && (
            <p role="status" className="shrink-0 rounded-md bg-muted px-3 py-2 text-xs">
              {note}
            </p>
          )}

          {/* Neither of these is a conversation, so neither goes through the
              thread list: a draft has no read state, no star, no folder and no
              counterparty yet, and a queued send has a status and an error
              instead. See `pending.tsx`. */}
          {sel.pending === "DRAFTS" && (
            <div className="min-h-0 overflow-y-auto rounded-xl border border-border lg:flex-1">
              <DraftList
                key={draftsAt}
                onOpen={resume}
                connectionId={connectionId}
              />
            </div>
          )}
          {sel.pending === "OUTBOX" && (
            <div className="min-h-0 overflow-y-auto rounded-xl border border-border lg:flex-1">
              <OutboxList connectionId={connectionId} />
            </div>
          )}

          {!sel.pending && !all && sel.folder === "TRASH" && connectionId && (
            <OldDrafts key={`${connectionId}-${draftsAt}`} connectionId={connectionId} onOpen={resume} />
          )}

          {!sel.pending && (compact ? (
            /* The drawer (COMMS-02): one pane at a time, as on a phone, but in
               place rather than in a full-screen sheet over the page. */
            <div className="overflow-hidden rounded-xl border border-border">
              {openId ? (
                <>
                  <button
                    type="button"
                    onClick={() => setOpenId(null)}
                    className="flex w-full items-center gap-2 border-b border-border px-3 py-2 text-left text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <ArrowLeftIcon width={16} height={16} />
                    {tr("Back to Conversations")}
                  </button>
                  {viewPane}
                </>
              ) : (
                listPane
              )}
            </div>
          ) : (
          <SplitPane
              storageKey="comms.inbox"
              label={tr("Conversation list width")}
              defaultSize={380}
              min={280}
              max={620}
              ownHeight
              className="overflow-hidden rounded-xl border border-border lg:min-h-0 lg:flex-1"
              activeKind={tr("Conversation")}
              active={!!openId}
              /* Below `lg` the conversation opens in a full-screen sheet over the
                 list instead of stacking UNDER it. Without `onClose` the panes
                 stacked, so a phone reader tapped a conversation and then
                 scrolled past every other conversation to reach it — the exact
                 case split-pane.tsx documents `onClose` as existing for. The
                 inbox never auto-opens a row, so the sheet cannot cover the list
                 on arrival; a `?thread=` deep link from a push notification is
                 supposed to open it, and does. */
              onClose={() => setOpenId(null)}
              sheetTitle={thread.data?.subject || tr("Conversation")}
          >
            {listPane}
            {/* The pane's eyebrow ("Conversation") stands 1.5rem tall above an open email. At full height the
                pane ran that much past the frame: its last lines were cut, and opening Reply slid the whole
                frame up, over the list's own top line (23/12/2026). */}
            <div className={openId ? "h-full lg:h-[calc(100%-1.5rem)]" : "h-full"}>{viewPane}</div>
          </SplitPane>
          ))}

          {(composeOpen || resuming) && (
            <NewMessageDialog
              open
              draft={resuming}
              begunOutside={begunOutside}
              onReopened={(from) => resume(from.draft, from)}
              // The mailbox this screen is showing. Pressing Compose while
              // reading admin@ means writing from admin@ — the dialog used to
              // open on the tenant default regardless, so a second mailbox could
              // be read from but never, in practice, sent from.
              connectionId={mailboxId}
              onClose={() => {
                setComposeOpen(false);
                // What was being written is in Drafts now, perhaps under another address.
                setDraftsAt((n) => n + 1);
                recount();
                setResuming(null);
              }}
              onDiscarded={() => {
                setResuming(null);
                setSel((cur) => ({ ...cur }));
                reload();
              }}
              onSent={() => {
                setResuming(null);
                // The Drafts list has one fewer row after a send, and the Outbox
                // has one more. Remounting the pane is what refreshes both.
                setSel((cur) => ({ ...cur }));
                reload();
              }}
            />
          )}

          {threads.error && <ErrorState message={threads.error} />}
        </div>
      </div>
    </div>
  );
}
