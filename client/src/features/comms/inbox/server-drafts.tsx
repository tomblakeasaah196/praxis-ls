/**
 * Drafts written outside Praxis: in Outlook, on a phone, on the mail
 * provider's own page (MAI-33, 29/12/2026).
 *
 * They used to be drawn inside the conversation as an email "Sent from another
 * device", once for every save, while the Drafts folder did not show them. Now
 * a conversation holds only what was sent or received, and a draft is in
 * Drafts, once, with the program it was written in.
 *
 * Opening one makes a Praxis draft of it (`continueServerDraft`). The mailbox's
 * own draft stays as it is until the email has really left.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { ChevronIcon } from "@/components/ui/icons";
import { InfoHint } from "@/components/ui/info-hint";
import { Pill } from "@/components/ui/pill";
import { ErrorState } from "@/components/ui/states";
import { useResource } from "@/lib/use-resource";
import { fmtRelative } from "@/lib/format";
import { cn } from "@/lib/cn";
import { tn, tr, tv } from "@/lib/i18n";
import { useCan } from "@/lib/route-access";
import * as api from "@/lib/mail-api";
import { writtenIn } from "./begun-outside";
import { PendingRow } from "./pending-row";
import { useContinueDraft, type OpenDraft } from "./use-continue-draft";

export function ServerDraftRow({ draft: d, busy, onContinue }: {
  draft: api.ServerDraft;
  busy: boolean;
  onContinue: (id: string) => void;
}) {
  // POST /mail/server-drafts/:id/continue is MOD-72 `create`, and the mailbox
  // has to be one this person may write from.
  const may = useCan("MOD-72")("create") && d.may_send;
  const files = d.attachment_names.length;
  return (
    <PendingRow
      title={d.subject || tr("(no subject)")}
      who={d.to_address.join(", ") || tr("No recipient yet")}
      when={d.saved_at ? tv("Saved {{when}}", { when: fmtRelative(d.saved_at) }) : ""}
      onOpen={may && !busy ? () => onContinue(d.email_server_draft_id) : undefined}
      tone={
        <>
          <Pill tone="blue">{writtenIn(d.written_in)}</Pill>
          {files > 0 && <Pill tone="mute">{tn(files, "1 file", "{{n}} files")}</Pill>}
          {d.sent_at ? (
            <Pill tone="warn">
              {d.sent_by_name ? tv("Already sent by {{name}}", { name: d.sent_by_name }) : tr("Already sent from Praxis")}
            </Pill>
          ) : d.continued_by.length > 0 && (
            <Pill tone="warn">{tv("Opened by {{name}}", { name: d.continued_by.join(", ") })}</Pill>
          )}
        </>
      }
      meta={d.body_preview ? <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{d.body_preview}</p> : null}
      actions={may && (
        <Button size="sm" variant="outline" disabled={busy} onClick={() => onContinue(d.email_server_draft_id)}>
          {tr("Continue")}
        </Button>
      )}
    />
  );
}

/**
 * The drafts of the open mailbox that were thrown away in Outlook or another
 * program, above the conversations in Trash. Shut until asked for, and absent
 * when there are none.
 */
export function OldDrafts({ connectionId, onOpen }: { connectionId: string; onOpen: OpenDraft }) {
  const old = useResource(() => api.listServerDrafts({ status: "TRASHED", connectionId }), [connectionId]);
  const [shown, setShown] = React.useState(false);
  const { go, busy, note, dialog } = useContinueDraft(onOpen, old.reload);
  const rows = old.data || [];
  if (old.error) return <ErrorState message={old.error} />;
  if (!rows.length && !note) return null;
  return (
    <section className="shrink-0 overflow-hidden rounded-xl border border-border" aria-label={tr("Old Drafts")}>
      {dialog}
      <div className="flex items-center gap-1.5 px-3 py-2">
        <button
          type="button"
          aria-expanded={shown}
          onClick={() => setShown((s) => !s)}
          className="flex items-center gap-1.5 rounded text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ChevronIcon width={16} height={16} className={cn("transition-transform", shown && "rotate-90")} />
          {tr("Old Drafts")}
          <span className="num text-xs font-normal text-muted-foreground">{rows.length}</span>
        </button>
        <InfoHint label={tr("About old drafts")}>
          {tr("Drafts that are no longer current: deleted in Outlook or another program, saved again since, or finished and sent from Praxis.")}
        </InfoHint>
      </div>
      {note && <p role="status" className="border-t border-border bg-muted px-3 py-2 text-xs">{note}</p>}
      {shown && (
        <ul className="max-h-72 overflow-y-auto border-t border-border">
          {rows.map((d) => (
            <ServerDraftRow key={d.email_server_draft_id} draft={d} busy={busy === d.email_server_draft_id} onContinue={go} />
          ))}
        </ul>
      )}
    </section>
  );
}
