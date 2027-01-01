/**
 * The answer to a message from the website, written and emailed from its page.
 *
 * What was typed is kept when the email is refused: that is when the writer most
 * needs it back. The files go up first, so nobody receives a reply that lacks one.
 */
import * as React from "react";
import { FormButtons } from "@/components/ui/form-buttons";
import { FilePicker, UploadList } from "@/components/ui/image-upload";
import { Input } from "@/components/ui/input";
import { Field, Modal } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toast";
import * as api from "@/lib/enquiry-api";
import { num } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import { errMsg } from "@/lib/use-resource";
import { useUpload } from "@/lib/use-upload";

const BODY_MAX = 20000;

export function EnquiryReplyForm({ enquiry, onClose, onDone }: { enquiry: api.EnquiryRecord; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const id = enquiry.contact_enquiry_id;
  const [subject, setSubject] = React.useState(tv("Re: {{subject}}", { subject: enquiry.subject || enquiry.public_ref || tr("Your message") }));
  const [body, setBody] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  /* Files on the reply (14623): picked and compressed now, uploaded on Send.
     Profile "document": a scan is never tonally corrected. */
  const upload = useUpload<{ doc_id: string }>({
    profile: "document",
    multiple: true,
    maxBytes: 15 * 1024 * 1024,
    autoStart: false,
    send: (file, ctx) => api.stageReplyFile(id, file, { onProgress: ctx.onProgress, signal: ctx.signal }),
  });

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!body.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const staged = upload.items.length ? await upload.start() : { ok: true };
      if (!staged.ok) {
        setError(tr("A file did not upload. Remove it or try again before sending."));
        setBusy(false);
        return;
      }
      const files = upload.items.map((i) => (i.result as { doc_id?: string } | null)?.doc_id).filter((d): d is string => Boolean(d));
      const sent = await api.replyToEnquiry(id, { body, subject, ...(files.length ? { attachment_doc_ids: files } : {}) });
      if (sent?.suppressed) toast.info(tr("The reply is kept here but was not emailed: this space does not write to people outside."));
      else toast.success(tr("Reply sent."));
      onDone();
      onClose();
    } catch (err) {
      setError(errMsg(err));
      setBusy(false);
      // A reply that was refused is in the history too.
      onDone();
    }
  }

  return (
    <Modal open onClose={onClose} size="lg" title={tr("Reply by Email")} description={tr("Sent from your company's support address.")}>
      <form onSubmit={(e) => void send(e)} className="space-y-4">
        <Field label={tr("To")}>
          <Input value={enquiry.email || ""} readOnly disabled />
        </Field>
        <Field label={tr("Subject")}>
          <Input value={subject} maxLength={255} onChange={(e) => setSubject(e.target.value)} />
        </Field>
        <Field label={tr("Message")} required hint={`${num(body.length)} / ${num(BODY_MAX)}`}>
          <Textarea rows={8} value={body} maxLength={BODY_MAX} onChange={(e) => setBody(e.target.value)} placeholder={tr("Write the reply that will be emailed to this person…")} />
        </Field>
        <FilePicker accept=".pdf,.jpg,.jpeg,.png,.webp,.heic,.docx,.xlsx" multiple onPick={upload.pick} label={tr("Attach Files")} />
        <UploadList items={upload.items} onRemove={upload.remove} onRetry={upload.retry} />
        {error ? <ErrorState message={error} /> : null}
        <FormButtons onCancel={onClose} busy={busy || upload.busy} disabled={!body.trim()} saveLabel={tr("Send Reply")} />
      </form>
    </Modal>
  );
}
