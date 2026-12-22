/**
 * The employee form, as data.
 *
 * ── WHY A MODEL FILE AND NOT TWO FORMS ─────────────────────────────────────
 *
 * A new hire is collected as a three-step wizard; an existing employee is
 * edited as grouped sections on their dossier. Those are two different shapes
 * for the same fifty-odd fields, and the moment they each own their own list of
 * what an employee is, one of them starts missing a column. Both read this.
 *
 * `EmployeeDraft` is deliberately all-strings — it is form state, and an
 * `<input>` holds a string. The number/date/null conversions happen once, in
 * `draftToPayload`, rather than at fifty call sites.
 */
import { employeeLeaving, workSchedule, type WorkSchedule } from "@shared";
import { tr, tv } from "@/lib/i18n";
import { enumLabel } from "@/lib/format";
import { trimAmount } from "@/lib/amount";
import { compressImage } from "@/lib/image-compress";
import { held } from "@/lib/clear-on-edit";
import type {
  Employee,
  EmployeeInput,
  EmployeeDocumentInput,
  EmployeeAllowanceInput,
  ReadinessGap,
} from "@/lib/hr-api";

export const STEPS = [
  { key: "identity", label: "Who They Are" },
  { key: "employment", label: "The Engagement" },
  { key: "documents", label: "Papers & Access" },
] as const;
export type StepKey = (typeof STEPS)[number]["key"];

/* ── Option lists. Mirror the CHECK constraints in 12763/12765 — a value not
 * in these lists is a 422 from the API, so they are a contract, not a taste. */
export const CIVILITIES = [
  { value: "MR", label: "Mr" },
  { value: "MRS", label: "Mrs" },
  { value: "MS", label: "Ms" },
  { value: "DR", label: "Dr" },
  { value: "PROF", label: "Prof" },
];
export const GENDERS = [
  { value: "MALE", label: "Male" },
  { value: "FEMALE", label: "Female" },
  { value: "UNSPECIFIED", label: "Prefer not to say" },
];
export const MARITAL_STATUSES = [
  { value: "SINGLE", label: "Single" },
  { value: "MARRIED", label: "Married" },
  { value: "DIVORCED", label: "Divorced" },
  { value: "WIDOWED", label: "Widowed" },
  { value: "SEPARATED", label: "Separated" },
  { value: "COHABITING", label: "Cohabiting" },
];
export const PAYMENT_METHODS = [
  { value: "BANK_TRANSFER", label: "Bank transfer" },
  { value: "MOBILE_MONEY", label: "Mobile money" },
  { value: "CASH", label: "Cash" },
  { value: "CHEQUE", label: "Cheque" },
];
/** Open text in the column (12763) — a tenant hiring a refugee holds a document
 *  none of these name — so the control offers the common three and accepts more. */
export const ID_DOCUMENT_TYPES = [
  { value: "CNI", label: "National ID card (CNI)" },
  { value: "PASSPORT", label: "Passport" },
  { value: "RESIDENCE_PERMIT", label: "Residence permit" },
  { value: "OTHER", label: "Other" },
];
/** The codes payroll and the contract read, with the words people use for them
 *  (PEO-32): "STAGE" on an English screen told nobody it was an internship. */
export const EMPLOYMENT_TYPES = [
  { value: "CDI", label: "Permanent (CDI)" },
  { value: "CDD", label: "Fixed Term (CDD)" },
  { value: "STAGE", label: "Internship" },
  { value: "INTERIM", label: "Agency Worker" },
  { value: "CONSULTANT", label: "Consultant" },
  { value: "TEMPORARY", label: "Temporary" },
];
/** The type in words. An older code we do not know is shown as it was typed. */
export function employmentTypeName(value?: string | null): string {
  if (!value) return "";
  const known = EMPLOYMENT_TYPES.find((t) => t.value === value.toUpperCase());
  return known ? tr(known.label) : tr(enumLabel(value));
}
export const ALLOWANCE_KINDS = [
  { value: "ALLOWANCE", label: "Allowance / prime" },
  { value: "INDEMNITY", label: "Indemnity" },
  { value: "BONUS", label: "Standing bonus" },
  { value: "BENEFIT_IN_KIND", label: "Benefit in kind" },
  { value: "DEDUCTION", label: "Standing deduction" },
];

/** The options, plus the record's own value when it is none of them: an older
 *  record's choice is shown as it stands rather than as a blank. */
export function withCurrent<T extends { value: string; label: string }>(options: readonly T[], value: string) {
  if (!value || options.some((o) => o.value === value)) return options;
  return [...options, { value, label: enumLabel(value) }];
}

/** Where somebody stands with us, in words. "Terminated" was right for a
 *  contract and read, of a person, as a verdict. */
export const personStatus = (status?: string | null): string =>
  status === "TERMINATED" ? tr("Has Left") : tr(enumLabel(status || "ACTIVE"));

/** A stored reason in words: ours translated, an older record's as it was typed. */
export function leavingReason(value?: string | null): string | null {
  const label = employeeLeaving.leavingReasonLabel(value);
  return label && employeeLeaving.isLeavingReason(value) ? tr(label) : label;
}

/**
 * What saving this start date makes of a new record: the server's rule
 * (employees.lifecycle statusOnCreate), said before Save. The status is not
 * asked: it follows the date, and Pending turns into Active on the day.
 */
export function startNote(hiredOn: string, today: string): "none" | "now" | "later" {
  if (!hiredOn) return "none";
  return hiredOn <= today ? "now" : "later";
}

/** The staff document a driver must hold — `employees.rules.DRIVER_LICENCE_CODE`
 *  on the server, and 12764's registry seed before that. */
export const DRIVER_LICENCE_CODE = "EMP_DRIVING_LICENCE";

/** The columns that make a licence row a licence: the number, and the window it
 *  is valid for. Mirrors `DRIVER_LICENCE_FIELDS`; the SERVED requirement list
 *  carries the authoritative copy in `needs`, which is what `readinessOf` and
 *  `driverLicenceGap` actually score against — this is the fallback for the
 *  moment before that list has arrived. */
export const DRIVER_LICENCE_FIELDS = [
  "document_number",
  "issued_on",
  "expires_on",
] as const;

/** The document slots step 3 lays out by default. Everything else is added by
 *  hand; these are the ones a staff file is expected to open with. Codes are
 *  from 12764's registry seed.
 *
 *  `requiredWhen` names a draft field that turns the slot on: the driving
 *  licence is neither optional nor universal, it is required OF DRIVERS, and a
 *  slot that sat there greyed out for the whole payroll would be four more
 *  empty boxes on a form people already scroll past. */
export const WIZARD_DOC_SLOTS = [
  { code: "EMP_ID_CARD", label: "ID card / passport", required: true },
  {
    code: DRIVER_LICENCE_CODE,
    label: "Driving licence",
    required: true,
    requiredWhen: "is_driver" as const,
  },
  { code: "EMP_CV", label: "Curriculum vitae", required: false },
  { code: "EMP_PHOTO", label: "Passport photograph", required: false },
  { code: "EMP_BANK_RIB", label: "Bank RIB", required: false },
];

/** One document as the form holds it: a chosen File that has not been read yet,
 *  plus the metadata typed beside it. */
export type DraftDoc = {
  code: string;
  label: string;
  required: boolean;
  /** Set on a slot that only applies to some people — see WIZARD_DOC_SLOTS. */
  requiredWhen?: "is_driver";
  file: File | null;
  document_number: string;
  issued_on: string;
  expires_on: string;
  physical_ref: string;
};

export type DraftAllowance = {
  label: string;
  kind: string;
  amount: string;
  periodicity: string;
  is_taxable: boolean;
  in_cnps_base: boolean;
  in_gross: boolean;
};

export type EmployeeDraft = {
  /* identity */
  full_name: string;
  civility: string;
  gender: string;
  maiden_name: string;
  date_of_birth: string;
  place_of_birth: string;
  father_name: string;
  mother_name: string;
  nationality: string;
  marital_status: string;
  dependent_children: string;
  id_document_type: string;
  id_document_number: string;
  id_document_issued_on: string;
  id_document_issued_at: string;
  id_document_expires_on: string;
  residence_address: string;
  residence_city: string;
  phone_mobile: string;
  phone_whatsapp: string;
  phone_desk: string;
  personal_email: string;
  emergency_contact_name: string;
  emergency_contact_relationship: string;
  emergency_contact_phone: string;
  /* employment */
  entity_id: string;
  job_title: string;
  /** How they sign on paper ("Joel EFALA"), when it is not their full name. */
  signatory_name: string;
  employment_type: string;
  email: string;
  hired_on: string;
  probation_months: string;
  place_of_work: string;
  /**
   * The week per day (13775). NOT a string like everything else here, because
   * it is not typed into an `<input>` — it is a grid of ticks and times, and
   * flattening it to text is precisely the thing that made a remote Friday
   * unrecordable. `null` means no grid: either a record that predates it, or
   * one whose pattern is still the free text in `working_hours`.
   */
  work_schedule: WorkSchedule | null;
  /** What the record says today. DERIVED from `work_schedule` by the API on any
   *  write that carries one — never edited beside the grid, only read. */
  working_hours: string;
  cnps_number: string;
  niu: string;
  is_driver: boolean;
  /* pay */
  base_salary: string;
  /** Their own CNPS work injury rate, as a percentage. Blank: the company's. */
  risk_class_rate: string;
  salary_currency: string;
  payment_method: string;
  bank_name: string;
  bank_branch: string;
  bank_account_number: string;
  bank_iban: string;
  bank_swift: string;
  /** The mobile money wallet: `mobile_money_operator`, `mobile_money_number`
   *  and `mobile_money_name` in the bank block, the keys the employee import
   *  writes and the profile and payslip read. */
  mobile_money_operator: string;
  mobile_money_number: string;
  mobile_money_name: string;
  /** Bank-block keys this form has no input for (the account holder, for one).
   *  Carried through untouched, because the payload REPLACES the block and a
   *  save would otherwise erase them without anyone having seen them. */
  bank_extra: Record<string, string>;
};

export const emptyDraft = (): EmployeeDraft => ({
  full_name: "",
  civility: "",
  gender: "",
  maiden_name: "",
  date_of_birth: "",
  place_of_birth: "",
  father_name: "",
  mother_name: "",
  nationality: "",
  marital_status: "",
  dependent_children: "",
  id_document_type: "CNI",
  id_document_number: "",
  id_document_issued_on: "",
  id_document_issued_at: "",
  id_document_expires_on: "",
  residence_address: "",
  residence_city: "",
  phone_mobile: "",
  phone_whatsapp: "",
  phone_desk: "",
  personal_email: "",
  emergency_contact_name: "",
  emergency_contact_relationship: "",
  emergency_contact_phone: "",
  entity_id: "",
  job_title: "",
  signatory_name: "",
  employment_type: "CDI",
  email: "",
  hired_on: "",
  probation_months: "",
  place_of_work: "",
  // A new hire opens with the ordinary week — Mon–Fri, 09:00–17:00, on site —
  // because that is the answer for most of them and the ones it is wrong for
  // are exactly the ones somebody is paying attention to. An empty grid would
  // be typed out five times a day for no gain.
  work_schedule: workSchedule.defaultSchedule(),
  working_hours: "",
  cnps_number: "",
  niu: "",
  is_driver: false,
  base_salary: "",
  risk_class_rate: "",
  salary_currency: "",
  payment_method: "BANK_TRANSFER",
  bank_name: "",
  bank_branch: "",
  bank_account_number: "",
  bank_iban: "",
  bank_swift: "",
  mobile_money_operator: "",
  mobile_money_number: "",
  mobile_money_name: "",
  bank_extra: {},
});

/** The bank-block keys the form edits; anything else rides in `bank_extra`. */
const FORM_BANK_KEYS = new Set([
  "bank_name",
  "branch",
  "account_number",
  "iban",
  "swift",
  "mobile_money_operator",
  "mobile_money_number",
  "mobile_money_name",
]);

/** Whether the form should draw the mobile money inputs: the method asks for
 *  them, or a wallet is already on the draft, so a saved number is never hidden
 *  from editing. The same rule `payoutDetails` applies to the profile. */
export function showsMobileMoney(
  f: Pick<EmployeeDraft, "payment_method" | "mobile_money_operator" | "mobile_money_number" | "mobile_money_name">,
): boolean {
  return (
    f.payment_method === "MOBILE_MONEY" ||
    [f.mobile_money_operator, f.mobile_money_number, f.mobile_money_name].some((v) => v.trim() !== "")
  );
}

/* ── Where the pay goes, as the profile shows it (I-05) ─────────────────────
 *
 * The employee import writes a wallet into the same `bank_block` as an account
 * (employees.import.columns: `mobile_money_operator`, `mobile_money_number`,
 * `mobile_money_name`), and the edit form only has inputs for the account. So
 * an imported mobile money number was saved, carried through every edit in
 * `bank_extra`, and shown nowhere: the CEO demo of 3 Dec 2026 found it.
 *
 * `null` when the API sent no block at all, which is what the salary mask does
 * (`employee.salary` in shared/rbac/field-mask nulls `bank_block`): a role that
 * may not see pay is shown nothing, not a row of blanks that reads "not on
 * file". An unmasked record always has an object (the column is NOT NULL). */
export type PayoutFact = { label: string; value: string };
export type PayoutDetails = { bank: PayoutFact[] | null; mobile: PayoutFact[] | null };

export function payoutDetails(
  e: Pick<Employee, "payment_method" | "bank_block">,
): PayoutDetails | null {
  const b = e.bank_block;
  if (!b || typeof b !== "object") return null;
  const v = (...keys: string[]) => {
    for (const k of keys) {
      const raw = (b as Record<string, unknown>)[k];
      if (raw !== null && raw !== undefined && String(raw).trim() !== "") return String(raw).trim();
    }
    return "";
  };
  const bank: PayoutFact[] = [
    { label: "Bank", value: v("bank_name") },
    { label: "Branch", value: v("branch") },
    { label: "Account Holder", value: v("account_name", "beneficiary_name") },
    { label: "Account Number", value: v("account_number") },
    { label: "IBAN", value: v("iban") },
    { label: "SWIFT", value: v("swift", "swift_bic") },
  ];
  const mobile: PayoutFact[] = [
    { label: "Mobile Money Operator", value: v("mobile_money_operator") },
    { label: "Mobile Money Number", value: v("mobile_money_number") },
    { label: "Mobile Money Holder", value: v("mobile_money_name") },
  ];
  const any = (list: PayoutFact[]) => list.some((f) => f.value);
  // The method's own block is always shown, blanks and all, so a mobile money
  // employee with no number on file is visibly missing one. The other block
  // only when something is in it.
  return {
    bank: e.payment_method === "BANK_TRANSFER" || any(bank) ? bank : null,
    mobile: e.payment_method === "MOBILE_MONEY" || any(mobile) ? mobile : null,
  };
}

/** Seed the form from a saved record — the sectioned edit form's entry point. */
export function draftFrom(e: Employee): EmployeeDraft {
  const d = emptyDraft();
  const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));
  const bank = (e.bank_block || {}) as Record<string, unknown>;
  return {
    ...d,
    full_name: s(e.full_name),
    civility: s(e.civility),
    gender: s(e.gender),
    maiden_name: s(e.maiden_name),
    date_of_birth: s(e.date_of_birth).slice(0, 10),
    place_of_birth: s(e.place_of_birth),
    father_name: s(e.father_name),
    mother_name: s(e.mother_name),
    nationality: s(e.nationality),
    marital_status: s(e.marital_status),
    dependent_children: s(e.dependent_children),
    // Blank stays blank (PEO-29). The wizard's defaults are for a new record;
    // here they were saved over a gap nobody had filled in.
    id_document_type: s(e.id_document_type),
    id_document_number: s(e.id_document_number),
    id_document_issued_on: s(e.id_document_issued_on).slice(0, 10),
    id_document_issued_at: s(e.id_document_issued_at),
    id_document_expires_on: s(e.id_document_expires_on).slice(0, 10),
    residence_address: s(e.residence_address),
    residence_city: s(e.residence_city),
    phone_mobile: s(e.phone_mobile),
    phone_whatsapp: s(e.phone_whatsapp),
    phone_desk: s(e.phone_desk),
    personal_email: s(e.personal_email),
    emergency_contact_name: s(e.emergency_contact_name),
    emergency_contact_relationship: s(e.emergency_contact_relationship),
    emergency_contact_phone: s(e.emergency_contact_phone),
    entity_id: s(e.entity_id),
    job_title: s(e.job_title),
    signatory_name: s(e.signatory_name),
    employment_type: s(e.employment_type),
    email: s(e.email),
    hired_on: s(e.hired_on).slice(0, 10),
    probation_months: s(e.probation_months),
    place_of_work: s(e.place_of_work),
    // Only what the record actually holds. A saved employee with no grid keeps
    // null so the field offers to replace their sentence rather than silently
    // rewriting it with a default they never agreed to.
    work_schedule: workSchedule.normalise(e.work_schedule),
    working_hours: s(e.working_hours),
    cnps_number: s(e.cnps_number),
    niu: s(e.niu),
    is_driver: e.is_driver === true,
    base_salary: trimAmount(e.base_salary),
    salary_currency: s(e.salary_currency),
    payment_method: s(e.payment_method),
    risk_class_rate: ratePercent(e.risk_class_rate),
    bank_name: s(bank.bank_name),
    bank_branch: s(bank.branch),
    bank_account_number: s(bank.account_number),
    bank_iban: s(bank.iban),
    bank_swift: s(bank.swift),
    mobile_money_operator: s(bank.mobile_money_operator),
    mobile_money_number: s(bank.mobile_money_number),
    mobile_money_name: s(bank.mobile_money_name),
    bank_extra: Object.fromEntries(
      Object.entries(bank)
        .filter(([k, v]) => !FORM_BANK_KEYS.has(k) && v !== null && v !== undefined && String(v).trim() !== "")
        .map(([k, v]) => [k, String(v)]),
    ),
  };
}

/** "" → undefined, so an untouched field is absent from the PATCH rather than
 *  clearing a value somebody else filled in. */
const t = (v: string) => {
  const s = v.trim();
  return s === "" ? undefined : s;
};
const n = (v: string) => {
  const s = v.trim();
  if (s === "") return undefined;
  const num = Number(s);
  return Number.isFinite(num) ? num : undefined;
};

/* The person's own CNPS work injury rate (PAY-28). Stored as a fraction of the
 * pay, read and typed as the percentage on the CNPS notice. */
export function ratePercent(fraction: unknown): string {
  const rate = Number(fraction);
  return rate > 0 ? String(Number((rate * 100).toFixed(2))) : "";
}
const rateFraction = (percent: string): number | undefined => {
  const p = n(percent.replace(",", "."));
  return p === undefined ? undefined : Number((p / 100).toFixed(4));
};

export function draftToPayload(
  f: EmployeeDraft,
  dept: { scope_id: string | null; department: string | null },
  reportsTo: string,
): EmployeeInput & { full_name: string } {
  const bank_block: Record<string, string> = { ...(f.bank_extra || {}) };
  if (t(f.bank_name)) bank_block.bank_name = f.bank_name.trim();
  if (t(f.bank_branch)) bank_block.branch = f.bank_branch.trim();
  if (t(f.bank_account_number))
    bank_block.account_number = f.bank_account_number.trim();
  if (t(f.bank_iban)) bank_block.iban = f.bank_iban.trim();
  if (t(f.bank_swift)) bank_block.swift = f.bank_swift.trim();
  if (t(f.mobile_money_operator)) bank_block.mobile_money_operator = f.mobile_money_operator.trim();
  if (t(f.mobile_money_number)) bank_block.mobile_money_number = f.mobile_money_number.trim();
  if (t(f.mobile_money_name)) bank_block.mobile_money_name = f.mobile_money_name.trim();

  return {
    full_name: f.full_name.trim(),
    entity_id: t(f.entity_id),
    scope_id: dept.scope_id || undefined,
    department: dept.department || undefined,
    reports_to: reportsTo || undefined,
    job_title: t(f.job_title),
    signatory_name: t(f.signatory_name),
    email: t(f.email),
    employment_type: t(f.employment_type),
    cnps_number: t(f.cnps_number),
    niu: t(f.niu),
    is_driver: f.is_driver,

    civility: t(f.civility),
    gender: t(f.gender),
    maiden_name: t(f.maiden_name),
    date_of_birth: t(f.date_of_birth),
    place_of_birth: t(f.place_of_birth),
    father_name: t(f.father_name),
    mother_name: t(f.mother_name),
    nationality: t(f.nationality),
    marital_status: t(f.marital_status),
    dependent_children: n(f.dependent_children),
    id_document_type: t(f.id_document_type),
    id_document_number: t(f.id_document_number),
    id_document_issued_on: t(f.id_document_issued_on),
    id_document_issued_at: t(f.id_document_issued_at),
    id_document_expires_on: t(f.id_document_expires_on),

    residence_address: t(f.residence_address),
    residence_city: t(f.residence_city),
    phone_mobile: t(f.phone_mobile),
    phone_whatsapp: t(f.phone_whatsapp),
    phone_desk: t(f.phone_desk),
    personal_email: t(f.personal_email),
    emergency_contact_name: t(f.emergency_contact_name),
    emergency_contact_relationship: t(f.emergency_contact_relationship),
    emergency_contact_phone: t(f.emergency_contact_phone),

    hired_on: t(f.hired_on),
    probation_months: n(f.probation_months),
    place_of_work: t(f.place_of_work),
    // The grid is what is sent, and the API re-derives the printed line from it
    // (employees.rules.withDerivedWorkingHours) — so the sentence and the days
    // cannot drift apart. The line is rendered here too, through the SAME
    // `summarise`, because the readiness meter scores this payload before it is
    // saved and would otherwise report a working pattern as missing while the
    // grid it is derived from sits filled in on screen.
    //
    // No grid is "nothing said about it", not "no working hours" (PEO-06): the
    // import stores hours as a sentence, and an empty grid sent with a changed
    // phone number made the API erase it. `draftToPatch` still says null when
    // the record had a grid and HR removed it.
    work_schedule: f.work_schedule || undefined,
    working_hours: f.work_schedule
      ? workSchedule.summarise(f.work_schedule) || undefined
      : t(f.working_hours),
    payment_method: t(f.payment_method),
    base_salary: n(f.base_salary),
    risk_class_rate: rateFraction(f.risk_class_rate),
    salary_currency: t(f.salary_currency),
    bank_block: Object.keys(bank_block).length ? bank_block : undefined,
  };
}

/**
 * Never cleared by the edit form, whatever the draft says: the entity is a
 * picker with no blank option, the driver flag always carries a value, and the
 * name is required.
 */
const NOT_CLEARABLE = new Set([
  "full_name",
  "entity_id",
  "is_driver",
]);

/**
 * The PATCH the edit form sends: `draftToPayload`, plus an explicit `null` for
 * every field the operator EMPTIED.
 *
 * `draftToPayload` turns a blank into "absent", which is right for the wizard
 * (nothing to clear on a new record) and was wrong here: an absent key is "leave
 * it alone" to the API, so deleting a NIU or a CNPS number and saving left the
 * old one in place, and it came back on the next open. A blank is only sent as
 * `null` when the record HELD a value, so a field the caller cannot see (a
 * salary redacted for their role arrives as absent) is never wiped by a save.
 */
export function draftToPatch(
  original: Employee,
  f: EmployeeDraft,
  dept: { scope_id: string | null; department: string | null },
  reportsTo: string,
): EmployeeInput & { full_name: string } {
  const payload = draftToPayload(f, dept, reportsTo) as Record<string, unknown>;
  const before = original as unknown as Record<string, unknown>;
  for (const [k, v] of Object.entries(payload)) {
    if (v !== undefined || NOT_CLEARABLE.has(k) || k === "bank_block") continue;
    if (held(before[k])) payload[k] = null;
  }
  // The bank block is replaced whole, so a partly-emptied one already clears
  // what was emptied. Only "every bank field emptied" needs saying out loud.
  if (payload.bank_block === undefined) {
    const bank = (original.bank_block || {}) as Record<string, unknown>;
    if ([...FORM_BANK_KEYS].some((col) => held(bank[col]))) {
      payload.bank_block = {};
    }
  }
  return payload as EmployeeInput & { full_name: string };
}

/**
 * The largest file the document routes accept, checked in the browser.
 *
 * The API refuses anything over ~6 MB (employees.validator), and finding that
 * out AFTER base64-encoding a 20 MB photograph and pushing it over a Douala
 * mobile connection is a minute of somebody's life for an answer that was
 * knowable instantly. Same number, stated in both places on purpose: the server
 * is the enforcement, this is the courtesy.
 */
export const MAX_DOC_BYTES = 6 * 1024 * 1024;

/** Why this file cannot be uploaded, or null. */
export function fileTooLarge(file: File | null): string | null {
  if (!file || file.size <= MAX_DOC_BYTES) return null;
  return tv("That file is {{size}} MB and the limit is 6 MB. Photograph it at a lower resolution, or attach a PDF.", {
    size: (file.size / (1024 * 1024)).toFixed(1),
  });
}

/** Read a picked File as the base64 data URL the API vaults. */
/** A document row's scan, compressed and encoded — or nulls when there is none. */
async function preparedScan(
  file: File | null | undefined,
): Promise<{ file_data_url: string | null; file_name: string | null }> {
  if (!file) return { file_data_url: null, file_name: null };
  const { file: prepared } = await compressImage(file, "document");
  return {
    file_data_url: await fileToDataUrl(prepared),
    file_name: prepared.name,
  };
}

export const fileToDataUrl = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Could not read that file"));
    reader.readAsDataURL(file);
  });

/** The document rows worth sending: one with a file, a number, or a paper
 *  reference. An untouched slot is not a document. */
export async function draftDocsToPayload(
  docs: DraftDoc[],
): Promise<EmployeeDocumentInput[]> {
  const out: EmployeeDocumentInput[] = [];
  for (const d of docs) {
    const meaningful =
      d.file || t(d.document_number) || t(d.physical_ref) || t(d.issued_on);
    if (!meaningful) continue;
    out.push({
      document_type_code: d.code,
      title: d.label,
      document_number: t(d.document_number) ?? null,
      issued_on: t(d.issued_on) ?? null,
      expires_on: t(d.expires_on) ?? null,
      physical_ref: t(d.physical_ref) ?? null,
      // Compressed as the payload is built, so a 9 MB phone photo of a CNI
      // does not travel inside the create-employee request at full size.
      // "document" keeps the source format: a staff scan is evidence.
      ...(await preparedScan(d.file)),
    });
  }
  return out;
}

export const draftAllowancesToPayload = (
  rows: DraftAllowance[],
): EmployeeAllowanceInput[] =>
  rows
    .filter((r) => r.label.trim() !== "" && r.amount.trim() !== "")
    .map((r) => ({
      label: r.label.trim(),
      kind: r.kind,
      amount: Number(r.amount),
      periodicity: r.periodicity,
      is_taxable: r.is_taxable,
      in_cnps_base: r.in_cnps_base,
      in_gross: r.in_gross,
      currency: null,
      effective_on: null,
      ends_on: null,
      notes: null,
    }));

/**
 * Which step a field is typed on.
 *
 * The wizard uses it to land a failed save on the step the rejection is about:
 * a 422 names its fields, and putting the operator two steps away from the one
 * that was refused is how a form gets abandoned. Keyed by column name because
 * that is what the API's `fields` map returns.
 *
 * Anything absent maps to step 0, which is where a rejection with no field name
 * is least likely to be a surprise.
 */
export const FIELD_STEP: Record<string, number> = {
  full_name: 0, civility: 0, gender: 0, maiden_name: 0, date_of_birth: 0,
  place_of_birth: 0, father_name: 0, mother_name: 0, nationality: 0,
  marital_status: 0, dependent_children: 0, id_document_type: 0,
  id_document_number: 0, id_document_issued_on: 0, id_document_issued_at: 0,
  id_document_expires_on: 0, residence_address: 0, residence_city: 0,
  phone_mobile: 0, phone_whatsapp: 0, phone_desk: 0, personal_email: 0,
  emergency_contact_name: 0, emergency_contact_relationship: 0,
  emergency_contact_phone: 0,

  entity_id: 1, scope_id: 1, department: 1, reports_to: 1, job_title: 1,
  employment_type: 1, email: 1, hired_on: 1, probation_months: 1,
  place_of_work: 1, working_hours: 1, work_schedule: 1, cnps_number: 1,
  niu: 1, is_driver: 1,
  base_salary: 1, salary_currency: 1, payment_method: 1, bank_block: 1, risk_class_rate: 1,
  allowances: 1,

  documents: 2,
};

/** The step a rejected save should return to: the first field the API named. */
export function stepForRejection(err: unknown): number | null {
  const fields = (err as { fields?: Record<string, unknown> } | null)?.fields;
  if (!fields || typeof fields !== "object") return null;
  const keys = Object.keys(fields);
  if (!keys.length) return null;
  return Math.min(...keys.map((k) => FIELD_STEP[k] ?? 0));
}

/** Fields the API fills in itself — not gaps a person can close in a form. */
const SERVER_ALLOCATED = new Set(["staff_no"]);

/** The shape `GET /employees/readiness-requirements` returns.
 *
 *  `when` and `needs` come from `employees.rules.REQUIRED_DOCUMENT_CODES` and
 *  are the reason the list is SERVED rather than copied into this bundle: the
 *  driving licence is required only of drivers and only once it carries its
 *  number and dates, and a second copy of that rule here would disagree with
 *  the generator's the first time either was edited. */
export type ReadinessRequirements = {
  fields: { key: string; label: string; group: string; severity: string }[];
  documents: {
    code: string;
    label: string;
    severity: string;
    /** A payload field that must be truthy for this document to apply at all. */
    when?: string;
    /** Columns the document row itself has to carry to count. */
    needs?: string[];
  }[];
};

/** A document as the draft holds it, reduced to what scoring needs. Both the
 *  wizard's slots and a saved `EmployeeDocument` fit this. */
export type ScorableDoc = {
  code: string;
  document_number?: string | null;
  issued_on?: string | null;
  expires_on?: string | null;
  physical_ref?: string | null;
  file?: File | null;
  has_file?: boolean | null;
};

const filled = (v: unknown) =>
  v !== null && v !== undefined && !(typeof v === "string" && v.trim() === "");

/** A slot the operator has actually put something in. An untouched one is not
 *  a document — the same test `draftDocsToPayload` uses to decide what to send. */
const touched = (d: ScorableDoc) =>
  Boolean(d.file) ||
  d.has_file === true ||
  filled(d.document_number) ||
  filled(d.physical_ref) ||
  filled(d.issued_on);

/** Does this document carry everything the requirement asked for? Mirrors
 *  `employees.rules.documentSatisfies`; with no `needs` it reduces to "there is
 *  one", which is what every entry but the licence means. */
function docSatisfies(
  doc: ScorableDoc | undefined,
  req: { needs?: string[] },
): boolean {
  if (!doc || !touched(doc)) return false;
  return (req.needs ?? []).every((f) =>
    filled((doc as Record<string, unknown>)[f]),
  );
}

/** The document requirements that apply to THIS draft — the licence drops out
 *  for everyone who does not drive. */
function applicableDocs(
  payload: Record<string, unknown>,
  reqs: ReadinessRequirements | null,
) {
  return (reqs?.documents ?? []).filter((d) => !d.when || !!payload[d.when]);
}

/**
 * Why this draft cannot be saved as a driver yet, or null.
 *
 * The server refuses the same thing with a 422 (`DRIVER_LICENCE_REQUIRED`); this
 * is here so the form can say so BEFORE the round trip, with the fields in front
 * of the operator rather than in a red banner after a failed save. It scores
 * against the SERVED `needs`, so it cannot drift from what the API will accept —
 * and falls back to the local copy only while the list is still in flight.
 */
export function driverLicenceGap(
  payload: Record<string, unknown>,
  docs: ScorableDoc[],
  reqs: ReadinessRequirements | null,
): string[] | null {
  if (!payload.is_driver) return null;
  const req = reqs?.documents.find((d) => d.code === DRIVER_LICENCE_CODE) ?? {
    needs: [...DRIVER_LICENCE_FIELDS],
  };
  const doc = docs.find((d) => d.code === DRIVER_LICENCE_CODE);
  if (docSatisfies(doc, req)) return null;
  return (req.needs ?? [...DRIVER_LICENCE_FIELDS]).filter(
    (f) => !filled((doc as Record<string, unknown> | undefined)?.[f]),
  );
}

/**
 * Score an UNSAVED draft against the server's requirement list.
 *
 * The list is the server's; only the scoring runs here, because the record does
 * not exist yet and there is nothing to ask about. Once it is saved, the 360
 * reads `GET /employees/:id/readiness` instead and this is not used again.
 */
export function readinessOf(
  payload: Record<string, unknown>,
  docs: ScorableDoc[],
  reqs: ReadinessRequirements | null,
): { filled: number; total: number; missing: ReadinessGap[] } {
  if (!reqs) return { filled: 0, total: 0, missing: [] };
  const required = reqs.fields.filter(
    // The matricule is allocated by the server on save, so a draft never holds
    // one. Counting it would park the meter one short of the total for the
    // whole wizard and teach people the number never reaches the end.
    (r) => r.severity === "required" && !SERVER_ALLOCATED.has(r.key),
  );
  const requiredDocs = applicableDocs(payload, reqs).filter(
    (d) => d.severity === "required",
  );
  const byCode = new Map(docs.map((d) => [d.code, d]));
  const missing: ReadinessGap[] = [];
  for (const r of required) {
    const v = payload[r.key];
    const present =
      v !== null && v !== undefined && !(typeof v === "string" && v.trim() === "");
    if (!present)
      missing.push({
        key: r.key,
        label: r.label,
        group: r.group as ReadinessGap["group"],
        severity: "required",
        kind: "field",
      });
  }
  for (const d of requiredDocs) {
    if (!docSatisfies(byCode.get(d.code), d))
      missing.push({
        key: d.code,
        label: d.label,
        group: "documents",
        severity: "required",
        kind: "document",
      });
  }
  const total = required.length + requiredDocs.length;
  return { filled: total - missing.length, total, missing };
}
