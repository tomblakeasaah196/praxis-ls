/**
 * My HR › Documents (15/12/2026): every paper on the signed-in person's record
 * and every request HR made of them, in ONE list, and the way to send a paper.
 *
 * The owner's brief was "good and lean": one tab, one list, no extra pages.
 * What waits on the person comes first (a paper HR asked for, or sent back
 * with a reason), then every paper on file with its status, newest first.
 *
 * His three answers, the same day:
 *   1. Every file on their own record opens and downloads. The preview reads
 *      it through `/employees/mine/papers/:id`, which checks it is theirs, so
 *      no vault grant is needed (hr-api `myPaperBase`).
 *   2. They may send a paper nobody asked for (Add Document). It lands To
 *      Check for HR like an answer to a request.
 *   3. A simple status per paper, and the reason HR gave when it sent one
 *      back. Nothing else HR wrote reaches this screen; the server's answer is
 *      an allow-list (employees.papers.self.js).
 *
 * The upload is the engine's deferred one: the file is previewed and
 * compressed the moment it is picked, and sent with its expiry date on Send,
 * with a percentage until the server has it.
 */
import * as React from "react";
import { tr, trc, tv } from "@/lib/i18n";
import { documentTypeName } from "@/lib/names";
import { errMsg } from "@/lib/use-resource";
import { dateFmt } from "@/lib/format";
import * as hrApi from "@/lib/hr-api";
import { useUpload } from "@/lib/use-upload";
import { Pill, type Tone } from "@/components/ui/pill";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { Modal, Field, Select } from "@/components/ui/modal";
import { DateField } from "@/components/ui/date-field";
import { FilePicker, UploadList } from "@/components/ui/image-upload";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { VaultPreviewDialog, type VaultPreviewDocument } from "@/components/vault-preview-dialog";
import { waitingOnMe } from "./my-documents-model";

/** What the server takes for a staff paper: a scan, a photograph or a Word file. */
const PAPER_ACCEPT = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
].join(",");
/** Mirrors UPLOAD_MAX_BYTES in employees.papers.service.js. */
const PAPER_MAX_BYTES = 8 * 1024 * 1024;

const PAPER_STATUS_LABEL: Record<hrApi.MyPaperStatus, string> = {
  ACCEPTED: "Accepted",
  TO_CHECK: "To Check",
  SENT_BACK: "Sent Back",
  EXPIRING: "Expiring",
  EXPIRED: "Expired",
};
const PAPER_TONE: Record<hrApi.MyPaperStatus, Tone> = {
  ACCEPTED: "ok",
  TO_CHECK: "blue",
  SENT_BACK: "bad",
  EXPIRING: "warn",
  EXPIRED: "bad",
};


/** What the Send dialog is sending: an answer to a request, or a paper of the person's choosing. */
type Sending = { request: hrApi.MyPaperRequest } | { typeId: string | null };

type PapersRes = {
  data?: hrApi.MyPapers | null;
  error?: string | null;
  loading?: boolean;
  reload: () => void;
};

export function MyDocumentsTab({ res, canWrite }: { res: PapersRes; canWrite: boolean }) {
  const [sending, setSending] = React.useState<Sending | null>(null);
  const [preview, setPreview] = React.useState<VaultPreviewDocument | null>(null);
  const data = res.data;
  const waiting = (data?.requests || []).filter(waitingOnMe);
  const withdrawn = (data?.requests || []).filter((r) => r.status === "CANCELLED");
  const documents = data?.documents || [];
  const types = data?.types || [];

  const open = (d: hrApi.MyPaper) =>
    setPreview({ doc_id: d.document_id, title: documentTypeName(d.name), filename: d.filename, base: hrApi.myPaperBase(d.document_id) });

  let body: React.ReactNode;
  if (res.error) {
    body = (
      <div className="space-y-2">
        <ErrorState message={res.error} />
        <Button size="sm" variant="outline" onClick={res.reload}>
          {tr("Try Again")}
        </Button>
      </div>
    );
  } else if (!data) {
    body = <p className="text-sm text-muted-foreground">{tr("Loading…")}</p>;
  } else if (!waiting.length && !documents.length && !withdrawn.length) {
    body = <EmptyState title={tr("No documents on your record yet.")} />;
  } else {
    body = (
      <ul className="divide-y divide-border" aria-label={tr("My Documents")}>
        {waiting.map((r) => (
          <li key={r.request_id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-foreground">{documentTypeName(r.name)}</span>
                {r.status === "REJECTED" ? (
                  <Pill tone="bad">{tr("Sent Back")}</Pill>
                ) : (
                  <Pill tone="warn">{tr("Requested")}</Pill>
                )}
              </div>
              {r.sent_back_reason && (
                <p className="mt-0.5 text-sm text-bad">{tv("Reason: {{reason}}", { reason: r.sent_back_reason })}</p>
              )}
              {r.note && <p className="mt-0.5 text-sm text-muted-foreground">{r.note}</p>}
              {r.due_on && (
                <p className="mt-0.5 text-xs text-muted-foreground">{tv("Send by {{date}}", { date: dateFmt(r.due_on) })}</p>
              )}
            </div>
            {canWrite && (
              <Button size="sm" onClick={() => setSending({ request: r })}>
                {r.status === "REJECTED" ? trc("Send Again", "document") : tr("Send")}
              </Button>
            )}
          </li>
        ))}
        {documents.map((d) => (
          <li key={d.document_id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-foreground">{documentTypeName(d.name)}</span>
                <Pill tone={PAPER_TONE[d.status]}>{tr(PAPER_STATUS_LABEL[d.status])}</Pill>
              </div>
              {d.sent_back_reason && (
                <p className="mt-0.5 text-sm text-bad">{tv("Reason: {{reason}}", { reason: d.sent_back_reason })}</p>
              )}
              <p className="num mt-0.5 text-xs text-muted-foreground">
                {d.expires_on
                  ? tv("Expires {{date}}", { date: dateFmt(d.expires_on) })
                  : d.sent_by_me
                    ? tv("Sent by you on {{date}}", { date: dateFmt(d.filed_on) })
                    : tv("Filed by HR on {{date}}", { date: dateFmt(d.filed_on) })}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {d.status === "SENT_BACK" && canWrite && (
                <Button size="sm" onClick={() => setSending({ typeId: typeIdFor(types, d.name) })}>
                  {trc("Send Again", "document")}
                </Button>
              )}
              {d.has_file && (
                <Button size="sm" variant="outline" onClick={() => open(d)}>
                  {tr("Open")}
                </Button>
              )}
            </div>
          </li>
        ))}
        {withdrawn.map((r) => (
          <li key={r.request_id} className="flex flex-wrap items-center gap-2 py-3">
            <span className="text-sm text-muted-foreground">{documentTypeName(r.name)}</span>
            <Pill tone="mute">{tr("No Longer Needed")}</Pill>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <Panel
      title={tr("Documents")}
      action={
        canWrite && types.length > 0 ? (
          <Button size="sm" variant="outline" onClick={() => setSending({ typeId: null })}>
            {tr("Add Document")}
          </Button>
        ) : undefined
      }
    >
      {body}
      {sending && (
        <SendPaperModal
          sending={sending}
          types={types}
          onClose={() => setSending(null)}
          onSent={res.reload}
        />
      )}
      <VaultPreviewDialog document={preview} onClose={() => setPreview(null)} />
    </Panel>
  );
}

/** A paper sent back unasked is sent again as the same type. */
function typeIdFor(types: hrApi.MyPapers["types"], name: string): string | null {
  return types.find((t) => t.name === name)?.document_type_id || null;
}

/**
 * Send one paper. Against a request, the paper is fixed; unasked, the person
 * picks which one. A paper that lapses asks for its expiry date, which HR
 * checks against the scan when they accept it.
 */
export function SendPaperModal({
  sending,
  types,
  onClose,
  onSent,
}: {
  sending: Sending;
  types: hrApi.MyPapers["types"];
  onClose: () => void;
  onSent: () => void;
}) {
  const toast = useToast();
  const request = "request" in sending ? sending.request : null;
  const [typeId, setTypeId] = React.useState<string>(
    request ? request.document_type_id : ("typeId" in sending && sending.typeId) || "",
  );
  const [expiresOn, setExpiresOn] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const type = types.find((t) => t.document_type_id === typeId);
  const asksExpiry = request ? request.asks_expiry : Boolean(type?.asks_expiry);
  const name = documentTypeName(request ? request.name : type?.name);

  // The fields ride with the file; a ref so the upload reads them as they are on Send.
  const fields = React.useRef<{ request_id?: string; document_type_id?: string; expires_on?: string | null }>({});
  const upload = useUpload<hrApi.MyPapers>({
    profile: "document",
    autoStart: false,
    maxBytes: PAPER_MAX_BYTES,
    send: (file, ctx) => hrApi.sendMyPaper(file, fields.current, ctx),
  });
  const picked = upload.items.length > 0;
  const ready = picked && Boolean(typeId) && (!asksExpiry || Boolean(expiresOn));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError(null);
    fields.current = request
      ? { request_id: request.request_id, expires_on: asksExpiry ? expiresOn : null }
      : { document_type_id: typeId, expires_on: asksExpiry ? expiresOn : null };
    try {
      const out = await upload.start();
      const next = out.results[0];
      if (!out.ok || !next) {
        const failed = upload.items.find((i) => i.error);
        setError(failed?.error || tr("The document did not upload. Try it again."));
        return;
      }
      toast.success(tr("Sent to HR. It is waiting for their check."));
      onSent();
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={request ? tr("Send Document") : tr("Add Document")}
      description={tr("HR checks every document you send. You can follow it here.")}
    >
      <form onSubmit={submit} className="space-y-4">
        {request ? (
          <div className="rounded-lg border bg-muted/30 p-3 text-sm">
            <span className="font-semibold text-foreground">{name}</span>
            {request.sent_back_reason && (
              <p className="mt-1 text-bad">{tv("Reason: {{reason}}", { reason: request.sent_back_reason })}</p>
            )}
          </div>
        ) : (
          <Field label={tr("Document")} required>
            <Select value={typeId} onChange={(e) => setTypeId(e.target.value)}>
              <option value="">{tr("Choose…")}</option>
              {types.map((t) => (
                <option key={t.document_type_id} value={t.document_type_id}>
                  {documentTypeName(t.name)}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {asksExpiry && (
          <Field label={tr("Expiry Date")} required>
            <DateField value={expiresOn} onChange={(v) => setExpiresOn(v || "")} required />
          </Field>
        )}
        <Field
          label={trc("File", "upload")}
          required
          about={tr("A clear photo or scan: PDF, image or Word file, up to 8 MB.")}
        >
          <div className="space-y-2">
            {!picked && (
              <FilePicker
                accept={PAPER_ACCEPT}
                onPick={(files) => void upload.pick(files)}
              />
            )}
            <UploadList items={upload.items} onRemove={upload.remove} onRetry={upload.retry} />
          </div>
        </Field>
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button type="submit" loading={busy} disabled={busy || !ready}>
            {tr("Send to HR")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
