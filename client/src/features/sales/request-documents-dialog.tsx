/**
 * Request Documents (lead record, the ⋯ menu): tick what to ask for, then the
 * Praxis composer opens with the email written, in the company's language,
 * bound to the lead.
 *
 * The checklist is the client activation set Master Data already keeps (the
 * documents a client must have on file), so what Sales asks for is what the
 * client record will need. A document the client already holds is marked On
 * File and left unticked. The reply lands on the lead's Activity, and its
 * attachments are filed on a request from that request's Attachments.
 */
import * as React from "react";
import { tr } from "@/lib/i18n";
import { errMsg, useResource } from "@/lib/use-resource";
import { useFamilyLanguage } from "@/lib/paper-languages";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Pill } from "@/components/ui/pill";
import { Segmented } from "@/components/ui/segmented";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { NewMessageDialog } from "@/features/comms/inbox/composer/new-message";
import { fetchDocumentRequest, type DocumentRequest, type LeadRecord } from "@/lib/lead-api";

type Lang = "en" | "fr";

export function RequestDocumentsDialog({
  open,
  lead,
  onClose,
  onSent,
}: {
  open: boolean;
  lead: LeadRecord;
  onClose: () => void;
  onSent: () => void;
}) {
  const res = useResource<DocumentRequest | null>(
    () => (open ? fetchDocumentRequest(lead.lead_id) : Promise.resolve(null)),
    [open, lead.lead_id],
  );
  const [picked, setPicked] = React.useState<Set<string>>(new Set());
  const { only } = useFamilyLanguage("BUSINESS");
  const [chosen, setLang] = React.useState<Lang>("en");
  const lang = only ?? chosen;
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [mail, setMail] = React.useState<{ subject: string; html: string; text: string } | null>(null);
  const [composing, setComposing] = React.useState(false);

  React.useEffect(() => {
    if (!res.data) return;
    setPicked(new Set(res.data.picked));
    setLang(res.data.language);
    setError(null);
  }, [res.data]);

  const d = res.data;
  const toggle = (id: string) =>
    setPicked((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  async function write() {
    setBusy(true);
    setError(null);
    try {
      const out = await fetchDocumentRequest(lead.lead_id, { ids: [...picked], language: lang });
      setMail(out.email);
      setComposing(true);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  if (composing) {
    return (
      <NewMessageDialog
        open
        title={tr("Request Documents")}
        to={lead.email ? [lead.email] : []}
        subject={mail?.subject || null}
        bodyText={mail?.text || null}
        bodyHtml={mail?.html || null}
        entityRef={`lead:${lead.lead_id}`}
        onClose={() => {
          setComposing(false);
          onClose();
        }}
        onSent={() => {
          setComposing(false);
          onSent();
          onClose();
        }}
      />
    );
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={tr("Request Documents")}
      description={tr("Tick what to ask for. The email opens ready to send, and the reply comes back to this company.")}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {tr("Cancel")}
          </Button>
          <Button onClick={() => void write()} loading={busy} disabled={busy || !d || picked.size === 0}>
            {tr("Write Email")}
          </Button>
        </div>
      }
    >
      {res.loading && !d ? (
        <LoadingRow label={tr("Loading…")} />
      ) : res.error ? (
        <ErrorState message={res.error} />
      ) : d && d.documents.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {tr("No document is set as required for clients yet. Set them in Master Data under Document Types.")}
        </p>
      ) : d ? (
        <div className="space-y-4">
          <ul className="space-y-2">
            {d.documents.map((doc) => (
              <li key={doc.document_type_id} className="flex items-center justify-between gap-3">
                <Checkbox
                  checked={picked.has(doc.document_type_id)}
                  onCheckedChange={() => toggle(doc.document_type_id)}
                  label={doc.name}
                />
                {doc.on_file ? <Pill tone="ok">{tr("On File")}</Pill> : null}
              </li>
            ))}
          </ul>
          {!only && (
            <Segmented<Lang>
              label={tr("Language")}
              value={lang}
              onChange={setLang}
              options={[
                { value: "en", label: tr("English") },
                { value: "fr", label: tr("Français") },
              ]}
            />
          )}
          {!lead.email ? <p className="text-sm text-muted-foreground">{tr("This company has no email yet: add the address in the email.")}</p> : null}
        </div>
      ) : null}
      {error ? <ErrorState message={error} /> : null}
    </Dialog>
  );
}
