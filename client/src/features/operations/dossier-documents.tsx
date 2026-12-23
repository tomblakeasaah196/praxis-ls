/**
 * Attaching documents while the file is being created.
 *
 * WHY THIS IS THE THIRD STEP AND NOT A LATER ERRAND. Legacy could only upload
 * after save (`upload.php` requires an existing ref), so in practice the
 * paperwork arrived days later or not at all — the person holding the bill of
 * lading is the person filling in the form, and once they leave the screen the
 * moment is gone. The draft dossier exists by the time this renders, so an
 * upload here is an ordinary upload with a real `dossier_id`.
 *
 * THE TYPE IS A REGISTRY VALUE, AND A NEW ONE CAN BE ADDED FROM HERE. A hard
 * list would be wrong within a month: tenants meet documents Praxis has never
 * heard of, and the answer to "there is no type for this" must not be "pick
 * Other and put it in the filename". So the picker searches `DOCUMENT_TYPE` and
 * offers to create what was typed — the TYPE is reusable from then on, on every
 * file, while each uploaded FILE stays its own vault row.
 *
 * LIMITS ARE LEGACY'S, AND THE SERVER IS THE AUTHORITY. 5 MB, PDF/PNG/JPG. The
 * checks here are a courtesy so the person is told before a slow upload rather
 * than after; the server sniffs the actual bytes, which is the check that counts.
 */
import * as React from "react";
import { tr, trc, tv } from "@/lib/i18n";
import { readerName } from "@/lib/dict-label";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/modal";
import { Input } from "@/components/ui/input";
import { FileDrop, fileDropProps } from "@/components/ui/file-drop";
import { useUpload } from "@/lib/use-upload";
import { Pill } from "@/components/ui/pill";
import { ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { useResource, errMsg } from "@/lib/use-resource";
import { VaultPreviewDialog, type VaultPreviewDocument } from "@/components/vault-preview-dialog";
import {
  listDictRefs,
  createDictRef,
  uploadVaultFile,
  type DictRef,
} from "@/lib/masterdata-api";
import { useCan } from "@/lib/route-access";

const MAX_BYTES = 5 * 1024 * 1024;
const ACCEPT = ".pdf,.png,.jpg,.jpeg";
const ACCEPTED_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/jpg",
];

/** Attached in this session — the vault is the record, this is the receipt. */
export type AttachedDoc = { doc_id: string; name: string; type: string };

export function DossierDocuments({
  dossierId,
  clientId,
  attached,
  onAttached,
}: {
  dossierId: string;
  clientId?: string | null;
  attached: AttachedDoc[];
  onAttached: (doc: AttachedDoc) => void;
}) {
  // Attaching is a vault upload, POST /tenant/documents, MOD-64 `create`.
  // A new document type is POST /financial-dictionary/refs, MOD-05 `create`.
  const can = useCan("MOD-64");
  const toast = useToast();
  const types = useResource<DictRef[]>(() => listDictRefs("DOCUMENT_TYPE"), []);
  const [typeId, setTypeId] = React.useState("");
  /**
   * Deferred: the document type is chosen after the file, and both travel in
   * the same vault call, so the bytes wait for Attach. The preview and the
   * compression do not wait.
   *
   * `profile: "document"` — a dossier attachment is evidence on an operations
   * file, so it is downscaled and re-encoded but never tonally corrected.
   */
  const docUpload = useUpload<{ doc_id: string }>({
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
  const item = docUpload.items[0] ?? null;
  const file = item?.prepared ?? item?.file ?? null;
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [preview, setPreview] = React.useState<VaultPreviewDocument | null>(null);
  // Adding a type inline, without leaving a half-filled file for Settings.
  const [newType, setNewType] = React.useState<{
    code: string;
    name: string;
  } | null>(null);

  const active = (types.data || []).filter((t) => t.is_active !== false);

  // Told before the upload, not after — the server checks the bytes themselves,
  // but a person should not wait through a transfer to be refused.
  const fileError = !file
    ? null
    : file.size > MAX_BYTES
      ? tv("That file is {{size}} MB. The limit is 5 MB.", { size: (file.size / 1024 / 1024).toFixed(1) })
      : file.type && !ACCEPTED_TYPES.includes(file.type)
        ? tr("Only PDF, PNG and JPG can be attached to a file.")
        : null;

  async function addType() {
    if (!newType?.code.trim() || !newType.name.trim()) return;
    setBusy(true);
    try {
      const row = await createDictRef({
        kind: "DOCUMENT_TYPE",
        code: newType.code
          .trim()
          .toUpperCase()
          .replace(/[^A-Z0-9]+/g, "_"),
        name_fr: newType.name.trim(),
      });
      await types.reload();
      setTypeId(row.ref_id);
      setNewType(null);
      toast.success(tr("Document type added. It is available on every file now"));
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function upload() {
    if (!file || fileError) return;
    setBusy(true);
    setError(null);
    try {
      const { ok, results } = await docUpload.start();
      const doc = results[0];
      if (!ok || !doc) {
        // The item card names the failure; keep the form open rather than
        // reporting an attachment that never landed.
        setError(tr("That document did not upload. Try again."));
        return;
      }
      const t = active.find((x) => x.ref_id === typeId);
      onAttached({
        doc_id: doc.doc_id,
        name: file.name,
        type: t ? readerName(t.name_en, t.name_fr) : tr("No type"),
      });
      docUpload.reset();
      setTypeId("");
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      {can("create") && (
      <>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          label={tr("Document Type")}
          hint={tr("Not listed? Add it. It stays available on every file.")}
        >
          <div className="flex gap-2">
            <Select
              value={typeId}
              onChange={(e) => setTypeId(e.target.value)}
              aria-label={tr("Document type")}
            >
              <option value="">{tr("Choose…")}</option>
              {active.map((t) => (
                <option key={t.ref_id} value={t.ref_id}>
                  {readerName(t.name_en, t.name_fr)}
                </option>
              ))}
            </Select>
            {can("create", "MOD-05") && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setNewType({ code: "", name: "" })}
              >
                + {tr("New")}
              </Button>
            )}
          </div>
        </Field>
        <FileDrop
          {...fileDropProps(item)}
          onPick={(picked) =>
            picked ? void docUpload.pick([picked]) : docUpload.reset()
          }
          accept={ACCEPT}
          label={trc("File", "upload")}
          hint={tr("PDF, PNG or JPG: up to 5 MB.")}
          error={fileError}
        />
      </div>

      {newType && can("create", "MOD-05") && (
        <div className="rounded-lg border bg-card p-3">
          <div className="grid gap-2 sm:grid-cols-2">
            <Input
              placeholder={tr("CODE (e.g. APEC)")}
              aria-label={tr("New document type code")}
              value={newType.code}
              onChange={(e) =>
                setNewType((s) => ({
                  ...s!,
                  code: e.target.value.toUpperCase(),
                }))
              }
            />
            <Input
              placeholder={tr("Name (e.g. Attestation de Prise en Charge)")}
              aria-label={tr("New document type name")}
              value={newType.name}
              onChange={(e) =>
                setNewType((s) => ({ ...s!, name: e.target.value }))
              }
            />
          </div>
          <div className="mt-2 flex justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setNewType(null)}
            >
              {tr("Cancel")}
            </Button>
            <Button type="button" size="sm" loading={busy} onClick={addType}>
              {tr("Add Type")}
            </Button>
          </div>
        </div>
      )}

      <div className="flex justify-end">
        <Button
          type="button"
          size="sm"
          loading={busy}
          disabled={!file || !!fileError || busy}
          onClick={upload}
        >
          {tr("Attach")}
        </Button>
      </div>
      </>
      )}

      {error && <ErrorState message={error} />}

      {attached.length > 0 && (
        <ul className="space-y-1" aria-label={tr("Attached documents")}>
          {attached.map((d) => (
            <li
              key={d.doc_id}
              className="flex items-center gap-2 rounded-md border bg-card px-3 py-1.5 text-sm"
            >
              <Pill tone="ok">{d.type}</Pill>
              <button
                type="button"
                className="min-w-0 flex-1 truncate text-left text-foreground hover:text-primary-ink hover:underline"
                onClick={() =>
                  setPreview({ doc_id: d.doc_id, title: d.name, filename: d.name })
                }
              >
                {d.name}
              </button>
            </li>
          ))}
        </ul>
      )}

      <VaultPreviewDialog document={preview} onClose={() => setPreview(null)} />
    </div>
  );
}
