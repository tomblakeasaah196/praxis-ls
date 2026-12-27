/**
 * The customs regime of a file, a costing request or a transit order: the
 * company's own list, one for every service (FIL-01).
 *
 * A regime that is missing is added from here, by whoever may change the
 * company's lists, and is then offered everywhere.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormButtons } from "@/components/ui/form-buttons";
import { Input } from "@/components/ui/input";
import { Field, Select } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { focusFirstInvalid } from "@/lib/focus-first-invalid";
import { tr } from "@/lib/i18n";
import { createDictRef, type DictRef } from "@/lib/masterdata-api";
import { useCan } from "@/lib/route-access";
import { errMsg } from "@/lib/use-resource";
import type { RegimeChoice } from "./customs-regime-choices";
import { regimeLabel } from "./paper-words";

export function CustomsRegimeSelect({
  choices,
  value,
  onChange,
  blank,
  children,
  ...aria
}: {
  choices: RegimeChoice[];
  value: string;
  onChange: (code: string) => void;
  /** What the unanswered choice reads. */
  blank: string;
  /** Choices after the list: "Another regime". */
  children?: React.ReactNode;
} & Omit<React.ComponentProps<typeof Select>, "value" | "onChange" | "children">) {
  const can = useCan("MOD-05");
  const [adding, setAdding] = React.useState(false);
  const [added, setAdded] = React.useState<RegimeChoice[]>([]);
  const all = [...choices, ...added.filter((a) => !choices.some((c) => c.value === a.value))];

  return (
    <div className="space-y-1">
      <Select value={value} onChange={(e) => onChange(e.target.value)} {...aria}>
        <option value="">{blank}</option>
        {all.map((c) => (
          <option key={c.value} value={c.value}>
            {c.label}
          </option>
        ))}
        {children}
      </Select>
      {can("create") && (
        <Button type="button" size="sm" variant="ghost" onClick={() => setAdding(true)}>
          {tr("Add a Customs Regime")}
        </Button>
      )}
      {adding && (
        <NewCustomsRegime
          onClose={() => setAdding(false)}
          onCreated={(row) => {
            setAdded((s) => [...s, { value: row.code, label: regimeLabel(row.code, row.name_en, row.name_fr) }]);
            onChange(row.code);
          }}
        />
      )}
    </div>
  );
}

function NewCustomsRegime({ onClose, onCreated }: { onClose: () => void; onCreated: (row: DictRef) => void }) {
  const toast = useToast();
  const formRef = React.useRef<HTMLFormElement>(null);
  const [f, setF] = React.useState({ code: "", fr: "", en: "" });
  const [tried, setTried] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF((s) => ({ ...s, [k]: e.target.value }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    // It opens on top of a form, and React hands that form this submit too.
    e.stopPropagation();
    if (!f.code.trim() || !f.fr.trim()) {
      setTried(true);
      focusFirstInvalid(formRef.current);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const row = await createDictRef({
        kind: "CUSTOMS_REGIME",
        code: f.code.trim().toUpperCase(),
        name_fr: f.fr.trim(),
        name_en: f.en.trim() || undefined,
      });
      onCreated(row);
      toast.success(tr("Customs regime added. Every service can use it."));
      onClose();
    } catch (err) {
      setError(errMsg(err));
      setBusy(false);
    }
  }

  return (
    <Dialog open onClose={onClose} title={tr("New Customs Regime")} description={tr("It joins the list for every service, not only this file.")}>
      <form ref={formRef} onSubmit={submit} noValidate className="space-y-4">
        <Field label={tr("Code")} required error={tried && !f.code.trim() ? tr("Enter the code customs use.") : undefined}>
          <Input className="num" autoComplete="off" maxLength={20} placeholder="IM5" value={f.code} onChange={set("code")} />
        </Field>
        <Field label={tr("Name (FR)")} required about={tr("Printed beside the code on a French transit order.")} error={tried && !f.fr.trim() ? tr("Enter the French name.") : undefined}>
          <Input autoComplete="off" maxLength={80} value={f.fr} onChange={set("fr")} />
        </Field>
        <Field label={tr("Name (EN)")} about={tr("Printed on an English one. Left blank, the French name is used.")}>
          <Input autoComplete="off" maxLength={80} value={f.en} onChange={set("en")} />
        </Field>
        {error && <ErrorState message={error} />}
        <FormButtons busy={busy} onCancel={onClose} saveLabel={tr("Add Regime")} />
      </form>
    </Dialog>
  );
}
