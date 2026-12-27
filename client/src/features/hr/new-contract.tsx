/**
 * New Contract: who, which kind, from when. It makes a draft with the
 * company's wording and hands it back, and the caller opens the editor.
 *
 * Its own file so the person's Contracts tab can offer it (PEO-40) without
 * loading the Contracts list. Opened from a person, the person is already
 * chosen. A first contract starts on the day the staff file gives, until
 * somebody types another date.
 */
import * as React from "react";
import { tr } from "@/lib/i18n";
import * as api from "@/lib/hr-api";
import { useResource, errMsg } from "@/lib/use-resource";
import { usePaperLanguage } from "@/lib/paper-languages";
import { useEmployeeSearch } from "@/lib/employee-search";
import { dateFmt } from "@/lib/format";
import { EmployeeSelect } from "@/components/employee-select";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { Modal, Field, Select } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { useConfirm } from "@/components/ui/use-confirm";
import { farStartText, kindName, startsFar } from "./contract-state";
import { CONTRACT_KINDS, KIND_LABEL } from "./contract-vocab";

/** What a new contract can amend: one the person has been given. */
const AMENDABLE = new Set(["ISSUED", "SIGNED"]);
/** The kinds that begin with the job itself. */
const STARTS_WITH_THE_JOB = new Set(["EMPLOYMENT", "INTERNSHIP", "CONSULTANCY", "OFFER_LETTER"]);

export function NewContractForm({
  person,
  onClose,
  onCreated,
}: {
  /** Opened from this person's record: they are the one it is for. */
  person?: { employee_id: string; full_name?: string | null };
  onClose: () => void;
  onCreated: (c: api.Contract) => void;
}) {
  // Searched on the server: a plain read of /employees stops at fifty people (PEO-11).
  const staff = useEmployeeSearch();
  const [confirm, question] = useConfirm();
  const [f, setF] = React.useState({
    employee_id: person?.employee_id || "",
    kind: "EMPLOYMENT",
    language: "",
    // null: not typed, so the staff file's day stands. "" is a date cleared on purpose.
    effective_on: null as string | null,
    end_on: "",
    amends_contract_id: "",
  });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((s) => ({ ...s, [k]: v }));
  // One language for the company's contracts: the draft is written in it (LAN-01).
  const { only } = usePaperLanguage("EMPLOYMENT_CONTRACT");
  const amending = f.kind === "AMENDMENT";

  const theirs = useResource(
    () =>
      f.employee_id
        ? Promise.all([api.listContracts({ employee_id: f.employee_id }), api.getEmployee(f.employee_id)])
        : Promise.resolve(null),
    [f.employee_id],
  );
  const [contracts, employee] = theirs.data || [[] as api.Contract[], null];
  const amendable = contracts.filter((c) => AMENDABLE.has(c.status) && c.kind !== "AMENDMENT");
  React.useEffect(() => {
    // The newest one is almost always the one being changed.
    if (amending && !f.amends_contract_id && amendable[0]) set("amends_contract_id", amendable[0].hr_contract_id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [amending, amendable[0]?.hr_contract_id]);

  const first = Boolean(employee) && !contracts.some((c) => c.status !== "DRAFT");
  const fromFile = first && STARTS_WITH_THE_JOB.has(f.kind) ? (employee?.hired_on || "").slice(0, 10) : "";
  const start = f.effective_on ?? fromFile;

  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (startsFar(start)) {
      const ok = await confirm({
        title: tr("Start more than a year from now?"),
        body: farStartText(start),
        confirmLabel: tr("Create Draft"),
        cancelLabel: tr("Change the Date"),
      });
      if (!ok) return;
    }
    setBusy(true);
    setError(null);
    try {
      const created = await api.createContract({
        employee_id: f.employee_id || undefined,
        kind: f.kind,
        language: f.language === "en" || f.language === "fr" ? f.language : undefined,
        effective_on: start || undefined,
        end_on: amending ? undefined : f.end_on || undefined,
        amends_contract_id: amending ? f.amends_contract_id || undefined : undefined,
      });
      onCreated(created);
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
      title={person?.full_name ? `${tr("New Contract")} · ${person.full_name}` : tr("New Contract")}
      description={tr(
        "It starts as a draft with the company's wording for that kind and language, and opens in the editor.",
      )}
    >
      <form className="space-y-4" onSubmit={submit}>
        {!person && (
          <Field label={tr("Employee")} required>
            <EmployeeSelect
              value={f.employee_id}
              onChange={(e) =>
                setF((s) => ({ ...s, employee_id: e?.employee_id || "", effective_on: null, amends_contract_id: "" }))
              }
              employees={staff.employees}
              loading={staff.loading}
              error={staff.error}
              onSearch={staff.setTerm}
              emptyLabel={tr("Choose a Person")}
              searchPlaceholder={tr("Search name, matricule or job title…")}
              note={staff.truncated ? tr("Only the first matches are shown. Type more of the name.") : undefined}
              label={tr("Employee")}
            />
          </Field>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Kind")} required>
            <Select value={f.kind} onChange={(e) => set("kind", e.target.value)}>
              {CONTRACT_KINDS.map((k) => (
                <option key={k} value={k}>
                  {tr(KIND_LABEL[k])}
                </option>
              ))}
            </Select>
          </Field>
          {!only && (
            <Field
              label={tr("Language")}
              about={tr(
                "The language the contract is written in. The clauses are stored in it, so the choice is about the text, not about printing.",
              )}
            >
              <Select value={f.language} onChange={(e) => set("language", e.target.value)}>
                <option value="">{tr("Company Default")}</option>
                <option value="en">English</option>
                <option value="fr">{tr("Français")}</option>
              </Select>
            </Field>
          )}
        </div>
        {amending && (
          <Field label={tr("Contract to Amend")} required>
            <Select
              value={f.amends_contract_id}
              disabled={!f.employee_id}
              onChange={(e) => set("amends_contract_id", e.target.value)}
            >
              <option value="">
                {f.employee_id && !theirs.loading && !amendable.length
                  ? tr("No issued contract to amend")
                  : tr("Choose a contract")}
              </option>
              {amendable.map((c) => (
                <option key={c.hr_contract_id} value={c.hr_contract_id}>
                  {[c.doc_number || kindName(c.kind), dateFmt(c.effective_on)].filter(Boolean).join(", ")}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={amending ? tr("Takes Effect On") : tr("Start Date")}
            about={fromFile ? tr("Taken from the start date on the person's staff file. Change it here if this contract starts another day.") : undefined}
          >
            <DateField value={start} onChange={(iso) => set("effective_on", iso)} />
          </Field>
          {!amending && (
            <Field label={tr("End Date")} about={tr("Leave it empty for an open-ended contract.")}>
              <DateField value={f.end_on} min={start || undefined} onChange={(iso) => set("end_on", iso)} />
            </Field>
          )}
        </div>
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button
            type="submit"
            loading={busy}
            disabled={!f.employee_id || busy || (amending && !f.amends_contract_id)}
          >
            {tr("Create Draft")}
          </Button>
        </div>
      </form>
      {question}
    </Modal>
  );
}
