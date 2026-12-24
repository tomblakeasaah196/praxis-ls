/**
 * Employee 360 › Documents › Add Document (EMP-11, owner 17/12/2026).
 *
 * One button instead of a chip per document type: it opens this side panel on
 * a short searchable list, the papers this person is missing first (marked
 * Required), then every other type. Picking one shows the upload form in the
 * same panel. The checklist's Add on a missing paper opens it with that type
 * already chosen.
 *
 * The form is the one the tab always had: an optional scan (compressed, sent
 * with its progress shown on the FileDrop), Number, Issued On and Expires On.
 *
 * Edit (lead, 17/12/2026): a filed document's row has Edit, which opens this
 * panel on the form, prefilled, to correct a typo in Number, Issued On or
 * Expires On. It saves through PATCH /employees/:id/documents/:documentId,
 * which writes the audit line. The scan is not offered: a new scan is a new
 * document, filed beside the old one (employees.service updateDocument).
 *
 * The ID card's number and dates are on the staff file already, so its form
 * opens with them (PEO-40). They are only a start: what is saved is what the
 * form says.
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { documentTypeName } from "@/lib/names";
import { errMsg, useResource } from "@/lib/use-resource";
import * as api from "@/lib/hr-api";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/modal";
import { Input } from "@/components/ui/input";
import { DateField } from "@/components/ui/date-field";
import { FileDrop } from "@/components/ui/file-drop";
import { Pill } from "@/components/ui/pill";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { compressImage } from "@/lib/image-compress";
import { fileToDataUrl, fileTooLarge } from "./employee-form-model";

/** The paper whose number and dates the employee record itself holds. */
const ID_CARD_CODE = "EMP_ID_CARD";
const day = (v?: string | null) => (v ? String(v).slice(0, 10) : "");

export function AddDocumentPanel({
  employeeId,
  initialCode,
  missing,
  onClose,
  onSaved,
  editing = null,
}: {
  employeeId: string;
  /** A filed document to correct; the panel opens on its form, prefilled. */
  editing?: api.EmployeeDocument | null;
  /** A type already chosen (the checklist's Add); null opens on the list. */
  initialCode: string | null;
  /** Codes of the papers this person is missing that are required of them. */
  missing: ReadonlySet<string>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const types = useResource(() => api.employeeDocumentTypes(), []);
  const [code, setCode] = React.useState<string | null>(initialCode);
  const [query, setQuery] = React.useState("");
  const [file, setFile] = React.useState<File | null>(null);
  /** The scan rides inside the document payload, so this is that one request's
   *  percentage, which is the honest number, since the scan is its weight. */
  const [progress, setProgress] = React.useState<number | null>(null);
  const [done, setDone] = React.useState(false);
  const [number, setNumber] = React.useState(editing?.document_number || "");
  const [issued, setIssued] = React.useState(day(editing?.issued_on));
  const [expires, setExpires] = React.useState(day(editing?.expires_on));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const toast = useToast();

  // Only for the paper the record describes, and never over a correction.
  const known = useResource(
    () => (code === ID_CARD_CODE && !editing ? api.getEmployee(employeeId) : Promise.resolve(null)),
    [employeeId, code, Boolean(editing)],
  );
  const offered = React.useRef(false);
  React.useEffect(() => {
    const e = known.data;
    if (!e || code !== ID_CARD_CODE || offered.current) return;
    offered.current = true;
    setNumber((v) => v || e.id_document_number || "");
    setIssued((v) => v || day(e.id_document_issued_on));
    setExpires((v) => v || day(e.id_document_expires_on));
  }, [known.data, code]);

  const all = types.data || [];
  const chosen = code ? all.find((t) => t.code === code) : undefined;
  const editName = documentTypeName(editing?.document_type_name) || editing?.title || documentTypeName(chosen?.name) || tr("Document");
  const onForm = Boolean(editing) || Boolean(code);
  const q = query.trim().toLowerCase();
  const list = all
    .filter((t) => !q || documentTypeName(t.name).toLowerCase().includes(q) || t.name.toLowerCase().includes(q))
    .sort(
      (a, b) =>
        Number(missing.has(b.code)) - Number(missing.has(a.code)) || documentTypeName(a.name).localeCompare(documentTypeName(b.name)),
    );

  function pick(next: string | null) {
    offered.current = false;
    setCode(next);
    setFile(null);
    setProgress(null);
    setDone(false);
    setNumber("");
    setIssued("");
    setExpires("");
    setError(null);
  }

  async function saveEdit() {
    if (!editing) return;
    setBusy(true);
    setError(null);
    try {
      await api.updateEmployeeDocument(employeeId, editing.document_id, {
        document_number: number.trim() || null,
        issued_on: issued || null,
        expires_on: expires || null,
      });
      toast.success(tv("{{name}} saved.", { name: editName }));
      onSaved();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (editing) return saveEdit();
    if (!code) return;
    setBusy(true);
    setError(null);
    try {
      // Compressed before it is encoded. "document" keeps the source format:
      // a staff file is evidence, and it is never tonally corrected.
      const prepared = file ? (await compressImage(file, "document")).file : null;
      if (prepared) {
        setProgress(0);
        setDone(false);
      }
      await api.addEmployeeDocument(
        employeeId,
        {
          document_type_code: code,
          document_number: number.trim() || null,
          issued_on: issued || null,
          expires_on: expires || null,
          file_data_url: prepared ? await fileToDataUrl(prepared) : null,
          file_name: prepared ? prepared.name : null,
        },
        prepared ? setProgress : undefined,
      );
      if (prepared) {
        setProgress(100);
        setDone(true);
      }
      toast.success(tv("{{name}} added to the file.", { name: documentTypeName(chosen?.name) || tr("Document") }));
      onSaved();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      placement="right"
      title={
        editing
          ? tv("Edit {{name}}", { name: editName })
          : chosen
            ? tv("Add {{name}}", { name: documentTypeName(chosen.name) })
            : tr("Add Document")
      }
      footer={
        onForm ? (
          <>
            <Button variant="outline" onClick={onClose} disabled={busy}>
              {tr("Cancel")}
            </Button>
            <Button loading={busy} disabled={busy || Boolean(fileTooLarge(file))} onClick={() => void save()}>
              {editing ? tr("Save Changes") : tr("Add to File")}
            </Button>
          </>
        ) : (
          <Button variant="outline" onClick={onClose}>
            {tr("Cancel")}
          </Button>
        )
      }
    >
      {types.error && <ErrorState message={types.error} />}
      {!onForm ? (
        <div className="space-y-3">
          <Field label={tr("Find a Document")}>
            <Input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={tr("Search")}
            />
          </Field>
          {types.data && list.length === 0 ? (
            <EmptyState title={tr("No document type matches.")} />
          ) : (
            <ul className="divide-y rounded-md border" aria-label={tr("Document Types")}>
              {list.map((t) => (
                <li key={t.document_type_id}>
                  <button
                    type="button"
                    className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
                    onClick={() => pick(t.code)}
                  >
                    <span className="min-w-0 truncate">{documentTypeName(t.name)}</span>
                    {missing.has(t.code) && <Pill tone="orange">{tr("Required")}</Pill>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {!initialCode && !editing && (
            <Button size="sm" variant="ghost" icon={null} onClick={() => pick(null)}>
              {tr("Pick Another Type")}
            </Button>
          )}
          {!editing && (
            <FileDrop
            file={file}
            uploadProgress={progress}
            uploadSuccess={done}
            onPick={(picked) => {
              setProgress(null);
              setDone(false);
              setFile(picked);
            }}
            accept="image/png,image/jpeg,image/webp,application/pdf"
            hint={tr("PNG, JPG, WebP or PDF, up to 6 MB. A scan is optional.")}
            error={fileTooLarge(file)}
            />
          )}
          <Field label={tr("Number")}>
            <Input value={number} onChange={(e) => setNumber(e.target.value)} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={tr("Issued On")}>
              <DateField value={issued} onChange={setIssued} />
            </Field>
            <Field label={tr("Expires On")}>
              <DateField value={expires} onChange={setExpires} />
            </Field>
          </div>
          {error && <ErrorState message={error} />}
        </div>
      )}
    </Dialog>
  );
}
