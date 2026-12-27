/**
 * The document a milestone asks for (owner, 23/12/2026: "the document, or a
 * reason"). A bill of lading already on the file completes its milestone by
 * itself, so this window opens only when there is none: add it, choose another
 * document of the file, or say why it is missing.
 *
 * The same window adds it afterwards to a milestone completed without it, on a
 * closed file too: a late document is still worth having.
 *
 * A document is sent the moment it is chosen, with its progress (meeting of
 * 26/12/2026, MIL-1). Added afterwards, it goes straight on the milestone and the
 * window closes; the milestone still to complete keeps its one button.
 */
import * as React from "react";
import { fileClosing } from "@shared";
import { ConfirmDialog } from "@/components/ui/dialog";
import { FilePicker, UploadList } from "@/components/ui/image-upload";
import { Field, Select } from "@/components/ui/modal";
import { Segmented } from "@/components/ui/segmented";
import { ErrorState } from "@/components/ui/states";
import { Textarea } from "@/components/ui/textarea";
import { dateFmt, num } from "@/lib/format";
import { localName, tr, tv } from "@/lib/i18n";
import * as api from "@/lib/operations-api";
import { removeDocuments } from "@/lib/document-library-api";
import { useCan } from "@/lib/route-access";
import { errMsg, useResource } from "@/lib/use-resource";
import { SCAN_ACCEPT } from "@/lib/vault-file";
import { proofName, stageName } from "./milestone-words";
import { ShowToClient } from "./milestone-dialogs";
import { StartNext } from "./start-next";
import { useSignedCopy } from "./use-signed-copy";

type Way = "add" | "pick" | "none";

/** What the document is called: its type in the company's words, then its file. */
const documentLabel = (d: api.StageDocument) =>
  [localName(d.type_name_en, d.type_name_fr) || (d.type_code ? proofName(d.type_code) : ""), d.name, dateFmt(d.created_at)]
    .filter(Boolean)
    .join(" · ");

export function MilestoneDocumentDialog({
  milestone,
  next,
  onClose,
  onDone,
}: {
  milestone: api.MilestoneInstance;
  /** The one completing it can start. */
  next: api.MilestoneInstance | null;
  onClose: () => void;
  onDone: () => void;
}) {
  // Adding a document is a vault upload: MOD-64 `create`, or the right to work
  // on the file it goes to, MOD-29 `edit`.
  const can = useCan("MOD-64");
  const mayUpload = can("create") || can("edit", "MOD-29");
  const { dossier_id: fileId, milestone_instance_id: id, required_document: wanted } = milestone;
  const later = milestone.status === "DONE";
  const onFile = useResource(() => api.milestoneDocuments(fileId), [fileId], { fresh: true });
  const documents = onFile.data || [];
  const copy = useSignedCopy({
    docType: wanted?.code || "",
    docTypeRefId: wanted?.ref_id,
    entityRef: `dossier:${fileId}`,
    dossierId: fileId,
    atOnce: true,
    onSent: (docId) => later && void confirm(docId),
  });
  const [stays, setStays] = React.useState(false);

  const ways: { value: Way; label: string }[] = [
    ...(mayUpload ? [{ value: "add" as const, label: tr("Add It") }] : []),
    ...(documents.length ? [{ value: "pick" as const, label: tr("Already on the File") }] : []),
    ...(later ? [] : [{ value: "none" as const, label: tr("It Is Missing") }]),
  ];
  const [asked, setAsked] = React.useState<Way | null>(null);
  const way = ways.find((w) => w.value === asked)?.value ?? ways[0]?.value ?? null;
  const [docId, setDocId] = React.useState("");
  const [reason, setReason] = React.useState("");
  const [left, setLeft] = React.useState(false);
  const [shown, setShown] = React.useState(true);
  const [start, setStart] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const document = localName(wanted?.name_en, wanted?.name_fr) || proofName(wanted?.code);
  // Asked with a document only, and never on a stage the client does not see.
  const toClient = milestone.is_client_visible === true && shown;
  const why = reason.trim();
  const said = fileClosing.isReason(why);
  const ready = way === "add" ? copy.ready : way === "pick" ? Boolean(docId) : way === "none" ? said : false;

  // Before the document when choosing it is all there is to do.
  const showBox = milestone.is_client_visible && way && way !== "none" && <ShowToClient checked={shown} onChange={setShown} />;

  /** The wrong one: out of the file again, for whoever may remove a document. */
  async function takeBack() {
    const sent = copy.sentId;
    if (!sent) return;
    try {
      const out = can("delete") ? await removeDocuments([sent]) : null;
      setStays(!out?.removed.length);
    } catch {
      setStays(true);
    }
  }

  /** What is on the file stays there, and the milestone says so. */
  function leave() {
    if (copy.sentId) onDone();
    onClose();
  }

  async function confirm(sent?: string) {
    setBusy(true);
    setError(null);
    try {
      const chosen = sent ?? (way === "add" ? await copy.send() : way === "pick" ? docId : null);
      // The file's own card says why it was not sent.
      if (way !== "none" && !chosen) return;
      if (later) await api.setMilestoneDocument(id, chosen as string, toClient);
      else
        await api.advanceMilestone(id, {
          to: "DONE",
          ...(chosen ? { evidence_vault_id: chosen, show_to_client: toClient } : { evidence_missing_reason: why }),
          ...(next && start ? { start_next_id: next.milestone_instance_id } : {}),
        });
      onDone();
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog
      open
      busy={busy}
      dismissible={!copy.picked && !why}
      onClose={leave}
      title={
        later
          ? tv("Add the Document of {{stage}}", { stage: stageName(milestone) })
          : tv("Complete {{stage}}?", { stage: stageName(milestone) })
      }
      confirmLabel={later ? tr("Add the Document") : way === "none" ? tr("Complete Without It") : tr("Complete")}
      confirmDisabled={!ready}
      onConfirm={() => void confirm()}
      body={
        <div className="space-y-4">
          <p className="text-sm text-foreground">
            {later
              ? tv("It was completed without its document: {{document}}.", { document })
              : tv("This milestone is completed with a document that is not on the file yet: {{document}}.", { document })}
          </p>
          {ways.length > 1 && way && <Segmented label={tr("The document")} value={way} options={ways} onChange={setAsked} />}
          {!way && <p className="text-sm text-muted-foreground">{tr("There is no document on this file to choose, and your role does not add any.")}</p>}
          {later && showBox}
          {way === "add" && (
            <Field
              label={document}
              about={tr("It is saved among the file's documents as soon as you choose it.")}
              required
              error={copy.problem || undefined}
            >
              <FilePicker
                accept={SCAN_ACCEPT}
                hint={tr("PDF or an image · up to 25 MB")}
                onPick={(files) => {
                  if (copy.pick(files)) void takeBack();
                }}
              />
              <UploadList
                className="mt-2"
                items={copy.items}
                onRemove={(item) => {
                  void takeBack();
                  copy.remove(item);
                }}
                onRetry={copy.retry}
              />
              {stays && (
                <p role="status" className="micro mt-1">
                  {tr("The first document stays among the file's documents. Whoever may remove documents can take it out there.")}
                </p>
              )}
            </Field>
          )}
          {way === "pick" && (
            <Field label={tr("Document on the File")} required>
              <Select value={docId} onChange={(e) => setDocId(e.target.value)}>
                <option value="">{tr("Choose a document…")}</option>
                {documents.map((d) => (
                  <option key={d.doc_id} value={d.doc_id}>
                    {documentLabel(d)}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {way === "none" && (
            <Field
              label={tr("Why Is It Missing?")}
              about={tr("The reason shows on the milestone, and again when the file is closed. The document can still be added later.")}
              required
              error={left && why && !said ? tv("Say why, in at least {{n}} characters.", { n: num(fileClosing.REASON_MIN) }) : undefined}
            >
              <Textarea
                rows={3}
                maxLength={fileClosing.REASON_MAX}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                onBlur={() => setLeft(true)}
                placeholder={tr("The carrier sends the original next week.")}
              />
            </Field>
          )}
          {!later && showBox}
          {next && <StartNext next={next} checked={start} onChange={setStart} />}
          {onFile.error && <ErrorState message={onFile.error} />}
          {error && <ErrorState message={error} />}
        </div>
      }
    />
  );
}
