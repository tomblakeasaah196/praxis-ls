/**
 * "Received by Email" on Client 360 › Documents (owner's test, 31/12/2026).
 *
 * The files attached to the client's emails, and to those of the lead it came
 * from, that nobody has dealt with. Match opens Add Document with the file and
 * its likely type already in; Not a Document takes it off the list.
 *
 * Whoever may open the client sees the files. Who wrote and the way to the email
 * come from the server only for a reader who may open that email.
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { errMsg, useList } from "@/lib/use-resource";
import { dateFmt, fileSizeFmt } from "@/lib/format";
import { useCan } from "@/lib/route-access";
import { dismissEmailPaper, emailPaperPreview, emailPapersPath, type EmailPaper } from "@/lib/compliance-api";
import { AccessLink } from "@/components/ui/access-link";
import { VaultPreviewDialog, type VaultPreviewDocument } from "@/components/vault-preview-dialog";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/states";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";

/** The first files, then all of them on a click: an old client can have dozens. */
const FIRST = 5;

export function ClientEmailPapers({
  clientId,
  typeOptions,
  onMatch,
}: {
  clientId: string;
  typeOptions: { value: string; label: string }[];
  /** Opens Add Document with this file. `done` is called once it is matched. */
  onMatch: (paper: EmailPaper, done: () => void) => void;
}) {
  const can = useCan("MOD-03");
  const { rows, error, reload } = useList<EmailPaper>(emailPapersPath(clientId));
  const [confirm, confirmDialog] = useConfirm();
  const toast = useToast();
  const [all, setAll] = React.useState(false);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [viewing, setViewing] = React.useState<VaultPreviewDocument | null>(null);

  if (error) return <ErrorState message={error} />;
  if (!rows?.length) return confirmDialog;

  async function dismiss(paper: EmailPaper) {
    const yes = await confirm({
      title: tr("Not one of the client's documents?"),
      body: tv("{{file}} leaves this list and is not proposed again. The email keeps it.", { file: paper.filename }),
      confirmLabel: tr("Not a Document"),
    });
    if (!yes) return;
    setBusy(paper.email_attachment_id);
    try {
      await dismissEmailPaper(clientId, paper.email_attachment_id);
    } catch (e) {
      // Refused because a colleague was faster: the list below says what is left.
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
      reload();
    }
  }

  const shown = all ? rows : rows.slice(0, FIRST);
  return (
    <section className="space-y-2" aria-labelledby={`email-papers-${clientId}`}>
      <h5 id={`email-papers-${clientId}`} className="text-sm font-semibold text-foreground">
        {tr("Received by Email")}
      </h5>
      <ul className="divide-y rounded-xl border bg-card">
        {shown.map((p) => {
          const type = typeOptions.find((t) => t.value === p.suggested_document_type_id)?.label;
          return (
            <li key={p.email_attachment_id} className="flex flex-wrap items-center gap-3 p-3">
              <div className="min-w-0 flex-1 basis-52">
                <p className="break-words text-sm font-semibold text-foreground">{p.filename}</p>
                <p className="mt-0.5 break-words text-xs text-muted-foreground">
                  {[
                    tv("Received {{date}}", { date: dateFmt(p.received_at) }),
                    p.email ? tv("from {{who}}", { who: p.email.from }) : null,
                    p.size_bytes ? fileSizeFmt(p.size_bytes) : null,
                    p.answers_request ? tr("Answers your request") : null,
                    type ? tv("Probably {{type}}", { type: type }) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                {p.email ? (
                  <AccessLink
                    to={`/comms/mail?thread=${encodeURIComponent(p.email.thread_id)}`}
                    className="mt-1 inline-block text-xs font-medium text-primary-ink hover:underline"
                  >
                    {tr("Open the Email")}
                  </AccessLink>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="ghost" onClick={() => setViewing(emailPaperPreview(clientId, p))}>
                  {tr("View")}
                </Button>
                {can("edit") ? (
                  <Button size="sm" variant="outline" loading={busy === p.email_attachment_id} onClick={() => void dismiss(p)}>
                    {tr("Not a Document")}
                  </Button>
                ) : null}
                {can("create") && can("edit") ? (
                  <Button size="sm" disabled={busy === p.email_attachment_id} onClick={() => onMatch(p, reload)}>
                    {tr("Match")}
                  </Button>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
      {rows.length > FIRST && !all ? (
        <Button size="sm" variant="ghost" onClick={() => setAll(true)}>
          {tv("Show All {{n}}", { n: rows.length })}
        </Button>
      ) : null}
      <VaultPreviewDialog document={viewing} onClose={() => setViewing(null)} />
      {confirmDialog}
    </section>
  );
}
