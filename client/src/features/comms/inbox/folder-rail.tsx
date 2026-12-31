/**
 * The left rail: the mailboxes and their folders. Nothing else.
 *
 * ── ONE FLAT LIST ───────────────────────────────────────────────────────────
 *
 * This rail used to be five collapsible sections (Triage, Views, Not Sent Yet,
 * Folders, My Labels) holding sixteen rows, most of them filters wearing a
 * folder's clothes. The tenant review of 16 Nov 2026 was "managing mail should
 * be the simplest thing ever", and the question that settled it was theirs:
 * "these are filters, right? The most important thing is just the folders."
 *
 * So the rail holds PLACES and only places. Unread, Flagged, Mentioned
 * and With Attachments are filters: they live behind the one Filter control above the
 * conversation list (`thread-filter.tsx`) and narrow whatever folder is open.
 * Labels were removed from Mail altogether (owner, 09/12/2026, audit M7).
 *
 * ── SEVERAL MAILBOXES: A GROUP EACH, AND ALL UNREAD (MLB-03, MLB-04) ─────────
 *
 * Year-end review, 25 Dec 2026. The mailbox was chosen in a dropdown, so what
 * was waiting in the other ones could not be seen without going there. Now
 * every mailbox a person may open is on the column with its unread count,
 * folded or not, and All Unread above them is one list of what is unread in
 * all of them. One mailbox: neither, because there is nothing to choose. The
 * phone keeps its dropdowns, with All Unread as the first choice.
 *
 * All Unread is a place and not a filter: it is the only list that belongs to
 * no mailbox, and it holds the Inboxes only, mail from people.
 *
 * ── WHY NOTICES IS A ROW AND NOT A FILTER ───────────────────────────────────
 *
 * A logistics mailbox receives more machine mail than human mail: carrier
 * notices, backups, tracking updates, delivery reports. Inbox is the mail from
 * people and Notices is the rest, so a client's question is never three
 * screens down. Both are the server's INBOX folder split by `stream`; there is
 * no "Everything" row, because the two rows already are everything.
 *
 * ── ONE DRAFTS ROW, WITH EVERY DRAFT IN IT ──────────────────────────────────
 *
 * It lists `email_draft`, where a draft written HERE lives, and the drafts of
 * the mailbox itself that were written in Outlook or on a phone (MAI-33). The
 * mail server's own DRAFTS folder is not a second row: its drafts are read with
 * the sync and drawn in this one, never as conversations.
 *
 * Its number is how many there are, not how many are unread: a draft is always
 * something left to finish (owner, 31/12/2026: the one folder that said nothing).
 *
 * ── OUTBOX IS ALWAYS THERE (MAI-04, 22/12/2026) ─────────────────────────────
 *
 * It is where a scheduled send waits and where a refused one sits until
 * somebody notices. It used to appear only while it held something, and the
 * tenant's CEO went looking for it, did not find it, and could not tell "empty"
 * from "missing". Empty, it says so when it is opened.
 *
 * ── EVERY COUNT HERE IS THE CALLER'S OWN ────────────────────────────────────
 *
 * `unread_count` comes from `email_message_state` keyed on (message, user).
 * Marie and Paul both work billing@ and see different numbers from the same
 * messages. If a count in this rail ever matches for two different people
 * looking at the same shared mailbox, something has regressed to a column on
 * the message.
 */
import * as React from "react";
import { ChevronIcon } from "@/components/ui/icons";
import { INDEX_ROW_OPEN, IndexRow } from "@/components/ui/index-row";
import { Pill } from "@/components/ui/pill";
import { Select } from "@/components/ui/modal";
import { cn } from "@/lib/cn";
import { tr, trc, tv } from "@/lib/i18n";
import { serverWords } from "@/lib/server-words";
import type { Folder, MailFolder, MailStream, Mailbox, MailboxUnread, UnreadMail } from "@/lib/mail-api";
import { useMailboxRail } from "./mailbox-rail";

/** What the Filter control narrows a folder to; its five choices are Outlook's. */
export type ThreadView = "UNREAD" | "STARRED" | "MENTIONED" | "ATTACHMENT";

export type RailSelection = {
  connectionId?: string;
  /** All Unread: what is unread in every mailbox at once, so no mailbox is asked for. */
  all?: boolean;
  folder: MailFolder;
  stream?: MailStream;
  /**
   * The Filter control's choice (`thread-filter.tsx`). Not drawn by the rail,
   * and choosing a rail row clears it: a filter left on from the last folder
   * hides mail from somebody who has forgotten it is there.
   */
  view?: ThreadView;
  /**
   * The two lists that are not conversations: mail that has not gone anywhere.
   *
   * DRAFTS   The composer's own saved drafts (`email_draft`).
   * OUTBOX   The send queue: scheduled messages still cancellable, and sends
   *          the mail server refused.
   */
  pending?: "DRAFTS" | "OUTBOX";
};

/** The folders drawn under Drafts, in the order every mail client uses. */
const FOLDER_ORDER: MailFolder[] = ["SENT", "ARCHIVE", "SPAM", "TRASH"];

const FOLDER_LABEL: Record<MailFolder, string> = {
  INBOX: "Inbox",
  SENT: "Sent",
  DRAFTS: "Drafts",
  ARCHIVE: "Archive",
  SPAM: "Spam",
  TRASH: "Trash",
};

/** The canonical name, translated as the name of a folder; anything else is the server's own text. */
function folderLabel(f: Folder): string {
  const canonical = FOLDER_LABEL[f.canonical as MailFolder];
  // "Archive" and "Sent" are a button and a status elsewhere.
  if (canonical === "Archive") return trc("Archive", "folder");
  if (canonical === "Sent") return trc("Sent", "folder");
  return canonical ? tr(canonical) : (f.display_name ?? f.provider_path);
}

/** How much is unread. Past 999 the number itself says nothing more. */
function Count({ n }: { n?: number }) {
  if (!n || n < 1) return null;
  return <span className="num shrink-0 text-xs tabular-nums">{n > 999 ? "999+" : n}</span>;
}

function RailButton({
  active,
  onClick,
  children,
  count,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
  count?: number;
}) {
  return (
    // The row every other list in the app marks its open record with: a tinted
    // ground across the whole line and the name in the accent (MAI-06). This one
    // had `bg-primary/10`, which compiles to nothing (see index-row.tsx), so the
    // open folder was only bold, and in dark mode barely that.
    <IndexRow selected={active} onClick={onClick} className="items-center justify-between gap-2 py-1.5">
      <span className="truncate">{children}</span>
      <Count n={count} />
    </IndexRow>
  );
}

/** One place a reader can go: what the rail draws as a row and the phone draws
 *  as an option. Computed once so the two layouts cannot disagree about what
 *  exists, what it counts or which one is open. */
type Place = {
  key: string;
  label: string;
  count?: number;
  active: boolean;
  patch: Partial<RailSelection>;
};

type Counts = { human: number; system: number; drafts: number; outboxWaiting: number };

/** The places of one mailbox. `here`: is the open list one of this mailbox's? */
function placesOf(folders: Folder[], counts: Counts, selection: RailSelection, here: boolean): Place[] {
  const canonical = FOLDER_ORDER.map((key) =>
    folders.find((f) => f.canonical === key),
  ).filter((f): f is Folder => Boolean(f));
  const inFolder = here && !selection.pending;
  return [
    {
      key: "INBOX:HUMAN",
      label: tr("Inbox"),
      count: counts.human,
      active: inFolder && selection.folder === "INBOX" && selection.stream !== "SYSTEM",
      patch: { folder: "INBOX", stream: "HUMAN" },
    },
    {
      key: "INBOX:SYSTEM",
      label: tr("Notices"),
      count: counts.system,
      active: inFolder && selection.folder === "INBOX" && selection.stream === "SYSTEM",
      patch: { folder: "INBOX", stream: "SYSTEM" },
    },
    {
      key: "pending:DRAFTS",
      label: tr("Drafts"),
      count: counts.drafts,
      active: here && selection.pending === "DRAFTS",
      patch: { pending: "DRAFTS" },
    },
    {
      key: "pending:OUTBOX",
      label: tr("Outbox"),
      count: counts.outboxWaiting,
      active: here && selection.pending === "OUTBOX",
      patch: { pending: "OUTBOX" },
    },
    ...canonical.map((f) => ({
      key: f.email_folder_id,
      label: folderLabel(f),
      count: f.unread_count,
      active: inFolder && selection.folder === f.canonical,
      patch: { folder: f.canonical as MailFolder },
    })),
  ];
}

/** What a mailbox's folders have to say for themselves, under them. */
function FolderNotes({ folders, known }: { folders: Folder[]; known: boolean }) {
  return (
    <>
      {known && !folders.some((f) => f.canonical) && (
        // Not an error. Gated on knowing WHICH mailbox, because "this mailbox
        // has no folders" is a claim, and for the half-second before the
        // mailbox list arrives there is no mailbox to make it about.
        <p className="px-2.5 pt-2 text-xs text-muted-foreground">
          {tr("No folders yet. They appear after the mailbox's first sync.")}
        </p>
      )}

      {/* A folder the server refused is worth surfacing here rather than in a
          log: the user is looking at a list that is quietly incomplete. With
          the server's reason, per folder. */}
      {folders.some((f) => f.last_error) && (
        <div className="px-2.5 pt-3">
          <Pill tone="warn">{tr("Some folders did not sync")}</Pill>
          <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
            {folders
              .filter((f) => f.last_error)
              .map((f) => (
                <li key={f.email_folder_id} className="break-words">
                  {tv("{{label}}: {{value}}", { label: folderLabel(f), value: serverWords(f.last_error || "") })}
                </li>
              ))}
          </ul>
        </div>
      )}
    </>
  );
}

/** An open mailbox's own rows. Mounted when it is opened, which is when its folders are asked for. */
function OpenMailbox({
  id,
  connectionId,
  unread,
  selection,
  here,
  onGo,
  turn,
}: {
  id: string;
  connectionId: string;
  unread: MailboxUnread;
  selection: RailSelection;
  here: boolean;
  onGo: (patch: Partial<RailSelection>) => void;
  turn: number;
}) {
  const own = useMailboxRail(connectionId, turn);
  const counts = { human: unread.HUMAN, system: unread.SYSTEM, drafts: own.drafts, outboxWaiting: own.outboxWaiting };
  return (
    <div id={id} className="space-y-0.5 pb-2 pl-3">
      {placesOf(own.folders, counts, selection, here).map((p) => (
        <RailButton key={p.key} active={p.active} onClick={() => onGo(p.patch)} count={p.count}>
          {p.label}
        </RailButton>
      ))}
      {own.error ? (
        <p className="px-2.5 pt-2 text-xs text-muted-foreground">{own.error}</p>
      ) : (
        <FolderNotes folders={own.folders} known={own.known} />
      )}
    </div>
  );
}

/** One mailbox: its address, how much is unread in it, and its folders when it is open. */
function MailboxGroup({
  mailbox,
  unread,
  selection,
  folded,
  onFold,
  onGo,
  turn,
}: {
  mailbox: Mailbox;
  unread: MailboxUnread;
  selection: RailSelection;
  folded: boolean;
  onFold: (folded: boolean) => void;
  onGo: (patch: Partial<RailSelection>) => void;
  turn: number;
}) {
  const id = React.useId();
  const address = mailbox.email_address;
  const here = !selection.all && selection.connectionId === mailbox.email_connection_id;
  return (
    <div>
      <button
        type="button"
        aria-expanded={!folded}
        aria-controls={folded ? undefined : id}
        aria-label={unread.HUMAN > 0 ? tv("{{label}}, {{n}} unread", { label: address, n: unread.HUMAN }) : address}
        title={address}
        onClick={() => onFold(!folded)}
        className={cn(
          "flex w-full items-center gap-1.5 rounded-md py-1.5 pl-1.5 pr-3 text-left text-sm transition-colors",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          unread.HUMAN > 0 ? "font-semibold" : "font-medium",
          // Folded over the list that is open: the address says where the reader is.
          folded && here ? INDEX_ROW_OPEN : "hover:bg-muted",
        )}
      >
        <ChevronIcon
          width={14}
          height={14}
          aria-hidden
          className={cn("shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", folded && "-rotate-90")}
        />
        <span className="min-w-0 flex-1 truncate">{address}</span>
        <Count n={unread.HUMAN} />
      </button>
      {!folded && (
        <OpenMailbox
          id={id}
          connectionId={mailbox.email_connection_id}
          unread={unread}
          selection={selection}
          here={here}
          onGo={onGo}
          turn={turn}
        />
      )}
    </div>
  );
}

/** The phone's word for All Unread in the list of mailboxes. */
const ALL_UNREAD = "ALL_UNREAD";
const NOTHING: MailboxUnread = { HUMAN: 0, SYSTEM: 0 };

export function FolderRail({
  mailboxes,
  folders,
  foldersKnown = true,
  selection,
  onChange,
  humanUnread,
  systemUnread,
  drafts = 0,
  outboxWaiting = 0,
  unread = null,
  isFolded = () => false,
  onFold = () => {},
  turn = 0,
  waiting = false,
  compact = false,
}: {
  mailboxes: Mailbox[];
  /** The folders of the mailbox on screen: the phone's, or a person's only one. */
  folders: Folder[];
  /** Have they been read yet? Until then nothing is said about them. */
  foldersKnown?: boolean;
  selection: RailSelection;
  onChange: (next: RailSelection) => void;
  humanUnread: number;
  systemUnread: number;
  /** How many drafts the mailbox on screen holds. */
  drafts?: number;
  /** Messages in the Outbox that have not gone yet. */
  outboxWaiting?: number;
  /** What is unread in every mailbox, from one request. Asked for only when there are two or more. */
  unread?: UnreadMail | null;
  isFolded?: (connectionId: string) => boolean;
  onFold?: (connectionId: string, folded: boolean) => void;
  /** Moves on when what the open mailboxes show may have changed. */
  turn?: number;
  /** The mailboxes are still being read: one or several is not known, so nothing is drawn that would be swapped. */
  waiting?: boolean;
  /**
   * The phone layout: the mailbox and the folder as two dropdowns on ONE row
   * instead of a column of eight rows. On a phone the rail stacked above the
   * list, and the first conversation started three quarters of the way down
   * the screen (tenant review, 27 Nov 2026). Same places, same counts, same
   * `go()`: only the drawing changes.
   */
  compact?: boolean;
}) {
  /** A rail row is a place: going to one drops the filter and the other list. */
  const go = (patch: Partial<RailSelection>) =>
    onChange({
      ...selection,
      all: undefined,
      stream: undefined,
      pending: undefined,
      view: undefined,
      ...patch,
    });
  const goAllUnread = () => go({ all: true, folder: "INBOX", stream: "HUMAN" });

  const counts = { human: humanUnread, system: systemUnread, drafts, outboxWaiting };
  const places = placesOf(folders, counts, selection, !selection.all);
  const notes = <FolderNotes folders={folders} known={foldersKnown && mailboxes.length > 0} />;

  if (waiting) return <nav aria-label={tr("Mail folders")} aria-busy="true" />;

  if (compact) {
    const current = places.find((p) => p.active) ?? places[0];
    const mailboxValue = selection.connectionId ?? mailboxes[0]?.email_connection_id;
    return (
      <nav aria-label={tr("Mail folders")}>
        <div className="flex items-center gap-2">
          {/* One mailbox: no picker, and the folder takes the whole row. */}
          {mailboxes.length > 1 && (
            <Select
              aria-label={tr("Mailbox")}
              className="min-w-0 flex-1 truncate"
              value={selection.all ? ALL_UNREAD : mailboxValue}
              onChange={(e) =>
                e.target.value === ALL_UNREAD
                  ? goAllUnread()
                  : go({ connectionId: e.target.value, folder: "INBOX", stream: "HUMAN" })
              }
            >
              <option value={ALL_UNREAD}>
                {unread?.all ? `${tr("All Unread")} · ${unread.all}` : tr("All Unread")}
              </option>
              {mailboxes.map((m) => (
                <option key={m.email_connection_id} value={m.email_connection_id}>
                  {m.email_address}
                </option>
              ))}
            </Select>
          )}
          {/* All Unread is one list, not a mailbox with folders in it. */}
          {!selection.all && (
            <Select
              aria-label={tr("Folder")}
              className="min-w-0 flex-1"
              value={current.key}
              onChange={(e) => {
                const next = places.find((p) => p.key === e.target.value);
                if (next) go(next.patch);
              }}
            >
              {places.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.count ? `${p.label} · ${p.count}` : p.label}
                </option>
              ))}
            </Select>
          )}
        </div>
        {!selection.all && notes}
      </nav>
    );
  }

  /* TWO MAILBOXES OR MORE (MLB-03): every one of them, each a group that folds,
   * with All Unread above them (MLB-04). There is no mailbox to choose first. */
  if (mailboxes.length > 1) {
    return (
      <nav aria-label={tr("Mail folders")} className="space-y-0.5">
        <div className="pb-2">
          <RailButton active={Boolean(selection.all)} onClick={goAllUnread} count={unread?.all}>
            {tr("All Unread")}
          </RailButton>
        </div>
        {mailboxes.map((m) => (
          <MailboxGroup
            key={m.email_connection_id}
            mailbox={m}
            unread={unread?.mailboxes?.[m.email_connection_id] ?? NOTHING}
            selection={selection}
            folded={isFolded(m.email_connection_id)}
            onFold={(folded) => onFold(m.email_connection_id, folded)}
            onGo={(patch) => go({ connectionId: m.email_connection_id, ...patch })}
            turn={turn}
          />
        ))}
      </nav>
    );
  }

  return (
    <nav aria-label={tr("Mail folders")} className="space-y-0.5">
      {places.map((p) => (
        <RailButton key={p.key} active={p.active} onClick={() => go(p.patch)} count={p.count}>
          {p.label}
        </RailButton>
      ))}

      {notes}
    </nav>
  );
}
