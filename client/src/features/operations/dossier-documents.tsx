/**
 * Attaching documents while the file is being created.
 *
 * WHY THIS IS THE THIRD STEP AND NOT A LATER ERRAND. Legacy could only upload
 * after save (`upload.php` requires an existing ref), so in practice the
 * paperwork arrived days later or not at all: the person holding the bill of
 * lading is the person filling in the form, and once they leave the screen the
 * moment is gone. The draft exists by the time this renders, so an upload here
 * is an ordinary upload with a real `dossier_id`.
 *
 * THE TYPE IS A REGISTRY VALUE, AND A NEW ONE CAN BE ADDED FROM HERE. A hard
 * list would be wrong within a month: tenants meet documents Praxis has never
 * heard of, and the answer to "there is no type for this" must not be "pick
 * Other and put it in the filename". The TYPE is reusable from then on, on every
 * file, while each uploaded FILE stays its own vault row.
 *
 * LIMITS ARE LEGACY'S, AND THE SERVER IS THE AUTHORITY. 5 MB, PDF/PNG/JPG. The
 * checks here are a courtesy so the person is told before a slow upload rather
 * than after; the server sniffs the actual bytes, which is the check that counts.
 */
import * as React from "react";
import { VaultPreviewDialog, type VaultPreviewDocument } from "@/components/vault-preview-dialog";
import { Button } from "@/components/ui/button";
import { FileDrop, fileDropProps } from "@/components/ui/file-drop";
import { Field, Select } from "@/components/ui/modal";
import { Pill } from "@/components/ui/pill";
import { ErrorState } from "@/components/ui/states";
import { num } from "@/lib/format";
import { localName, tr, trc, tv } from "@/lib/i18n";
import { listDictRefs, uploadVaultFile, type DictRef } from "@/lib/masterdata-api";
import { useCan } from "@/lib/route-access";
import { useUpload } from "@/lib/use-upload";
import { errMsg, useResource } from "@/lib/use-resource";
import { NewDocumentType } from "./new-document-type";

const MAX_BYTES = 5 * 1024 * 1024;
const ACCEPT = ".pdf,.png,.jpg,.jpeg";
const ACCEPTED_TYPES = ["application/pdf", "image/png", "image/jpeg", "image/jpg"];

/** Attached in this session: the vault is the record, this is the receipt. */
export type AttachedDoc = { doc_id: string; name: string; type: string };

export function DossierDocuments({
  dossierId,
  clientId,
  attached,
  onAttached,
  attachRef,
}: {
  dossierId: string;
  clientId?: string | null;
  attached: AttachedDoc[];
  onAttached: (doc: AttachedDoc) => void;
  /** Set while a document is picked and not attached yet. Whoever is about to
   *  leave this step calls it, so a picked document is never lost in silence. It
   *  answers whether everything is attached. */
  attachRef?: React.MutableRefObject<(() => Promise<boolean>) | null>;
}) {
  // Attaching is a vault upload, POST /tenant/documents: MOD-64 `create`, or the
  // right to work on the file it goes to, MOD-29 `edit`.
  // A new document type is POST /financial-dictionary/refs, MOD-05 `create`.
  const can = useCan("MOD-64");
  const types = useResource<DictRef[]>(() => listDictRefs("DOCUMENT_TYPE"), []);
  const [typeId, setTypeId] = React.useState("");
  /**
   * Deferred: the document type is chosen after the file, and both travel in
   * the same vault call, so the bytes wait for Attach. The preview and the
   * compression do not wait.
   *
   * `profile: "document"`: a file attachment is evidence, so it is downscaled
   * and re-encoded but never tonally corrected.
   */
  const upload = useUpload<{ doc_id: string }>({
    profile: "document",
    autoStart: false,
    send: (picked, ctx) =>
      uploadVaultFile(
        picked,
        {
          dossier_id: dossierId,
          doc_type_ref_id: typeId || undefined,
          client_id: clientId || undefined,
          original_name: picked.name,
          entity_ref: `dossier:${dossierId}`,
        },
        ctx,
      ),
  });
  const item = upload.items[0] ?? null;
  const file = item?.prepared ?? item?.file ?? null;
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [preview, setPreview] = React.useState<VaultPreviewDocument | null>(null);
  const [addingType, setAddingType] = React.useState(false);

  const active = (types.data || []).filter((t) => t.is_active !== false);
  const typeName = (t?: DictRef) => (t ? localName(t.name_en, t.name_fr) || t.code : tr("No Type"));

  // Told before the upload, not after: a person should not wait through a
  // transfer to be refused.
  const fileError = !file
    ? null
    : file.size > MAX_BYTES
      ? tv("This file is {{size}} MB. The limit is 5 MB.", { size: num(Math.round((file.size / 1024 / 1024) * 10) / 10) })
      : file.type && !ACCEPTED_TYPES.includes(file.type)
        ? tr("Only PDF, PNG and JPG files can be attached.")
        : null;

  async function attach(): Promise<boolean> {
    if (!file) return true;
    if (fileError) return false;
    setBusy(true);
    setError(null);
    try {
      const { ok, results } = await upload.start();
      const doc = results[0];
      if (!ok || !doc) {
        // The card names the failure; the form stays open rather than reporting
        // an attachment that never landed.
        setError(tr("This document was not attached. Try again."));
        return false;
      }
      onAttached({ doc_id: doc.doc_id, name: file.name, type: typeName(active.find((x) => x.ref_id === typeId)) });
      upload.reset();
      setTypeId("");
      return true;
    } catch (e) {
      setError(errMsg(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  React.useEffect(() => {
    if (!attachRef) return;
    attachRef.current = file ? attach : null;
    return () => {
      attachRef.current = null;
    };
  });

  return (
    <div className="space-y-3">
      {(can("create") || can("edit", "MOD-29")) && (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Field
                label={tr("Document Type")}
                about={tr("If the type you need is not in the list, add it: every file can use it afterwards.")}
                error={types.error ?? undefined}
              >
                <Select value={typeId} onChange={(e) => setTypeId(e.target.value)}>
                  <option value="">{tr("Not Set")}</option>
                  {active.map((t) => (
                    <option key={t.ref_id} value={t.ref_id}>
                      {typeName(t)}
                    </option>
                  ))}
                </Select>
              </Field>
              {can("create", "MOD-05") && (
                <Button type="button" size="sm" variant="ghost" onClick={() => setAddingType(true)}>
                  {tr("Add a Document Type")}
                </Button>
              )}
            </div>
            <FileDrop
              {...fileDropProps(item)}
              onPick={(picked) => (picked ? void upload.pick([picked]) : upload.reset())}
              accept={ACCEPT}
              label={trc("File", "upload")}
              hint={tr("PDF, PNG or JPG, up to 5 MB.")}
              error={fileError}
            />
          </div>
          {file ? (
            <div className="flex justify-end">
              <Button type="button" size="sm" loading={busy} disabled={!!fileError} onClick={() => void attach()}>
                {tr("Attach")}
              </Button>
            </div>
          ) : null}
        </>
      )}

      {error && <ErrorState message={error} />}

      {attached.length > 0 && (
        <ul className="space-y-1" aria-label={tr("Attached documents")}>
          {attached.map((d) => (
            <li key={d.doc_id} className="flex items-center gap-2 rounded-md border bg-card px-3 py-1.5 text-sm">
              <Pill tone="ok">{d.type}</Pill>
              <button
                type="button"
                className="min-w-0 flex-1 truncate text-left text-foreground hover:text-primary-ink hover:underline"
                onClick={() => setPreview({ doc_id: d.doc_id, title: d.name, filename: d.name })}
              >
                {d.name}
              </button>
            </li>
          ))}
        </ul>
      )}

      {addingType ? (
        <NewDocumentType
          onClose={() => setAddingType(false)}
          onCreated={async (row) => {
            await types.reload();
            setTypeId(row.ref_id);
          }}
        />
      ) : null}
      <VaultPreviewDialog document={preview} onClose={() => setPreview(null)} />
    </div>
  );
}
