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
 */
import * as React from "react";
import { withChunkReload } from "@/lib/chunk-reload";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/modal";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { Callout } from "@/components/ui/callout";
import { Button } from "@/components/ui/button";
import { useResource } from "@/lib/use-resource";
import { tr, tv } from "@/lib/i18n";
import { serverWords } from "@/lib/server-words";
import { dateTimeFmt } from "@/lib/format";
import * as api from "@/lib/mail-api";
import type { ExtraRecipient } from "./recipient-field";
import { canWriteFrom } from "./can-write-from";
import { useCan } from "@/lib/route-access";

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

export function NewMessageDialog({
  open,
  onClose,
  onSent,
  onDiscarded,
  title,
  to = [],
  cc = [],
  subject = null,
  subjectPrefix = "",
  bodyText = null,
  bodyHtml = null,
  vaultAttachments = [],
  recipientExtras = [],
  entityRef = null,
  languageNote = null,
  draft = null,
  connectionId = null,
}: {
  open: boolean;
  onClose: () => void;
  onSent?: () => void;
  /** The draft was thrown away, not sent. Most callers have nothing to do. */
  onDiscarded?: () => void;
  title?: string;
  to?: string[];
  cc?: string[];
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
   * It carries its own mailbox, so the picker below is skipped rather than
   * offered: a draft written from billing@ reopening on the personal mailbox,
   * because that one happens to be the default, would change who the message
   * comes from without saying so.
   */
  draft?: api.Draft | null;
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
}) {
  // `myMailboxes`, not `listConnections`: the latter is the caller's OWN
  // connections only, so a shared mailbox they had been given could be read in
  // the inbox and never chosen here.
  const conns = useResource(() => api.myMailboxes(), []);
  const connected = (conns.data || []).filter(canWriteFrom);
  const [connId, setConnId] = React.useState("");
  const chosen = connected.find((c) => c.email_connection_id === connId) || null;

  React.useEffect(() => {
    if (connId) return;
    const usable = (id?: string | null) =>
      (id && connected.some((c) => c.email_connection_id === id) ? id : "");
    const preferred =
      // A reopened draft's own mailbox first — see the `draft` prop.
      usable(draft?.email_connection_id)
      // Then where the caller already is: the mailbox open on the screen behind
      // this dialog. Checked against the connected list, because a mailbox that
      // has since been disconnected would otherwise seed a composer that cannot
      // send and a picker showing a value it does not have.
      || usable(connectionId)
      || connected.find((c) => c.is_default)?.email_connection_id
      || connected[0]?.email_connection_id
      || "";
    if (preferred) setConnId(preferred);
  }, [connected, connId, connectionId, draft?.email_connection_id]);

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

        {/* A reopened draft too: it opens on the mailbox it was kept with, and
            nothing said which one until it had been sent from there. */}
        {connected.length > 1 && (
          <Field label={tr("From Mailbox")}>
            <Select value={connId} onChange={(e) => setConnId(e.target.value)}>
              {connected.map((c) => (
                <option key={c.email_connection_id} value={c.email_connection_id}>
                  {c.email_address}{c.is_default ? ` (${tr("default")})` : ""}
                </option>
              ))}
            </Select>
          </Field>
        )}

        {chosen && <SyncWarning mailbox={chosen} onRetried={conns.reload} />}

        {languageNote && (
          <p className="text-xs text-muted-foreground">{languageNote}</p>
        )}

        {conns.loading && <LoadingRow label={tr("Finding your mailbox…")} />}

        {connId && (
          <React.Suspense fallback={<LoadingRow label={tr("Opening the composer…")} />}>
            <div className="rounded-lg border border-border">
              <Composer
                // A different draft is a different message: remounting is what
                // re-seeds the editor, whose instance is built once so a
                // keystroke never costs the caret.
                key={draft?.email_draft_id || "new"}
                connectionId={connId}
                mailboxKind={chosen?.kind || null}
                draft={draft}
                kind={draft?.kind || "NEW"}
                threadId={draft?.email_thread_id || null}
                replyToMessageId={draft?.reply_to_message_id || null}
                initialTo={to}
                initialCc={cc}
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
        )}
      </div>
    </Dialog>
  );
}
