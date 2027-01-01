/**
 * Party 360° command centre (spec §8.2) — shared by the client and supplier
 * masters. One rich view over the `/:id/360` aggregation: header with compliance
 * and lifecycle state, a GL-derived KPI strip, and tabs for the child
 * collections (documents/KYC, contacts, addresses, banks, registrations,
 * beneficial owners) plus the financial rollup.
 *
 * Lifecycle actions live here too — verify (the digital-scan gate, Hard Rule 9),
 * the manual hard block/unblock (Hard Rule 3), and the Smart Copy conversion
 * bridge (Hard Rule 2). Bank numbers arrive already masked from the API for a
 * caller without finance visibility (gate 14); this view never unmasks them.
 */
import { useCanOpenRoute } from "@/lib/route-access";
import * as React from "react";
import { localName, tr, trc, trx, tv, tn } from "@/lib/i18n";
import { serverWords } from "@/lib/server-words";
import { stageLabel } from "@/lib/stage-name";
import { InfoHint } from "@/components/ui/info-hint";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal, Select, Field } from "@/components/ui/modal";
import { DateField } from "@/components/ui/date-field";
import { FileDrop } from "@/components/ui/file-drop";
import { FormButtons } from "@/components/ui/form-buttons";
import { Pill, type Tone } from "@/components/ui/pill";
import { Checkbox } from "@/components/ui/checkbox";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { useReadAgain, useResource, errMsg } from "@/lib/use-resource";
import { money, moneyCompact, num, percentFmt, dateFmt, enumLabel, labelOf } from "@/lib/format";
import { invoiceStatus } from "@/features/finance/shared";
import { MERGED_RECORD } from "./merged-records";
import { languageName, type SiteLang } from "@/lib/site-languages";
import { clientCategoryName, countryName, documentTypeName, supplierCategoryName } from "@/lib/names";
import { useIsCompact } from "@/lib/use-media-query";
import { cn } from "@/lib/cn";
import { SmartCountryPicker } from "@/components/smart-country-picker";
import { TimezonePicker } from "@/components/timezone-picker";
import { ScanAttachment, ScanCardActions } from "@/components/scan-attachment";
import { SectionTabs } from "@/components/ui/section-tabs";
import { ResponsiveList, RecordCard } from "@/components/ui/responsive-list";
import { MiniTable, Th, Td } from "./mini-table";
import { DropdownItem, DropdownSeparator } from "@/components/ui/dropdown-menu";
import { MoreMenu } from "@/components/ui/more-menu";
import { useConfirm } from "@/components/ui/use-confirm";
import { editPatch } from "@/lib/clear-on-edit";
import {
  SCAN_ACCEPT,
  openVaultDoc,
  scanFileProblem,
  readFileAsDataUrl,
} from "@/lib/vault-file";
import { EyeIcon } from "@/components/ui/icons";
import * as api from "@/lib/masterdata-api";
import { useDiscardDraft } from "./party-discard";
import { PAYMENT_METHOD_LABEL } from "./party-labels";
import { PendingChangesCard } from "./pending-changes-card";
import { sentForApproval } from "./pending-changes";
import { useUrlTab } from "@/lib/use-url-tab";
import { activationRefusal, type ToPutRight } from "@/lib/activation-refusal";
import { ActivationRefusal, PutRight } from "./activation-refusal";
import { useRefreshEvent } from "@/lib/open-in-app";
import { ClientPortalTab } from "@/features/portal/client-portal-staff";
import { ClientChatPanel } from "@/features/portal/client-chat-panel";
import { ClientQuoteRequestsTab } from "@/features/sales/client-quote-requests";
import { AccountManagerCard } from "@/features/portal/account-manager";
import { ClientSentFiles } from "@/features/portal/client-kyc";
import { ClientEmailPapers } from "@/features/portal/client-email-papers";
import { emailPaperPreview, matchEmailPaper, type EmailPaper } from "@/lib/compliance-api";
import { VaultPreviewDialog } from "@/components/vault-preview-dialog";
import { RequestDocumentsDialog } from "@/features/vault/compliance-request-dialog";
import { SignatoriesTab } from "./signatories-tab";
import { useCan, useCanUseModule } from "@/lib/route-access";
import { ComposeIconButton as MailIconButton } from "@/features/comms/inbox/composer/compose-icon-button";
import {
  KpiDetailsModal,
  type KpiDetailHeader,
  type KpiDetailRow,
} from "@/components/kpi-details-modal";
import { RecordDetails } from "@/components/record-details";

// Deep-link targets (§3.1) — the real hub-section routes confirmed in
// src/app/app.tsx. A `focus` query hints the record to the destination list,
// which reads it via `useSearchParams` and selects/opens/highlights the row.
// An operations file is the exception: it has its own 360 route now, so a row
// here links straight AT the file rather than at a list that has to find it.
// The `?ref=` search the Control Tower uses stays the fallback for the case
// where a human reference is all that is on hand.
const MODULE_ROUTE = {
  dossier: "/operations/files",
  invoice: "/billing/invoices",
  receipt: "/billing/invoices?view=ageing",
  po: "/procurement/purchase-orders",
  supplier_invoice: "/payments/payables",
} as const;
const focusHref = (route: string, id?: string | null) =>
  id ? `${route}?focus=${encodeURIComponent(id)}` : route;
const dossierHref = (ref?: string | null, id?: string | null) =>
  id
    ? `${MODULE_ROUTE.dossier}/${encodeURIComponent(id)}`
    : ref
      ? `${MODULE_ROUTE.dossier}?ref=${encodeURIComponent(ref)}`
      : MODULE_ROUTE.dossier;

const STATE_TONE: Record<string, Tone> = {
  OK: "ok",
  ONBOARDING: "blue",
  WARN: "warn",
  ESCALATED: "bad",
  SOFT_BLOCK_RECOMMENDATION: "orange",
  HARD_BLOCK: "bad",
};
const SEVERITY_TONE: Record<string, Tone> = {
  INFO: "mute",
  WARN: "warn",
  ESCALATED: "bad",
  SOFT_BLOCK_RECOMMENDATION: "orange",
  RED: "bad",
  HARD_BLOCK: "bad",
};
/** P-07: what a flag's severity means, not its enum. */
const SEVERITY_LABEL: Record<string, string> = {
  INFO: "Note",
  WARN: "Warning",
  ESCALATED: "Escalated",
  SOFT_BLOCK_RECOMMENDATION: "Review Before Use",
  RED: "Serious",
  HARD_BLOCK: "Blocked",
};
const REG_TONE: Record<string, Tone> = {
  DRAFT: "mute",
  PENDING_REVIEW: "blue",
  ACTIVE: "ok",
  SUSPENDED: "orange",
  DEACTIVATED: "mute",
  ARCHIVED: "mute",
};
const AVL_TONE: Record<string, Tone> = {
  PROSPECT: "mute",
  PENDING_KYC: "warn",
  APPROVED: "ok",
  CONDITIONAL: "orange",
  SUSPENDED: "orange",
  BLOCKED: "bad",
  ARCHIVED: "mute",
};
const SCAN_TONE: Record<string, Tone> = {
  PENDING: "warn",
  SCANNED: "blue",
  VERIFIED: "ok",
  REJECTED: "bad",
  EXPIRED: "bad",
};
/** Shared by the table cell and the phone card so a verification that reads
 *  amber in one shell cannot read grey in the other. */
const verificationTone = (status?: string | null): Tone =>
  status === "VERIFIED" ? "ok" : status === "REJECTED" ? "bad" : "warn";
const DOSSIER_TONE: Record<string, Tone> = {
  OPEN: "blue",
  IN_PROGRESS: "warn",
  COMPLETED: "ok",
  CANCELLED: "mute",
};
const ADDRESS_TYPES = [
  "REGISTERED",
  "BILLING",
  "DELIVERY",
  "PICKUP",
  "WAREHOUSE",
  "REMITTANCE",
  "NOTIFY",
];

/* ── Small building blocks ─────────────────────────────────────────────────── */

type FieldSpec = {
  key: string;
  label: string;
  type?:
    | "text"
    | "number"
    | "date"
    | "email"
    | "country"
    | "timezone"
    | "checkbox"
    | "select";
  options?: { value: string; label: string }[];
  /** Says an option's code in the reader's language, when its label is only the code. */
  say?: (code: string) => string;
  /** What an empty select stands for, where it is not simply "nothing". */
  none?: string;
  placeholder?: string;
};

/** Generic "add a nested item" modal — one implementation for every collection.
 *  Edit is the same form opened with `initial` (the row's values) and its own
 *  title and button, so the two can never drift apart. */
function AddModal({
  title,
  about,
  fields,
  initial,
  submitLabel,
  onClose,
  onSubmit,
}: {
  title: string;
  /** Behind the title's ⓘ (FRONTEND_GUIDE 3.17). */
  about?: string;
  fields: FieldSpec[];
  /** The record being edited. Absent on Add. */
  initial?: Record<string, unknown>;
  submitLabel?: string;
  onClose: () => void;
  onSubmit: (values: Record<string, unknown>) => Promise<void>;
}) {
  const [values, setValues] = React.useState<Record<string, unknown>>(
    () => initial ?? {},
  );
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const set = (k: string, v: unknown) => setValues((s) => ({ ...s, [k]: v }));

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await onSubmit(values);
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={tr(title)} description={about}>
      <div className="grid gap-3 sm:grid-cols-2">
        {fields.map((f) => (
          <label
            key={f.key}
            className={`space-y-1 text-sm ${f.type === "checkbox" ? "flex items-center gap-2" : ""}`}
          >
            <span className="font-medium text-foreground">{tr(f.label)}</span>
            {f.type === "country" ? (
              <SmartCountryPicker
                value={(values[f.key] as string) || ""}
                onChange={(c) => set(f.key, c)}
                label={tr(f.label)}
              />
            ) : f.type === "timezone" ? (
              <TimezonePicker
                value={(values[f.key] as string) || ""}
                onChange={(timezone) => set(f.key, timezone)}
                label={tr(f.label)}
              />
            ) : f.type === "checkbox" ? (
              <Checkbox
                checked={!!values[f.key]}
                onCheckedChange={(v) => set(f.key, v)}
                label={<span className="sr-only">{tr(f.label)}</span>}
              />
            ) : f.type === "select" ? (
              <Select
                value={(values[f.key] as string) || ""}
                onChange={(e) => set(f.key, e.target.value)}
              >
                <option value="">{f.none ? tr(f.none) : "—"}</option>
                {(f.options || []).map((o) => (
                  <option key={o.value} value={o.value}>
                    {f.say ? f.say(o.value) : o.label}
                  </option>
                ))}
              </Select>
            ) : f.type === "date" ? (
              <DateField
                value={(values[f.key] as string) || ""}
                placeholder={f.placeholder}
                onChange={(iso) => set(f.key, iso)}
              />
            ) : (
              <Input
                type={
                  f.type === "number"
                    ? "number"
                    : f.type === "email"
                      ? "email"
                      : "text"
                }
                value={(values[f.key] as string) ?? ""}
                placeholder={f.placeholder}
                onChange={(e) => set(f.key, e.target.value)}
              />
            )}
          </label>
        ))}
      </div>
      {error && (
        <div className="mt-3">
          <ErrorState message={error} />
        </div>
      )}
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          {tr("Cancel")}
        </Button>
        <Button loading={busy} onClick={save}>
          {submitLabel ?? tr("Add")}
        </Button>
      </div>
    </Modal>
  );
}

/* ── Contacts, addresses and bank accounts: one form each, for Add AND Edit ── */

const CONTACT_FIELDS: FieldSpec[] = [
  { key: "name", label: "Name" },
  { key: "title", label: "Title" },
  { key: "email", label: "Email", type: "email" },
  {
    key: "phone",
    label: "Phone (E.164)",
    placeholder: "+237690000000",
  },
  { key: "timezone", label: "Timezone", type: "timezone" },
  {
    key: "language",
    label: "Language",
    type: "select",
    options: ["en", "fr"].map((l) => ({ value: l, label: l })),
    say: (l) => languageName(l as SiteLang),
    none: "Same as the Company",
  },
  { key: "is_primary", label: "Primary", type: "checkbox" },
];
const ADDRESS_FIELDS: FieldSpec[] = [
  { key: "line1", label: "Line 1" },
  { key: "city", label: "City" },
  { key: "region", label: "Region" },
  { key: "postal_code", label: "Postal Code" },
  { key: "country_code", label: "Country", type: "country" },
  {
    key: "type",
    label: "Type",
    type: "select",
    options: ADDRESS_TYPES.map((t) => ({ value: t, label: t })),
    say: enumLabel,
  },
];
const BANK_FIELDS: FieldSpec[] = [
  { key: "beneficiary_name", label: "Beneficiary" },
  { key: "bank_name", label: "Bank" },
  { key: "account_number", label: "Account Number" },
  { key: "iban", label: "IBAN" },
  { key: "swift_bic", label: "SWIFT/BIC" },
  { key: "currency", label: "Currency", placeholder: "XAF" },
];
/** The kinds a registration is filed under (P-06): a list, so "niu" and
 *  "N.I.U." stop being three different kinds. The server upper-cases too. */
const REGISTRATION_KINDS = ["NIU", "RCCM", "VAT", "TIN", "EORI", "CNPS"];
const REGISTRATION_FIELDS: FieldSpec[] = [
  {
    key: "kind",
    label: "Kind",
    type: "select",
    options: REGISTRATION_KINDS.map((k) => ({ value: k, label: k })),
  },
  { key: "number", label: "Number" },
  { key: "country_code", label: "Country", type: "country" },
  { key: "issuing_authority", label: "Issuing Authority" },
  { key: "expires_on", label: "Expires", type: "date" },
];
const OWNER_FIELDS: FieldSpec[] = [
  { key: "full_name", label: "Full Legal Name" },
  { key: "nationality", label: "Nationality", type: "country" },
  { key: "ownership_percent", label: "Ownership %", type: "number" },
  { key: "id_number", label: "ID Number" },
  { key: "is_pep", label: "Politically Exposed", type: "checkbox" },
];
/** What the API masks for a caller without finance visibility
 *  (master/_shared/confidential.js `maskBank`). */
const MASKED_BANK_KEYS = ["account_number", "iban", "swift_bic"] as const;

/** The keys an Edit may empty, per collection: every optional field on the
 *  form. The shared `*Update` schemas accept `null` for each (party-common.js
 *  `clearableOf`). A contact's name is required and is never on the list. */
const CLEARABLE = {
  contact: ["title", "email", "phone", "timezone", "language"],
  address: ["line1", "city", "region", "postal_code", "country_code", "type"],
  bank: [
    "beneficiary_name",
    "bank_name",
    "account_number",
    "iban",
    "swift_bic",
    "currency",
  ],
  // Registrations and owners take a plain patch (party-common.js patchOf):
  // an emptied box keeps its value, so nothing is sent as null.
  registration: [],
  owner: [],
} as const;

type ChildKind = keyof typeof CLEARABLE;
type Editing =
  | { kind: "contact"; row: api.Contact }
  | { kind: "address"; row: api.Address }
  | { kind: "bank"; row: api.BankAccount }
  | { kind: "registration"; row: api.Registration }
  | { kind: "owner"; row: api.BeneficialOwner };

/** The form's starting values for a row: the fields it shows, nulls as blanks. */
function formValues(fields: FieldSpec[], row: object): Record<string, unknown> {
  const r = row as Record<string, unknown>;
  return Object.fromEntries(
    fields.map((f) => [
      f.key,
      f.type === "checkbox" ? r[f.key] === true : (r[f.key] ?? ""),
    ]),
  );
}

/** A maker-checker answer (LIVE bank change): queued, not applied. */
const isPending = sentForApproval;

const CHILD_API = {
  contact: api.contacts,
  address: api.addresses,
  bank: api.banks,
  registration: api.registrations,
  owner: api.beneficialOwners,
} as const;

const childId = (e: Editing): string =>
  e.kind === "contact"
    ? e.row.contact_id
    : e.kind === "address"
      ? e.row.address_id
      : e.kind === "registration"
        ? e.row.registration_id
        : e.kind === "owner"
          ? e.row.owner_id
          : e.row.bank_account_id;

/** The words for one collection's row actions. A function, not a constant, so
 *  `tr()` runs at render time in the reader's language. */
function childCopy(k: ChildKind) {
  if (k === "contact")
    return {
      menu: tr("Contact Actions"),
      edit: tr("Edit Contact"),
      remove: tr("Remove Contact"),
      removeAsk: tr("Remove this contact?"),
      noOtherPrimary: tr(
        "It is the primary contact, and no other contact becomes primary in its place.",
      ),
      updated: tr("Contact updated"),
      removed: tr("Contact removed"),
      primarySet: tr("Primary contact set"),
    };
  if (k === "address")
    return {
      menu: tr("Address Actions"),
      edit: tr("Edit Address"),
      remove: tr("Remove Address"),
      removeAsk: tr("Remove this address?"),
      noOtherPrimary: tr(
        "It is the primary address, and no other address becomes primary in its place.",
      ),
      updated: tr("Address updated"),
      removed: tr("Address removed"),
      primarySet: tr("Primary address set"),
    };
  if (k === "registration")
    return {
      menu: tr("Registration Actions"),
      edit: trc("Edit Registration", "party"),
      remove: tr("Remove Registration"),
      removeAsk: tr("Remove this registration?"),
      noOtherPrimary: "",
      updated: tr("Registration updated"),
      removed: tr("Registration removed"),
      primarySet: "",
    };
  if (k === "owner")
    return {
      menu: tr("Owner Actions"),
      edit: tr("Edit Owner"),
      remove: tr("Remove Owner"),
      removeAsk: tr("Remove this owner?"),
      noOtherPrimary: "",
      updated: tr("Owner updated"),
      removed: tr("Owner removed"),
      primarySet: "",
    };
  return {
    menu: tr("Bank Account Actions"),
    edit: tr("Edit Bank Account"),
    remove: tr("Remove Bank Account"),
    removeAsk: tr("Remove this bank account?"),
    noOtherPrimary: tr(
      "It is the primary bank account, and no other account becomes primary in its place.",
    ),
    updated: tr("Bank account updated"),
    removed: tr("Bank account removed"),
    primarySet: tr("Primary bank account set"),
  };
}

/**
 * The Edit form for a row: the Add form's fields, the row's values, and the
 * keys an emptied box clears.
 *
 * A MASKED BANK ROW (no finance visibility) arrives with `••••1234` in
 * account_number / iban / swift_bic. Those boxes start BLANK, show the mask as
 * their placeholder, and are left out of `initial` and `clearable`: blank means
 * "keep the real number", and only a number the operator types is sent. The
 * shared schema refuses the mask glyph as a second line (party-common.js).
 */
function editForm(e: Editing): {
  title: string;
  about?: string;
  fields: FieldSpec[];
  initial: Record<string, unknown>;
  clearable: readonly string[];
} {
  const c = childCopy(e.kind);
  if (e.kind === "contact")
    return {
      title: c.edit,
      fields: CONTACT_FIELDS,
      initial: formValues(CONTACT_FIELDS, e.row),
      clearable: CLEARABLE.contact,
    };
  if (e.kind === "address")
    return {
      title: c.edit,
      fields: ADDRESS_FIELDS,
      initial: formValues(ADDRESS_FIELDS, e.row),
      clearable: CLEARABLE.address,
    };
  if (e.kind === "registration") {
    // A kind outside the list (an older free-text row) stays selectable.
    const kind = String(e.row.kind || "").toUpperCase();
    const fields =
      REGISTRATION_KINDS.includes(kind) || !kind
        ? REGISTRATION_FIELDS
        : REGISTRATION_FIELDS.map((f) =>
            f.key === "kind"
              ? {
                  ...f,
                  options: [...(f.options ?? []), { value: kind, label: kind }],
                }
              : f,
          );
    return {
      title: c.edit,
      fields,
      initial: { ...formValues(fields, e.row), kind },
      clearable: CLEARABLE.registration,
    };
  }
  if (e.kind === "owner")
    return {
      title: c.edit,
      fields: OWNER_FIELDS,
      initial: formValues(OWNER_FIELDS, e.row),
      clearable: CLEARABLE.owner,
    };
  const row = e.row;
  if (!row.masked)
    return {
      title: c.edit,
      fields: BANK_FIELDS,
      initial: formValues(BANK_FIELDS, row),
      clearable: CLEARABLE.bank,
    };
  const hidden = new Set<string>(MASKED_BANK_KEYS);
  const initial = formValues(BANK_FIELDS, row);
  for (const k of hidden) initial[k] = "";
  return {
    title: c.edit,
    about: tr(
      "Account numbers are hidden for your role. Leave a number blank to keep it, or type the full number to replace it.",
    ),
    fields: BANK_FIELDS.map((f) =>
      hidden.has(f.key)
        ? {
            ...f,
            placeholder:
              (row[f.key as keyof api.BankAccount] as string) || undefined,
          }
        : f,
    ),
    initial,
    clearable: CLEARABLE.bank.filter((k) => !hidden.has(k)),
  };
}

/**
 * Edit, Set as Primary and Remove for one contact, address or bank row, behind
 * the row's `⋯` (MoreMenu: destructive last, after a separator). Each item asks
 * for the grant its route checks; with none of them the menu is not drawn.
 */
function RowMenu({
  label,
  className,
  canEdit,
  canDelete,
  isPrimary,
  disabled,
  onEdit,
  onPrimary,
  onRemove,
}: {
  label: string;
  className?: string;
  canEdit: boolean;
  canDelete: boolean;
  isPrimary: boolean;
  disabled?: boolean;
  onEdit: () => void;
  onPrimary: () => void;
  onRemove: () => void;
}) {
  if (!canEdit && !canDelete) return null;
  return (
    <MoreMenu label={label} disabled={disabled} className={className}>
      {canEdit && <DropdownItem onSelect={onEdit}>{tr("Edit")}</DropdownItem>}
      {canEdit && !isPrimary && (
        <DropdownItem onSelect={onPrimary}>{tr("Set as Primary")}</DropdownItem>
      )}
      {canEdit && canDelete && <DropdownSeparator />}
      {canDelete && (
        <DropdownItem destructive onSelect={onRemove}>
          {tr("Remove")}
        </DropdownItem>
      )}
    </MoreMenu>
  );
}

/**
 * Add a KYC / compliance document, and attach its file in the SAME step.
 *
 * Documents are the one collection where the file matters as much as the record,
 * and the old flow made them two separate errands: save the row, find it again,
 * then attach the PDF from a second control. Here the file rides along with the
 * form. It is still two API calls underneath — the vault owns the bytes and the
 * record only points at them (see ScanAttachment) — so: create the record, hand
 * the file to the vault under that record's ref, then patch the returned vault id
 * back onto it, which is what advances scan_status PENDING → SCANNED.
 *
 * The file stays OPTIONAL. A certificate you are holding but have not scanned yet
 * is a valid paper-only record; Hard Rule 9 gates VERIFYING the party on a scan,
 * not registering the document — so the row can still be added file-less and the
 * scan attached from its row later.
 */
export function AddDocumentModal({
  kind,
  partyId,
  partyName,
  isClient,
  typeOptions,
  canAttach,
  onClose,
  onAdded,
  initialTypeId,
  received,
}: {
  kind: api.PartyKind;
  partyId: string;
  /** Whose document it is, said in the title (PPL-28): the window covers the
   *  page that would say it. */
  partyName: string;
  isClient: boolean;
  typeOptions: { value: string; label: string }[];
  /** Attaching the file is a second write (`edit` on the party, `create` in the
   *  vault); without both, the form records the paper and draws no file box. */
  canAttach: boolean;
  onClose: () => void;
  onAdded: (fileAttached: boolean) => void;
  /** The type to open on: Upload on a Compliance Flags card knows which document is missing. */
  initialTypeId?: string;
  /**
   * A file already here: one the client sent by email. It is shown in place of
   * the file box, and saving matches it instead of uploading (31/12/2026).
   */
  received?: EmailPaper;
}) {
  const [values, setValues] = React.useState<Record<string, string>>(
    initialTypeId ? { document_type_id: initialTypeId } : {},
  );
  const [file, setFile] = React.useState<File | null>(null);
  const [fileError, setFileError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = React.useState<number | null>(
    null,
  );
  const [uploadSuccess, setUploadSuccess] = React.useState(false);
  /**
   * The row a first Save created (P-05). When the upload after it fails, the
   * dialog becomes that row's Edit: a second Save updates it and retries the
   * file, rather than creating a second document.
   */
  const [createdId, setCreatedId] = React.useState<string | null>(null);
  const [viewing, setViewing] = React.useState(false);
  const set = (k: string, v: string) => setValues((s) => ({ ...s, [k]: v }));

  function pick(f: File | null) {
    setFileError(null);
    setUploadProgress(null);
    setUploadSuccess(false);
    if (!f) {
      setFile(null);
      return;
    }
    const problem = scanFileProblem(f);
    if (problem) {
      setFileError(problem);
      return;
    }
    setFile(f);
  }

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const submitter = (e.nativeEvent as SubmitEvent)
      .submitter as HTMLButtonElement | null;
    const keepOpen = submitter?.value === "add-another";
    if (received && !values.document_type_id) {
      setError(tr("Say which document this is."));
      return;
    }
    setBusy(true);
    setError(null);
    setUploadProgress(file ? 0 : null);
    setUploadSuccess(false);
    try {
      const fields = {
        document_type_id: values.document_type_id || undefined,
        // document_number is assigned by the client/supplier document service;
        // never accept a browser-provided value for this system reference.
        issued_on: values.issued_on || undefined,
        expires_on: values.expires_on || undefined,
        physical_ref: values.physical_ref || undefined,
      };
      if (received) {
        await matchEmailPaper(partyId, received.email_attachment_id, fields);
        onAdded(true);
        onClose();
        return;
      }
      let documentId = createdId;
      if (documentId) {
        await api.documents.update(kind, partyId, documentId, fields);
      } else {
        documentId = (await api.documents.create(kind, partyId, fields))
          .document_id;
        setCreatedId(documentId);
      }
      const created = { document_id: documentId };
      if (file) {
        const vaulted = await api.uploadVaultDocument(
          {
            data_url: await readFileAsDataUrl(file),
            doc_type: isClient ? "CLIENT_DOCUMENT" : "SUPPLIER_DOCUMENT",
            entity_ref: `${kind}_document:${created.document_id}`,
          },
          setUploadProgress,
        );
        await api.documents.update(kind, partyId, created.document_id, {
          vault_id: vaulted.doc_id,
        });
        setUploadProgress(100);
        setUploadSuccess(true);
        await new Promise((resolve) => setTimeout(resolve, 450));
      }
      onAdded(!!file);
      setCreatedId(null);
      if (keepOpen) {
        setValues({});
        setFile(null);
        setFileError(null);
        setUploadProgress(null);
        setUploadSuccess(false);
        return;
      }
      onClose();
    } catch (err) {
      setUploadProgress(null);
      setUploadSuccess(false);
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={createdId ? tv("Edit Document for {{name}}", { name: partyName }) : tv("Add Document for {{name}}", { name: partyName })}
    >
      <form onSubmit={save} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={tr("Type")}>
            <Select
              value={values.document_type_id || ""}
              onChange={(e) => set("document_type_id", e.target.value)}
            >
              <option value="">—</option>
              {typeOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label={tr("Number")}
            about={tr("Generated automatically when the document is added.")}
          >
            <Input
              value={tr("Assigned on save")}
              readOnly
              className="bg-muted text-muted-foreground"
            />
          </Field>
          <Field label={trc("Issued", "document")}>
            <DateField
              value={values.issued_on || ""}
              onChange={(iso) => set("issued_on", iso)}
            />
          </Field>
          <Field label={tr("Expires")}>
            <DateField
              value={values.expires_on || ""}
              onChange={(iso) => set("expires_on", iso)}
            />
          </Field>
          <Field
            label={tr("Physical Archive Ref")}
            about={tr("Only for paper originals: where the hard copy is filed.")}
            className="sm:col-span-2"
          >
            <Input
              value={values.physical_ref || ""}
              placeholder={tr("Box A-12")}
              onChange={(e) => set("physical_ref", e.target.value)}
            />
          </Field>
        </div>

        {received && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2">
            <p className="min-w-0 break-words text-sm text-foreground">{received.filename}</p>
            <Button type="button" size="sm" variant="ghost" onClick={() => setViewing(true)}>
              {tr("View")}
            </Button>
          </div>
        )}
        {canAttach && !received && (
          <FileDrop
            label={tr("Document File")}
            file={file}
            onPick={pick}
            accept={SCAN_ACCEPT}
            disabled={busy}
            error={fileError}
            uploadProgress={uploadProgress}
            uploadSuccess={uploadSuccess}
            hint={tr("PDF or image, up to 25 MB. You can attach it later from the row.")}
          />
        )}

        {error && <ErrorState message={error} />}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
          {createdId || received ? (
            <span />
          ) : (
            <Button
              type="submit"
              variant="ghost"
              name="submitIntent"
              value="add-another"
              disabled={busy}
            >
              {tr("Save & Add Another")}
            </Button>
          )}
          <FormButtons
            busy={busy}
            onCancel={onClose}
            saveLabel={createdId ? tr("Save Changes") : received ? tr("Match") : tr("Add Document")}
          />
        </div>
      </form>
      {received && viewing ? (
        <VaultPreviewDialog document={emailPaperPreview(partyId, received)} onClose={() => setViewing(false)} />
      ) : null}
    </Modal>
  );
}

/* ── The dossier ───────────────────────────────────────────────────────────── */

const CLIENT_TABS = [
  "Overview",
  "Documents",
  "Contacts",
  "Signatories",
  "Addresses",
  "Banks",
  "Registrations",
  "Owners",
  "Operations",
  "Quote requests",
  "Financial",
  "Portal",
  "Messages",
] as const;
type Tab = (typeof CLIENT_TABS)[number];
/** A tab's VALUE is a URL (`?tab=Quote requests` is linked from elsewhere), so
 *  the Title Case rename happens here, at the point of display (P-12). */
const TAB_LABEL: Partial<Record<Tab, string>> = {
  "Quote requests": "Quote Requests",
};
// "Operations" lists the client's dossiers, "Portal" what we asked the client
// for through their portal, and "Messages" their portal conversations (client
// portal PR 3); "Quote requests" what they have asked us to price (meeting 6,
// PR 2); "Signatories" who may sign for them (SIG-23). Suppliers have none of
// these, so the five are dropped there.
const SUPPLIER_TABS = CLIENT_TABS.filter(
  (t) =>
    t !== "Signatories" &&
    t !== "Operations" &&
    t !== "Quote requests" &&
    t !== "Portal" &&
    t !== "Messages",
);

/* ── PR3-C: duplicates, governed merge, scorecard, pending changes ─────────── */

/** A cell that deep-links a financial/dossier row into its module (§3.1). */
function DeepLink({
  route,
  id,
  children,
}: {
  route: string;
  id?: string | null;
  children: React.ReactNode;
}) {
  const navigate = useNavigate();
  // The number is a fact about the row and is always shown. It opens its
  // record only for someone who can open that module.
  const canOpen = useCanOpenRoute();
  if (!canOpen(route)) return <>{children}</>;
  return (
    <button
      type="button"
      className="text-primary-ink underline underline-offset-2 hover:opacity-80"
      onClick={() => navigate(focusHref(route, id))}
    >
      {children}
    </button>
  );
}

/** Amber "Possible duplicates" panel (§5.1) — shown on the 360 for score ≥ 80. */
function DuplicatesPanel({
  candidates,
  kind,
  onOpen,
  onMerge,
  canMerge,
}: {
  candidates: api.DedupeCandidate[];
  kind: api.PartyKind;
  onOpen: (id: string) => void;
  onMerge: (c: api.DedupeCandidate) => void;
  canMerge: boolean;
}) {
  const strong = candidates.filter((c) => c.score >= 80);
  if (strong.length === 0) return null;
  return (
    <div className="rounded-xl border border-warn/40 bg-warn-fill/10 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Pill tone="orange">{tr("Possible Duplicates")}</Pill>
        <span className="micro">
          {kind === "client"
            ? tn(strong.length, "This client looks like {{n}} existing record. Review before trading.", "This client looks like {{n}} existing records. Review before trading.")
            : tn(strong.length, "This supplier looks like {{n}} existing record. Review before trading.", "This supplier looks like {{n}} existing records. Review before trading.")}
        </span>
      </div>
      <ul className="mt-2.5 space-y-1.5">
        {strong.map((c) => (
          <li
            key={c.id}
            className="flex flex-wrap items-center justify-between gap-2 text-sm"
          >
            <div className="min-w-0">
              <button
                className="font-medium text-primary-ink underline"
                onClick={() => onOpen(c.id)}
              >
                {c.name || c.ref || c.id.slice(0, 8)}
              </button>
              <span className="ml-2 micro">
                {[c.ref, c.reasons.map(serverWords).join(", "), tv("score {{score}}", { score: c.score })]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </div>
            {canMerge && (
              <Button size="sm" variant="outline" onClick={() => onMerge(c)}>
                {tr("Merge…")}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Governed-merge confirm modal (§5.2): survivor pre-selected (this record), the
 *  loser is the chosen duplicate, counts previewed, survivor ref typed to confirm. */
function MergeModal({
  kind,
  survivorId,
  survivorRef,
  loser,
  onClose,
  onDone,
}: {
  kind: api.PartyKind;
  survivorId: string;
  survivorRef: string;
  loser: api.DedupeCandidate;
  onClose: () => void;
  onDone: (msg: string) => void;
}) {
  const [preview, setPreview] = React.useState<api.MergePreviewResult | null>(
    null,
  );
  const [confirm, setConfirm] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    api
      .mergePreview(kind, survivorId, survivorId, loser.id)
      .then(setPreview)
      .catch((e) => setError(errMsg(e)));
  }, [kind, survivorId, loser.id]);

  const refOk =
    confirm.trim() !== "" && confirm.trim() === (survivorRef || "").trim();
  async function run() {
    setBusy(true);
    setError(null);
    try {
      const r = await api.mergeParty(kind, survivorId, survivorId, loser.id);
      onDone(
        r && r.pending ? tr("Merge submitted for approval") : tr("Records merged"),
      );
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={tr("Merge Duplicate")}
      description={tr("Everything on the losing record is reattached to the survivor, its aliases are preserved, and it is archived (never deleted). This cannot be undone from the UI.")}
    >
      <div className="space-y-3 text-sm">
        <div className="rounded-lg border p-3">
          <div>
            <span className="micro">{tr("Survivor (Kept)")}</span>
            <div className="font-medium text-foreground">
              {preview?.survivor.name || survivorRef}
            </div>
          </div>
          <div className="mt-2">
            <span className="micro">{tr("Loser (Archived)")}</span>
            <div className="font-medium text-foreground">
              {loser.name || loser.ref || loser.id.slice(0, 8)}
            </div>
          </div>
        </div>
        {preview &&
          (preview.moves.length === 0 ? (
            <p className="micro">{tr("No linked records to move.")}</p>
          ) : (
            <div>
              <p className="mb-1 micro font-medium text-foreground">
                {tn(preview.total, "{{n}} record will move to the survivor:", "{{n}} records will move to the survivor:")}
              </p>
              <ul className="space-y-0.5">
                {preview.moves.map((m) => (
                  <li key={`${m.table}.${m.column}`} className="micro">
                    {tv("{{label}}: {{value}}", { label: labelOf(MERGED_RECORD, m.table, "party"), value: num(m.count) })}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        <label className="block space-y-1">
          <span className="font-medium text-foreground">
            {trx("Type the survivor ref {{ref}} to confirm", { ref: <code className="micro">{survivorRef || "—"}</code> })}
          </span>
          <Input
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            placeholder={survivorRef || ""}
          />
        </label>
        {error && <ErrorState message={error} />}
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          {tr("Cancel")}
        </Button>
        <Button
          variant="default"
          loading={busy}
          disabled={!refOk}
          onClick={run}
        >
          {tr("Merge")}
        </Button>
      </div>
    </Modal>
  );
}

/** What `convert` copies (party-lifecycle.service.js): the record's own
 *  fields, its registrations and its document references (P-10). */
const CONVERT_CARRIED_OVER = [
  "Legal name, trading name, email, address, city and country",
  "Industry, website, notes, tax residency, currency and risk tier",
  "Registrations (NIU, RCCM and the rest)",
  "Documents that are not rejected or expired, without a second copy of the file",
];
/** What it does not: each is copied on purpose with Copy from Origin, or added. */
const CONVERT_TODO = [
  "Contacts",
  "Addresses",
  "Bank accounts",
  "Verification and activation",
];

/** Smart Copy conversion confirm modal (Hard Rule 2): shows what carries over to
 *  the new draft automatically and what does not, requires an explicit
 *  acknowledgement, then creates the draft — never a bare click-to-create. */
function ConvertModal({
  kind,
  partyId,
  partyName,
  onClose,
  onDone,
}: {
  kind: api.PartyKind;
  partyId: string;
  partyName: string;
  onClose: () => void;
  onDone: (msg: string) => void;
}) {
  const isClient = kind === "client";
  const [ack, setAck] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function run() {
    setBusy(true);
    setError(null);
    try {
      await (kind === "client"
        ? api.convertFromClient(partyId)
        : api.convertFromSupplier(partyId));
      onDone(
        isClient ? tr("Draft supplier created") : tr("Draft client created"),
      );
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={isClient ? tr("Convert to Supplier") : tr("Convert to Client")}
      description={tv(
        isClient
          ? "Creates a draft supplier linked to {{name}}. Both records stay; each keeps its own history."
          : "Creates a draft client linked to {{name}}. Both records stay; each keeps its own history.",
        { name: `“${partyName}”` },
      )}
    >
      <div className="space-y-3 text-sm">
        <div>
          <p className="mb-1 font-medium text-foreground">{tr("Copied Now")}</p>
          <ul className="list-disc space-y-1 pl-4 text-muted-foreground">
            {CONVERT_CARRIED_OVER.map((c) => (
              <li key={c}>{tr(c)}</li>
            ))}
          </ul>
        </div>
        <div className="rounded-lg border border-warn/40 bg-warn-fill/10 p-3">
          <p className="mb-1 font-medium text-foreground">{tr("Not Copied")}</p>
          <ul className="list-disc space-y-1 pl-4 text-muted-foreground">
            {CONVERT_TODO.map((t) => (
              <li key={t}>{tr(t)}</li>
            ))}
          </ul>
          <p className="mt-2 text-sm text-muted-foreground">
            {tr(
              "Copy contacts, addresses and bank accounts from the new draft, section by section, with Copy from Origin.",
            )}
          </p>
        </div>
        <Checkbox
          checked={ack}
          onCheckedChange={setAck}
          label={
            isClient
              ? tr("Create a draft supplier from this client")
              : tr("Create a draft client from this supplier")
          }
        />
        {error && <ErrorState message={error} />}
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          {tr("Cancel")}
        </Button>
        <Button variant="default" loading={busy} disabled={!ack} onClick={run}>
          {isClient ? tr("Create Draft Supplier") : tr("Create Draft Client")}
        </Button>
      </div>
    </Modal>
  );
}

/** Lightweight inline-SVG horizontal bar chart (§3.2) — no chart library, so the
 *  single `vendor` bundle chunk stays acyclic. Colours come from ink tokens via
 *  currentColor (never a fill token used as type — the F13 contrast rule). */
function SvgBars({
  data,
  ariaLabel,
  fmt,
}: {
  data: { label: string; value: number }[];
  ariaLabel: string;
  fmt: (n: number) => string;
}) {
  const max = Math.max(1, ...data.map((d) => d.value));
  const H = 20;
  const W = 260;
  const barX = 96;
  const barMax = W - barX - 4;
  return (
    <svg
      viewBox={`0 0 ${W} ${data.length * H}`}
      className="w-full"
      role="img"
      aria-label={ariaLabel}
      preserveAspectRatio="xMinYMin meet"
    >
      {data.map((d, i) => (
        <g key={d.label} transform={`translate(0 ${i * H})`}>
          <text
            x="0"
            y={H / 2 + 3}
            className="fill-current text-muted-foreground"
            style={{ fontSize: 9 }}
          >
            {d.label}
          </text>
          <rect
            x={barX}
            y={H / 2 - 5}
            width={barMax}
            height="10"
            rx="2"
            className="fill-current text-muted-foreground"
            style={{ opacity: 0.2 }}
          />
          <rect
            x={barX}
            y={H / 2 - 5}
            width={Math.max(0, Math.round((d.value / max) * barMax))}
            height="10"
            rx="2"
            className="fill-current text-primary-ink"
          />
          <text
            x={W}
            y={H / 2 + 3}
            textAnchor="end"
            className="fill-current text-foreground"
            style={{ fontSize: 9 }}
          >
            {fmt(d.value)}
          </text>
        </g>
      ))}
    </svg>
  );
}

const AGING_COLUMNS: { key: api.AgingBucket; label: string }[] = [
  { key: "current", label: "Current" },
  { key: "d1_30", label: "1-30" },
  { key: "d31_60", label: "31-60" },
  { key: "d61_90", label: "61-90" },
  { key: "d90_plus", label: "90+" },
];

/** Aging card (§3.2) — receivables for a client, payables for a supplier. Same
 *  shape both sides now that the API buckets supplier payables too. Each bucket
 *  is a button: click it to drill into the invoices behind that figure. */
function AgingCard({
  title,
  aging,
  onOpen,
}: {
  title: string;
  aging: api.Aging;
  onOpen: (bucket: api.AgingBucket, label: string) => void;
}) {
  // A phone gives this card ~350px, and five columns make each box ~62px —
  // wide enough for "759,812.50 XAF" to wrap MID-NUMBER, which reads as a
  // wrong figure. The same defect the KPI strip fixed by going two-up on a
  // phone (kpi-tile.tsx): below `md` the buckets sit two per row — Current,
  // usually the largest figure, spans the top row alone — and the values use
  // the compact formatter. Precision is not lost: the exact figure is on the
  // bar just below, in the drill-down each box opens, and one long-press away
  // via the title. Desktop keeps the five-across row, byte for byte.
  const compact = useIsCompact();
  return (
    <div className="rounded-xl border bg-card p-4">
      <h3 className="mb-3 text-sm font-semibold text-foreground">{title}</h3>
      <div
        className={cn(
          "grid gap-2 text-center",
          compact ? "grid-cols-2" : "grid-cols-5",
        )}
      >
        {AGING_COLUMNS.map(({ key, label }, i) => (
          <button
            key={key}
            type="button"
            onClick={() => onOpen(key, label)}
            title={money(aging[key])}
            className={cn(
              "rounded-lg border p-2 transition-colors hover:border-primary hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
              compact && i === 0 && "col-span-2",
            )}
          >
            <div
              className={cn(
                "num font-semibold text-foreground",
                compact ? "text-base" : "text-sm",
              )}
            >
              {compact ? moneyCompact(aging[key]) : money(aging[key])}
            </div>
            <div className="micro">{trc(label, "aging")}</div>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Aging drill-down (spec follow-up): the invoice list behind one Aging bucket,
 *  with days overdue for a past-due bucket or days remaining for Current. */
function AgingDetailModal({
  kind,
  partyId,
  bucket,
  label,
  onClose,
}: {
  kind: api.PartyKind;
  partyId: string;
  bucket: api.AgingBucket;
  label: string;
  onClose: () => void;
}) {
  const detail = useResource(
    () => api.agingDetail(kind, partyId, bucket),
    [kind, partyId, bucket],
  );
  const isCurrent = bucket === "current";
  return (
    <Modal
      open
      onClose={onClose}
      title={tv("Aging: {{label}}", { label: trc(label, "aging") })}
      description={
        kind === "client"
          ? tr("Open receivables in this bucket.")
          : tr("Open payables in this bucket.")
      }
      size="lg"
    >
      {detail.loading ? (
        <LoadingRow label={tr("Loading…")} />
      ) : detail.error ? (
        <ErrorState message={detail.error} />
      ) : !detail.data || detail.data.invoices.length === 0 ? (
        <Empty />
      ) : (
        <div className="space-y-3">
          <p className="micro">
            {tn(detail.data.count, "{{n}} invoice · {{amount}} as of {{date}}", "{{n}} invoices · {{amount}} as of {{date}}", { amount: money(detail.data.total), date: dateFmt(detail.data.as_of) })}
          </p>
          <MiniTable
            empty={false}
            head={
              <>
                <Th>{tr("Invoice")}</Th>
                <Th>{tr("Due date")}</Th>
                <Th>{isCurrent ? tr("Due in") : tr("Overdue by")}</Th>
                <Th r>{tr("Amount")}</Th>
              </>
            }
          >
            {detail.data.invoices.map((i) => (
              <tr key={i.id}>
                <Td>{i.doc_number || i.id.slice(0, 8)}</Td>
                <Td>{dateFmt(i.due_on)}</Td>
                <Td>
                  {i.days_overdue > 0
                    ? tn(i.days_overdue, "{{n}} day overdue", "{{n}} days overdue")
                    : i.days_until_due
                      ? tn(i.days_until_due, "Due in {{n}} day", "Due in {{n}} days")
                      : i.due_on
                        ? tr("Due today")
                        : tr("No due date")}
                </Td>
                <Td r>
                  {money(i.amount)}
                  {i.currency &&
                  i.currency !== "XAF" &&
                  i.amount_doc !== undefined ? (
                    <span className="block text-xs text-muted-foreground">
                      {money(i.amount_doc, i.currency)}
                    </span>
                  ) : null}
                </Td>
              </tr>
            ))}
          </MiniTable>
        </div>
      )}
    </Modal>
  );
}

const SCORE_TONE = (v: number): Tone =>
  v >= 80 ? "ok" : v >= 60 ? "warn" : "bad";

/** Supplier AVL scorecard (§3.3). P-11: a sub-score with no data behind it
 *  (Claims and Safety have no feed yet; Fulfilment needs a decided purchase
 *  order) is not printed as if it had been measured; it is named once below.
 *  "Fulfilment" is closed over decided purchase orders, which is what the
 *  number is: it is not delivery timeliness. Static class names only. */
const SCORE_ROWS: [keyof api.Scorecard, string][] = [
  ["score_on_time", "Fulfilment"],
  ["score_claims", "Claims"],
  ["score_disputes", "Disputes"],
  ["score_responsiveness", "Responsiveness"],
  ["score_safety", "Safety"],
  ["score_compliance", "Compliance"],
];

function ScorecardCard({ s }: { s: api.Scorecard }) {
  const estimated = new Set(s.estimated || []);
  const measured = SCORE_ROWS.filter(([k]) => !estimated.has(k));
  const missing = SCORE_ROWS.filter(([k]) => estimated.has(k)).map(([, l]) =>
    tr(l),
  );
  return (
    <div className="rounded-xl border bg-card p-4">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-sm font-semibold text-foreground">
          {tr("AVL Scorecard")}
        </h3>
        <div className="flex items-center gap-2">
          <span className="micro">{tr("Overall")}</span>
          <Pill tone={SCORE_TONE(s.score_overall)}>{num(s.score_overall)}</Pill>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {measured.map(([k, label]) => {
          const v = Number(s[k]) || 0;
          return (
            <div key={k} className="rounded-lg border p-2">
              <div className="flex items-center justify-between">
                <span className="micro">{tr(label)}</span>
                <Pill tone={SCORE_TONE(v)}>{num(v)}</Pill>
              </div>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded bg-muted">
                <div
                  className="h-full bg-primary"
                  style={{ width: `${Math.max(0, Math.min(100, v))}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>
      {missing.length > 0 && (
        <p className="mt-2 micro">
          {tv("No data yet: {{names}}.", { names: missing.join(", ") })}
        </p>
      )}
    </div>
  );
}

/** P-11: the terms saved on a supplier, shown where a buyer reads them. */
function SupplierTermsCard({
  party,
}: {
  party: api.Supplier & api.PartyExtras;
}) {
  const methods = (
    party.payment_methods?.length
      ? party.payment_methods
      : party.payment_method
        ? [party.payment_method]
        : []
  ).map((m) => labelOf(PAYMENT_METHOD_LABEL, m));
  const momo =
    party.momo_number && (party.payment_methods || []).includes("MOBILE_MONEY")
      ? `${party.momo_network ? `${party.momo_network} ` : ""}${party.momo_number}`
      : null;
  const wht = party.withholding_rate;
  const rows: [string, string][] = [
    [tr("Payment Methods"), methods.length ? methods.join(", ") : "—"],
    ...(momo ? ([[tr("Mobile Money"), momo]] as [string, string][]) : []),
    [tr("Rating"), party.rating ? `${party.rating} / 5` : "—"],
    [
      tr("Withholding Rate"),
      percentFmt(wht),
    ],
    [tr("Non-Resident"), party.is_non_resident ? tr("Yes") : tr("No")],
  ];
  return (
    <div className="rounded-xl border bg-card p-4">
      <h3 className="mb-3 text-sm font-semibold text-foreground">
        {tr("Supplier Terms")}
      </h3>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
        {rows.map(([k, v]) => (
          <React.Fragment key={k}>
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="text-foreground">{v}</dd>
          </React.Fragment>
        ))}
      </dl>
    </div>
  );
}

/* The KPI drill-in dialog itself lives in components/kpi-details-modal — the entity
 * dossier opens the same one. The row derivation below is party-specific. */
/** Which KPI a click opened — one of the four tiles per party kind. The
 *  "Credit available" tile deliberately has no drill-in (there are no rows to
 *  list — the number is a limit minus a balance). */
type ClientKpiKind = "outstanding" | "overdue" | "ytd_revenue" | "dossiers";
type SupplierKpiKind = "payables" | "overdue" | "ytd_spend" | "open_pos";

/** Convert an invoice `status` string to an "is this row still open" flag. The
 *  KPI figures come from GL SQL server-side; we don't have that here, so use
 *  status conventions consistent with the finance modules (§3.1). */
function isOpenInvoiceStatus(s: unknown): boolean {
  const t = String(s || "").toUpperCase();
  if (!t) return true;
  return !/PAID|CANCEL|REVERS/.test(t);
}
function currentYear(iso?: string | null): boolean {
  if (!iso) return false;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return false;
  return d.getUTCFullYear() === new Date().getUTCFullYear();
}
function isOverdueDue(iso?: string | null): boolean {
  if (!iso) return false;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return false;
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  return d.getTime() < today.getTime();
}

/** The recent-25 cap the 360 endpoint applies means the modal cannot always
 *  render every underlying row — the KPI number itself is authoritative and
 *  computed in SQL. This hint is shown when the list is at the cap so the user
 *  knows to jump into the module for the full history. */
/** P-13: the 360 lists at most 25 rows of a register (party-360.service.js
 *  LIMIT 25); a full page says so, on every tab that is capped. */
const RECENT_CAP = 25;
function RecentCapNote({
  count,
  module,
}: {
  count: number;
  module: "Operations" | "Finance" | "Procurement";
}) {
  if (count < RECENT_CAP) return null;
  return (
    <p className="micro" data-testid="recent-cap-note">
      {module === "Operations"
        ? tr("Showing the 25 most recent. Open Operations for the full list.")
        : module === "Procurement"
          ? tr(
              "Showing the 25 most recent. Open Procurement for the full list.",
            )
          : tr("Showing the 25 most recent. Open Finance for the full list.")}
    </p>
  );
}

const RECENT_CAP_HINT =
  "Showing the 25 most recent: open the module for the full list.";

/** The single component that reads the dossier data + selected KPI, derives
 *  the row set, and renders `KpiDetailsModal`. Kept out of `PartyDossier` so
 *  it can be replaced or tested independently. */
function KpiDetails({
  kind,
  data,
  open,
  onClose,
}: {
  kind: api.PartyKind;
  data: api.Client360 & api.Supplier360;
  open: ClientKpiKind | SupplierKpiKind | null;
  onClose: () => void;
}) {
  if (!open) return null;
  const isClient = kind === "client";

  // Route the selected KPI to a { title, headers, rows, empty } shape. The
  // rows carry a target href — the modal navigates on click and closes.
  let title = "";
  let description: string | undefined;
  let headers: KpiDetailHeader[] = [];
  let rows: KpiDetailRow[] = [];
  let empty = tr("Nothing to show.");
  const partyLabel = data.party.legal_name || data.party.name || "";

  if (isClient) {
    const invoices = data.invoices || [];
    const dossiers = data.dossiers || [];
    const key = open as ClientKpiKind;
    headers = [
      { label: tr("Number") },
      { label: tr("Type") },
      { label: tr("Status") },
      { label: tr("Due") },
      { label: tr("Total"), right: true },
    ];
    const toInvoiceRow = (
      i: api.Client360["invoices"][number],
    ): KpiDetailRow => ({
      id: i.invoice_id,
      href: focusHref(MODULE_ROUTE.invoice, i.invoice_id),
      cells: [
        i.doc_number || i.invoice_id.slice(0, 8),
        i.type ? enumLabel(i.type, "invoice") : "—",
        i.status ? invoiceStatus(i.status) : "—",
        dateFmt(i.payment_due_on),
        money(i.total_ttc),
      ],
    });

    if (key === "outstanding") {
      title = tv("Outstanding · {{party}}", { party: partyLabel });
      description =
        tr("Invoices with an open balance: click a row to open the invoice.");
      rows = invoices
        .filter((i) => isOpenInvoiceStatus(i.status))
        .map(toInvoiceRow);
      empty = tr("No open invoices on the recent list.");
    } else if (key === "overdue") {
      title = tv("Overdue · {{party}}", { party: partyLabel });
      description =
        tr("Invoices past their payment due date with an open balance.");
      rows = invoices
        .filter(
          (i) =>
            isOpenInvoiceStatus(i.status) && isOverdueDue(i.payment_due_on),
        )
        .map(toInvoiceRow);
      empty = tr("No overdue invoices on the recent list.");
    } else if (key === "ytd_revenue") {
      title = tv("YTD Revenue · {{party}}", { party: partyLabel });
      description = tr("Invoices posted this calendar year, less the credit notes (recent list).");
      // The papers the figure counts, by the date each one carries. A credit note
      // holds a positive amount, and takes it off.
      rows = invoices
        .filter((i) => /_LOCKED$/.test(i.status || "") && currentYear(i.invoice_date))
        .filter((i) => i.type === "FINAL" || i.type === "CREDIT_NOTE")
        .map((i) => toInvoiceRow(i.type === "CREDIT_NOTE" ? { ...i, total_ttc: 0 - Number(i.total_ttc) } : i));
      empty = tr("No invoices this year on the recent list.");
    } else if (key === "dossiers") {
      title = tv("Operations Files in Progress · {{party}}", {
        party: partyLabel,
      });
      description =
        tr("Open operations files for this client: click a row to open the file.");
      headers = [
        { label: tr("Reference") },
        { label: tr("Title") },
        { label: tr("Status") },
        { label: tr("Created") },
      ];
      rows = dossiers
        .filter((ds) => {
          const s = String(ds.status || "").toUpperCase();
          return (
            s !== "CLOSED" &&
            s !== "CANCELLED" &&
            s !== "ARCHIVED" &&
            s !== "COMPLETED"
          );
        })
        .map((ds) => ({
          id: ds.dossier_id,
          href: dossierHref(ds.ref, ds.dossier_id),
          cells: [
            ds.ref || ds.dossier_id.slice(0, 8),
            ds.title || "—",
            ds.status ? enumLabel(ds.status) : "—",
            dateFmt(ds.created_at),
          ],
        }));
      empty = tr("No in-progress operations files.");
    }
  } else {
    const supInvoices = data.supplier_invoices || [];
    const pos = data.purchase_orders || [];
    const key = open as SupplierKpiKind;
    headers = [
      { label: tr("Number") },
      { label: tr("Status") },
      { label: tr("Due") },
      { label: tr("WHT"), right: true },
      { label: tr("Total"), right: true },
    ];
    const toBillRow = (
      i: api.Supplier360["supplier_invoices"][number],
    ): KpiDetailRow => ({
      id: i.supplier_invoice_id,
      href: focusHref(MODULE_ROUTE.supplier_invoice, i.supplier_invoice_id),
      cells: [
        i.doc_number || i.supplier_invoice_id.slice(0, 8),
        i.status ? invoiceStatus(i.status) : "—",
        dateFmt(i.due_on),
        money(i.wht_total, i.currency),
        money(i.amount_ttc, i.currency),
      ],
    });
    if (key === "payables") {
      title = tv("Payables · {{party}}", { party: partyLabel });
      description = tr("Posted supplier invoices with an open balance.");
      // The KPI's own filter (party-360.service.js supplierKpis): posted
      // invoices only, so a draft is not counted here either (P-04).
      rows = supInvoices
        .filter((i) => i.status === "POSTED_LOCKED")
        .map(toBillRow);
      empty = tr("No open supplier invoices on the recent list.");
    } else if (key === "overdue") {
      title = tv("Overdue Payables · {{party}}", { party: partyLabel });
      description = tr("Supplier invoices past their due date.");
      rows = supInvoices
        .filter((i) => i.status === "POSTED_LOCKED" && isOverdueDue(i.due_on))
        .map(toBillRow);
      empty = tr("No overdue payables on the recent list.");
    } else if (key === "ytd_spend") {
      title = tv("YTD Spend · {{party}}", { party: partyLabel });
      description = tr("Supplier invoices from this calendar year (recent list).");
      // Posted or paid, as the KPI sums them (P-04).
      const yearInv = supInvoices.filter((i) => {
        const anyI = i as unknown as { created_at?: string | null };
        return (
          ["POSTED_LOCKED", "PAID"].includes(String(i.status)) &&
          (currentYear(anyI.created_at) || currentYear(i.due_on))
        );
      });
      rows = yearInv.map(toBillRow);
      empty = tr("No supplier invoices this year on the recent list.");
    } else if (key === "open_pos") {
      title = tv("Open Purchase Orders · {{party}}", { party: partyLabel });
      description = tr("POs that are not yet closed or cancelled.");
      headers = [
        { label: tr("Number") },
        { label: tr("Status") },
        { label: tr("Created") },
        { label: tr("Total"), right: true },
      ];
      rows = pos
        .filter((p) => {
          const s = String(p.status || "").toUpperCase();
          return s !== "CLOSED" && s !== "CANCELLED";
        })
        .map((p) => ({
          id: p.po_id,
          href: focusHref(MODULE_ROUTE.po, p.po_id),
          cells: [
            p.doc_number || p.po_id.slice(0, 8),
            p.status ? enumLabel(p.status) : "—",
            dateFmt(p.created_at),
            money(p.total_ttc, p.currency || undefined),
          ],
        }));
      empty = tr("No open POs on the recent list.");
    }
  }

  // The 360 caps at 25 recent rows per collection; when the modal actually
  // holds that many, remind the user the KPI figure includes older records.
  const moreHint = rows.length >= 25 ? tr(RECENT_CAP_HINT) : undefined;

  return (
    <KpiDetailsModal
      open
      onClose={onClose}
      title={title}
      description={description}
      headers={headers}
      rows={rows}
      emptyLabel={empty}
      moreHint={moreHint}
    />
  );
}

export function PartyDossier({
  kind,
  partyId,
  onEdit,
  onChanged,
}: {
  kind: api.PartyKind;
  partyId: string;
  onEdit: () => void;
  onChanged?: () => void;
}) {
  const toast = useToast();
  const navigate = useNavigate();
  const dossier = useResource<api.Client360 | api.Supplier360>(
    () =>
      kind === "client"
        ? api.clientDossier(partyId)
        : api.supplierDossier(partyId),
    [kind, partyId],
  );
  const docTypes = useResource(
    () => api.listDocumentTypes(kind === "client" ? "CLIENT" : "SUPPLIER"),
    [kind],
  );
  // `?tab=` (use-url-tab), not local state: the tab survives a reload and a
  // link can land on it — same house pattern as entity-360. "Overview" is the
  // fallback, so the param is omitted there and a bare URL stays clean.
  // Messages only for the people who answer clients (MOD-64C) — for anyone
  // else the conversation's API refuses, so the tab would be a 403.
  const canAnswerClients = useCanUseModule("MOD-64C");
  // Portal: who at the client can sign in, their onboarding and requests are
  // the client portal (MOD-29); the payment claims in it are receivables
  // (MOD-52). The tab shows when either answers, and each section inside it
  // follows its own grant.
  const canClientPortal = useCanUseModule("MOD-29");
  const canPaymentClaims = useCanUseModule("MOD-52");
  // Quote requests are the intake register (MOD-20): its API refuses anyone
  // else, so the tab would only ever show a 403.
  const canQuoteRequests = useCanUseModule("MOD-20");
  // Operations is the client's files (MOD-29) and Financial their invoices
  // (MOD-51) or, on a supplier, their bills (MOD-61). A reader without the
  // module gets neither the tab nor its count (owner decision 08/12/2026).
  const canOpen = useCanOpenRoute();
  const canOperations = canOpen(MODULE_ROUTE.dossier);
  // The conversion bridge opens the OTHER register (§6).
  const canOpenSuppliers = canOpen("/master/suppliers");
  const canOpenClients = canOpen("/master/clients");
  const canFinancial = canOpen(
    kind === "client" ? MODULE_ROUTE.invoice : MODULE_ROUTE.supplier_invoice,
  );
  const tabList: readonly Tab[] = (
    kind === "client"
      ? CLIENT_TABS.filter(
          (t) =>
            (t !== "Messages" || canAnswerClients) &&
            (t !== "Quote requests" || canQuoteRequests) &&
            (t !== "Portal" || canClientPortal || canPaymentClaims) &&
            (t !== "Operations" || canOperations),
        )
      : SUPPLIER_TABS
  ).filter((t) => t !== "Financial" || canFinancial);
  const [tab, setTab] = useUrlTab<Tab>(tabList, "Overview");
  const [adding, setAdding] = React.useState<
    | null
    | "contact"
    | "address"
    | "bank"
    | "document"
    | "registration"
    | "owner"
  >(null);
  const [blocking, setBlocking] = React.useState(false);
  // Match on "Received by Email": Add Document, with that file in.
  const [matching, setMatching] = React.useState<{ paper: EmailPaper; done: () => void } | null>(null);
  // "Request from Client" on Documents.
  const [requesting, setRequesting] = React.useState(false);
  const [converting, setConverting] = React.useState(false);
  const [merging, setMerging] = React.useState<api.DedupeCandidate | null>(
    null,
  );
  // Edit on a contact, address or bank row: the Add form, prefilled.
  const [editing, setEditing] = React.useState<Editing | null>(null);
  const [confirm, confirmDialog] = useConfirm();
  // The child collections are mounted on the master's own router
  // (`mountNested`), so every write asks for the master's grant: MOD-03 for a
  // client, MOD-04 for a supplier. POST is `create`, PATCH `edit`, DELETE
  // `delete` (master/_shared/nested.js).
  const canWrite = useCan(kind === "client" ? "MOD-03" : "MOD-04");
  // A client's signatories are kept by whoever edits clients, or leads (SIG-23).
  const canLeads = useCan("MOD-20");
  // What each header button posts to, by the grant the route asks
  // (`client_master.routes.js`, `supplier_master.routes.js`):
  //   Edit, Activate / Deactivate  PATCH /:id                 `edit`
  //   Verify, Block, Unblock, Merge, Approve / Reject
  //                                POST /:id/verify | block | …  `approve`
  //   Discard draft                DELETE /:id                `delete`
  //   Convert                      POST /<other>/convert-from-… `create` on the OTHER register
  //   Copy from origin             POST /:id/copy-from-origin `edit`
  //   Attach or replace a scan     the vault takes the file (MOD-64 `create`),
  //                                then PATCH the document    `edit`
  const mayEdit = canWrite("edit");
  const mayApprove = canWrite("approve");
  const mayDiscard = canWrite("delete");
  const mayConvert = canWrite(
    "create",
    kind === "client" ? "MOD-04" : "MOD-03",
  );
  const mayAttach = mayEdit && canWrite("create", "MOD-64");
  // Compose is a send on Mail: POST /mail/send asks MOD-72 `create`.
  const canMail = useCanUseModule("MOD-72") && canWrite("create", "MOD-72");
  const [aging, setAging] = React.useState<{
    bucket: api.AgingBucket;
    label: string;
  } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  /** What Activate was refused for, each paper a link (D16). */
  const [notYet, setNotYet] = React.useState<ToPutRight[] | null>(null);
  const [kpiOpen, setKpiOpen] = React.useState<
    ClientKpiKind | SupplierKpiKind | null
  >(null);

  const reload = () => {
    dossier.reload();
    onChanged?.();
  };
  // The change is on the page first, then the message says so (PPL-08).
  const readAgain = useReadAgain();
  const changed = async (message: string) => {
    await readAgain();
    toast.success(message);
  };
  // A client's upload, payment claim or message arriving live re-reads this
  // 360 at once — the documents and the "Required to activate" list included.
  useRefreshEvent((d) => {
    if (
      d.scope === "screen" ||
      (d.scope === "client" && d.clientId === partyId)
    )
      dossier.reload();
  });
  // A refusal names what was wrong when it was refused. Once the record is read
  // again (an edit saved, a paper added, a live refresh) it may no longer be
  // true, and it stayed printed above the page saying "Legal name not set"
  // after the name was saved (filming 15/12/2026).
  React.useEffect(() => {
    setError(null);
    setNotYet(null);
  }, [dossier.data]);
  async function act(
    fn: () => Promise<unknown>,
    ok: string | ((result: unknown) => string),
  ) {
    setBusy(true);
    setError(null);
    setNotYet(null);
    try {
      const result = await fn();
      await changed(typeof ok === "function" ? ok(result) : ok);
    } catch (e) {
      const refused = activationRefusal(e);
      if (refused) setNotYet(refused);
      else setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  // Before the early returns (hooks): the draft's discard check (A-06).
  const head = (
    dossier.data as {
      party?: {
        registration_status?: string | null;
        name?: string;
        legal_name?: string | null;
      };
    } | null
  )?.party;
  const discard = useDiscardDraft({
    kind,
    id: partyId,
    name: head?.legal_name || head?.name || "",
    enabled: head?.registration_status === "DRAFT" && mayDiscard,
    onDiscarded: onChanged,
  });

  if (dossier.loading) return <LoadingRow label={tr("Loading 360…")} />;
  if (dossier.error) return <ErrorState message={dossier.error} />;
  if (!dossier.data)
    return (
      <EmptyState
        title={tr("Not found")}
        hint={tr("This record could not be loaded.")}
      />
    );

  // One local shape covers both party kinds; the per-branch narrowing below is
  // by `kind`, and the response is typed at the API boundary.
  const d = dossier.data as api.Client360 & api.Supplier360;
  const p = d.party;
  const comp = d.compliance as api.Compliance;
  const isClient = kind === "client";
  const blocked = p.compliance_state === "HARD_BLOCK" || !!p.hard_blocked_at;
  // A live party whose only warning is a paper not yet on file (activated
  // before its papers were in). The engine rolls that up to WARN; the header
  // says what it is and which paper, rather than the bare "Warn" (OUT-4b).
  const missingPapers = (comp?.flags ?? []).filter(
    (f) => f.onboarding && f.rule_key === "party.doc_missing",
  );
  const papersMissing =
    p.compliance_state === "WARN" && missingPapers.length > 0;
  // Required papers on file that nobody has checked (D16): what stands between
  // a client and Active, said on its page whether it is live already or not.
  const uncheckedPapers = (comp?.flags ?? []).filter(
    (f) => f.rule_key === "party.doc_unchecked",
  );
  const docTypeOptions = (docTypes.data || []).map((t) => ({
    value: t.document_type_id,
    label: documentTypeName(t.name),
  }));
  // Conversion bridge (§6): the linked opposite-kind counterpart, if any.
  const linkedId = isClient ? p.linked_supplier_id : p.linked_client_id;
  // P-10: only the converted copy copies sections from its origin.
  const isCopy = !!(p as { is_converted_copy?: boolean }).is_converted_copy;
  // Which header actions this reader is offered (D3, A-04, A-06). Each asks
  // the grant its route checks: Activate, Deactivate, Verify, Block, Unblock
  // and Merge are all raised with `edit` (D1); the chain decides them in LIVE.
  const pendingTypes = new Set(
    (d.pending_changes ?? []).map((c) => c.change_type),
  );
  const merged = !!(p as { merged_into_id?: string | null }).merged_into_id;
  const status = p.registration_status || "DRAFT";
  const settled = mayEdit && !merged && !pendingTypes.has("STATUS");
  const mayVerify =
    mayEdit &&
    comp.can_verify &&
    p.verification_status !== "VERIFIED" &&
    !pendingTypes.has("VERIFY");
  const mayActivate =
    settled &&
    ["DRAFT", "PENDING_REVIEW", "SUSPENDED", "DEACTIVATED"].includes(status);
  const mayDeactivate =
    settled && ["ACTIVE", "SUSPENDED", "PENDING_REVIEW"].includes(status);
  const mayDeactivateInstead =
    settled && discard.offer === "deactivate" && !mayDeactivate;
  const mayBlock = mayEdit && !blocked && !pendingTypes.has("BLOCK");
  const mayUnblock = mayEdit && blocked && !pendingTypes.has("UNBLOCK");
  const mayBridge = linkedId
    ? isClient
      ? canOpenSuppliers
      : canOpenClients
    : mayConvert;
  const showCalm = mayVerify || mayActivate || mayBridge || mayUnblock;
  const showRisky =
    mayDeactivate ||
    mayDeactivateInstead ||
    mayBlock ||
    discard.offer === "discard";
  const showDangerous = showCalm && showRisky;
  const hasMenu = showCalm || showRisky;
  const hasHeaderActions = canMail || mayEdit || hasMenu;
  /** A-02: a lifecycle action that waits on the chain does not say it happened. */
  const pendingOr = (done: string) => (result: unknown) =>
    sentForApproval(result) ? tr("Sent for approval") : done;
  const activate = () =>
    act(
      () => api.setRegistrationStatus(kind, partyId, "ACTIVE"),
      pendingOr(isClient ? tr("Client activated") : tr("Supplier activated")),
    );
  /** Deactivate is confirmed (D3): it stops the record being used. */
  async function deactivate(history?: string) {
    const name = p.legal_name || p.name;
    const ok = await confirm({
      title: tv("Deactivate {{name}}?", { name }),
      body: [
        history
          ? tv("It already has {{what}}, so it is deactivated, not deleted.", {
              what: history,
            })
          : "",
        isClient
          ? tr(
              "It can no longer be chosen on new files, quotations or invoices. Activate it again at any time.",
            )
          : tr(
              "It can no longer be chosen on new purchase orders. Activate it again at any time.",
            ),
      ]
        .filter(Boolean)
        .join(" "),
      confirmLabel: tr("Deactivate"),
      destructive: true,
    });
    if (!ok) return;
    await act(
      () => api.setRegistrationStatus(kind, partyId, "DEACTIVATED"),
      pendingOr(
        isClient ? tr("Client deactivated") : tr("Supplier deactivated"),
      ),
    );
  }
  // The Documents table's File column: for a reader who may not attach, only
  // when some row has a file to view.
  const showFileColumn =
    mayAttach ||
    mayDiscard ||
    (d.documents ?? []).some((doc) => !!doc.vault_id);
  const openParty = (targetKind: api.PartyKind, id?: string | null) =>
    navigate(
      `/master/${targetKind === "client" ? "clients" : "suppliers"}${id ? `?focus=${encodeURIComponent(id)}` : ""}`,
    );
  // Explicit copy-from-origin (§6) — only offered on a converted party.
  const copySection = (section: api.CloneSection) =>
    act(async () => {
      const r = await api.cloneFromOrigin(kind, partyId, [section]);
      return r;
    }, "Copied from origin");
  /**
   * Point a KYC document at the file the vault just took.
   *
   * The upload itself is `<ScanAttachment>`'s; this second call is what turns a
   * paper-only record into a scanned one. `_shared/nested.js` reads the new
   * `vault_id` and advances scan_status PENDING → SCANNED by itself — the human
   * step that follows (SCANNED → VERIFIED) stays human, which is Hard Rule 9's
   * digital-scan gate on verifying the party at all.
   */
  async function linkScan(doc: api.PartyDocument, vaultId: string) {
    await api.documents.update(kind, partyId, doc.document_id, {
      vault_id: vaultId,
    });
    toast.success(tr("Scan attached: the document is now marked scanned."));
    reload();
  }

  /* ── Edit, Set as Primary and Remove on a contact, address or bank row ── */

  /** A bank write in LIVE is a maker-checker change request (§8): it is
   *  queued for a second person, so the toast must not say it happened. */
  const savedOr = (done: string) => (result: unknown) =>
    isPending(result)
      ? tr("Sent for approval: a second person must approve a bank change")
      : done;

  function setPrimary(k: ChildKind, id: string) {
    void act(
      () => CHILD_API[k].update(kind, partyId, id, { is_primary: true }),
      savedOr(childCopy(k).primarySet),
    );
  }

  async function removeChild(
    k: ChildKind,
    id: string,
    what: string,
    wasPrimary: boolean,
  ) {
    const c = childCopy(k);
    const agreed = await confirm({
      title: c.removeAsk,
      body: [
        tv("{{what}} is deleted from this record. This cannot be undone.", {
          what,
        }),
        wasPrimary ? c.noOtherPrimary : "",
      ]
        .filter(Boolean)
        .join(" "),
      confirmLabel: c.remove,
      destructive: true,
    });
    if (!agreed) return;
    await act(() => CHILD_API[k].remove(kind, partyId, id), c.removed);
  }

  /**
   * Remove a document (DOC-14). With a file it goes to the Library Trash for
   * 30 days, where Restore puts it back; on paper only there is nothing to
   * keep, so it is deleted. Either way the server reads compliance again.
   */
  async function removeDocument(doc: api.PartyDocument) {
    const what =
      [documentTypeName(doc.document_type_name), doc.document_number].filter(Boolean).join(" ") ||
      tr("This document");
    const party = isClient ? tr("client") : tr("supplier");
    const toTrash = !!doc.vault_id;
    const agreed = await confirm({
      title: toTrash
        ? tv("Move {{what}} to the Trash?", { what })
        : tv("Delete {{what}}?", { what }),
      body: toTrash
        ? tv(
            "It leaves this {{party}} and stays in the Library Trash for 30 days, where it can be restored. Compliance for this {{party}} is checked again now.",
            { party },
          )
        : tv(
            "It has no file, so nothing goes to the Trash: it is deleted from this {{party}} and cannot be restored. Compliance for this {{party}} is checked again now.",
            { party },
          ),
      confirmLabel: toTrash ? tr("Move to Trash") : tr("Delete"),
      destructive: true,
    });
    if (!agreed) return;
    await act(
      () => api.documents.remove(kind, partyId, doc.document_id),
      toTrash ? tr("Moved to the Trash.") : tr("Document deleted."),
    );
  }

  async function saveEdit(e: Editing, values: Record<string, unknown>) {
    const form = editForm(e);
    const patch = editPatch(values, form.initial, form.clearable);
    if (Object.keys(patch).length === 0) return;
    const id = childId(e);
    const result = await CHILD_API[e.kind].update(kind, partyId, id, patch);
    await changed(savedOr(childCopy(e.kind).updated)(result));
  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="rounded-xl border bg-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-lg font-semibold text-foreground">
                {p.legal_name || p.name}
              </h2>
              {papersMissing ? (
                // P-08: the pill only, with the list on hover; the list
                // itself is in the Overview's Compliance card.
                <span title={missingPapers.map((f) => serverWords(f.message)).join(", ")}>
                  <Pill tone="warn">{tr("Documents Missing")}</Pill>
                </span>
              ) : (
                p.compliance_state &&
                !(p.compliance_state === "WARN" && uncheckedPapers.length > 0) && (
                  <Pill tone={STATE_TONE[p.compliance_state] || "mute"}>
                    {enumLabel(p.compliance_state, "compliance")}
                  </Pill>
                )
              )}
              {uncheckedPapers.length > 0 && (
                <button
                  type="button"
                  onClick={() => setTab("Documents")}
                  title={uncheckedPapers.map((f) => serverWords(f.message)).join(", ")}
                >
                  <Pill tone="warn">{tr("Papers Not Checked Yet")}</Pill>
                </button>
              )}
              {p.registration_status && (
                <Pill tone={REG_TONE[p.registration_status] || "mute"}>
                  {enumLabel(p.registration_status)}
                </Pill>
              )}
              {p.verification_status === "VERIFIED" && (
                <Pill tone="ok">{tr("Verified")}</Pill>
              )}
              {!isClient && p.avl_status && (
                <Pill tone={AVL_TONE[p.avl_status] || "mute"}>
                  {tv("AVL {{status}}", { status: enumLabel(p.avl_status) })}
                </Pill>
              )}
            </div>
            <p className="mt-1 micro">
              {[
                p.ref,
                (isClient ? clientCategoryName : supplierCategoryName)(p.category_name),
                p.niu
                  ? `NIU ${p.niu}`
                  : (p as { no_niu?: boolean }).no_niu && tr("No NIU"),
              ]
                .filter(Boolean)
                .join(" · ") || "—"}
            </p>
            {/* Aliases preserved from merges / former names (§5.2). */}
            {(d.aliases || []).length > 0 && (
              <p className="mt-1 micro">
                {tv("Also known as: {{aliases}}", { aliases: (d.aliases || []).map((a) => a.alias).join(", ") })}
              </p>
            )}
          </div>
          {hasHeaderActions && (
            <div className="flex flex-wrap items-center gap-2">
              {canMail && (
                <MailIconButton
                  to={(p as { email?: string | null }).email || undefined}
                  className="grid h-8 w-8 place-items-center rounded-md border border-border text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                />
              )}
              {mayEdit && (
                <Button size="sm" variant="ghost" onClick={onEdit}>
                  {tr("Edit")}
                </Button>
              )}
              {/* D3 (14/12/2026): only Mail and Edit stay in view; the rest is
                behind the ⋮, destructive last and confirmed. */}
              {hasMenu && (
                <MoreMenu
                  label={
                    isClient ? tr("Client Actions") : tr("Supplier Actions")
                  }
                  disabled={busy}
                >
                  {mayVerify && (
                    <DropdownItem
                      onSelect={() =>
                        void act(
                          () => api.verifyParty(kind, partyId),
                          pendingOr(tr("Verified")),
                        )
                      }
                    >
                      {tr("Verify")}
                    </DropdownItem>
                  )}
                  {mayActivate && (
                    <DropdownItem onSelect={() => void activate()}>
                      {tr("Activate")}
                    </DropdownItem>
                  )}
                  {mayBridge &&
                    (linkedId ? (
                      // The counterpart is the OTHER register: offered only to
                      // someone who can open it.
                      <DropdownItem
                        onSelect={() =>
                          openParty(isClient ? "supplier" : "client", linkedId)
                        }
                      >
                        {isClient ? tr("View Supplier") : tr("View Client")}
                      </DropdownItem>
                    ) : (
                      // Converting creates a draft in the OTHER register, so it
                      // asks that register's `create`.
                      <DropdownItem onSelect={() => setConverting(true)}>
                        {isClient
                          ? tr("Convert to Supplier")
                          : tr("Convert to Client")}
                      </DropdownItem>
                    ))}
                  {mayUnblock && (
                    <DropdownItem
                      onSelect={() =>
                        void act(
                          () => api.unblockParty(kind, partyId),
                          pendingOr(tr("Unblocked")),
                        )
                      }
                    >
                      {tr("Unblock")}
                    </DropdownItem>
                  )}
                  {showDangerous && <DropdownSeparator />}
                  {mayDeactivate && (
                    <DropdownItem
                      destructive
                      onSelect={() => void deactivate()}
                    >
                      {tr("Deactivate")}
                    </DropdownItem>
                  )}
                  {discard.offer === "deactivate" &&
                    mayEdit &&
                    !mayDeactivate && (
                      <DropdownItem
                        destructive
                        onSelect={() => void deactivate(discard.history)}
                      >
                        {tr("Deactivate Instead")}
                      </DropdownItem>
                    )}
                  {mayBlock && (
                    <DropdownItem
                      destructive
                      onSelect={() => setBlocking(true)}
                    >
                      {tr("Block")}
                    </DropdownItem>
                  )}
                  {discard.offer === "discard" && (
                    <DropdownItem
                      destructive
                      onSelect={() => void discard.run()}
                    >
                      {tr("Discard Draft")}
                    </DropdownItem>
                  )}
                </MoreMenu>
              )}
              {discard.dialog}
            </div>
          )}
        </div>
        {blocked && p.hard_block_reason && (
          <div className="mt-3 rounded-lg border border-bad/40 bg-bad-fill/10 px-3 py-2 text-sm text-foreground">
            {trx("{{label}}: {{value}}", { label: <span className="font-medium">{tr("Blocked")}</span>, value: p.hard_block_reason })}
          </div>
        )}
        {error && (
          <div className="mt-3">
            <ErrorState message={error} />
          </div>
        )}
        {notYet && (
          <ActivationRefusal kind={kind} items={notYet} onDocuments={() => setTab("Documents")} />
        )}
      </div>

      {/* Possible duplicates (§5.1) + pending sensitive changes (§8) */}
      <DuplicatesPanel
        candidates={d.duplicate_candidates || []}
        kind={kind}
        onOpen={(id) => openParty(kind, id)}
        onMerge={(c) => setMerging(c)}
        canMerge={mayEdit}
      />
      <PendingChangesCard
        items={d.pending_changes}
        approveGrant={mayApprove}
        onDecide={(crid, action, body) =>
          action === "approve"
            ? api.approveChange(kind, partyId, crid, body)
            : api.rejectChange(kind, partyId, crid, body)
        }
        onDone={(message) => {
          toast.success(message);
          reload();
        }}
      />

      {/* KPI strip — every tile except "Credit available" is a drill-in. The
          list of rows opens over the dossier and each row deep-links into the
          module that owns it. */}
      {isClient ? (
        <KpiRow stack>
          <KpiTile
            label={tr("Outstanding")}
            value={money(d.kpis.outstanding)}
            onClick={() => setKpiOpen("outstanding")}
          />
          <KpiTile
            label={tr("Overdue")}
            value={money(d.kpis.overdue)}
            hint={
              d.kpis.oldest_due_date
                ? tv("oldest {{date}}", {
                    date: dateFmt(d.kpis.oldest_due_date),
                  })
                : undefined
            }
            onClick={() => setKpiOpen("overdue")}
          />
          {/* No drill-in — the number is a limit minus a balance, not a list. */}
          <KpiTile
            label={tr("Credit Available")}
            value={
              d.kpis.credit_available != null
                ? money(d.kpis.credit_available)
                : "—"
            }
          />
          <KpiTile
            label={tr("YTD Revenue")}
            value={money(d.kpis.ytd_revenue)}
            onClick={() => setKpiOpen("ytd_revenue")}
          />
          {canOperations && (
            <KpiTile
              label={tr("Files in Progress")}
              value={num(d.kpis.dossiers_in_progress)}
              onClick={() => setKpiOpen("dossiers")}
            />
          )}
        </KpiRow>
      ) : (
        <KpiRow stack>
          <KpiTile
            label={tr("Payables")}
            value={money(d.kpis.payables)}
            onClick={() => setKpiOpen("payables")}
          />
          <KpiTile
            label={tr("Overdue")}
            value={money(d.kpis.overdue_payables)}
            hint={
              d.kpis.oldest_due_date
                ? tv("oldest {{date}}", {
                    date: dateFmt(d.kpis.oldest_due_date),
                  })
                : undefined
            }
            onClick={() => setKpiOpen("overdue")}
          />
          <KpiTile
            label={tr("YTD Spend")}
            value={money(d.kpis.ytd_spend)}
            onClick={() => setKpiOpen("ytd_spend")}
          />
          <KpiTile
            label={tr("Open POs")}
            value={num(d.kpis.open_purchase_orders)}
            onClick={() => setKpiOpen("open_pos")}
          />
        </KpiRow>
      )}
      <KpiDetails
        kind={kind}
        data={d}
        open={kpiOpen}
        onClose={() => setKpiOpen(null)}
      />

      {/* Tabs.
          Nine sections (eight on a supplier, which has no Operations) — so on a
          phone this was a three-row wall above the content, and the wall was
          the first thing on the dossier's second screen. `SectionTabs` is the
          shared scroll strip: one row, the active section centred, with a fade
          on whichever side still has tabs. `sticky` matters more here than
          anywhere: a document list runs several screens deep, and without the
          pinned strip the only way to another section is back to the top. */}
      <SectionTabs
        label={isClient ? tr("Client sections") : tr("Supplier sections")}
        value={tab}
        onChange={setTab}
        sticky
        className="mb-3"
        tabs={tabList.map((t) => {
          // `Operations` is a client-only field on the 360 response (only clients
          // have dossiers). Reading `d.dossiers.length` unconditionally throws on
          // the supplier branch — the intersection type hides it — so the
          // "Operations" count is added only when we are on a client. The `?? 0`
          // on the other reads keeps a future server that omits, say, `banks`
          // from surfacing as a screen-level ErrorBoundary crash instead of an
          // empty tab count.
          const counts: Partial<Record<Tab, number>> = {
            Documents: d.documents?.length ?? 0,
            Contacts: d.contacts?.length ?? 0,
            Addresses: d.addresses?.length ?? 0,
            Banks: d.banks?.length ?? 0,
            Registrations: d.registrations?.length ?? 0,
            Owners: d.beneficial_owners?.length ?? 0,
            ...(isClient ? { Operations: d.dossiers?.length ?? 0 } : {}),
          };
          return { value: t, label: trc(TAB_LABEL[t] ?? t, "party"), count: counts[t] };
        })}
      />

      {tab === "Overview" && (
        <div className="grid gap-4 lg:grid-cols-2">
          {/* Who looks after this client — the first person their portal
              messages reach (client portal PR 3). */}
          {isClient ? (
            <AccountManagerCard clientId={partyId} className="lg:col-span-2" />
          ) : null}
          <div className="rounded-xl border bg-card p-4">
            <h3 className="mb-3 text-sm font-semibold text-foreground">
              {tr("Compliance")}
            </h3>
            {(() => {
              // Onboarding gaps (missing required docs, pending scans) are the
              // checklist to activate a party, not a compliance failure — show
              // them apart from real issues so a fresh draft does not read red
              // (§3.3). The engine sets `onboarding` on each flag.
              const onboarding = comp.flags.filter((f) => f.onboarding);
              const issues = comp.flags.filter((f) => !f.onboarding);
              if (comp.flags.length === 0)
                return <p className="micro">{tr("No open flags.")}</p>;
              return (
                <div className="space-y-3">
                  {onboarding.length > 0 && (
                    <div>
                      <p className="mb-1.5 flex items-center gap-2 micro font-medium text-foreground">
                        <Pill tone="blue">{tr("Required to Activate")}</Pill>
                      </p>
                      <ul className="space-y-1.5">
                        {onboarding.map((f) => (
                          <li
                            key={f.flag_id}
                            className="flex items-center gap-2 text-sm"
                          >
                            <PutRight
                              item={{
                                message: f.message || tr("A compliance check needs attention"),
                                paper: /^party\.(doc|scan)_/.test(f.rule_key),
                              }}
                              onDocuments={() => setTab("Documents")}
                            />
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {issues.length > 0 && (
                    <div>
                      {onboarding.length > 0 && (
                        <p className="mb-1.5 micro font-medium text-foreground">
                          {tr("Compliance Issues")}
                        </p>
                      )}
                      <ul className="space-y-1.5">
                        {issues.map((f) => (
                          <li
                            key={f.flag_id}
                            className="flex items-center gap-2 text-sm"
                          >
                            <Pill tone={SEVERITY_TONE[f.severity] || "mute"}>
                              {trc(SEVERITY_LABEL[f.severity] || "Note", "compliance")}
                            </Pill>
                            <span className="text-muted-foreground">
                              {serverWords(f.message) ||
                                tr("A compliance check needs attention")}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              );
            })()}
            {/* P-07: the ledger check is said only when it fails, in words. */}
            {d.gl_parity.flagged && (
              <p className="mt-3 text-sm text-bad">
                {tv("The ledger and the documents differ by {{amount}}.", {
                  amount: money(d.gl_parity.mismatch),
                })}
              </p>
            )}
          </div>
          <AgingCard
            title={isClient ? tr("Aging") : tr("Aging (Payables)")}
            aging={d.kpis.aging}
            onOpen={(bucket, label) => setAging({ bucket, label })}
          />
          {!isClient && d.scorecard && <ScorecardCard s={d.scorecard} />}
          {!isClient && (
            <SupplierTermsCard
              party={d.party as api.Supplier & api.PartyExtras}
            />
          )}
          {!isClient && (
            <div className="rounded-xl border bg-card p-4">
              <h3 className="mb-3 text-sm font-semibold text-foreground">
                {tr("Payables")}
              </h3>
              <SvgBars
                ariaLabel={tr("Supplier payables")}
                fmt={money}
                data={[
                  { label: tr("Payables"), value: d.kpis.payables },
                  { label: tr("Overdue"), value: d.kpis.overdue_payables },
                  { label: tr("YTD Spend"), value: d.kpis.ytd_spend },
                ]}
              />
            </div>
          )}
          <RecordDetails kind={isClient ? "client" : "supplier"} id={partyId} readWith={d} />
        </div>
      )}

      {tab === "Documents" && (
        <Section
          title={tr("KYC / Compliance Documents")}
          about={tr(
            "A PDF or clear photo. Add the details now and attach the file later from the row. Verify once you have checked it against the original.",
          )}
          onAdd={canWrite("create") ? () => setAdding("document") : undefined}
          extra={
            // An email, from the window Compliance Flags opens (31/12/2026). Its
            // endpoint asks for either grant: the client portal's (MOD-29), as
            // this button always did, or Compliance Flags' own (MOD-65).
            isClient && (canWrite("edit", "MOD-29") || canWrite("edit", "MOD-65")) ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setRequesting(true)}
              >
                {tr("Request from Client")}
              </Button>
            ) : null
          }
        >
          {/* What the client sent through the portal and nobody has accepted
              yet — accepted files are simply documents below (14260, D1). */}
          {isClient && canClientPortal ? (
            <ClientSentFiles clientId={partyId} onChanged={reload} />
          ) : null}
          {isClient ? (
            <ClientEmailPapers
              clientId={partyId}
              typeOptions={docTypeOptions}
              onMatch={(paper, done) => setMatching({ paper, done })}
            />
          ) : null}
          {/* One set of records, two shells (see `responsive-list.tsx`). The
              phone branch is not a squeezed table: it is six columns of data
              re-laid out as four lines, which is the only shape in which a
              reader can compare two documents on a 390px screen. */}
          <ResponsiveList
            items={d.documents}
            renderItem={(doc: api.PartyDocument) => (
              <PartyDocumentCard
                doc={doc}
                kind={kind}
                busy={busy}
                canAttach={mayAttach}
                canVerify={mayApprove}
                canRemove={mayDiscard}
                onRemove={() => void removeDocument(doc)}
                onAttached={(vaultId) => linkScan(doc, vaultId)}
                onError={setError}
                onVerify={() =>
                  void act(
                    () => api.verifyDocument(kind, partyId, doc.document_id),
                    "Document verified",
                  )
                }
              />
            )}
          >
            <MiniTable
              empty={d.documents.length === 0}
              head={
                <>
                  <Th>{tr("Type")}</Th>
                  <Th>{tr("Number")}</Th>
                  <Th>{tr("Expires")}</Th>
                  <Th>{tr("Scan")}</Th>
                  <Th>{tr("Verification")}</Th>
                  {showFileColumn && <Th r>{trc("File", "upload")}</Th>}
                </>
              }
            >
              {d.documents.map((doc: api.PartyDocument) => (
                <tr key={doc.document_id}>
                  <Td>{documentTypeName(doc.document_type_name) || "—"}</Td>
                  <Td>
                    {doc.document_number ||
                      (doc.physical_ref ? `📄 ${doc.physical_ref}` : "—")}
                  </Td>
                  <Td>{dateFmt(doc.expires_on)}</Td>
                  <Td>
                    <Pill
                      tone={SCAN_TONE[doc.scan_status || "PENDING"] || "mute"}
                    >
                      {enumLabel(doc.scan_status)}
                    </Pill>
                  </Td>
                  <Td>
                    <Pill tone={verificationTone(doc.verification_status)}>
                      {enumLabel(doc.verification_status)}
                    </Pill>
                  </Td>
                  {showFileColumn && (
                    <Td r>
                      {(mayAttach || mayDiscard || !!doc.vault_id) && (
                        <div className="flex flex-wrap justify-end gap-2">
                          {mayAttach ? (
                            <ScanAttachment
                              vaultId={doc.vault_id}
                              docType={
                                isClient
                                  ? "CLIENT_DOCUMENT"
                                  : "SUPPLIER_DOCUMENT"
                              }
                              entityRef={`${kind}_document:${doc.document_id}`}
                              onAttached={(vaultId) => linkScan(doc, vaultId)}
                              onError={setError}
                            />
                          ) : (
                            <ScanViewOnly
                              vaultId={doc.vault_id}
                              onError={setError}
                            />
                          )}
                          {mayApprove &&
                            doc.vault_id &&
                            doc.verification_status !== "VERIFIED" && (
                              <Button
                                size="sm"
                                variant="ghost"
                                loading={busy}
                                onClick={() =>
                                  void act(
                                    () =>
                                      api.verifyDocument(
                                        kind,
                                        partyId,
                                        doc.document_id,
                                      ),
                                    "Document verified",
                                  )
                                }
                              >
                                {tr("Verify")}
                              </Button>
                            )}
                          {mayDiscard && (
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={busy}
                              onClick={() => void removeDocument(doc)}
                            >
                              {tr("Remove")}
                            </Button>
                          )}
                        </div>
                      )}
                    </Td>
                  )}
                </tr>
              ))}
            </MiniTable>
          </ResponsiveList>
        </Section>
      )}

      {tab === "Contacts" && (
        <Section
          title={tr("Contacts")}
          onAdd={canWrite("create") ? () => setAdding("contact") : undefined}
          onCopy={
            linkedId && mayEdit && isCopy
              ? () => copySection("contacts")
              : undefined
          }
        >
          {d.contacts.length === 0 ? (
            <Empty />
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {d.contacts.map((c: api.Contact) => (
                <div
                  key={c.contact_id}
                  className="rounded-lg border bg-card p-3"
                >
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-foreground">
                      {c.name}
                    </span>
                    {c.is_primary && <Pill tone="blue">{tr("Primary")}</Pill>}
                    {(c.role_tags || []).map((t) => (
                      <Pill key={t} tone="mute">
                        {enumLabel(t)}
                      </Pill>
                    ))}
                    <RowMenu
                      label={childCopy("contact").menu}
                      className="ml-auto"
                      canEdit={canWrite("edit")}
                      canDelete={canWrite("delete")}
                      isPrimary={!!c.is_primary}
                      disabled={busy}
                      onEdit={() => setEditing({ kind: "contact", row: c })}
                      onPrimary={() => setPrimary("contact", c.contact_id)}
                      onRemove={() =>
                        void removeChild(
                          "contact",
                          c.contact_id,
                          c.name || tr("This contact"),
                          !!c.is_primary,
                        )
                      }
                    />
                  </div>
                  <p className="mt-1 micro">
                    {[c.title, c.email, c.phone, c.timezone, c.language && languageName(c.language as SiteLang)]
                      .filter(Boolean)
                      .join(" · ") || "—"}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {/* Client "Message" opens the client's conversation in the
                        Client Inbox (MOD-64C), for someone who answers clients;
                        mailto is the fallback. Chat (/comms) never read ?client=. */}
                    {isClient && canOpen("/comms/clients") && (
                      <button
                        className="text-sm text-primary-ink underline"
                        onClick={() =>
                          navigate(
                            `/comms/clients?client=${encodeURIComponent(partyId)}`,
                          )
                        }
                      >
                        {tr("Message")}
                      </button>
                    )}
                    {c.email && (
                      <a
                        className="text-sm text-primary-ink underline"
                        href={`mailto:${c.email}`}
                      >
                        {tr("Email")}
                      </a>
                    )}
                    {c.phone && (
                      <a
                        className="text-sm text-primary-ink underline"
                        href={`tel:${c.phone}`}
                      >
                        {trc("Call", "verb")}
                      </a>
                    )}
                    {c.phone && (
                      <a
                        className="text-sm text-primary-ink underline"
                        href={`https://wa.me/${c.phone.replace(/[^0-9]/g, "")}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {tr("WhatsApp")}
                      </a>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Section>
      )}

      {tab === "Signatories" && (
        <SignatoriesTab
          party="client"
          id={partyId}
          contacts={d.contacts ?? []}
          canEdit={canWrite("edit") || canLeads("edit")}
        />
      )}

      {tab === "Addresses" && (
        <Section
          title={tr("Addresses")}
          onAdd={canWrite("create") ? () => setAdding("address") : undefined}
          onCopy={
            linkedId && mayEdit && isCopy
              ? () => copySection("addresses")
              : undefined
          }
        >
          {d.addresses.length === 0 ? (
            <Empty />
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {d.addresses.map((a: api.Address) => (
                <div
                  key={a.address_id}
                  className="rounded-lg border bg-card p-3"
                >
                  <div className="flex items-center gap-2">
                    {a.type && <Pill tone="mute">{enumLabel(a.type)}</Pill>}
                    {a.is_primary && <Pill tone="blue">{tr("Primary")}</Pill>}
                    <RowMenu
                      label={childCopy("address").menu}
                      className="ml-auto"
                      canEdit={canWrite("edit")}
                      canDelete={canWrite("delete")}
                      isPrimary={!!a.is_primary}
                      disabled={busy}
                      onEdit={() => setEditing({ kind: "address", row: a })}
                      onPrimary={() => setPrimary("address", a.address_id)}
                      onRemove={() =>
                        void removeChild(
                          "address",
                          a.address_id,
                          [a.line1, a.city].filter(Boolean).join(", ") ||
                            tr("This address"),
                          !!a.is_primary,
                        )
                      }
                    />
                  </div>
                  <p className="mt-1 text-sm text-foreground">
                    {[
                      a.line1,
                      a.line2,
                      a.city,
                      a.region,
                      a.postal_code,
                      a.country_code,
                    ]
                      .filter(Boolean)
                      .join(", ") || "—"}
                  </p>
                </div>
              ))}
            </div>
          )}
        </Section>
      )}

      {tab === "Banks" && (
        <Section
          title={tr("Bank Accounts")}
          onAdd={canWrite("create") ? () => setAdding("bank") : undefined}
          onCopy={
            linkedId && mayEdit && isCopy
              ? () => copySection("banks")
              : undefined
          }
        >
          <MiniTable
            empty={d.banks.length === 0}
            head={
              <>
                <Th>{tr("Beneficiary")}</Th>
                <Th>{tr("Bank")}</Th>
                <Th>{tr("Account")}</Th>
                <Th>{tr("Verified")}</Th>
                {(canWrite("edit") || canWrite("delete")) && (
                  <Th r>
                    <span className="sr-only">{tr("Actions")}</span>
                  </Th>
                )}
              </>
            }
          >
            {d.banks.map((b: api.BankAccount) => (
              <tr key={b.bank_account_id}>
                <Td>{b.beneficiary_name || "—"}</Td>
                <Td>
                  {b.bank_name || "—"}
                  {b.is_primary && (
                    <Pill tone="blue" className="ml-2">
                      {tr("Primary")}
                    </Pill>
                  )}
                </Td>
                <Td>
                  {b.account_number || b.iban || b.momo_number || "—"}
                  {/* P-02: a row is masked exactly when this reader may not
                      reveal it (confidential.js), so no Reveal is offered. */}
                </Td>
                <Td>
                  {b.is_verified ? (
                    <Pill tone="ok">{tr("Verified")}</Pill>
                  ) : (
                    <Pill tone="warn">{tr("Unverified")}</Pill>
                  )}
                </Td>
                {(canWrite("edit") || canWrite("delete")) && (
                  <Td r>
                    <RowMenu
                      label={childCopy("bank").menu}
                      className="ml-auto"
                      canEdit={canWrite("edit")}
                      canDelete={canWrite("delete")}
                      isPrimary={!!b.is_primary}
                      disabled={busy}
                      onEdit={() => setEditing({ kind: "bank", row: b })}
                      onPrimary={() => setPrimary("bank", b.bank_account_id)}
                      onRemove={() =>
                        void removeChild(
                          "bank",
                          b.bank_account_id,
                          [
                            b.bank_name,
                            b.account_number || b.iban || b.momo_number,
                          ]
                            .filter(Boolean)
                            .join(" ") || tr("This bank account"),
                          !!b.is_primary,
                        )
                      }
                    />
                  </Td>
                )}
              </tr>
            ))}
          </MiniTable>
        </Section>
      )}

      {tab === "Registrations" && (
        <Section
          title={tr("Registrations / Tax IDs")}
          onAdd={
            canWrite("create") ? () => setAdding("registration") : undefined
          }
        >
          <MiniTable
            empty={d.registrations.length === 0}
            head={
              <>
                <Th>{tr("Kind")}</Th>
                <Th>{tr("Number")}</Th>
                <Th>{tr("Country")}</Th>
                <Th>{tr("Expires")}</Th>
                {(canWrite("edit") || canWrite("delete")) && <Th r>{""}</Th>}
              </>
            }
          >
            {d.registrations.map((r: api.Registration) => (
              <tr key={r.registration_id}>
                <Td>{r.kind}</Td>
                <Td>{r.number || "—"}</Td>
                <Td>{r.country_code ? countryName(r.country_code) : "—"}</Td>
                <Td>{dateFmt(r.expires_on)}</Td>
                {(canWrite("edit") || canWrite("delete")) && (
                  <Td r>
                    <RowMenu
                      label={childCopy("registration").menu}
                      className="ml-auto"
                      canEdit={canWrite("edit")}
                      canDelete={canWrite("delete")}
                      isPrimary
                      disabled={busy}
                      onEdit={() =>
                        setEditing({ kind: "registration", row: r })
                      }
                      onPrimary={() => {}}
                      onRemove={() =>
                        void removeChild(
                          "registration",
                          r.registration_id,
                          [r.kind, r.number].filter(Boolean).join(" ") ||
                            tr("This registration"),
                          false,
                        )
                      }
                    />
                  </Td>
                )}
              </tr>
            ))}
          </MiniTable>
        </Section>
      )}

      {tab === "Owners" && (
        <Section
          title={tr("Beneficial Owners")}
          onAdd={canWrite("create") ? () => setAdding("owner") : undefined}
        >
          <MiniTable
            empty={d.beneficial_owners.length === 0}
            head={
              <>
                <Th>{tr("Name")}</Th>
                <Th>{tr("Nationality")}</Th>
                <Th r>{tr("Ownership")}</Th>
                <Th>{tr("PEP")}</Th>
                {(canWrite("edit") || canWrite("delete")) && <Th r>{""}</Th>}
              </>
            }
          >
            {d.beneficial_owners.map((o: api.BeneficialOwner) => (
              <tr key={o.owner_id}>
                <Td>{o.full_name}</Td>
                <Td>{o.nationality ? countryName(o.nationality) : "—"}</Td>
                <Td r>
                  {percentFmt(o.ownership_percent)}
                </Td>
                <Td>
                  {o.is_pep ? <Pill tone="orange">{tr("PEP")}</Pill> : "—"}
                </Td>
                {(canWrite("edit") || canWrite("delete")) && (
                  <Td r>
                    <RowMenu
                      label={childCopy("owner").menu}
                      className="ml-auto"
                      canEdit={canWrite("edit")}
                      canDelete={canWrite("delete")}
                      isPrimary
                      disabled={busy}
                      onEdit={() => setEditing({ kind: "owner", row: o })}
                      onPrimary={() => {}}
                      onRemove={() =>
                        void removeChild(
                          "owner",
                          o.owner_id,
                          o.full_name || tr("This owner"),
                          false,
                        )
                      }
                    />
                  </Td>
                )}
              </tr>
            ))}
          </MiniTable>
        </Section>
      )}

      {tab === "Portal" && isClient && (
        <ClientPortalTab
          clientId={partyId}
          dossiers={(d.dossiers ?? []).map((ds) => ({
            dossier_id: ds.dossier_id,
            ref: ds.ref || ds.dossier_id.slice(0, 8),
          }))}
          // The client's own contacts, offered as one-tap invitations.
          contacts={(d.contacts ?? [])
            .filter((c) => !!c.email)
            .map((c) => ({
              name: c.name,
              email: String(c.email),
              phone: c.phone || null,
            }))}
        />
      )}

      {tab === "Quote requests" && isClient && (
        <ClientQuoteRequestsTab
          clientId={partyId}
          clientName={p.name || p.legal_name || ""}
          contacts={d.contacts ?? []}
          canCreate={canQuoteRequests && canWrite("create", "MOD-20")}
        />
      )}

      {/* The client's portal conversations — General and one per shipment —
          answered from here as from the Client inbox (client portal PR 3), and
          looking the same: Chat's bubbles and message box, the conversations
          as tabs. The account manager card that stood above the messages is
          behind the panel's info button, as it is in the inbox (17 Nov 2026);
          the Overview tab still shows it in the open. */}
      {tab === "Messages" && isClient && <ClientChatPanel clientId={partyId} />}

      {tab === "Operations" && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-foreground">
              {tr("Operations Files")}
            </h3>
            <span className="micro">
              {tr("Operations files for this client: status, milestone progress and billed value.")}
            </span>
          </div>
          <MiniTable
            empty={d.dossiers.length === 0}
            head={
              <>
                <Th>{tr("Reference")}</Th>
                <Th>{tr("Service / Title")}</Th>
                <Th>{tr("Status")}</Th>
                <Th>{tr("Milestone")}</Th>
                <Th r>{trc("Value", "billed")}</Th>
                <Th>{tr("Created")}</Th>
              </>
            }
          >
            {d.dossiers.map((ds) => {
              const total = ds.milestone_total ?? 0;
              const done = ds.milestone_done ?? 0;
              const pct = total > 0 ? Math.round((done / total) * 100) : 0;
              return (
                <tr key={ds.dossier_id}>
                  <Td>
                    <button
                      type="button"
                      className="text-primary-ink underline underline-offset-2 hover:opacity-80"
                      onClick={() =>
                        navigate(dossierHref(ds.ref, ds.dossier_id))
                      }
                    >
                      {ds.ref || ds.dossier_id.slice(0, 8)}
                    </button>
                  </Td>
                  <Td>{ds.title || localName(ds.service_name, ds.service_name_fr) || "—"}</Td>
                  <Td>
                    {ds.status ? (
                      <Pill tone={DOSSIER_TONE[ds.status] || "mute"}>
                        {enumLabel(ds.status)}
                      </Pill>
                    ) : (
                      "—"
                    )}
                  </Td>
                  <Td>
                    {total > 0 ? (
                      <div className="min-w-[8rem] space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="micro">
                            {stageLabel(
                              ds.current_milestone,
                              ds.current_milestone_en,
                            ) || "—"}
                          </span>
                          <span className="micro">
                            {done}/{total}
                          </span>
                        </div>
                        <div className="h-1.5 overflow-hidden rounded bg-muted">
                          <div
                            className="h-full bg-primary"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    ) : (
                      <span className="micro">{tr("No milestones")}</span>
                    )}
                  </Td>
                  <Td r>{ds.value != null ? money(Number(ds.value)) : "—"}</Td>
                  <Td>{dateFmt(ds.created_at)}</Td>
                </tr>
              );
            })}
          </MiniTable>
          <RecentCapNote count={d.dossiers.length} module="Operations" />
        </div>
      )}

      {tab === "Financial" &&
        (isClient ? (
          <div className="space-y-4">
            <MiniTable
              empty={d.invoices.length === 0}
              head={
                <>
                  <Th>{tr("Invoice")}</Th>
                  <Th>{tr("Type")}</Th>
                  <Th>{tr("Status")}</Th>
                  <Th>{tr("Due")}</Th>
                  <Th r>{tr("Total")}</Th>
                </>
              }
            >
              {d.invoices.map((i: Client360Invoice) => (
                <tr key={i.invoice_id}>
                  <Td>
                    <DeepLink route={MODULE_ROUTE.invoice} id={i.invoice_id}>
                      {i.doc_number || i.invoice_id.slice(0, 8)}
                    </DeepLink>
                  </Td>
                  <Td>{enumLabel(i.type, "invoice")}</Td>
                  <Td>{i.status ? invoiceStatus(i.status) : "—"}</Td>
                  <Td>{dateFmt(i.payment_due_on)}</Td>
                  <Td r>{money(i.total_ttc)}</Td>
                </tr>
              ))}
            </MiniTable>
            <RecentCapNote count={d.invoices.length} module="Finance" />
          </div>
        ) : (
          <div className="space-y-4">
            <MiniTable
              empty={d.supplier_invoices.length === 0}
              head={
                <>
                  <Th>{trc("Bill", "supplier")}</Th>
                  <Th>{tr("Status")}</Th>
                  <Th>{tr("Due")}</Th>
                  <Th r>{tr("WHT")}</Th>
                  <Th r>{tr("Total")}</Th>
                </>
              }
            >
              {d.supplier_invoices.map((i: SupplierBill) => (
                <tr key={i.supplier_invoice_id}>
                  <Td>
                    <DeepLink
                      route={MODULE_ROUTE.supplier_invoice}
                      id={i.supplier_invoice_id}
                    >
                      {i.doc_number || i.supplier_invoice_id.slice(0, 8)}
                    </DeepLink>
                  </Td>
                  <Td>{i.status ? invoiceStatus(i.status) : "—"}</Td>
                  <Td>{dateFmt(i.due_on)}</Td>
                  <Td r>{money(i.wht_total, i.currency)}</Td>
                  <Td r>{money(i.amount_ttc, i.currency)}</Td>
                </tr>
              ))}
            </MiniTable>
            <RecentCapNote
              count={d.supplier_invoices.length}
              module="Procurement"
            />
          </div>
        ))}

      {confirmDialog}
      {editing && (
        <AddModal
          title={editForm(editing).title}
          about={editForm(editing).about}
          fields={editForm(editing).fields}
          initial={editForm(editing).initial}
          submitLabel={tr("Save")}
          onClose={() => setEditing(null)}
          onSubmit={(v) => saveEdit(editing, v)}
        />
      )}

      {/* Add modals */}
      {adding === "contact" && (
        <AddModal
          title={tr("Add Contact")}
          onClose={() => setAdding(null)}
          fields={CONTACT_FIELDS}
          onSubmit={async (v) => {
            await api.contacts.create(kind, partyId, v as Partial<api.Contact>);
            await changed(tr("Contact added"));
          }}
        />
      )}
      {adding === "address" && (
        <AddModal
          title={tr("Add Address")}
          onClose={() => setAdding(null)}
          fields={ADDRESS_FIELDS}
          onSubmit={async (v) => {
            await api.addresses.create(
              kind,
              partyId,
              v as Partial<api.Address>,
            );
            await changed(tr("Address added"));
          }}
        />
      )}
      {adding === "bank" && (
        <AddModal
          title={tr("Add Bank Account")}
          onClose={() => setAdding(null)}
          fields={BANK_FIELDS}
          onSubmit={async (v) => {
            const result = await api.banks.create(
              kind,
              partyId,
              v as Partial<api.BankAccount>,
            );
            await changed(savedOr(tr("Bank account added"))(result));
          }}
        />
      )}
      {isClient && requesting ? (
        <RequestDocumentsDialog
          kind="client"
          partyId={partyId}
          onClose={() => setRequesting(false)}
          onSent={reload}
        />
      ) : null}
      {matching && (
        <AddDocumentModal
          kind={kind}
          partyId={partyId}
          isClient={isClient}
          typeOptions={docTypeOptions}
          canAttach={mayAttach}
          partyName={p.legal_name || p.name}
          received={matching.paper}
          initialTypeId={matching.paper.suggested_document_type_id || undefined}
          onClose={() => setMatching(null)}
          onAdded={() => {
            toast.success(tr("Document matched. Verify it once you have checked it."));
            matching.done();
            reload();
          }}
        />
      )}
      {adding === "document" && (
        <AddDocumentModal
          kind={kind}
          partyId={partyId}
          partyName={p.legal_name || p.name}
          isClient={isClient}
          typeOptions={docTypeOptions}
          canAttach={mayAttach}
          onClose={() => setAdding(null)}
          onAdded={(fileAttached) => {
            toast.success(
              fileAttached
                ? tr("Document added: scan attached.")
                : tr("Document added."),
            );
            reload();
          }}
        />
      )}
      {adding === "registration" && (
        <AddModal
          title={trc("Add Registration", "party")}
          onClose={() => setAdding(null)}
          fields={REGISTRATION_FIELDS}
          onSubmit={async (v) => {
            const result = await api.registrations.create(
              kind,
              partyId,
              v as Partial<api.Registration>,
            );
            await changed(isPending(result) ? tr("Sent for approval") : tr("Registration added"));
          }}
        />
      )}
      {adding === "owner" && (
        <AddModal
          title={tr("Add Beneficial Owner")}
          onClose={() => setAdding(null)}
          fields={OWNER_FIELDS}
          onSubmit={async (v) => {
            await api.beneficialOwners.create(
              kind,
              partyId,
              v as Partial<api.BeneficialOwner>,
            );
            await changed(tr("Owner added"));
          }}
        />
      )}

      {blocking && (
        <BlockModal
          onClose={() => setBlocking(false)}
          onSubmit={async (reason) => {
            await act(
              () => api.blockParty(kind, partyId, reason),
              pendingOr(tr("Blocked")),
            );
          }}
        />
      )}
      {mayEdit && merging && (
        <MergeModal
          kind={kind}
          survivorId={partyId}
          survivorRef={p.ref || ""}
          loser={merging}
          onClose={() => setMerging(null)}
          onDone={(msg) => {
            toast.success(msg);
            reload();
          }}
        />
      )}
      {mayConvert && converting && (
        <ConvertModal
          kind={kind}
          partyId={partyId}
          partyName={p.legal_name || p.name}
          onClose={() => setConverting(false)}
          onDone={(msg) => {
            toast.success(msg);
            reload();
          }}
        />
      )}
      {aging && (
        <AgingDetailModal
          kind={kind}
          partyId={partyId}
          bucket={aging.bucket}
          label={aging.label}
          onClose={() => setAging(null)}
        />
      )}
    </div>
  );
}

type Client360Invoice = api.Client360["invoices"][number];
type SupplierBill = api.Supplier360["supplier_invoices"][number];

/**
 * One KYC document on a phone — the card `ResponsiveList` renders below `md`.
 *
 * Same six facts as the row above it, in the order a reader asks for them: what
 * it is, whether it has been scanned and verified, which number and expiry date
 * identify it, and what can be done to it. The two controls are the row's five
 * — View (or Attach scan) visible, Verify and the file actions behind `⋯`.
 */
function PartyDocumentCard({
  doc,
  kind,
  busy,
  canAttach,
  canVerify,
  canRemove,
  onRemove,
  onAttached,
  onError,
  onVerify,
}: {
  doc: api.PartyDocument;
  kind: "client" | "supplier";
  busy: boolean;
  /** `edit` on the party and `create` in the vault: attach or replace a file. */
  canAttach: boolean;
  /** `approve` on the party: mark the document verified. */
  canVerify: boolean;
  /** `delete` on the party: remove it to the Library Trash (DOC-14). */
  canRemove: boolean;
  onRemove: () => void;
  onAttached: (vaultId: string) => void | Promise<void>;
  onError: (message: string | null) => void;
  onVerify: () => void;
}) {
  return (
    <RecordCard
      title={documentTypeName(doc.document_type_name) || tr("Untitled")}
      subtitle={doc.document_number || doc.physical_ref || undefined}
      pills={
        <>
          <Pill tone={SCAN_TONE[doc.scan_status || "PENDING"] || "mute"}>
            {enumLabel(doc.scan_status)}
          </Pill>
          <Pill tone={verificationTone(doc.verification_status)}>
            {enumLabel(doc.verification_status)}
          </Pill>
        </>
      }
      meta={[[tr("Expires"), dateFmt(doc.expires_on)]]}
      actions={
        canAttach ? (
          <ScanCardActions
            vaultId={doc.vault_id}
            docType={
              kind === "client" ? "CLIENT_DOCUMENT" : "SUPPLIER_DOCUMENT"
            }
            entityRef={`${kind}_document:${doc.document_id}`}
            onAttached={onAttached}
            onError={onError}
            menuLabel={tr("Document actions")}
            menuItems={
              ((canVerify &&
                doc.vault_id &&
                doc.verification_status !== "VERIFIED") ||
                canRemove) && (
                <>
                  {canVerify &&
                    doc.vault_id &&
                    doc.verification_status !== "VERIFIED" && (
                      <DropdownItem onSelect={onVerify} disabled={busy}>
                        {tr("Verify")}
                      </DropdownItem>
                    )}
                  {canRemove && (
                    <DropdownItem onSelect={onRemove} disabled={busy}>
                      {tr("Remove")}
                    </DropdownItem>
                  )}
                </>
              )
            }
          />
        ) : doc.vault_id || canRemove ? (
          // May not attach or replace a file: View stays, and Verify and
          // Remove (different grants) are what the menu can hold.
          <>
            <ScanViewOnly vaultId={doc.vault_id} onError={onError} />
            {((canVerify &&
              doc.vault_id &&
              doc.verification_status !== "VERIFIED") ||
              canRemove) && (
              <MoreMenu label={tr("Document actions")} disabled={busy}>
                {canVerify &&
                  doc.vault_id &&
                  doc.verification_status !== "VERIFIED" && (
                    <DropdownItem onSelect={onVerify}>
                      {tr("Verify")}
                    </DropdownItem>
                  )}
                {canRemove && (
                  <DropdownItem onSelect={onRemove}>
                    {tr("Remove")}
                  </DropdownItem>
                )}
              </MoreMenu>
            )}
          </>
        ) : undefined
      }
    />
  );
}

/**
 * The View half of `<ScanAttachment>`, for a reader who may not attach or
 * replace a file. A scan stays readable; the controls that write to the vault
 * and then to the document are not drawn.
 */
function ScanViewOnly({
  vaultId,
  onError,
}: {
  vaultId?: string | null;
  onError: (message: string | null) => void;
}) {
  const [busy, setBusy] = React.useState(false);
  if (!vaultId) return null;
  async function open() {
    if (!vaultId) return;
    setBusy(true);
    try {
      await openVaultDoc(vaultId);
    } catch (e) {
      onError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Button
      size="sm"
      variant="outline"
      icon={<EyeIcon width={14} height={14} />}
      onClick={() => void open()}
      disabled={busy}
    >
      {busy ? tr("Opening…") : tr("View")}
    </Button>
  );
}

function Empty() {
  return (
    <div className="px-3 py-6 text-center micro">{tr("Nothing here yet.")}</div>
  );
}

function Section({
  title,
  about,
  onAdd,
  onCopy,
  extra,
  children,
}: {
  title: string;
  /** What this section is for, behind an ⓘ on the heading rather than as a
   *  paragraph above the rows. See FRONTEND_GUIDE 3.17. */
  about?: string;
  /** Absent when the reader may not create here: no "+ Add" is drawn. */
  onAdd?: () => void;
  onCopy?: () => void;
  /** Another action beside "+ Add": "Request from Client" on Documents. */
  extra?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        {/* Sibling of the <h3>, never a child: nested, the icon's aria-label
            joins the heading's accessible name. */}
        <div className="flex items-center gap-1.5">
          <h3 className="text-sm font-semibold text-foreground">{title}</h3>
          {about ? (
            <InfoHint label={tv("About {{section}}", { section: title })}>
              {about}
            </InfoHint>
          ) : null}
        </div>
        {(onCopy || extra || onAdd) && (
          <div className="flex gap-2">
            {/* Copy-from-origin (§6) — explicit, never automatic (Hard Rule 2). */}
            {onCopy && (
              <Button size="sm" variant="ghost" onClick={onCopy}>
                {tr("Copy from Origin")}
              </Button>
            )}
            {extra}
            {onAdd && (
              <Button size="sm" variant="outline" onClick={onAdd}>
                {tr("+ Add")}
              </Button>
            )}
          </div>
        )}
      </div>
      {children}
    </div>
  );
}

function BlockModal({
  onClose,
  onSubmit,
}: {
  onClose: () => void;
  onSubmit: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  return (
    <Modal
      open
      onClose={onClose}
      title={tr("Block")}
      description={tr(
        "A blocked supplier gets no new purchase order or supplier invoice, and a blocked client no new file, quotation or invoice. The reason is kept on the audit trail. Unblock lifts it.",
      )}
    >
      <label className="space-y-1 text-sm">
        <span className="font-medium text-foreground">{tr("Reason")}</span>
        <Input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={tr("Sanctions match being reviewed")}
        />
      </label>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          {tr("Cancel")}
        </Button>
        <Button
          variant="default"
          loading={busy}
          disabled={!reason.trim()}
          onClick={async () => {
            setBusy(true);
            try {
              await onSubmit(reason.trim());
              onClose();
            } finally {
              setBusy(false);
            }
          }}
        >
          {tr("Block")}
        </Button>
      </div>
    </Modal>
  );
}
