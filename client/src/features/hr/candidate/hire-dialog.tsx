/**
 * Hiring somebody, the one way it is done (Empower QA HIR-11, 12, 14).
 *
 * The board used to hire in one click and the candidate page asked for a date
 * it did not require. Both open this now, because what it asks is what the
 * employee record cannot be made without: the day they start, the company they
 * join when there is more than one, their title and their type of contract.
 *
 * It then says what really happened, from the server's own answer: which record,
 * whether it was one they already had, and whether a checklist was raised. "The
 * checklist is ready" was shown to every company whose templates were still
 * switched off, which is all of them on the first day.
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/modal";
import { Input } from "@/components/ui/input";
import { DateField } from "@/components/ui/date-field";
import { Callout } from "@/components/ui/callout";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { AccessLink } from "@/components/ui/access-link";
import { useResource, errMsg } from "@/lib/use-resource";
import { dateFmt } from "@/lib/format";
import { hiringEntities, type Vacancy } from "@/lib/hr-api";
import type { HireFields, HireResult } from "@/lib/candidate-api";
import { EMPLOYMENT_TYPES } from "../employee-form-model";
import { CONTRACT_TYPE_LABEL, contractTypeOf } from "./contract-type";

/** What the dialog needs to know about the role. Null for an open application. */
export type HireRole = Pick<Vacancy, "title" | "entity_id" | "employment_type" | "target_start_date">;

function Outcome({ name, startsOn, result }: { name: string; startsOn: string; result: HireResult }) {
  const back = result.employee_reused && result.employee_status === "TERMINATED";
  return (
    <div className="space-y-3">
      <Callout tone={back ? "warn" : "ok"} title={result.employee_reused ? tv("{{name}} already had an employee record", { name }) : tv("{{name}} is hired", { name })}>
        {back
          ? tr("They worked here before and that record is closed. Open it and bring them back into service.")
          : result.employee_reused
            ? tr("It was kept, so nobody is counted twice.")
            : result.employee_status === "PENDING"
              ? tv("Their record is ready and becomes active by itself on {{date}}.", { date: dateFmt(startsOn) })
              : tr("Their record is ready and active.")}
        {result.employee_staff_no ? ` ${tv("Staff number {{no}}.", { no: result.employee_staff_no })}` : ""}
      </Callout>
      {result.onboarding_checklist_id ? (
        <p className="text-sm text-muted-foreground">{tr("Their onboarding checklist is ready, dated from the start date.")}</p>
      ) : (
        <Callout tone="warn" title={tr("No onboarding checklist was made")}>
          {tr("No onboarding template is active.")}{" "}
          <AccessLink to="/hr/training?view=onboarding" className="text-primary-ink underline">
            {tr("Open Onboarding")}
          </AccessLink>
        </Callout>
      )}
      <AccessLink
        to={`/hr/employees?focus=${encodeURIComponent(result.provisioned_employee_id)}`}
        className="inline-block text-sm text-primary-ink underline"
      >
        {tr("Open the Employee Record")}
      </AccessLink>
    </div>
  );
}

export function HireDialog({
  name,
  role,
  loadingRole,
  hire,
  onClose,
  onHired,
}: {
  name: string;
  role: HireRole | null;
  /** The role is still being read: its company and title fill the form. */
  loadingRole?: boolean;
  hire: (fields: HireFields) => Promise<Partial<HireResult>>;
  onClose: () => void;
  /** Called as soon as it is done, while the outcome is still on screen. */
  onHired: () => void;
}) {
  const [startsOn, setStartsOn] = React.useState("");
  const [entityId, setEntityId] = React.useState("");
  const [title, setTitle] = React.useState("");
  const [contract, setContract] = React.useState("CDI");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [result, setResult] = React.useState<HireResult | null>(null);
  React.useEffect(() => {
    if (!role) return;
    setTitle((t) => t || role.title || "");
    setStartsOn((d) => d || role.target_start_date || "");
    setContract(contractTypeOf(role.employment_type));
  }, [role]);

  // Only asked when the role names nobody and there is a choice to make.
  const companies = useResource(() => (role?.entity_id ? Promise.resolve([]) : hiringEntities()), [role?.entity_id]);
  const choices = companies.data || [];
  const askCompany = !loadingRole && !role?.entity_id && choices.length > 1;
  const ready = Boolean(startsOn) && title.trim() !== "" && (!askCompany || entityId !== "") && !loadingRole && !companies.loading;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      const row = await hire({
        starts_on: startsOn,
        entity_id: askCompany ? entityId : null,
        job_title: title.trim(),
        employment_type: contract,
      });
      onHired();
      // Already Hired when it was pressed: nothing was made, so nothing to say.
      if (row.provisioned_employee_id) setResult(row as HireResult);
      else onClose();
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
      title={tv("Hire {{name}}", { name })}
      description={result ? undefined : tr("This makes their employee record and their onboarding checklist, dated from the start date.")}
      footer={
        result ? (
          <Button onClick={onClose}>{tr("Done")}</Button>
        ) : (
          <>
            <Button variant="outline" onClick={onClose} disabled={busy}>
              {tr("Cancel")}
            </Button>
            <Button type="submit" form="hire-form" loading={busy} disabled={!ready || busy}>
              {tr("Hire")}
            </Button>
          </>
        )
      }
    >
      {result ? (
        <Outcome name={name} startsOn={startsOn} result={result} />
      ) : loadingRole ? (
        <LoadingRow />
      ) : (
        <form id="hire-form" className="space-y-4" onSubmit={(e) => void submit(e)}>
          <Field
            label={tr("Start Date")}
            required
            about={tr("Leave builds up from this day. Before it comes, the person is Pending, and they become active by themselves.")}
          >
            <DateField value={startsOn} onChange={setStartsOn} />
          </Field>
          {askCompany && (
            <Field label={tr("Company")} required htmlFor="hire-company" about={tr("It decides their staff number, their payroll and the employer named on their contract.")}>
              <Select id="hire-company" value={entityId} onChange={(e) => setEntityId(e.target.value)}>
                <option value="">{tr("Choose the company they join…")}</option>
                {choices.map((c) => (
                  <option key={c.entity_id} value={c.entity_id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={tr("Job Title")} required htmlFor="hire-title">
              <Input id="hire-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
            </Field>
            <Field label={tr("Contract Type")} htmlFor="hire-contract">
              <Select id="hire-contract" value={contract} onChange={(e) => setContract(e.target.value)}>
                {EMPLOYMENT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {tr(CONTRACT_TYPE_LABEL[t] || t)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          {companies.error && <ErrorState message={companies.error} />}
          {error && <ErrorState message={error} />}
        </form>
      )}
    </Dialog>
  );
}
