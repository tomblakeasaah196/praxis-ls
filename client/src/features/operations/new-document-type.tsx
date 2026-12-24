/**
 * A document type nobody has listed yet, added without leaving the file.
 *
 * One question that matters, its name. The code is made from it unless the
 * person knows a better one: "APEC" reads better than
 * ATTESTATION_DE_PRISE_EN_CHARGE on a small label.
 */
import * as React from "react";
import { Dialog } from "@/components/ui/dialog";
import { FormButtons } from "@/components/ui/form-buttons";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { codeFromName } from "@/lib/code-from-name";
import { focusFirstInvalid } from "@/lib/focus-first-invalid";
import { currentLocale, tr } from "@/lib/i18n";
import { createDictRef, type DictRef } from "@/lib/masterdata-api";
import { errMsg } from "@/lib/use-resource";

export function NewDocumentType({ onClose, onCreated }: { onClose: () => void; onCreated: (row: DictRef) => void | Promise<void> }) {
  const toast = useToast();
  const formRef = React.useRef<HTMLFormElement>(null);
  const [name, setName] = React.useState("");
  const [code, setCode] = React.useState("");
  const [tried, setTried] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const kept = codeFromName(code) || codeFromName(name);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    // It opens on top of a form, and React hands that form this submit too.
    e.stopPropagation();
    if (!name.trim() || !kept) {
      setTried(true);
      focusFirstInvalid(formRef.current);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const text = name.trim();
      // The list keeps a name in each language and needs the French one. Typed
      // in English, it is the English name too, until somebody translates it.
      const row = await createDictRef({
        kind: "DOCUMENT_TYPE",
        code: kept,
        name_fr: text,
        ...(currentLocale().startsWith("fr") ? {} : { name_en: text }),
      });
      await onCreated(row);
      toast.success(tr("Document type added. Every file can use it."));
      onClose();
    } catch (err) {
      setError(errMsg(err));
      setBusy(false);
    }
  }

  return (
    <Dialog open onClose={onClose} title={tr("New Document Type")} description={tr("It joins the list for every file, not only this one.")}>
      <form ref={formRef} onSubmit={submit} noValidate className="space-y-4">
        <Field label={tr("Name")} required error={tried && !name.trim() ? tr("Enter the name of the document.") : undefined}>
          <Input autoComplete="off" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={tr("Code")} about={tr("A short code, like APEC. Leave it blank and it is made from the name.")}>
          <Input className="num" autoComplete="off" maxLength={40} placeholder="APEC" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} />
        </Field>
        {error && <ErrorState message={error} />}
        <FormButtons busy={busy} onCancel={onClose} saveLabel={tr("Add Type")} />
      </form>
    </Dialog>
  );
}
