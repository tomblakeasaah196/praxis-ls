/**
 * The rich composer as a NEW MESSAGE, opened from anywhere in the product.
 *
 * ── The gap this closes ─────────────────────────────────────────────────────
 *
 * There are two composers. The rich one (./index.tsx) has drafts, attachments,
 * the undo window, slash commands and the guardrail bar — and it could only be
 * opened as a REPLY, from inside a thread. Every "compose" entry point in the
 * product opened the older modal in `features/comms/mail.tsx`, which cannot
 * attach a file at all.
 *
 * That was invisible until a document needed to be emailed WITH ITS PDF. There
 * was no path: the rich composer could carry the attachment but had no
 * new-message mode, and the modal that had a new-message mode could not carry
 * the attachment.
 *
 * ── Why the mailbox picker lives here and not in the composer ───────────────
 *
 * A reply already knows its mailbox — it is the one the thread arrived on. A
 * new message does not, so somebody has to choose, and the composer should not
 * grow a second identity as a mailbox chooser. This wrapper answers "from
 * where" and hands the composer a decided `connectionId`.
 *
 * Since 27/12/2026 it also answers "in which conversation" (MAIL-1): From, then
 * "Attach to an Existing Conversation", with the same fields as every other
 * window that writes to somebody outside (components/mail/email-sender.tsx).
 */
import * as React from "react";
import { withChunkReload } from "@/lib/chunk-reload";
import { Dialog } from "@/components/ui/dialog";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { Callout } from "@/components/ui/callout";
import { Button } from "@/components/ui/button";
import { useResource } from "@/lib/use-resource";
import { tr, tv } from "@/lib/i18n";
import { serverWords } from "@/lib/server-words";
import { dateTimeFmt } from "@/lib/format";
import * as api from "@/lib/mail-api";
import { conversationsPath } from "@/lib/mail-api-work";
import type { ExtraRecipient } from "./recipient-field";
import { canWriteFrom } from "./can-write-from";
import { useCan } from "@/lib/route-access";
import { SenderFields } from "@/components/mail/email-sender";
import { chooseConversation, useSender } from "@/components/mail/use-email-sender";
import type { MailConversation } from "@/components/conversation-picker";

/** "17:34" today, a date and time otherwise. */
function whenFailed(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const today = new Date();
  const sameDay = d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth() && d.getDate() === today.getDate();
  return sameDay
    ? d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })
    : dateTimeFmt(d);
}

/**
 * One line, at the point of sending, saying the mailbox did not sync and why,
 * with the way to try again. Sending is not blocked by it.
 */
export function SyncWarning({ mailbox, onRetried }: { mailbox: api.Mailbox; onRetried?: () => void }) {
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState<string | null>(null);
  // Retrying is POST /mail/connections/:id/sync, MOD-72 `edit` (audit M12).
  const can = useCan("MOD-72");
  if (mailbox.status !== "ERROR") return null;
  const reason = serverWords(mailbox.last_error || mailbox.last_failure_reason) || tr("No reason was given.");
  const at = whenFailed(mailbox.last_failure_at || mailbox.last_sync_at);
  const retry = async () => {
    setBusy(true);
    setFailed(null);
    try {
      const r = await api.syncConnection(mailbox.email_connection_id);
      if (r && r.error) setFailed(serverWords(r.error));
      else onRetried?.();
    } catch (e) {
      setFailed(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Callout
      tone="warn"
      action={mailbox.kind === "PERSONAL" && can("edit") ? (
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void retry()}>
          {busy ? tr("Syncing…") : tr("Retry Sync")}
        </Button>
      ) : undefined}
    >
      {at
        ? tv("This mailbox did not sync at {{time}}: {{reason}}", { time: at, reason })
        : tv("This mailbox did not sync: {{reason}}", { reason })}
      {failed && <span className="block">{tv("Still failing: {{reason}}", { reason: failed })}</span>}
    </Callout>
  );
}

/* TipTap and ProseMirror are ~150 kB gzipped. A document page that nobody
   emails should not pay for them — same reasoning as thread-view's lazy
   import, and the reason this wrapper is not in the same chunk. */
// Fault 9315b139: through withChunkReload, as every screen is, so an editor
// file an update replaced reloads onto the new version instead of breaking
// the window.
const Composer = React.lazy(
  withChunkReload(() => import("./index").then((m) => ({ default: m.Composer }))),
);

type NewMessageProps = {
  open: boolean;
  onClose: () => void;
  onSent?: () => void;
  /** The draft was thrown away, not sent. Most callers have nothing to do. */
  onDiscarded?: () => void;
  title?: string;
  to?: string[];
  cc?: string[];
  /** Said beside Cc, where people in copy can do more than read: see the composer. */
  copiesHint?: string;
  subject?: string | null;
  /** The record's number, "ACME-SQ-2026-0012: ", that whatever is typed follows. */
  subjectPrefix?: string;
  bodyText?: string | null;
  /** A formatted starting body (a filled recruitment template). */
  bodyHtml?: string | null;
  vaultAttachments?: { vault_id: string; filename?: string | null }[];
  recipientExtras?: ExtraRecipient[];
  /** Files the message to a record — the thread then shows on that record. */
  entityRef?: string | null;
  /** Other records its conversations may be filed under: the client of an invoice, `client:<id>`. */
  conversationRefs?: string[];
  /**
   * Which language the attachment and the covering note came out in.
   *
   * Stated because the control that chose it is on the page BEHIND this dialog.
   * An operator who opens the composer and cannot tell whether the PDF is
   * French has to close it, look, and press Send again — which renders a second
   * document. One line of text is cheaper than that.
   */
  languageNote?: string | null;
  /**
   * A saved draft to reopen, from the Drafts list.
   *
   * It carries its own mailbox, which From opens on: a draft written from
   * billing@ reopening on the personal mailbox, because that one happens to be
   * the default, would change who the message comes from without saying so.
   */
  draft?: api.Draft | null;
  /** What came with that draft when it was begun outside Praxis: its pictures, and files left behind. */
  begunOutside?: api.ContinuedDraft | null;
  /** The newest save was taken from the mailbox instead: the caller opens on it. */
  onReopened?: (from: api.ContinuedDraft) => void;
  /**
   * The mailbox the caller is already working in, if it knows one.
   *
   * The inbox does: a person reading admin@ and pressing Compose means to write
   * from admin@, and it took the mailbox they had chosen on the screen behind
   * this dialog to be a fact about reading only. So the dialog opened on the
   * tenant default instead, silently, and "no matter which mailbox I use it
   * always sends from the default" was an accurate description of the product.
   *
   * A preference, not an instruction: it must still be a CONNECTED mailbox, and
   * the picker below stays offered so the choice can be changed.
   */
  connectionId?: string | null;
};

/** The conversation a kept draft was attached to, as its own row says it. */
function attachedTo(draft: api.Draft | null | undefined, connected: api.Mailbox[]): MailConversation | null {
  const box = connected.find((c) => c.email_connection_id === draft?.email_connection_id);
  if (!draft?.email_thread_id || draft.kind !== "NEW" || !box) return null;
  const subject = draft.subject || "";
  return {
    conversation_id: draft.email_thread_id,
    subject: subject.replace(/^\s*re\s*:\s*/i, "") || null,
    reply_subject: subject,
    connection_id: box.email_connection_id,
    mailbox: box.email_address,
    with: null,
    participants: [],
    to: draft.to_address,
    cc: draft.cc_address,
    preview: null,
    last_message_at: draft.updated_at || "",
  };
}

export function NewMessageDialog(props: NewMessageProps) {
  const { open, onClose, title, draft } = props;
  // `myMailboxes`, not `listConnections`: the latter is the caller's OWN
  // connections only, so a shared mailbox they had been given could be read in
  // the inbox and never chosen here.
  const conns = useResource(() => api.myMailboxes(), []);
  const connected = (conns.data || []).filter(canWriteFrom);

  if (!open) return null;

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={title || (draft ? tr("Continue This Draft") : tr("New Message"))}
    >
      <div className="space-y-3">
        {conns.error && <ErrorState message={conns.error} />}

        {!conns.loading && !connected.length && (
          /* Not an error — nothing is broken, the person simply has no mailbox
             yet. It names the screen that fixes it rather than saying "no
             connections", which is a fact about our schema, not about them. */
          <Callout tone="warn" title={tr("No mailbox connected")}>
            {tr("Connect your mailbox in the Email Setup tab, then send from here.")}
          </Callout>
        )}

        {conns.loading && <LoadingRow label={tr("Finding your mailbox…")} />}

        {connected.length > 0 && (
          // A different draft is a different message: remounting is what
          // re-seeds the editor, whose instance is built once so a keystroke
          // never costs the caret.
          <MessageForm key={draft?.email_draft_id || "new"} {...props} connected={connected} onRetried={conns.reload} />
        )}
      </div>
    </Dialog>
  );
}

function MessageForm({
  onClose,
  onSent,
  onDiscarded,
  to = [],
  cc = [],
  copiesHint,
  subject = null,
  subjectPrefix = "",
  bodyText = null,
  bodyHtml = null,
  vaultAttachments = [],
  recipientExtras = [],
  entityRef = null,
  conversationRefs = [],
  languageNote = null,
  draft = null,
  begunOutside = null,
  onReopened,
  connectionId = null,
  connected,
  onRetried,
}: NewMessageProps & { connected: api.Mailbox[]; onRetried: () => void }) {
  const [choices] = React.useState(() => {
    const usable = (id?: string | null) => (id && connected.some((c) => c.email_connection_id === id) ? id : null);
    return {
      company: null,
      // A reopened draft's own mailbox first (see the `draft` prop), then where
      // the caller already is: the mailbox open on the screen behind this
      // dialog. Checked against the connected list, because a mailbox that has
      // since been disconnected would open a composer that cannot send.
      selected:
        usable(draft?.email_connection_id)
        ?? usable(connectionId)
        ?? (connected.find((c) => c.is_default) ?? connected[0]).email_connection_id,
    };
  });
  const [kept] = React.useState(() => attachedTo(draft, connected));
  const sender = useSender({
    choices: { ...choices, mailboxes: connected.map((c) => ({ id: c.email_connection_id, address: c.email_address, is_default: c.is_default })) },
    suggested: kept,
  });
  /** Under the conversation's own field; the composer's line beside Send may be a screen away. */
  const [refused, setRefused] = React.useState<Record<string, string>>({});
  const chosen = connected.find((c) => c.email_connection_id === sender.mailbox) || null;
  // A reply or a forward kept in Drafts is in its conversation already.
  const isNew = !draft || draft.kind === "NEW";
  const refs = [entityRef || draft?.entity_ref, ...conversationRefs].filter(Boolean).join(",");

  return (
    <>
      <SenderFields sender={sender} attachable={isNew} path={conversationsPath(refs)} errors={refused} />

      {chosen && <SyncWarning mailbox={chosen} onRetried={onRetried} />}

      {languageNote && <p className="text-xs text-muted-foreground">{languageNote}</p>}

      <React.Suspense fallback={<LoadingRow label={tr("Opening the composer…")} />}>
        <div className="rounded-lg border border-border">
          <Composer
            connectionId={sender.mailbox}
            mailboxKind={chosen?.kind || null}
            draft={draft}
            begunOutside={begunOutside}
            onReopened={onReopened}
            kind={draft?.kind || "NEW"}
            attach={{ on: sender.attach, conversation: sender.conversation, onMissing: () => setRefused({ conversation_id: chooseConversation() }) }}
            threadId={isNew ? null : draft?.email_thread_id || null}
            replyToMessageId={draft?.reply_to_message_id || null}
            initialTo={to}
            initialCc={cc}
            copiesHint={copiesHint}
            initialSubject={subject}
            subjectPrefix={subjectPrefix}
            initialBodyText={bodyText}
            initialBodyHtml={bodyHtml}
            initialVaultAttachments={vaultAttachments}
            recipientExtras={recipientExtras}
            entityRef={entityRef}
            onClose={onClose}
            onSent={() => { onSent?.(); onClose(); }}
            onDiscarded={onDiscarded}
          />
        </div>
      </React.Suspense>
    </>
  );
}
