/**
 * Documents beyond the CV, and asking the candidate for the missing ones.
 *
 * Two ways in, one list:
 *
 *   * a recruiter files one (a diploma brought to the interview, a reference
 *     letter that came by email), through the upload engine: a preview the
 *     moment it is picked, a percentage, compression for scans;
 *   * the candidate sends one themselves, from the private checklist link in a
 *     Document Request. It lands here at once, marked as sent by them.
 *
 * Requesting mints the link and fills the Document Request template in one
 * call (the link exists only in that response), and the composer opens on it.
 * A reader with no right to send mail is shown the link itself, once, to pass on:
 * nobody can read it again, so telling them to ask a colleague was a dead end.
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/modal";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { DateField } from "@/components/ui/date-field";
import { Segmented } from "@/components/ui/segmented";
import { Checkbox } from "@/components/ui/checkbox";
import { Pill } from "@/components/ui/pill";
import { Callout } from "@/components/ui/callout";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import { FilePicker, UploadList } from "@/components/ui/image-upload";
import { MoreMenu } from "@/components/ui/more-menu";
import { DropdownItem } from "@/components/ui/dropdown-menu";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { ClipboardIcon } from "@/components/ui/icons";
import { useUpload } from "@/lib/use-upload";
import { fileToDataUrl } from "@/lib/image-compress";
import { useResource, errMsg } from "@/lib/use-resource";
import { dateFmt, dateTimeFmt } from "@/lib/format";
import { useFamilyLanguage } from "@/lib/paper-languages";
import * as api from "@/lib/candidate-api";
import { FilePreview } from "./file-preview";
import { COMMON_DOCUMENTS } from "./stages";

export const DOC_ACCEPT = ".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx";
const MAX_BYTES = 8 * 1024 * 1024;

function AddDocument({ candidateId, onAdded }: { candidateId: string; onAdded: () => void }) {
  const [label, setLabel] = React.useState("");
  const toast = useToast();
  const upload = useUpload<api.CandidateDocument>({
    profile: "document",
    autoStart: false,
    maxBytes: MAX_BYTES,
    send: async (file, ctx) =>
      api.addDocument(
        candidateId,
        { label: label.trim() || file.name, data_url: await fileToDataUrl(file), filename: file.name },
        ctx.onProgress,
      ),
    onAllComplete: () => {
      toast.success(tr("Document added."));
      setLabel("");
      upload.reset();
      onAdded();
    },
  });
  const picked = upload.items.length > 0;
  const uploading = upload.items.some((i) => i.state === "uploading" || i.state === "compressing");

  return (
    <div className="space-y-2 rounded-lg border border-dashed p-3">
      <FilePicker
        accept={DOC_ACCEPT}
        label={tr("Add a Document")}
        onPick={(files) => {
          const f = files && files[0];
          if (!f) return;
          if (!label.trim()) setLabel(f.name.replace(/\.[^.]+$/, ""));
          void upload.pick([f]);
        }}
      />
      <UploadList items={upload.items} onRemove={upload.remove} onRetry={upload.retry} />
      {picked && (
        <div className="flex flex-wrap items-end gap-2">
          <Field label={tr("Name")} htmlFor="cand-doc-label" className="min-w-0 flex-1">
            <Input id="cand-doc-label" value={label} onChange={(e) => setLabel(e.target.value)} placeholder={tr("Diploma")} />
          </Field>
          <Button size="sm" loading={uploading} disabled={uploading} onClick={() => void upload.start()}>
            {tr("Upload")}
          </Button>
        </div>
      )}
    </div>
  );
}

export function RequestDialog({
  candidate,
  canMail,
  onClose,
  onCreated,
}: {
  candidate: api.Candidate;
  /** Whether the reader can send the email that carries the link. */
  canMail: boolean;
  onClose: () => void;
  onCreated: (email: api.FilledEmail, uploadUrl: string) => void;
}) {
  const needsEmail = canMail && !candidate.email;
  const [items, setItems] = React.useState<string[]>([]);
  const [other, setOther] = React.useState("");
  const [due, setDue] = React.useState("");
  const { only } = useFamilyLanguage("STAFF");
  const [picked, setLanguage] = React.useState<"en" | "fr">(candidate.applied_language === "fr" ? "fr" : "en");
  const language = only ?? picked;
  const [message, setMessage] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const extra = other
    .split(/[,\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
  const all = [...items, ...extra];

  async function go() {
    setBusy(true);
    setError(null);
    try {
      const out = await api.requestDocuments(candidate.applicant_id, {
        items: all,
        due_on: due || null,
        message: message.trim() || null,
        language,
      });
      if (!out.request.upload_url) {
        setError(tr("The request was saved, but this workspace has no careers address, so there is no link to send. Set the website address under Settings, then request again."));
        return;
      }
      onCreated(out.email, out.request.upload_url);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={tr("Request Documents")}
      description={tr("The candidate gets a private link where they upload each document. Files land on this page as they arrive, and you are notified when everything is in. The link stops working a week after the due date.")}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {tr("Cancel")}
          </Button>
          <Button loading={busy} disabled={!all.length || busy || needsEmail} onClick={() => void go()}>
            {canMail ? tr("Continue to Email") : tr("Create Link")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {needsEmail && (
          <Callout tone="warn" title={tr("No email address on file")}>
            {tr("The link is sent by email, so the candidate needs an address first.")}
          </Callout>
        )}
        <fieldset className="space-y-1">
          <legend className="mb-1 text-sm font-medium text-foreground">{tr("Documents")}</legend>
          {COMMON_DOCUMENTS.map((d) => (
            <Checkbox
              key={d}
              checked={items.includes(d)}
              onCheckedChange={(on) => setItems((cur) => (on ? [...cur, d] : cur.filter((x) => x !== d)))}
              label={tr(d)}
            />
          ))}
        </fieldset>
        <Field label={tr("Anything Else")} htmlFor="req-other">
          <Input id="req-other" value={other} onChange={(e) => setOther(e.target.value)} placeholder={tr("Driving licence, Medical certificate")} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={tr("Due By")}>
            <DateField value={due} onChange={setDue} min={new Date().toISOString().slice(0, 10)} />
          </Field>
          {!only && (
            <Field label={canMail ? tr("Email Language") : tr("Language")}>
              <Segmented
                label={canMail ? tr("Email Language") : tr("Language")}
                value={language}
                onChange={setLanguage}
                options={[
                  { value: "en", label: "English" },
                  { value: "fr", label: "Français" },
                ]}
              />
            </Field>
          )}
        </div>
        <Field label={tr("Note on the Upload Page")} htmlFor="req-message">
          <Textarea id="req-message" rows={2} value={message} onChange={(e) => setMessage(e.target.value)} placeholder={tr("Scans or clear phone photos are fine.")} />
        </Field>
        {error && <ErrorState message={error} />}
      </div>
    </Dialog>
  );
}

/** The private link, once, for somebody who cannot email it from here. */
export function UploadLinkDialog({ url, onClose }: { url: string; onClose: () => void }) {
  const [copied, setCopied] = React.useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      /* @silent:storage the clipboard is refused in some browsers; the link stays selectable in the field */
    }
  }
  return (
    <Dialog open onClose={onClose} title={tr("Link Ready")} footer={<Button onClick={onClose}>{tr("Done")}</Button>}>
      <div className="space-y-3">
        <Callout tone="info">
          {tr("It is shown only this once. Send it to the candidate yourself, or give it to a colleague who can send email.")}
        </Callout>
        <Field label={tr("Link to Send by Chat")}>
          <div className="flex gap-2">
            <Input aria-label={tr("Link to Send by Chat")} readOnly value={url} onFocus={(e) => e.currentTarget.select()} />
            <Button variant="outline" onClick={() => void copy()}>
              {copied ? tr("Copied") : tr("Copy")}
            </Button>
          </div>
        </Field>
      </div>
    </Dialog>
  );
}

function RequestCard({
  candidateId,
  request,
  canEdit,
  onChanged,
}: {
  candidateId: string;
  request: api.DocumentRequest;
  canEdit: boolean;
  onChanged: () => void;
}) {
  const [confirm, confirmDialog] = useConfirm();
  const toast = useToast();
  const received = request.items.filter((i) => i.received_at).length;
  const expired = request.status === "OPEN" && new Date(request.expires_at).getTime() < Date.now();

  async function cancel() {
    const ok = await confirm({
      title: tr("Cancel this request?"),
      body: tr("The candidate's link stops working straight away. Anything they already sent stays on this page."),
      confirmLabel: tr("Cancel Request"),
      cancelLabel: tr("Keep It Open"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.cancelRequest(candidateId, request.candidate_document_request_id);
      onChanged();
    } catch (e) {
      toast.error(errMsg(e));
    }
  }

  return (
    <li className="rounded-lg border bg-card p-3">
      {confirmDialog}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-foreground">
              {tv("{{done}} of {{total}} received", { done: String(received), total: String(request.items.length) })}
            </span>
            <Pill tone={request.status === "COMPLETE" ? "ok" : request.status === "CANCELLED" || expired ? "mute" : "warn"}>
              {request.status === "COMPLETE" ? tr("Complete") : request.status === "CANCELLED" ? tr("Cancelled") : expired ? tr("Expired") : tr("Waiting")}
            </Pill>
          </div>
          <span className="micro normal-case">
            {tv("Asked {{date}}", { date: dateFmt(request.created_at) })}
            {request.due_on ? ` · ${tv("due {{date}}", { date: dateFmt(request.due_on) })}` : ""}
          </span>
        </div>
        {canEdit && request.status === "OPEN" && !expired && (
          <Button size="sm" variant="ghost" onClick={() => void cancel()}>
            {tr("Cancel")}
          </Button>
        )}
      </div>
      <ul className="mt-2 space-y-1">
        {request.items.map((i) => (
          <li key={i.candidate_document_request_item_id} className="flex items-center gap-2 text-sm">
            <span aria-hidden className={i.received_at ? "text-ok" : "text-muted-foreground"}>
              {i.received_at ? "✓" : "○"}
            </span>
            <span className={i.received_at ? "text-foreground" : "text-muted-foreground"}>{i.label}</span>
            <span className="sr-only">{i.received_at ? tr("received") : tr("not yet received")}</span>
          </li>
        ))}
      </ul>
    </li>
  );
}

export function DocumentsPanel({
  candidate,
  canEdit,
  reloadKey,
  onRequest,
}: {
  candidate: api.Candidate;
  canEdit: boolean;
  reloadKey: number;
  onRequest: () => void;
}) {
  const id = candidate.applicant_id;
  const data = useResource(() => api.listDocuments(id), [id, reloadKey]);
  const [viewing, setViewing] = React.useState<api.CandidateDocument | null>(null);
  const [confirm, confirmDialog] = useConfirm();
  const toast = useToast();
  const docs = data.data?.documents || [];
  const requests = data.data?.requests || [];
  const loadPreview = React.useCallback(
    () => (viewing ? api.documentPreview(id, viewing.candidate_document_id) : Promise.reject(new Error("none"))),
    [id, viewing],
  );

  async function remove(d: api.CandidateDocument) {
    const ok = await confirm({
      title: tv("Remove {{name}}?", { name: d.label }),
      body: tr("It is taken off the candidate's page. The file itself is kept in the document vault."),
      confirmLabel: tr("Remove Document"),
      cancelLabel: tr("Keep It"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.removeDocument(id, d.candidate_document_id);
      toast.success(tr("Document removed."));
      data.reload();
    } catch (e) {
      toast.error(errMsg(e));
    }
  }

  return (
    <div className="space-y-4">
      {confirmDialog}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-foreground">{tr("Documents")}</h2>
        {canEdit && (
          <Button size="sm" variant="outline" icon={<ClipboardIcon width={16} height={16} />} onClick={onRequest}>
            {tr("Request Documents")}
          </Button>
        )}
      </div>
      {canEdit && <AddDocument candidateId={id} onAdded={data.reload} />}
      {data.loading && <LoadingRow />}
      {data.error && <ErrorState message={data.error} />}
      {!data.loading && !data.error && docs.length === 0 && (
        <EmptyState title={tr("No documents yet")} hint={canEdit ? tr("Add one above, or ask the candidate for what is missing.") : undefined} />
      )}
      {docs.length > 0 && (
        <ul className="divide-y rounded-lg border bg-card">
          {docs.map((d) => (
            <li key={d.candidate_document_id} className="flex items-center gap-3 px-3 py-2.5">
              <button
                type="button"
                className="min-w-0 flex-1 text-left"
                onClick={() => setViewing(d)}
              >
                <span className="block truncate text-sm font-medium text-foreground hover:underline">{d.label}</span>
                <span className="block truncate micro normal-case">
                  {d.source === "CANDIDATE"
                    ? tv("Sent by the candidate, {{when}}", { when: dateTimeFmt(d.created_at) })
                    : tv("Added by {{name}}, {{when}}", { name: d.uploaded_by_name || tr("a colleague"), when: dateTimeFmt(d.created_at) })}
                </span>
              </button>
              {d.source === "CANDIDATE" && <Pill tone="blue">{tr("From Candidate")}</Pill>}
              {canEdit && (
                <MoreMenu label={tv("Actions for {{name}}", { name: d.label })}>
                  <DropdownItem onSelect={() => setViewing(d)}>{tr("View")}</DropdownItem>
                  <DropdownItem destructive onSelect={() => void remove(d)}>
                    {tr("Remove")}
                  </DropdownItem>
                </MoreMenu>
              )}
            </li>
          ))}
        </ul>
      )}
      {requests.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold text-foreground">{tr("Requests")}</h3>
          <ul className="space-y-2">
            {requests.map((r) => (
              <RequestCard key={r.candidate_document_request_id} candidateId={id} request={r} canEdit={canEdit} onChanged={data.reload} />
            ))}
          </ul>
        </div>
      )}
      {viewing && (
        <Dialog open onClose={() => setViewing(null)} size="wide" title={viewing.label}>
          <FilePreview
            path={api.documentPath(id, viewing.candidate_document_id)}
            loadPreview={loadPreview}
            filename={viewing.filename || viewing.label}
            title={viewing.label}
          />
        </Dialog>
      )}
    </div>
  );
}
