/**
 * Upload Documents: the guided form of the Documents library.
 *
 * Belongs To decides where a file is filed (lib/document-library-api.ts):
 *   · a corporate entity, client, supplier or employee: on that record's own
 *     register, with the register's document type, number and expiry, so the
 *     renewal reminders that read the register read this file too;
 *   · an operations file, or nothing: on the library, with a title, the area
 *     that reads it, the library's Document Type, tags and an expiry.
 * Each choice is offered only to someone whose grant lets it save.
 *
 * Several files may be chosen at once; each is filed the same way and named
 * by its own file name unless one file is chosen and given a title. Upload New
 * Version takes one file and keeps everything else from the file it replaces.
 */
import * as React from "react";
import { tr, trc, tv } from "@/lib/i18n";
import { cell } from "@/lib/format";
import { errMsg, useResource } from "@/lib/use-resource";
import { useCan } from "@/lib/route-access";
import { useUpload } from "@/lib/use-upload";
import * as md from "@/lib/masterdata-api";
import * as hr from "@/lib/hr-api";
import {
  AREAS,
  BELONGS_MODULE,
  fileDocument,
  type Area,
  type BelongsKind,
  type LibraryRow,
  type UploadFiling,
} from "@/lib/document-library-api";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/modal";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { DateField } from "@/components/ui/date-field";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/states";
import { FilePicker, UploadList } from "@/components/ui/image-upload";
import { useToast } from "@/components/ui/toast";
import { SearchSelect, type Row } from "@/components/ui/search-select";
import { EntityPicker } from "@/components/entity-picker";
import { EmployeePicker } from "@/components/employee-picker";
import { OperationsFilePicker, fileLabel } from "@/components/operations/file-picker";
import { usePrompt } from "@/components/ui/use-prompt";

// The Office formats the Library previews (DOC-05), old and new: a .doc, .xls
// or .ppt is converted on the server like the rest.
const ACCEPT = ".pdf,.png,.jpg,.jpeg,.webp,.txt,.csv,.docx,.doc,.xlsx,.xls,.pptx,.ppt";
const MAX_BYTES = 25 * 1024 * 1024;

const AREA_LABEL: Record<Area, string> = {
  finance: "Finance",
  sales: "Sales",
  operations: "Operations",
  procurement: "Procurement",
  hr: "HR",
  company: "Company",
};
const BELONGS_LABEL: Record<BelongsKind, string> = {
  none: "No Record",
  entity: "Corporate Entity",
  client: "Client",
  supplier: "Supplier",
  employee: "Employee",
  dossier: "Operations File",
};

/** A register's type list for the record kind chosen, as Select options. */
function useTypeOptions(belongs: BelongsKind) {
  return useResource<{ value: string; label: string }[]>(async () => {
    if (belongs === "entity" || belongs === "client" || belongs === "supplier") {
      const applies = belongs === "entity" ? "ENTITY" : belongs === "client" ? "CLIENT" : "SUPPLIER";
      return (await md.listDocumentTypes(applies)).map((t) => ({ value: t.document_type_id, label: String(t.name ?? t.code) }));
    }
    if (belongs === "employee") {
      return (await hr.employeeDocumentTypes()).map((t) => ({ value: t.document_type_id, label: t.name }));
    }
    return (await md.listDictRefs("DOCUMENT_TYPE")).map((t) => ({ value: t.ref_id, label: t.name_en || t.name_fr }));
  }, [belongs]);
}

const empty: UploadFiling = {
  belongs: "none",
  belongsId: null,
  typeId: null,
  title: "",
  number: "",
  expiresOn: "",
  area: "",
  tags: "",
  replacesId: null,
};

/**
 * What the toast says once every file is in: the file by its title when one file of the Library alone was
 * titled, otherwise how many. A record's paper is named by its type and number only once it is listed.
 */
export function arrivedMessage({ newVersion, count, title }: { newVersion: boolean; count: number; title: string }): string {
  if (newVersion) return tr("The new version is in the Library.");
  if (count > 1) return tv("{{count}} documents are in the Library.", { count });
  if (title) return tv("{{name}} is in the Library.", { name: title });
  return tr("The document is in the Library.");
}

export function DocumentUploadDialog({
  open,
  replaces,
  onClose,
  onSaved,
}: {
  open: boolean;
  /** Upload New Version: the file this one replaces. */
  replaces?: LibraryRow | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const can = useCan("MOD-64");
  const [filing, setFiling] = React.useState<UploadFiling>(empty);
  const [recordLabel, setRecordLabel] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [prompt, promptDialog] = usePrompt();
  const toast = useToast();
  const filingRef = React.useRef(filing);
  filingRef.current = filing;
  // How many files are chosen, read when each one is sent.
  const countRef = React.useRef(0);

  const set = (patch: Partial<UploadFiling>) => setFiling((f) => ({ ...f, ...patch }));
  const newVersion = !!replaces;
  const register = ["entity", "client", "supplier", "employee"].includes(filing.belongs);
  const library = !newVersion && !register;

  const upload = useUpload<{ doc_id: string }>({
    profile: "document",
    autoStart: false,
    multiple: !newVersion,
    maxBytes: MAX_BYTES,
    // One file at a time, each filed with what the form holds when Upload is
    // pressed. With several files, each is titled by its own name.
    send: (file, ctx) => {
      const f = filingRef.current;
      const several = countRef.current > 1;
      const own = file.name.replace(/\.[A-Za-z0-9]{1,8}$/, "");
      // A new version keeps the title of the file it replaces.
      const title = f.replacesId ? "" : several || !f.title.trim() ? own : f.title;
      return fileDocument(file, { ...f, title }, ctx);
    },
  });
  const resetUpload = upload.reset;
  countRef.current = upload.items.length;

  React.useEffect(() => {
    if (!open) return;
    resetUpload();
    setFiling({ ...empty, replacesId: replaces ? replaces.doc_id : null });
    setRecordLabel("");
    setError(null);
  }, [open, replaces, resetUpload]);

  const types = useTypeOptions(filing.belongs);
  const allowed = (Object.keys(BELONGS_LABEL) as BelongsKind[]).filter(
    (k) => k === "none" || can("edit", BELONGS_MODULE[k as Exclude<BelongsKind, "none">]),
  );

  const one = upload.items.length === 1;
  const missing =
    !upload.items.length ||
    upload.items.some((i) => i.state === "error") ||
    (!newVersion && filing.belongs !== "none" && !filing.belongsId) ||
    (register && !filing.typeId) ||
    (library && !filing.area) ||
    (library && one && !filing.title.trim());

  async function addType() {
    const name = await prompt({
      title: tr("Add Document Type"),
      label: tr("Name"),
      validate: (v) => (v.trim().length < 2 ? tr("Too short") : null),
    });
    if (!name) return;
    try {
      const row = await md.createDictRef({
        kind: "DOCUMENT_TYPE",
        code: name.trim().toUpperCase().replace(/[^A-Z0-9]+/g, "_"),
        name_fr: name.trim(),
        name_en: name.trim(),
      });
      await types.reload();
      set({ typeId: row.ref_id });
    } catch (e) {
      setError(errMsg(e));
    }
  }

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const { ok } = await upload.start();
      if (!ok) {
        setError(tr("Some files did not upload. Try again."));
        return;
      }
      // The window closes the moment the server has answered, before anyone could read the list's
      // "Upload complete": the message says what arrived (found filming the Library video, 15/12/2026).
      toast.success(arrivedMessage({ newVersion, count: upload.items.length, title: library ? filing.title.trim() : "" }));
      onSaved();
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  const pickRecord = (id: string | null, label: string) => {
    set({ belongsId: id });
    setRecordLabel(label);
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={newVersion ? tr("Upload New Version") : tr("Upload Documents")}
      size="lg"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button onClick={submit} loading={busy} disabled={missing}>
            {tr("Upload")}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {newVersion && replaces ? <p className="text-sm font-medium">{replaces.name}</p> : null}
        <Field label={newVersion ? trc("File", "upload") : trc("Files", "upload")} required>
          <FilePicker
            accept={ACCEPT}
            multiple={!newVersion}
            hint={tr("PDF, image, text or Office file · up to 25 MB")}
            onPick={(files) => upload.pick(files)}
          />
        </Field>
        <UploadList items={upload.items} onRemove={upload.remove} onRetry={upload.retry} />

        {!newVersion && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={tr("Belongs To")} required>
              <Select
                aria-label={tr("Belongs To")}
                value={filing.belongs}
                onValueChange={(v) => {
                  set({ belongs: v as BelongsKind, belongsId: null, typeId: null });
                  setRecordLabel("");
                }}
                options={allowed.map((k) => ({ value: k, label: tr(BELONGS_LABEL[k]) }))}
              />
            </Field>

            {filing.belongs === "entity" && (
              <Field label={tr("Corporate Entity")} required>
                <EntityPicker value={filing.belongsId} onChange={(id) => pickRecord(id, "")} label={tr("Corporate Entity")} />
              </Field>
            )}
            {(filing.belongs === "client" || filing.belongs === "supplier") && (
              <Field label={tr(BELONGS_LABEL[filing.belongs])} required>
                <SearchSelect
                  path={filing.belongs === "client" ? "/clients" : "/suppliers"}
                  label={tr(BELONGS_LABEL[filing.belongs])}
                  value={recordLabel}
                  placeholder={tr("Search by name")}
                  getKey={(r: Row) => String(r.client_id ?? r.supplier_id)}
                  getLabel={(r: Row) => cell(r.name)}
                  onSelect={(r: Row) => pickRecord(String(r.client_id ?? r.supplier_id), cell(r.name))}
                />
              </Field>
            )}
            {filing.belongs === "employee" && (
              <Field label={tr("Employee")} required>
                {filing.belongsId ? (
                  <div className="flex items-center justify-between gap-2 rounded-[10px] border px-3 py-2 text-sm">
                    <span className="truncate">{recordLabel}</span>
                    <Button size="sm" variant="ghost" onClick={() => pickRecord(null, "")}>
                      {tr("Change")}
                    </Button>
                  </div>
                ) : (
                  <EmployeePicker label={tr("Employee")} onPick={(e) => pickRecord(e.employee_id, e.full_name || "")} />
                )}
              </Field>
            )}
            {filing.belongs === "dossier" && (
              <OperationsFilePicker
                label={tr("Operations File")}
                required
                value={filing.belongsId}
                onSelect={(f) => pickRecord(f.dossier_id, fileLabel(f))}
                onClear={() => pickRecord(null, "")}
              />
            )}

            <Field label={tr("Document Type")} required={register}>
              <div className="flex gap-2">
                <Select
                  aria-label={tr("Document Type")}
                  value={filing.typeId ?? ""}
                  onValueChange={(v) => set({ typeId: v || null })}
                  options={types.data ?? []}
                  placeholder={types.data ? tr("Choose a type") : tr("Loading…")}
                />
                {!register && can("create", "MOD-05") ? (
                  <Button variant="outline" onClick={addType} aria-label={tr("Add Document Type")}>
                    +
                  </Button>
                ) : null}
              </div>
            </Field>

            {library && (
              <Field label={tr("Area_document")} required>
                <Select
                  aria-label={tr("Area_document")}
                  value={filing.area}
                  onValueChange={(v) => set({ area: v as Area })}
                  options={AREAS.map((a) => ({ value: a, label: tr(AREA_LABEL[a]) }))}
                  placeholder={tr("Choose an area")}
                />
              </Field>
            )}

            {one && filing.belongs !== "client" && filing.belongs !== "supplier" && (
              <Field label={tr("Title")} required={library && one} className="sm:col-span-2">
                <Input value={filing.title} onChange={(e) => set({ title: e.target.value })} aria-label={tr("Title")} />
              </Field>
            )}
            {register && (
              <Field label={tr("Document Number")}>
                <Input value={filing.number} onChange={(e) => set({ number: e.target.value })} aria-label={tr("Document Number")} />
              </Field>
            )}
            <Field label={tr("Expiry Date")}>
              <DateField value={filing.expiresOn} onChange={(v) => set({ expiresOn: v })} />
            </Field>
            {library && (
              <Field label={tr("Tags")} className="sm:col-span-2">
                <Input value={filing.tags} onChange={(e) => set({ tags: e.target.value })} aria-label={tr("Tags")} />
              </Field>
            )}
          </div>
        )}
        {error && <ErrorState message={error} />}
      </div>
      {promptDialog}
    </Dialog>
  );
}
