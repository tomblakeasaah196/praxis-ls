/**
 * Empower › Employees › the settings button: Required Documents (15280, owner
 * decisions of 15/12/2026, "lean").
 *
 * One company list. Each staff document type is either not required, or
 * required of everyone, of drivers only, or of foreign staff only (a person
 * whose nationality differs from their employer's country). That is the whole
 * setting: one choice per document, saved in one go, and every person's papers
 * status is recomputed on the server when it lands.
 *
 * Shown only to a role that may EDIT employees (the grant `PUT
 * /employees/papers/settings` takes).
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { errMsg, useResource } from "@/lib/use-resource";
import * as api from "@/lib/hr-api";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/modal";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";

type Choice = "NONE" | api.PaperScope;

/** The choice a row is showing, from what the server holds. */
const choiceOf = (r: api.PapersSettingRow): Choice => (r.is_required ? r.employee_scope : "NONE");

const PAPER_CHOICES: { value: Choice; label: string }[] = [
  { value: "NONE", label: "Not Required" },
  { value: "ALL", label: "Everyone" },
  { value: "DRIVERS", label: "Drivers Only" },
  { value: "FOREIGN", label: "Foreign Staff Only" },
];

export function EmployeePapersSettingsDialog({
  open,
  onClose,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  onSaved?: () => void;
}) {
  const toast = useToast();
  // Fresh on every opening: a colleague may have changed it since.
  const res = useResource(() => (open ? api.papersSettings() : Promise.resolve(null)), [open], { fresh: true });
  const [choices, setChoices] = React.useState<Record<string, Choice>>({});
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!res.data) return;
    setChoices(Object.fromEntries(res.data.map((r) => [r.document_type_id, choiceOf(r)])));
    setError(null);
  }, [res.data]);

  const rows = res.data || [];
  const changed = rows.filter((r) => choices[r.document_type_id] && choices[r.document_type_id] !== choiceOf(r));
  const required = rows.filter((r) => (choices[r.document_type_id] || choiceOf(r)) !== "NONE").length;

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const out = await api.savePapersSettings(
        changed.map((r) => {
          const c = choices[r.document_type_id];
          return {
            document_type_id: r.document_type_id,
            is_required: c !== "NONE",
            // A row switched off keeps the scope it had, so switching it back
            // on returns to the same people.
            employee_scope: c === "NONE" ? r.employee_scope : c,
          };
        }),
      );
      toast.success(tv("Required documents saved. {{n}} people rechecked.", { n: out.recomputed.people }));
      onSaved?.();
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={tr("Required Documents")}
      description={tr(
        "The papers every employee must have on file. A document can be asked of everyone, of drivers only, or of foreign staff only (nationality different from the employer's country). Each person's Documents tab shows what is missing and can ask them for it.",
      )}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button onClick={() => void save()} loading={busy} disabled={!res.data || changed.length === 0}>
            {tr("Save")}
          </Button>
        </>
      }
    >
      {res.error ? (
        <ErrorState message={res.error} />
      ) : !res.data ? (
        <LoadingRow label={tr("Loading…")} />
      ) : (
        <div className="space-y-3">
          <p className="text-label text-muted-foreground" aria-live="polite">
            {tv("{{n}} required", { n: required })}
          </p>
          <ul className="divide-y rounded-lg border">
            {rows.map((r) => {
              const id = `paper-${r.document_type_id}`;
              return (
                <li key={r.document_type_id} className="flex items-center justify-between gap-3 px-3 py-2">
                  <label htmlFor={id} className="min-w-0 flex-1 truncate text-sm">
                    {tr(r.name)}
                  </label>
                  <Select
                    id={id}
                    className="w-44 shrink-0"
                    value={choices[r.document_type_id] || choiceOf(r)}
                    onChange={(e) => setChoices((c) => ({ ...c, [r.document_type_id]: e.target.value as Choice }))}
                  >
                    {PAPER_CHOICES.map((c) => (
                      <option key={c.value} value={c.value}>
                        {tr(c.label)}
                      </option>
                    ))}
                  </Select>
                </li>
              );
            })}
          </ul>
          {error ? <ErrorState message={error} /> : null}
        </div>
      )}
    </Dialog>
  );
}
