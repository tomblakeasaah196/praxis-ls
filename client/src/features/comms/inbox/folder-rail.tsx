/**
 * The left rail: the mailbox picker and the folders. Nothing else.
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
 * ── WHY NOTICES IS A ROW AND NOT A FILTER ───────────────────────────────────
 *
 * A logistics mailbox receives more machine mail than human mail: carrier
 * notices, backups, tracking updates, delivery reports. Inbox is the mail from
 * people and Notices is the rest, so a client's question is never three
 * screens down. Both are the server's INBOX folder split by `stream`; there is
 * no "Everything" row, because the two rows already are everything.
 *
 * ── DRAFTS IS THE COMPOSER'S OWN ────────────────────────────────────────────
 *
 * There is exactly one Drafts row and it lists `email_draft`, where a draft
 * written HERE lives. The mail server's canonical DRAFTS folder is not drawn:
 * we do no provider draft sync (Q11), so it is precisely where our drafts are
 * NOT, and offering both was two rows called Drafts with one of them empty.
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
import { IndexRow } from "@/components/ui/index-row";
import { Pill } from "@/components/ui/pill";
import { Field, Select } from "@/components/ui/modal";
import { tr, trc, tv } from "@/lib/i18n";
import { serverWords } from "@/lib/server-words";
import type { Folder, MailFolder, MailStream, Mailbox } from "@/lib/mail-api";

/** What the Filter control narrows a folder to; its five choices are Outlook's. */
export type ThreadView = "UNREAD" | "STARRED" | "MENTIONED" | "ATTACHMENT";

export type RailSelection = {
  connectionId?: string;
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
    // ground across the whole line and the rail at its edge (MAI-06). This one
    // had `bg-primary/10`, which compiles to nothing (see index-row.tsx), so the
    // open folder was only bold, and in dark mode barely that.
    <IndexRow selected={active} onClick={onClick} className="items-center justify-between gap-2 py-1.5">
      <span className="truncate">{children}</span>
      {count !== undefined && count > 0 && (
        <span className="num shrink-0 text-xs tabular-nums">{count}</span>
      )}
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

export function FolderRail({
  mailboxes,
  folders,
  selection,
  onChange,
  humanUnread,
  systemUnread,
  outboxWaiting = 0,
  compact = false,
}: {
  mailboxes: Mailbox[];
  folders: Folder[];
  selection: RailSelection;
  onChange: (next: RailSelection) => void;
  humanUnread: number;
  systemUnread: number;
  /** Messages in the Outbox that have not gone yet. */
  outboxWaiting?: number;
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
      stream: undefined,
      pending: undefined,
      view: undefined,
      ...patch,
    });

  const canonical = FOLDER_ORDER.map((key) =>
    folders.find((f) => f.canonical === key),
  ).filter((f): f is Folder => Boolean(f));
  const synced = folders.some((f) => f.canonical);
  const inFolder = !selection.pending;

  const places: Place[] = [
    {
      key: "INBOX:HUMAN",
      label: tr("Inbox"),
      count: humanUnread,
      active: inFolder && selection.folder === "INBOX" && selection.stream !== "SYSTEM",
      patch: { folder: "INBOX", stream: "HUMAN" },
    },
    {
      key: "INBOX:SYSTEM",
      label: tr("Notices"),
      count: systemUnread,
      active: inFolder && selection.folder === "INBOX" && selection.stream === "SYSTEM",
      patch: { folder: "INBOX", stream: "SYSTEM" },
    },
    {
      key: "pending:DRAFTS",
      label: tr("Drafts"),
      active: selection.pending === "DRAFTS",
      patch: { pending: "DRAFTS" },
    },
    {
      key: "pending:OUTBOX",
      label: tr("Outbox"),
      count: outboxWaiting,
      active: selection.pending === "OUTBOX",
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

  const mailboxValue = selection.connectionId ?? mailboxes[0]?.email_connection_id;
  const pickMailbox = (connectionId: string) =>
    go({ connectionId, folder: "INBOX", stream: "HUMAN" });

  const notes = (
    <>
      {!synced && mailboxes.length > 0 && (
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

  if (compact) {
    const current = places.find((p) => p.active) ?? places[0];
    return (
      <nav aria-label={tr("Mail folders")}>
        <div className="flex items-center gap-2">
          {/* One mailbox: no picker, and the folder takes the whole row. */}
          {mailboxes.length > 1 && (
            <Select
              aria-label={tr("Mailbox")}
              className="min-w-0 flex-1 truncate"
              value={mailboxValue}
              onChange={(e) => pickMailbox(e.target.value)}
            >
              {mailboxes.map((m) => (
                <option key={m.email_connection_id} value={m.email_connection_id}>
                  {m.email_address}
                </option>
              ))}
            </Select>
          )}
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
        </div>
        {notes}
      </nav>
    );
  }

  return (
    <nav aria-label={tr("Mail folders")} className="space-y-0.5">
      {/* A person with one mailbox should not be asked to choose it, but the
          rail is still SCOPED to that mailbox whether or not the picker is
          drawn. There is no "all my mailboxes" option, because there is no such
          rail to draw: folders and their counts belong to one connection. */}
      {mailboxes.length > 1 && (
        <div className="pb-2">
          <Field label={tr("Mailbox")}>
            <Select value={mailboxValue} onChange={(e) => pickMailbox(e.target.value)}>
              {mailboxes.map((m) => (
                <option key={m.email_connection_id} value={m.email_connection_id}>
                  {m.email_address}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      )}

      {places.map((p) => (
        <RailButton key={p.key} active={p.active} onClick={() => go(p.patch)} count={p.count}>
          {p.label}
        </RailButton>
      ))}

      {notes}
    </nav>
  );
}
