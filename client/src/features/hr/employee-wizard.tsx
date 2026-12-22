/**
 * New employee — the three-step hire.
 *
 * ── WHY THIS REPLACED A SEVEN-FIELD MODAL ──────────────────────────────────
 *
 * "New employee" used to ask for a name, an entity, a department, a job title,
 * a line manager, an email and an employment type. Seven fields, of which the
 * `employee` table has fifty-seven — and, more to the point, of which a work
 * contract needs none of the ones it did not ask for.
 *
 * A Cameroonian CDI opens by identifying the employee. The shape of that
 * paragraph, with every name here INVENTED — the columns below exist because a
 * real one needs each of these facts, not because anybody's identity document
 * belongs in a source file:
 *
 *   « Mme SPECIMEN Epse EXEMPLE Marie Claire, Née le 12 Mars 1985 à BAFIA,
 *     Fille de SPECIMEN Jean et de EXEMPLE Rose, Titulaire de la CNI
 *     N° 000000000 délivrée le 03 février 2021 à CE00. Demeurant à Bonapriso
 *     Douala, et De nationalité Camerounaise »
 *
 * — and then assigns a matricule, states a probation term, a place of work, an
 * hours pattern, and a salary DECOMPOSED into base plus allowances. None of
 * that was collectable. Contract generation reads this record, so every gap
 * here becomes a hole in a legal document later.
 *
 * ── WHY THREE STEPS AND NOT ONE LONG FORM ──────────────────────────────────
 *
 * Fifty fields on one screen is a form nobody finishes: people fill the top
 * third, hit Save, and the record is permanently half-typed because there is no
 * moment that says it is incomplete. Three steps give the work a shape people
 * recognise — who they are, what we are hiring them to do, and their papers —
 * and the bar says how far along they are, so stopping halfway feels like
 * stopping halfway instead of like finishing.
 *
 * ── NOTHING BLOCKS EXCEPT THE NAME ─────────────────────────────────────────
 *
 * Every field is present whether or not it can be filled today, and only the
 * full name is required to save. This is deliberate and it is the same call
 * `vacancy-wizard` made: a wizard that refuses to let you past step two is one
 * people escape by inventing an answer, and an invented CNI number is worse
 * than a blank one — a blank is visible, and the readiness meter counts it.
 *
 * A scan is a verification gate, not a creation gate (12764): step 3 records
 * paper-only documents happily. What refuses to run without the documents is
 * contract generation, which is where the requirement actually bites.
 *
 * ── THE METER IS THE SERVER'S DEFINITION, NOT A SECOND ONE ─────────────────
 *
 * The "contract-ready" count comes from `GET /employees/readiness-requirements`
 * — the list `employees.rules` scores a SAVED record against. Re-typing that
 * list here would give the UI its own opinion of complete, and the two would
 * disagree the first time either was edited, with the wizard reporting 100% on
 * a record the generator then rejects.
 */
import { useCanOpenRoute } from "@/lib/route-access";
import * as React from "react";
import { tr } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { Checkbox } from "@/components/ui/checkbox";
import { DateField } from "@/components/ui/date-field";
import { FileDrop } from "@/components/ui/file-drop";
import { CountrySelect } from "@/components/country-select";
import { CurrencySelect } from "@/components/currency-select";
import { tokenStore } from "@/lib/token-store";
import { EmployeeSelect } from "@/components/employee-select";
import { useEmployeeSearch } from "@/lib/employee-search";
import { WorkScheduleField } from "@/components/work-schedule-field";
import { AmountInput } from "@/components/amount-input";
import { Callout } from "@/components/ui/callout";
import { InfoHint } from "@/components/ui/info-hint";
import { ErrorState } from "@/components/ui/states";
import { Pill } from "@/components/ui/pill";
import {
  DepartmentSelect,
  type DepartmentValue,
} from "@/components/department-select";
import { useList, useResource, errMsg } from "@/lib/use-resource";
import { todayISO } from "@/lib/format";
import { groupedAmount } from "@/lib/amount";
import * as api from "@/lib/hr-api";
import {
  STEPS,
  CIVILITIES,
  GENDERS,
  MARITAL_STATUSES,
  PAYMENT_METHODS,
  ID_DOCUMENT_TYPES,
  EMPLOYMENT_TYPES,
  ALLOWANCE_KINDS,
  WIZARD_DOC_SLOTS,
  emptyDraft,
  draftToPayload,
  draftDocsToPayload,
  draftAllowancesToPayload,
  startNote,
  stepForRejection,
  driverLicenceGap,
  DRIVER_LICENCE_CODE,
  fileTooLarge,
  type EmployeeDraft,
  type DraftDoc,
  type DraftAllowance,
  readinessOf,
} from "./employee-form-model";
import { MobileMoneyFields } from "./mobile-money-fields";
import { SamePersonNotice } from "./same-person";

/* ── The progress bar ───────────────────────────────────────────────────────
 * A real `<progress>`-shaped control: `role="progressbar"` with the aria value
 * trio, because a bar that only exists as a coloured div tells a screen-reader
 * user nothing about how much of a long form is left.
 */
function StepProgress({
  step,
  ready,
}: {
  step: number;
  ready: { filled: number; total: number };
}) {
  const pct = Math.round(((step + 1) / STEPS.length) * 100);
  return (
    <div className="space-y-2">
      <ol className="flex items-center gap-2 text-xs">
        {STEPS.map((s, i) => {
          const done = i < step;
          const current = i === step;
          return (
            <React.Fragment key={s.key}>
              {i > 0 && (
                <span
                  aria-hidden
                  className={`h-px flex-1 ${i <= step ? "bg-primary" : "bg-border"}`}
                />
              )}
              <span
                aria-current={current ? "step" : undefined}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 font-semibold transition-colors ${
                  current
                    ? "bg-[color-mix(in_srgb,var(--primary)_14%,transparent)] text-primary-ink"
                    : done
                      ? "text-primary-ink"
                      : "text-muted-foreground"
                }`}
              >
                <span
                  aria-hidden
                  className={`grid h-4 w-4 place-items-center rounded-full text-[10px] ${
                    i <= step
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-muted-foreground"
                  }`}
                >
                  {i + 1}
                </span>
                {tr(s.label)}
              </span>
            </React.Fragment>
          );
        })}
      </ol>
      <div
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={tr("Progress through the new-employee steps")}
        className="h-1.5 overflow-hidden rounded-full bg-muted"
      >
        <div
          className="h-full rounded-full bg-primary transition-[width] duration-300 motion-reduce:transition-none"
          style={{ width: `${pct}%` }}
        />
      </div>
      {/* The second number is the one that matters after saving: how much of
          what a contract needs is actually on the record. Muted, because it
          informs rather than blocks. */}
      <p className="text-xs text-muted-foreground">
        {tr("Step")} {step + 1} {tr("of")} {STEPS.length} ·{" "}
        <span className={ready.filled === ready.total ? "text-primary-ink" : ""}>
          {ready.filled}/{ready.total} {tr("contract fields filled")}
        </span>
      </p>
    </div>
  );
}

/* ── Step 1 — who this person is ────────────────────────────────────────────*/
function IdentityStep({
  f,
  set,
}: {
  f: EmployeeDraft;
  set: <K extends keyof EmployeeDraft>(k: K, v: EmployeeDraft[K]) => void;
}) {
  // "Née SPECIMEN Epse EXEMPLE" is a birth name beside a married one, and it
  // exists only for a woman whose name changed. Asking everybody for a maiden
  // name gets it filled with the surname they already gave.
  const showsMaiden = api.employeeUsesMaidenName(f.gender, f.marital_status);
  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-4">
        <Field label={tr("Civility")}>
          <Select
            value={f.civility}
            onChange={(e) => set("civility", e.target.value)}
          >
            <option value="" />
            {CIVILITIES.map((c) => (
              <option key={c.value} value={c.value}>
                {tr(c.label)}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label={tr("Full Name")}
          required
          className="sm:col-span-3"
          hint={tr("As it appears on their ID document.")}
        >
          <Input
            value={f.full_name}
            onChange={(e) => set("full_name", e.target.value)}
            placeholder="DOE John"
          />
        </Field>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Field label={tr("Gender")}>
          <Select
            value={f.gender}
            onChange={(e) => set("gender", e.target.value)}
          >
            <option value="" />
            {GENDERS.map((g) => (
              <option key={g.value} value={g.value}>
                {tr(g.label)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={tr("Marital Status")}>
          <Select
            value={f.marital_status}
            onChange={(e) => set("marital_status", e.target.value)}
          >
            <option value="" />
            {MARITAL_STATUSES.map((m) => (
              <option key={m.value} value={m.value}>
                {tr(m.label)}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label={tr("Dependent Children")}
          hint={tr("Drives family allowance.")}
        >
          <Input
            type="number"
            min={0}
            value={f.dependent_children}
            onChange={(e) => set("dependent_children", e.target.value)}
          />
        </Field>
      </div>

      {showsMaiden && (
        <Field
          label={tr("Maiden Name")}
          hint={tr(
            "The birth name, where it differs. The contract states both names.",
          )}
        >
          <Input
            value={f.maiden_name}
            onChange={(e) => set("maiden_name", e.target.value)}
            placeholder="DOE"
          />
        </Field>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={tr("Date of Birth")}>
          <DateField
            value={f.date_of_birth}
            onChange={(v) => set("date_of_birth", v)}
          />
        </Field>
        <Field label={tr("Place of Birth")}>
          <Input
            value={f.place_of_birth}
            onChange={(e) => set("place_of_birth", e.target.value)}
            placeholder="Bafia"
          />
        </Field>
        <Field
          label={tr("Father's Name")}
          hint={tr("Named in the contract's identification clause.")}
        >
          <Input
            value={f.father_name}
            onChange={(e) => set("father_name", e.target.value)}
          />
        </Field>
        <Field label={tr("Mother's Name")}>
          <Input
            value={f.mother_name}
            onChange={(e) => set("mother_name", e.target.value)}
          />
        </Field>
      </div>

      <Field label={tr("Nationality")}>
        <CountrySelect
          value={f.nationality}
          onChange={(code) => set("nationality", code)}
        />
      </Field>

      <fieldset className="space-y-4 rounded-lg border p-4">
        <legend className="px-1 text-sm font-medium text-foreground">
          {tr("Identity Document")}
        </legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Type")}>
            <Select
              value={f.id_document_type}
              onChange={(e) => set("id_document_type", e.target.value)}
            >
              {ID_DOCUMENT_TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {tr(t.label)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={tr("Number")}>
            <Input
              value={f.id_document_number}
              onChange={(e) => set("id_document_number", e.target.value)}
              placeholder="000000000"
            />
          </Field>
          <Field label={tr("Issued On")}>
            <DateField
              value={f.id_document_issued_on}
              onChange={(v) => set("id_document_issued_on", v)}
            />
          </Field>
          <Field label={tr("Issued At")} hint={tr("The issuing office.")}>
            <Input
              value={f.id_document_issued_at}
              onChange={(e) => set("id_document_issued_at", e.target.value)}
              placeholder="CE00"
            />
          </Field>
          <Field
            label={tr("Expires On")}
            hint={tr("Leave blank if it does not expire.")}
          >
            <DateField
              value={f.id_document_expires_on}
              onChange={(v) => set("id_document_expires_on", v)}
            />
          </Field>
        </div>
        <SamePersonNotice idNumber={f.id_document_number} cnpsNumber="" />
      </fieldset>

      <fieldset className="space-y-4 rounded-lg border p-4">
        <legend className="px-1 text-sm font-medium text-foreground">
          {tr("Where They Live and How to Reach Them")}
        </legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Residence")} className="sm:col-span-2">
            <Input
              value={f.residence_address}
              onChange={(e) => set("residence_address", e.target.value)}
              placeholder="Bonapriso"
            />
          </Field>
          <Field label={tr("City")}>
            <Input
              value={f.residence_city}
              onChange={(e) => set("residence_city", e.target.value)}
              placeholder="Douala"
            />
          </Field>
          <Field label={tr("Mobile")}>
            <Input
              value={f.phone_mobile}
              onChange={(e) => set("phone_mobile", e.target.value)}
              placeholder="+237 6 00 00 00 00"
            />
          </Field>
          <Field
            label={tr("WhatsApp")}
            hint={tr("If it differs from the mobile.")}
          >
            <Input
              value={f.phone_whatsapp}
              onChange={(e) => set("phone_whatsapp", e.target.value)}
            />
          </Field>
          <Field label={tr("Desk Phone")}>
            <Input
              value={f.phone_desk}
              onChange={(e) => set("phone_desk", e.target.value)}
            />
          </Field>
          <Field
            label={tr("Personal Email")}
            hint={tr("Survives the day the work address is disabled.")}
            className="sm:col-span-2"
          >
            <Input
              type="email"
              value={f.personal_email}
              onChange={(e) => set("personal_email", e.target.value)}
            />
          </Field>
        </div>
      </fieldset>

      <fieldset className="space-y-4 rounded-lg border p-4">
        <legend className="px-1 text-sm font-medium text-foreground">
          {tr("Emergency Contact")}
        </legend>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={tr("Name")}>
            <Input
              value={f.emergency_contact_name}
              onChange={(e) => set("emergency_contact_name", e.target.value)}
            />
          </Field>
          <Field label={tr("Relationship")}>
            <Input
              value={f.emergency_contact_relationship}
              onChange={(e) =>
                set("emergency_contact_relationship", e.target.value)
              }
              placeholder={tr("Spouse")}
            />
          </Field>
          <Field label={tr("Phone")}>
            <Input
              value={f.emergency_contact_phone}
              onChange={(e) => set("emergency_contact_phone", e.target.value)}
            />
          </Field>
        </div>
      </fieldset>
    </div>
  );
}

/* ── Step 2 — the engagement ────────────────────────────────────────────────*/
function EmploymentStep({
  f,
  set,
  dept,
  setDept,
  reportsTo,
  setReportsTo,
  entities,
  staff,
  allowances,
  setAllowances,
}: {
  f: EmployeeDraft;
  set: <K extends keyof EmployeeDraft>(k: K, v: EmployeeDraft[K]) => void;
  dept: DepartmentValue;
  setDept: (v: DepartmentValue) => void;
  reportsTo: string;
  setReportsTo: (v: string) => void;
  entities: { entity_id: string; legal_name?: string; code?: string }[];
  /** The line-manager search (useEmployeeSearch), not a fixed page of staff. */
  staff: ReturnType<typeof useEmployeeSearch>;
  allowances: DraftAllowance[];
  setAllowances: (rows: DraftAllowance[]) => void;
}) {
  const base = Number(f.base_salary || 0);
  // Article 3 of the contract is a table that has to add up. Showing the total
  // as the allowances are typed is what stops a contract stating a gross that
  // does not match its own lines.
  const monthlyAdditions = allowances
    .filter((a) => a.in_gross && a.kind !== "DEDUCTION" && a.periodicity === "MONTHLY")
    .reduce((sum, a) => sum + (Number(a.amount) || 0), 0);
  const gross = base + monthlyAdditions;
  const fmt = (v: number) => (Number.isFinite(v) ? groupedAmount(String(v)) : "");

  const setRow = (i: number, patch: Partial<DraftAllowance>) =>
    setAllowances(allowances.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label={tr("Employer Entity")}
          hint={tr("The company named as the Employer on the contract.")}
        >
          <Select
            value={f.entity_id}
            onChange={(e) => set("entity_id", e.target.value)}
          >
            <option value="" />
            {entities.map((en) => (
              <option key={en.entity_id} value={en.entity_id}>
                {en.legal_name || en.entity_id.slice(0, 8)}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label={tr("Department")}
          hint={tr("From your organisation chart.")}
          htmlFor="wizard-department"
        >
          <DepartmentSelect
            id="wizard-department"
            value={dept}
            allowCreate
            onChange={setDept}
          />
        </Field>
        <Field label={tr("Job Title")}>
          <Input
            value={f.job_title}
            onChange={(e) => set("job_title", e.target.value)}
            placeholder={tr("Sales Manager")}
          />
        </Field>
        <Field label={tr("Signatory Name")} about={tr("How they sign on paper, when it is not their full name. First name, then the surname in capitals.")}>
          <Input
            value={f.signatory_name}
            onChange={(e) => set("signatory_name", e.target.value)}
            placeholder="John DOE"
            maxLength={160}
          />
        </Field>
        <Field label={tr("Contract Type")}>
          <Select
            value={f.employment_type}
            onChange={(e) => set("employment_type", e.target.value)}
          >
            {EMPLOYMENT_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {tr(t.label)}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label={tr("Reports To")}
          hint={tr("Their line manager, who approves their leave and appraisals.")}
          htmlFor="wizard-reports-to"
        >
          {/* Searched on the server, not a `<select>` over the first fifty
              staff — which is what this was, and which meant that on any tenant
              past fifty people most of the company could not be chosen as a
              manager and nothing said why. */}
          <EmployeeSelect
            id="wizard-reports-to"
            value={reportsTo}
            label={tr("Line manager")}
            employees={staff.employees}
            loading={staff.loading}
            error={staff.error}
            onSearch={staff.setTerm}
            note={
              staff.truncated
                ? tr("Showing the first matches. Type a name to narrow.")
                : null
            }
            onChange={(emp) => setReportsTo(emp ? emp.employee_id : "")}
          />
        </Field>
        <Field
          label={tr("Work Email")}
          hint={tr("Payslips, contracts and the account invitation go here.")}
        >
          <Input
            type="email"
            value={f.email}
            onChange={(e) => set("email", e.target.value)}
            placeholder="name@company.cm"
          />
        </Field>
        <Field
          label={tr("Start Date")}
          hint={
            {
              none: tr("Without it they stay Pending: no pay, leave or attendance."),
              now: tr("They are Active as soon as you save."),
              later: tr("They stay Pending until this day, then become Active by themselves."),
            }[startNote(f.hired_on, todayISO())]
          }
        >
          <DateField
            value={f.hired_on}
            onChange={(v) => set("hired_on", v)}
          />
        </Field>
        <Field
          label={tr("Probation (Months)")}
          hint={tr("The contract states it, renewable once.")}
        >
          <Input
            type="number"
            min={0}
            max={24}
            value={f.probation_months}
            onChange={(e) => set("probation_months", e.target.value)}
          />
        </Field>
        <Field label={tr("Place of Work")}>
          <Input
            value={f.place_of_work}
            onChange={(e) => set("place_of_work", e.target.value)}
            placeholder={tr("Head office, Douala")}
          />
        </Field>
        <Field label={tr("CNPS Number")} hint={tr("Social security.")}>
          <Input
            value={f.cnps_number}
            onChange={(e) => set("cnps_number", e.target.value)}
            placeholder="CN-000000"
          />
        </Field>
        <Field
          label={tr("NIU")}
          hint={tr("Tax number, quoted on the DIPE return and the payslip.")}
        >
          <Input
            value={f.niu}
            onChange={(e) => set("niu", e.target.value.toUpperCase())}
            placeholder="P000000000000A"
          />
        </Field>
      </div>
      <SamePersonNotice idNumber={f.id_document_number} cnpsNumber={f.cnps_number} />

      {/* Full width, outside the two-column grid: seven days of times do not
          fit in half a modal, and the contract's line is worth reading. */}
      <Field
        label={tr("Working Hours")}
        hint={tr("Tick the days, set the hours, and say which are worked from home.")}
      >
        <WorkScheduleField
          value={f.work_schedule}
          onChange={(v) => set("work_schedule", v)}
        />
      </Field>

      <Checkbox
        checked={f.is_driver}
        onCheckedChange={(v) => set("is_driver", v)}
        label={tr("This person drives")}
        about={tr(
          "Puts them in the fleet dispatch pool and raises the default CNPS risk class. Their driving licence is required once this is ticked.",
        )}
        aboutLabel={tr("About drivers")}
      />

      <fieldset className="space-y-4 rounded-lg border p-4">
        <legend className="px-1 text-sm font-medium text-foreground">
          {tr("Remuneration")}
        </legend>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={tr("Base Salary (Monthly)")}>
            <AmountInput
              value={f.base_salary}
              onChange={(v) => set("base_salary", v)}
              placeholder={groupedAmount("600000")}
            />
          </Field>
          {/* The column is char(3) REFERENCES currency(code): a typed "FCFA" or
              "CFA" is a foreign-key violation wearing a save failure's clothes.
              The list is the tenant's own, base first. */}
          <Field
            label={tr("Currency")}
            hint={tr("From Settings › Currencies.")}
          >
            <CurrencySelect
              value={f.salary_currency}
              onChange={(v) => set("salary_currency", v)}
              aria-label={tr("Salary currency")}
            />
          </Field>
          <Field label={tr("Paid By")}>
            <Select
              value={f.payment_method}
              onChange={(e) => set("payment_method", e.target.value)}
            >
              {PAYMENT_METHODS.map((p) => (
                <option key={p.value} value={p.value}>
                  {tr(p.label)}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        {/* Standing allowances. The contract states a decomposition, not one
            number, and until 12765 the middle line of that table had nowhere
            to live. */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-foreground">
              {tr("Standing Allowances")}
            </span>
            {/* @access:open adds a row to the wizard's own unsaved state, not a record: the wizard is opened by New Employee, which asks MOD-02 create */}
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() =>
                setAllowances([
                  ...allowances,
                  {
                    label: "",
                    kind: "ALLOWANCE",
                    amount: "",
                    periodicity: "MONTHLY",
                    is_taxable: true,
                    in_cnps_base: true,
                    in_gross: true,
                  },
                ])
              }
            >
              {tr("Add a Line")}
            </Button>
          </div>
          {allowances.length === 0 ? (
            <p className="rounded-lg border border-dashed px-3 py-4 text-center text-xs text-muted-foreground">
              {tr("No allowances. The gross is the base salary.")}
            </p>
          ) : (
            <div className="space-y-2">
              {allowances.map((row, i) => (
                <div
                  key={i}
                  className="grid gap-2 rounded-lg border p-3 sm:grid-cols-12"
                >
                  <Field label={tr("Label")} className="sm:col-span-4">
                    <Input
                      value={row.label}
                      onChange={(e) => setRow(i, { label: e.target.value })}
                      placeholder={tr("Responsibility allowance")}
                    />
                  </Field>
                  <Field label={tr("Kind")} className="sm:col-span-3">
                    <Select
                      value={row.kind}
                      onChange={(e) =>
                        setRow(i, {
                          kind: e.target.value,
                          // A benefit in kind is remuneration and it is taxed,
                          // but nobody is handed the money — so it leaves the
                          // cash gross the moment the kind is chosen, rather
                          // than after somebody notices the total is wrong.
                          in_gross: e.target.value !== "BENEFIT_IN_KIND",
                        })
                      }
                    >
                      {ALLOWANCE_KINDS.map((k) => (
                        <option key={k.value} value={k.value}>
                          {tr(k.label)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label={tr("Amount")} className="sm:col-span-3">
                    <AmountInput
                      value={row.amount}
                      onChange={(v) => setRow(i, { amount: v })}
                      placeholder={groupedAmount("50000")}
                    />
                  </Field>
                  <div className="flex items-end sm:col-span-2">
                    {/* @access:open removes a row from the wizard's own unsaved state, not a record: the wizard is opened by New Employee, which asks MOD-02 create */}
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        setAllowances(allowances.filter((_, j) => j !== i))
                      }
                    >
                      {tr("Remove")}
                    </Button>
                  </div>
                  <div className="flex flex-wrap gap-4 sm:col-span-12">
                    <Checkbox
                      checked={row.is_taxable}
                      onCheckedChange={(v) => setRow(i, { is_taxable: v })}
                      label={tr("Taxable")}
                    />
                    <Checkbox
                      checked={row.in_cnps_base}
                      onCheckedChange={(v) => setRow(i, { in_cnps_base: v })}
                      label={tr("In CNPS base")}
                    />
                    <Checkbox
                      checked={row.in_gross}
                      onCheckedChange={(v) => setRow(i, { in_gross: v })}
                      label={tr("Paid in cash")}
                      hint={tr("Clear this for a benefit in kind.")}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className="flex items-baseline justify-between rounded-lg bg-muted/50 px-3 py-2 text-sm">
            <span className="text-muted-foreground">
              {tr("Total monthly gross")}
            </span>
            <span className="num font-semibold text-foreground">
              {fmt(gross)} {f.salary_currency || ""}
            </span>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Bank")}>
            <Input
              value={f.bank_name}
              onChange={(e) => set("bank_name", e.target.value)}
            />
          </Field>
          <Field label={tr("Branch")}>
            <Input
              value={f.bank_branch}
              onChange={(e) => set("bank_branch", e.target.value)}
            />
          </Field>
          <Field label={tr("Account Number")}>
            <Input
              value={f.bank_account_number}
              onChange={(e) => set("bank_account_number", e.target.value)}
            />
          </Field>
          <Field label={tr("IBAN")}>
            <Input
              value={f.bank_iban}
              onChange={(e) => set("bank_iban", e.target.value)}
            />
          </Field>
          <Field label={tr("SWIFT / BIC")}>
            <Input
              value={f.bank_swift}
              onChange={(e) => set("bank_swift", e.target.value)}
            />
          </Field>
        </div>
        <MobileMoneyFields f={f} set={set} />
      </fieldset>
    </div>
  );
}

/** Column name → what the operator sees it called, for the licence callout.
 *  The API answers in column names; a person reading "issued_on" has to work
 *  out which box that is. */
const LICENCE_FIELD_LABEL: Record<string, string> = {
  document_number: "licence number",
  issued_on: "valid from",
  expires_on: "valid until",
};

/* ── Step 3 — the papers, and what happens next ─────────────────────────────*/
function DocumentsStep({
  docs,
  setDocs,
  provision,
  inSandbox,
  setProvision,
  hasEmail,
  missing,
  isDriver,
  licenceGap,
  scanProgress,
  scanDone,
  onScanChanged,
  canProvision,
}: {
  /** Whether this person may open Security → Users, which is where "provision
   *  a login" takes them. Someone in HR without it is not offered the step. */
  canProvision: boolean;
  docs: DraftDoc[];
  setDocs: (rows: DraftDoc[]) => void;
  /** Every scan in this step goes up inside ONE create-employee request, so
   *  this is that request's percentage, shared by each row carrying a file. */
  scanProgress: number | null;
  scanDone: boolean;
  /** Clears the shared percentage when a row's file changes. */
  onScanChanged: () => void;
  provision: boolean;
  /** Test mode: logins are live-only, so provisioning is not offered. */
  inSandbox: boolean;
  setProvision: (v: boolean) => void;
  hasEmail: boolean;
  missing: { label: string; group: string }[];
  /** Step 2's "This person drives". Reveals the licence slot and makes it
   *  block, which is the one thing on this step that does. */
  isDriver: boolean;
  /** The licence columns still blank, or null. Blocks Save — see `canSave`. */
  licenceGap: string[] | null;
}) {
  const setRow = (i: number, patch: Partial<DraftDoc>) =>
    setDocs(docs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  /*
   * Indexes stay against the FULL list, so `setRow` keeps addressing the right
   * slot when the licence is hidden. Filtering the array the setter also reads
   * is how a form starts writing the CV into the photograph.
   *
   * The row itself is kept in state either way: an operator who fills a licence
   * in, then unticks the box to check something, then ticks it again should
   * find their typing where they left it rather than be made to type it twice.
   */
  const shown = docs
    .map((d, i) => ({ d, i }))
    .filter(({ d }) => d.code !== DRIVER_LICENCE_CODE || isDriver);

  return (
    <div className="space-y-5">
      <Callout tone="info" title={tr("Upload what you have.")}>
        <span className="mt-0.5 flex items-center gap-1.5">
          {tr("A scan never blocks saving.")}
          <InfoHint label={tr("About papers without a scan")}>
            {tr(
              "A document can be recorded from paper: give it a number or an archive reference and attach the scan later. Contract generation is what needs the file.",
            )}
          </InfoHint>
        </span>
      </Callout>

      {/* The one blocking gap on this step, said plainly and at the top. A
          disabled Save with no sentence next to it is a dead end: the operator
          can see the button will not work and has nothing telling them which
          of forty fields to go and fill. */}
      {licenceGap && (
        <Callout
          tone="bad"
          title={tr("This person drives, so their licence is required.")}
        >
          <p className="mb-1">
            {tr("Still needed:")}{" "}
            {licenceGap.map((f) => tr(LICENCE_FIELD_LABEL[f] ?? f)).join(", ")}.
          </p>
          <p>
            {tr(
              "The scan can follow later. Untick “This person drives” on the previous step if they are not being put in the dispatch pool.",
            )}
          </p>
        </Callout>
      )}

      <div className="space-y-3">
        {shown.map(({ d, i }) => {
          const licence = d.code === DRIVER_LICENCE_CODE;
          return (
          <div key={d.code} className="space-y-3 rounded-lg border p-4">
            <div className="flex items-center gap-2">
              <span className="text-sm font-medium text-foreground">
                {tr(d.label)}
              </span>
              {/* The licence is the one slot that is not advisory: the number
                  and the dates are refused at the API, so the pill says the
                  stronger thing rather than letting the operator read "needed
                  for a contract" and reach a blocked Save. */}
              {licence ? (
                <Pill tone="warn">{tr("Required for a driver")}</Pill>
              ) : (
                d.required && <Pill tone="warn">{tr("Needed for a contract")}</Pill>
              )}
              {d.file && <Pill tone="ok">{tr("Scan attached")}</Pill>}
            </div>
            <FileDrop
              file={d.file}
              /* Every scan in this wizard travels inside ONE create-employee
                 request, so each row that carries a file reports that request's
                 percentage. Per-row numbers would be invented: there is no
                 per-row upload to measure. */
              uploadProgress={d.file ? scanProgress : null}
              uploadSuccess={Boolean(d.file) && scanDone}
              onPick={(file) => {
                onScanChanged();
                setRow(i, { file });
              }}
              accept="image/png,image/jpeg,image/webp,application/pdf"
              hint={tr("PNG, JPG, WebP or PDF, up to 6 MB.")}
              error={fileTooLarge(d.file)}
            />
            <div className="grid gap-3 sm:grid-cols-4">
              {/* A licence names its own dates. "Issued on / Expires on" is
                  right for a CNI; for a licence the operator is reading a
                  validity period off the card, and the labels should be the
                  words printed next to it. */}
              <Field
                label={(licence ? tr("Licence Number") : tr("Number"))}
                required={licence}
              >
                <Input
                  value={d.document_number}
                  onChange={(e) =>
                    setRow(i, { document_number: e.target.value })
                  }
                />
              </Field>
              <Field
                label={(licence ? tr("Valid From") : tr("Issued On"))}
                required={licence}
              >
                <DateField
                  value={d.issued_on}
                  onChange={(v) => setRow(i, { issued_on: v })}
                />
              </Field>
              <Field
                label={(licence ? tr("Valid Until") : tr("Expires On"))}
                required={licence}
              >
                <DateField
                  value={d.expires_on}
                  onChange={(v) => setRow(i, { expires_on: v })}
                />
              </Field>
              <Field
                label={tr("Paper Reference")}
                hint={tr("Box or file number.")}
              >
                <Input
                  value={d.physical_ref}
                  onChange={(e) => setRow(i, { physical_ref: e.target.value })}
                />
              </Field>
            </div>
          </div>
          );
        })}
      </div>

      {/* The deep link out. Checked by default when there is an address to
          invite — provisioning is the next thing that happens to a new hire,
          and making it a separate errand on a separate screen is how people
          end up with a staff record and no way to sign in. */}
      {canProvision && (
      <fieldset className="space-y-3 rounded-lg border p-4">
        <legend className="px-1 text-sm font-medium text-foreground">
          {tr("System Access")}
        </legend>
        {/* Not offered in Test mode, and that is not this screen being cautious:
            identity is pinned to the LIVE schema whatever the toggle says, so
            the sandbox employee about to be created has no counterpart there to
            attach a login to. The create used to get as far as a foreign-key
            violation on a screen away from this one. */}
        <Checkbox
          checked={provision && hasEmail && !inSandbox}
          onCheckedChange={setProvision}
          disabled={!hasEmail || inSandbox}
          label={tr("Provision a login for this person after saving")}
          hint={
            inSandbox
              ? tr("Logins are always live. Switch to Live to provision.")
              : hasEmail
                ? tr("Opens Users with their details filled in.")
                : tr("Add a work email on the previous step to invite them.")
          }
          about={
            inSandbox
              ? tr("This is a Test-mode record, so there is nothing to attach a login to.")
              : hasEmail
                ? tr("They choose their own password from an emailed invitation. You never handle it.")
                : tr("You can also provision from their record at any time.")
          }
          aboutLabel={tr("About provisioning a login")}
        />
      </fieldset>
      )}

      {missing.length > 0 && (
        <Callout
          tone="warn"
          title={tr("This record cannot produce a contract yet.")}
        >
          <p className="mb-1">
            {tr("Still missing:")}{" "}
            {missing.map((m) => tr(m.label)).join(", ")}.
          </p>
          <p>
            {tr(
              licenceGap
                ? "Everything here except the driving licence can be filled in later; the licence is needed to save."
                : "Saving is fine. The gaps show on their record and can be filled at any time.",
            )}
          </p>
        </Callout>
      )}
    </div>
  );
}

/* ── The wizard ─────────────────────────────────────────────────────────────*/
export function EmployeeWizard({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  /** The saved employee, and whether the operator asked to provision a login —
   *  the caller owns the navigation, because it leaves this screen's area. */
  onSaved: (employee: api.Employee, provision: boolean) => void;
}) {
  const [step, setStep] = React.useState(0);
  // Each step starts at its top. The window kept the scroll of the step before,
  // so Continue opened the next one half way down.
  const topRef = React.useRef<HTMLDivElement>(null);
  const shownStep = React.useRef(0);
  React.useEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    topRef.current?.scrollIntoView?.({ block: "start" });
  }, [step]);
  const [f, setF] = React.useState<EmployeeDraft>(emptyDraft);
  const set = React.useCallback(
    <K extends keyof EmployeeDraft>(k: K, v: EmployeeDraft[K]) =>
      setF((s) => ({ ...s, [k]: v })),
    [],
  );
  const [dept, setDept] = React.useState<DepartmentValue>({
    scope_id: null,
    department: null,
  });
  const [reportsTo, setReportsTo] = React.useState("");
  const [allowances, setAllowances] = React.useState<DraftAllowance[]>([]);
  const [docs, setDocs] = React.useState<DraftDoc[]>(() =>
    WIZARD_DOC_SLOTS.map((s) => ({
      ...s,
      file: null,
      document_number: "",
      issued_on: "",
      expires_on: "",
      physical_ref: "",
    })),
  );
  const [provision, setProvision] = React.useState(true);
  // Provisioning hands over to Security → Users. An HR officer whose role does
  // not include it used to be offered the checkbox, ticked by default, and was
  // then sent to "Security & Access is not part of your access" on saving.
  const canProvision = useCanOpenRoute()("/control/users");
  // Identity is pinned to LIVE whatever the LIVE/TEST toggle says, so a sandbox
  // employee has nothing in the live schema to hang a login on.
  const inSandbox = tokenStore.getEnv() !== "live";
  const [busy, setBusy] = React.useState(false);
  /** Shared by every document row: the scans go up inside one request. */
  const [scanProgress, setScanProgress] = React.useState<number | null>(null);
  const [scanDone, setScanDone] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const { rows: entities } = useList<{
    entity_id: string;
    legal_name?: string;
  }>("/entities");
  // Server-side search, not `useList("/employees")` — that clamps to 50 rows,
  // so the line-manager list used to end at the fiftieth name in the company.
  const staff = useEmployeeSearch();
  // The server's definition of contract-ready, fetched once. See the header.
  const reqs = useResource(() => api.employeeReadinessRequirements(), []);

  const payload = React.useMemo(
    () => draftToPayload(f, dept, reportsTo),
    [f, dept, reportsTo],
  );
  const ready = React.useMemo(
    // The rows themselves, not just their codes: a requirement can name the
    // columns the row has to carry (the licence names three), and a list of
    // codes cannot answer that.
    () => readinessOf(payload as Record<string, unknown>, docs, reqs.data),
    [payload, docs, reqs.data],
  );
  /** Null, or the licence columns still blank. See `driverLicenceGap`. */
  const licenceGap = React.useMemo(
    () => driverLicenceGap(payload as Record<string, unknown>, docs, reqs.data),
    [payload, docs, reqs.data],
  );

  const last = step === STEPS.length - 1;
  // An oversized scan blocks the SAVE, not the record: the fix is to drop the
  // file or re-take it, and letting the request go anyway would spend a minute
  // uploading it to be told the same thing by a 422.
  const oversized = docs.map((d) => fileTooLarge(d.file)).filter(Boolean);
  /*
   * THE SECOND THING THAT BLOCKS, AND THE ONLY ONE ADDED SINCE.
   *
   * The header above says nothing blocks except the name, and the reasoning
   * holds for every field it was written about: a wizard that refuses to let
   * you past step two gets an invented CNI number, and an invented number is
   * worse than a blank one because a blank is countable.
   *
   * `is_driver` is not one of those fields. It is not a description of somebody,
   * it is an assignment — it puts them in the fleet dispatch pool, and the next
   * thing that happens to a person in that pool is a vehicle being dispatched to
   * them. There is no half-answer to invent here either: the operator is either
   * holding the licence or they are not, and if they are not, the honest record
   * is one without the box ticked. The API refuses it too
   * (DRIVER_LICENCE_REQUIRED); this only means they find out with the fields in
   * front of them instead of after a round trip.
   *
   * The SCAN is still never required — that is 12764's rule about bytes and it
   * is untouched. What is required is the number and the two dates.
   */
  const canSave =
    f.full_name.trim().length >= 2 && oversized.length === 0 && !licenceGap;

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const documents = await draftDocsToPayload(docs);
      const carriesScan = documents.some((d) => d.file_data_url);
      if (carriesScan) setScanProgress(0);
      const created = await api.createEmployee(
        {
          ...payload,
          full_name: f.full_name.trim(),
          documents,
          allowances: draftAllowancesToPayload(allowances),
        },
        carriesScan ? setScanProgress : undefined,
      );
      if (carriesScan) {
        setScanProgress(100);
        setScanDone(true);
      }
      onSaved(created, canProvision && provision && Boolean(payload.email) && !inSandbox);
      onClose();
    } catch (err) {
      setError(errMsg(err));
      // Land them back on the step the failure is about, so a rejected date is
      // in front of them rather than two steps behind. Driven by the FIELD NAMES
      // a 422 carries, not by matching words in the message — prose is
      // translated and rewritten, and a step that moves when somebody improves
      // an error string is a step nobody can rely on.
      const s = stepForRejection(err);
      if (s !== null) setStep(s);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="wide"
      title={tr("New Employee")}
      description={tr(
        "The record every contract, payslip and dispatch is written from. Only the name is required. The rest can be filled in later, and the meter says what is still outstanding.",
      )}
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <Button
            type="button"
            variant="ghost"
            onClick={() => setStep((s) => Math.max(0, s - 1))}
            disabled={step === 0 || busy}
          >
            {tr("Back")}
          </Button>
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              {tr("Cancel")}
            </Button>
            {last ? (
              <Button
                type="button"
                onClick={save}
                loading={busy}
                disabled={!canSave || busy}
              >
                {provision && payload.email && !inSandbox
                  ? tr("Save and Provision")
                  : tr("Save Employee")}
              </Button>
            ) : (
              <Button
                type="button"
                onClick={() => setStep((s) => Math.min(STEPS.length - 1, s + 1))}
                disabled={busy}
              >
                {tr("Continue")}
              </Button>
            )}
          </div>
        </div>
      }
    >
      <div ref={topRef} className="space-y-5">
        <StepProgress step={step} ready={ready} />
        {step === 0 && <IdentityStep f={f} set={set} />}
        {step === 1 && (
          <EmploymentStep
            f={f}
            set={set}
            dept={dept}
            setDept={setDept}
            reportsTo={reportsTo}
            setReportsTo={setReportsTo}
            entities={entities || []}
            staff={staff}
            allowances={allowances}
            setAllowances={setAllowances}
          />
        )}
        {step === 2 && (
          <DocumentsStep
            docs={docs}
            setDocs={setDocs}
            provision={provision}
            setProvision={setProvision}
            inSandbox={inSandbox}
            canProvision={canProvision}
            hasEmail={Boolean(payload.email)}
            missing={ready.missing}
            isDriver={f.is_driver}
            licenceGap={licenceGap}
            scanProgress={scanProgress}
            scanDone={scanDone}
            onScanChanged={() => {
              setScanProgress(null);
              setScanDone(false);
            }}
          />
        )}
        {error && <ErrorState message={error} />}
      </div>
    </Modal>
  );
}
