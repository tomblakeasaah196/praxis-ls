/**
 * Employee 360 › Documents: where this person's must-have papers stand, asking
 * them for what is missing, and checking what they send (15280, owner
 * decisions of 15/12/2026).
 *
 *   · The list is the company's (the gear beside Import), filtered to this
 *     person: a licence only for a driver, a work permit only for foreign staff.
 *   · Request Documents asks them by a secure link. It is emailed when an
 *     address is on file, and HR is handed the same link to send by chat.
 *   · What they send is filed in the table below at once, marked To Check, and
 *     Accept / Reject decide it, after View: on the row and in the Accept
 *     window (31/12/2026). A rejection's reason is what they read.
 *   · A scan of a paper HR had recorded without its file completes that line;
 *     papers already listed twice are made one with Merge.
 *
 * Nothing here blocks anything: it is a status and a to-do list.
 *
 * It is the tab's ONE checklist (EMP-11, owner 17/12/2026): the required
 * papers, then the recommended ones the company list does not already name
 * (CV, Passport photograph, Bank RIB), each with its status and an Add on a
 * missing one. The single Add Document button sits beside Request Documents.
 */
import * as React from "react";
import { emailWindow } from "@shared";
import { tr, tv } from "@/lib/i18n";
import { testNoEmailTitle, testSendsNoEmail } from "@/lib/test-mail";
import { errMsg, useResource } from "@/lib/use-resource";
import { dateFmt } from "@/lib/format";
import * as api from "@/lib/hr-api";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/modal";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { DateField } from "@/components/ui/date-field";
import { Pill, type Tone } from "@/components/ui/pill";
import { Callout } from "@/components/ui/callout";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { usePrompt } from "@/components/ui/use-prompt";
import { Sending } from "@/components/mail/email-sender";
import { EmailWindowFields } from "@/components/mail/email-window";
import { useEmailWindow } from "@/components/mail/use-email-window";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { PAPERS_STATE_LABEL, PAPERS_STATE_TONE } from "./employee-papers-model";
import { WIZARD_DOC_SLOTS } from "./employee-form-model";
import { AddDocumentPanel } from "./employee-document-add";
import { VaultPreviewDialog, type VaultPreviewDocument } from "@/components/vault-preview-dialog";
import { documentTypeName } from "@/lib/names";

const STATUS_LABEL: Record<api.PaperStatus, string> = {
  OK: "On File",
  EXPIRING: "Expiring",
  TO_CHECK: "To Check",
  EXPIRED: "Expired",
  REQUESTED: "Requested",
  REJECTED: "Sent Back",
  MISSING: "Missing",
  WAIVED: "Not Required",
};
const STATUS_TONE: Record<api.PaperStatus, Tone> = {
  OK: "ok",
  EXPIRING: "warn",
  TO_CHECK: "blue",
  EXPIRED: "bad",
  REQUESTED: "mute",
  REJECTED: "orange",
  MISSING: "bad",
  WAIVED: "mute",
};
/** A paper worth asking for again: not on file, lapsed or lapsing, and not already asked. */
const ASKABLE = new Set<api.PaperStatus>(["MISSING", "EXPIRED", "EXPIRING"]);
/** No usable copy on file, so the checklist offers Add on the row. */
const ADDABLE = new Set<api.PaperStatus>(["MISSING", "EXPIRED", "REQUESTED", "REJECTED"]);

/** A recommended paper's status, read from the person's documents. */
function slotStatus(code: string, docs: api.EmployeeDocument[]): api.PaperStatus {
  const held = docs.filter((d) => d.document_type_code === code);
  if (held.length === 0) return "MISSING";
  if (held.some((d) => d.source === "EMPLOYEE" && d.verification_status === "PENDING")) return "TO_CHECK";
  const today = new Date().toISOString().slice(0, 10);
  if (held.every((d) => d.expires_on && String(d.expires_on).slice(0, 10) < today)) return "EXPIRED";
  return "OK";
}

export function EmployeePapersPanel({
  employeeId,
  canEdit,
  docs = null,
  onChanged,
}: {
  employeeId: string;
  canEdit: boolean;
  /** The person's documents, for the recommended rows; null while loading. */
  docs?: api.EmployeeDocument[] | null;
  onChanged: () => void;
}) {
  const papers = useResource(() => api.employeePapers(employeeId), [employeeId]);
  const [asking, setAsking] = React.useState(false);
  /** The Add Document panel: open with a type chosen, or on the list (null). */
  const [adding, setAdding] = React.useState<{ code: string | null } | null>(null);
  const [sent, setSent] = React.useState<{ link_url: string | null; emailed_to: string | null } | null>(null);
  const [accepting, setAccepting] = React.useState<api.PaperToCheck | null>(null);
  const [viewing, setViewing] = React.useState<VaultPreviewDocument | null>(null);
  const [merging, setMerging] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [prompt, promptDialog] = usePrompt();
  const [confirm, confirmDialog] = useConfirm();
  const toast = useToast();

  const data = papers.data;
  const refresh = () => {
    papers.reload();
    onChanged();
  };

  async function reject(documentId: string, name: string) {
    const reason = await prompt({
      title: tv("Send back {{name}}?", { name }),
      label: tr("What Is Wrong"),
      placeholder: tr("For example: the photo is blurred, please send a clearer one."),
      multiline: true,
      confirmLabel: tr("Send Back"),
      validate: (v) => (v.trim() ? null : tr("Tell them what is wrong so they can send it again.")),
    });
    if (reason === null) return;
    setError(null);
    try {
      await api.reviewEmployeeDocument(employeeId, documentId, { decision: "REJECT", note: reason });
      toast.success(
        testSendsNoEmail()
          ? tr("Sent back. Test mode sends no email, so only the app tells them.")
          : tr("Sent back. They have been asked again."),
      );
      refresh();
    } catch (e) {
      setError(errMsg(e));
    }
  }

  async function cancel(item: api.PaperItem) {
    if (!item.request_id) return;
    const ok = await confirm({
      title: tv("Stop asking for {{name}}?", { name: item.name }),
      body: tr("The link stops showing this document. You can ask again later."),
      confirmLabel: tr("Stop Asking"),
    });
    if (!ok) return;
    setError(null);
    try {
      await api.cancelPapersRequest(employeeId, item.request_id);
      refresh();
    } catch (e) {
      setError(errMsg(e));
    }
  }

  async function merge() {
    setMerging(true);
    setError(null);
    try {
      await api.mergeEmployeePapers(employeeId);
      toast.success(tr("Each paper is on one line now"));
      refresh();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setMerging(false);
    }
  }

  async function freshLink() {
    setError(null);
    try {
      const out = await api.newPapersLink(employeeId);
      setSent({ link_url: out.link_url, emailed_to: null });
    } catch (e) {
      setError(errMsg(e));
    }
  }

  if (papers.error) return <ErrorState message={papers.error} />;
  if (!data) return null;

  const requiredIds = new Set(data.items.map((i) => i.document_type_id));
  const extraToCheck = data.to_check.filter((d) => !d.document_type_id || !requiredIds.has(d.document_type_id));
  /** The row's paper as Accept takes it, with what is already known of it. */
  const toCheck = (i: api.PaperItem): api.PaperToCheck =>
    data.to_check.find((d) => d.document_id === i.document_id) ?? {
      document_id: i.document_id!, document_type_id: i.document_type_id, name: i.name, requires_expiry: i.requires_expiry,
      completes: false, document_number: null, issued_on: null, expires_on: i.expires_on,
    };
  const doubles = data.doubles ?? [];
  const waiting = data.items.some((i) => i.status === "REQUESTED" || i.status === "REJECTED");
  // The recommended rows: the staff-file slots the company list does not name.
  // The driving licence is left to that list, which knows who drives.
  const listed = new Set(data.items.map((i) => i.code));
  const extras = docs
    ? WIZARD_DOC_SLOTS.filter((s) => !("requiredWhen" in s && s.requiredWhen) && !listed.has(s.code)).map((s) => ({
        code: s.code,
        name: s.label,
        required: s.required,
        status: slotStatus(s.code, docs),
      }))
    : [];
  // Missing papers asked of this person: first in Add Document's list.
  const missing = new Set([
    ...data.items.filter((i) => ADDABLE.has(i.status)).map((i) => i.code),
    ...extras.filter((x) => x.required && x.status === "MISSING").map((x) => x.code),
  ]);
  /** The file behind a paper, once the person's documents are here. */
  const fileOf = (documentId: string | null | undefined): VaultPreviewDocument | null => {
    const d = documentId ? (docs || []).find((x) => x.document_id === documentId) : null;
    if (!d?.vault_id || d.has_file === false) return null;
    return { doc_id: d.vault_id, title: documentTypeName(d.document_type_name) || d.title || tr("Document"), filename: d.original_name };
  };
  /** View, then the two decisions: the same on every row that waits for a check. */
  const checkButtons = (paper: api.PaperToCheck) => {
    const file = fileOf(paper.document_id);
    return (
      <>
        {file && (
          <Button size="sm" variant="ghost" icon={null} aria-label={tv("View {{name}}", { name: tr(paper.name) })} onClick={() => setViewing(file)}>
            {tr("View")}
          </Button>
        )}
        {canEdit && (
          <>
            <Button size="sm" variant="ghost" icon={null} onClick={() => setAccepting(paper)}>
              {tr("Accept")}
            </Button>
            <Button size="sm" variant="ghost" icon={null} onClick={() => void reject(paper.document_id, paper.name)}>
              {tr("Reject")}
            </Button>
          </>
        )}
      </>
    );
  };
  const addButton = (code: string, name: string) =>
    canEdit ? (
      <Button size="sm" variant="outline" icon={null} aria-label={tv("Add {{name}}", { name: tr(name) })} onClick={() => setAdding({ code })}>
        {tr("Add")}
      </Button>
    ) : null;

  return (
    <section className="space-y-3 rounded-lg border p-3" aria-labelledby={`papers-${employeeId}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 id={`papers-${employeeId}`} className="text-sm font-semibold">
            {tr("Papers Checklist")}
          </h3>
          {data.state && <Pill tone={PAPERS_STATE_TONE[data.state]}>{tr(PAPERS_STATE_LABEL[data.state])}</Pill>}
        </div>
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            {waiting && (
              <Button size="sm" variant="outline" onClick={() => void freshLink()}>
                {tr("Copy Link")}
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={() => setAsking(true)}>
              {tr("Request Documents")}
            </Button>
            <Button size="sm" onClick={() => setAdding({ code: null })}>
              {tr("Add Document")}
            </Button>
          </div>
        )}
      </div>
      {error && <ErrorState message={error} />}
      {canEdit && doubles.length > 0 && (
        <Callout
          tone="info"
          title={tr("Listed Twice")}
          action={
            <Button size="sm" variant="outline" loading={merging} onClick={() => void merge()}>
              {tr("Merge")}
            </Button>
          }
        >
          {tv("{{names}}: one line has the file, the other the number and dates.", { names: doubles.map((d) => tr(d.name)).join(", ") })}
        </Callout>
      )}
      {data.items.length === 0 && extras.length === 0 && extraToCheck.length === 0 ? (
        <p className="text-sm text-muted-foreground">{tr("No papers are required of this person.")}</p>
      ) : (
        <ul className="divide-y rounded-md border">
          {data.items.map((i) => (
            <li key={i.document_type_id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">{tr(i.name)}</span>
                <span className="block text-label text-muted-foreground">{tr("Required")}</span>
                {i.status === "REJECTED" && i.review_note && (
                  <span className="block truncate text-label text-muted-foreground">{i.review_note}</span>
                )}
                {(i.status === "EXPIRING" || i.status === "EXPIRED") && i.expires_on && (
                  <span className="block text-label text-muted-foreground">{dateFmt(i.expires_on)}</span>
                )}
              </span>
              <span className="flex items-center gap-1">
                <Pill tone={STATUS_TONE[i.status]}>{tr(STATUS_LABEL[i.status])}</Pill>
                {i.status === "TO_CHECK" && i.document_id && checkButtons(toCheck(i))}
                {canEdit && (i.request_status === "OPEN" || i.request_status === "REJECTED") && (
                  <Button size="sm" variant="ghost" icon={null} onClick={() => void cancel(i)}>
                    {tr("Stop Asking")}
                  </Button>
                )}
                {ADDABLE.has(i.status) && addButton(i.code, i.name)}
              </span>
            </li>
          ))}
          {extras.map((x) => (
            <li key={x.code} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">{tr(x.name)}</span>
                <span className="block text-label text-muted-foreground">{x.required ? tr("Required") : tr("Recommended")}</span>
              </span>
              <span className="flex items-center gap-1">
                <Pill tone={STATUS_TONE[x.status]}>{tr(STATUS_LABEL[x.status])}</Pill>
                {ADDABLE.has(x.status) && addButton(x.code, x.name)}
              </span>
            </li>
          ))}
          {extraToCheck.map((d) => (
            <li key={d.document_id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <span className="min-w-0 flex-1 truncate text-sm">{tr(d.name)}</span>
              <span className="flex items-center gap-1">
                <Pill tone="blue">{tr("To Check")}</Pill>
                {checkButtons(d)}
              </span>
            </li>
          ))}
        </ul>
      )}

      {asking && (
        <RequestDialog
          employeeId={employeeId}
          papers={data}
          onClose={() => setAsking(false)}
          onSent={(out) => {
            setAsking(false);
            setSent(out);
            refresh();
          }}
        />
      )}
      {sent && <SentDialog result={sent} onClose={() => setSent(null)} />}
      {adding && (
        <AddDocumentPanel
          employeeId={employeeId}
          initialCode={adding.code}
          missing={missing}
          onClose={() => setAdding(null)}
          onSaved={() => {
            setAdding(null);
            refresh();
          }}
        />
      )}
      {accepting && (
        <AcceptDialog
          employeeId={employeeId}
          doc={accepting}
          file={fileOf(accepting.document_id)}
          onView={setViewing}
          onClose={() => setAccepting(null)}
          onDone={() => {
            setAccepting(null);
            toast.success(tr("Document accepted"));
            refresh();
          }}
        />
      )}
      <VaultPreviewDialog document={viewing} onClose={() => setViewing(null)} />
      {promptDialog}
      {confirmDialog}
    </section>
  );
}

type RequestProps = {
  employeeId: string;
  papers: api.EmployeePapers;
  onClose: () => void;
  onSent: (out: api.PapersRequestResult) => void;
};

/** Request Documents, once the server has said from where and to whom. */
function RequestDialog(props: RequestProps) {
  const options = useResource(() => api.papersRequestOptions(props.employeeId), [props.employeeId], { fresh: true });
  if (options.data) return <RequestForm {...props} options={options.data} />;
  return (
    <Dialog open onClose={props.onClose} size="lg" title={tr("Request Documents")}>
      {options.error ? <ErrorState message={options.error} /> : <LoadingRow label={tr("Loading…")} />}
    </Dialog>
  );
}

/** Pick the papers to ask for. The ones missing or lapsing come ticked. */
function RequestForm({ employeeId, papers, options, onClose, onSent }: RequestProps & { options: api.PapersRequestOptions }) {
  const email = useEmailWindow({ opening: options, to: options.to });
  const types = useResource(() => api.employeeDocumentTypes(), []);
  const open = new Set(
    papers.requests.filter((r) => r.status === "OPEN" || r.status === "SUBMITTED" || r.status === "REJECTED").map((r) => r.document_type_id),
  );
  const [picked, setPicked] = React.useState<Set<string>>(
    () => new Set(papers.items.filter((i) => ASKABLE.has(i.status) && !open.has(i.document_type_id)).map((i) => i.document_type_id)),
  );
  const [note, setNote] = React.useState("");
  const [dueOn, setDueOn] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const required = new Set(papers.items.map((i) => i.document_type_id));
  const list = (types.data || [])
    .filter((t) => t.code !== "EMP_OTHER")
    .sort((a, b) => Number(required.has(b.document_type_id)) - Number(required.has(a.document_type_id)));

  function toggle(id: string, on: boolean) {
    setPicked((s) => {
      const next = new Set(s);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  async function send() {
    setError(null);
    const { to, cc, bcc } = email.people.addresses();
    // With no address on file they get the link by chat, so an empty To is an
    // answer there. Where there is one it would leave for the address just
    // removed, and people in copy would be dropped without a word.
    const emailed = Boolean(to || options.to || cc.length || bcc);
    const mail = emailed ? email.choice() : undefined;
    if (mail === null) return;
    if (emailed && !emailWindow.address.safeParse(to).success) return email.setErrors({ to: tr("Enter a valid email address.") });
    setBusy(true);
    try {
      const out = await api.requestEmployeePapers(employeeId, {
        document_type_ids: [...picked],
        note: note.trim() || null,
        due_on: dueOn || null,
        ...(emailed ? { to, mail } : {}),
      });
      onSent(out);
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
      dismissible={!busy}
      size="lg"
      title={tr("Request Documents")}
      description={tr(
        "They receive a secure link to send a photo or scan of each document, with no account needed. What they send lands in their Documents tab for you to check.",
      )}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button onClick={() => void send()} loading={busy} disabled={picked.size === 0}>
            {picked.size > 1 ? tv("Request {{n}} Documents", { n: picked.size }) : tr("Request Document")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {options.to ? null : (
          <Callout tone="warn">{tr("No email address on file. You will get a link to send them by chat.")}</Callout>
        )}
        <fieldset className="space-y-1">
          <legend className="mb-1 text-label font-medium">{tr("Documents")}</legend>
          {types.error && <ErrorState message={types.error} />}
          {list.map((t) => {
            const already = open.has(t.document_type_id);
            return (
              <div key={t.document_type_id} className="flex items-center gap-2 py-0.5">
                <Checkbox
                  label={tr(t.name)}
                  checked={picked.has(t.document_type_id)}
                  disabled={already}
                  onCheckedChange={(v) => toggle(t.document_type_id, v)}
                />
                {already && <Pill tone="mute">{tr("Requested")}</Pill>}
                {!already && required.has(t.document_type_id) && <Pill tone="orange">{tr("Required")}</Pill>}
              </div>
            );
          })}
        </fieldset>
        <Field label={tr("Send By")}>
          <DateField value={dueOn} onChange={setDueOn} min={new Date().toISOString().slice(0, 10)} />
        </Field>
        <EmailWindowFields email={email} refs={`employee:${employeeId}`} to={options.to ? true : "optional"} disabled={busy} />
        <Field label={tr("Message")}>
          <Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} placeholder={tr("Optional")} />
        </Field>
        {error && <ErrorState message={error} />}
        <Sending on={busy} />
      </div>
    </Dialog>
  );
}

/** The link, once, for HR to send by chat; and where the email went. */
function SentDialog({ result, onClose }: { result: { link_url: string | null; emailed_to: string | null }; onClose: () => void }) {
  const [copied, setCopied] = React.useState(false);
  async function copy() {
    if (!result.link_url) return;
    try {
      await navigator.clipboard.writeText(result.link_url);
      setCopied(true);
    } catch {
      /* @silent:storage the clipboard is refused in some browsers; the link stays selectable in the field */
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={tr("Link Ready")}
      footer={<Button onClick={onClose}>{tr("Done")}</Button>}
    >
      <div className="space-y-3">
        {result.emailed_to ? (
          <Callout tone="ok">{tv("Emailed to {{email}}.", { email: result.emailed_to })}</Callout>
        ) : testSendsNoEmail() ? (
          <Callout tone="info" title={testNoEmailTitle()}>
            <span className="mt-0.5 block">
              {tr("The request is saved, but in Test nobody receives the email. Copy the link to try it yourself.")}
            </span>
          </Callout>
        ) : null}
        {result.link_url ? (
          <Field label={tr("Link to Send by Chat")}>
            <div className="flex gap-2">
              <Input aria-label={tr("Link to Send by Chat")} readOnly value={result.link_url} onFocus={(e) => e.currentTarget.select()} />
              <Button variant="outline" onClick={() => void copy()} icon={null}>
                {copied ? tr("Copied") : tr("Copy")}
              </Button>
            </div>
          </Field>
        ) : (
          <Callout tone="warn">{tr("The link could not be built: the company has no public website address set.")}</Callout>
        )}
      </div>
    </Dialog>
  );
}

/** Accept a file they sent. A document that lapses is accepted with its expiry date. */
function AcceptDialog({
  employeeId,
  doc,
  file,
  onView,
  onClose,
  onDone,
}: {
  employeeId: string;
  doc: api.PaperToCheck;
  file: VaultPreviewDocument | null;
  onView: (file: VaultPreviewDocument) => void;
  onClose: () => void;
  onDone: () => void;
}) {
  const [number, setNumber] = React.useState(doc.document_number || "");
  const [expires, setExpires] = React.useState(doc.expires_on || "");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function accept() {
    setBusy(true);
    setError(null);
    try {
      await api.reviewEmployeeDocument(employeeId, doc.document_id, {
        decision: "ACCEPT",
        document_number: number.trim() || null,
        expires_on: expires || null,
      });
      onDone();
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
      title={tv("Accept {{name}}", { name: tr(doc.name) })}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button onClick={() => void accept()} loading={busy} disabled={doc.requires_expiry && !expires}>
            {tr("Accept")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {file && (
          <Button type="button" variant="outline" size="sm" onClick={() => onView(file)}>
            {tr("View the File")}
          </Button>
        )}
        {doc.completes && (
          <Callout tone="info">{tr("This paper was recorded without its file. Accepting completes it.")}</Callout>
        )}
        <Field label={tr("Document Number")}>
          <Input value={number} onChange={(e) => setNumber(e.target.value)} maxLength={80} placeholder={tr("Optional")} />
        </Field>
        {(doc.requires_expiry || doc.expires_on) && (
          <Field label={tr("Expires On")} required={doc.requires_expiry}>
            <DateField value={expires} onChange={setExpires} required={doc.requires_expiry} />
          </Field>
        )}
        {error && <ErrorState message={error} />}
      </div>
    </Dialog>
  );
}
