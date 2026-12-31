/**
 * Settings — tax jurisdictions and their effective-dated tax codes (MOD-07).
 *
 * This is the single source of truth every posted invoice reads: the
 * account-determination engine (services/accounting/determination.js) looks up
 * the tax_code version effective at the entry date, so a missing or wrong rate
 * here stops invoices from posting. The design rule is that a rate is never
 * edited in place — a Finance-Law change is a NEW effective-dated version that
 * supersedes the old one, preserving prior-period history (migration 0210_tax).
 *
 * The screen is a master → detail "360": the jurisdiction list opens a dossier
 * with a tab per tax family (TVA / IS / retenues / paie / autre), each showing
 * the current effective rate plus its full version timeline, and the two writes
 * that make no-code amendment real:
 *   • Add code   — a new code key (POST /:id/codes)
 *   • Amend rate — atomic supersede (POST /:id/codes/supersede): expire the
 *                  current row the day before, open the new one, in one tx.
 *
 * Kinds are stored canonically (VAT/WHT/INCOME/PAYROLL/OTHER — the DB CHECK and
 * what determination reads) and shown with Cameroon labels; the specific
 * instrument (IS_MIN_REEL, PATENTE…) lives in the Code field, as the seed does.
 *
 * ── WHAT MEETING 7 (1 Oct 2026) CHANGED HERE ───────────────────────────────
 *
 * 1. EVERY LINE SHOWS WHERE IT POSTS, and says so when it does not (01:25:15,
 *    live in front of the tenant: "I think there's a problem here, it doesn't
 *    write the accounts it posts to, that means accounts to be debited and
 *    credited … debit accounts none"). Nine of the twenty-one seeded codes had
 *    one side NULL and three pointed at a non-postable HEADING, and nothing
 *    anywhere said so: the two accounts were only visible inside the Amend
 *    dialog, one code at a time. They are columns now, and a jurisdiction with a
 *    gap opens with a banner naming every code — `tax_jurisdiction.get` ships
 *    `unmapped_codes` with the jurisdiction so the gap cannot be one click away
 *    from invisible again. Seed 90999 repaired the twelve; the API now refuses a
 *    thirteenth (rules.assertPostingAccounts).
 *
 * 2. THE TAB IS "Other Taxes" (01:29:29 → 01:34:18). The tenant asked twice.
 *    The ACCOUNT labels stay French, because the plan comptable has no accurate
 *    English ("it's very difficult for you to have accounts in English … they
 *    have translations that are not very accurate"). Family names were shown
 *    `French (English)` until decision D7 of 15/12/2026, see KIND_LABEL.
 *
 * ── WHAT THE AUDIT OF 15/12/2026 CHANGED HERE ─────────────────────────────
 *
 * The page is "Tax", as the bar and ⌘K call it (A-01). Deactivate is offered
 * only on a jurisdiction with no tax codes (D5); a version not yet in force can
 * be withdrawn (TX-03); an amended rate starts after the version it ends
 * (TX-01, the server refuses it too); Applies To and Base Rule are pick lists
 * (D6); the family and the open jurisdiction are in the address (TX-05); a phone
 * gets cards (TX-06); country and currency are picked, and a jurisdiction can be
 * renamed (TX-07).
 */

import { pageShell } from "@/lib/layout";
import { IndexRow } from "@/components/ui/index-row";
import { SortControl } from "@/components/list-order";
import { localName, tr, trc, tv } from "@/lib/i18n";
import * as React from "react";
import { useToast } from "@/components/ui/toast";
import { periodLabel } from "@/features/hr/payroll-shared";
import { useListOrder } from "@/lib/list-order";
import { errMsg, useList, useRefresh, useResource } from "@/lib/use-resource";
import { tenant } from "@/lib/api-client";
import { SearchSelect } from "@/components/ui/search-select";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { DateField } from "@/components/ui/date-field";
import { LoadingRow, EmptyState, ErrorState } from "@/components/ui/states";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { SplitPane } from "@/components/ui/split-pane";
import { IndexList, IndexPane } from "@/components/ui/index-pane";
import { isDesktopNow } from "@/lib/use-media-query";
import { useUrlTab } from "@/lib/use-url-tab";
import { useRecordParam } from "@/app/layout/nav-trail-context";
import { useConfirm } from "@/components/ui/use-confirm";
import { Checkbox } from "@/components/ui/checkbox";
import { InfoHint } from "@/components/ui/info-hint";
import { ResponsiveList, RecordCard } from "@/components/ui/responsive-list";
import { CountrySelect } from "@/components/country-select";
import { CurrencySelect } from "@/components/currency-select";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { KpiDetailsModal } from "@/components/kpi-details-modal";
import { SectionTabs } from "@/components/ui/section-tabs";
import { Callout } from "@/components/ui/callout";
import { Pill, type Tone } from "@/components/ui/pill";
import { RecordDetails } from "@/components/record-details";
import { num, percentFmt, dateFmt, todayISO } from "@/lib/format";
import {
  BracketsEditor,
  buildBrackets,
  parseBrackets,
  emptyBracketsState,
  type BracketsState,
} from "./tax-brackets-editor";
import { useCan } from "@/lib/route-access";
import {
  canPostTaxTo,
  APPLIES_TO_OPTIONS,
  BASE_RULE_OPTIONS,
  TAX_KINDS,
  amendMinDate,
  currentVersion,
  doualaToday,
  groupByCode,
  optionLabel,
  optionsWith,
  rateLabel,
  type Code,
  type Kind,
} from "./tax-codes";

/* ─────────────────────────── kinds & helpers ─────────────────────────── */

const KINDS = TAX_KINDS;

/**
 * The five families, English first with the acronym kept (decision D7 of
 * 15/12/2026, binding).
 *
 * Until then the English build showed `French (English)`, "Retenue à la source
 * (Withholding)", on the reasoning that these are the names the Cameroon tax
 * code uses. The tenant's audit found French KPIs and tabs in an English
 * screen, and the owner chose: the English build reads English with the French
 * acronym a Douala accountant says out loud (TVA, IS) kept beside it, and the
 * French build keeps the French names, through the `fr` side of the dictionary
 * (`tr()` below). The chart-of-accounts labels are untouched: they stay French
 * in both builds, the meeting-7 decision that still stands.
 */
const KIND_LABEL: Record<Kind, string> = {
  VAT: "VAT (TVA)",
  WHT: "Withholding",
  INCOME: "Corporate Tax (IS)",
  PAYROLL: "Payroll & Social",
  OTHER: "Other Taxes",
};
/** What a phone's tab strip calls each family: the same idea, shorter. */
const KIND_SHORT: Record<Kind, string> = {
  VAT: "VAT",
  WHT: "Withholding",
  INCOME: "Corporate",
  PAYROLL: "Payroll",
  OTHER: "Other",
};
const kindLabel = (k: Kind | string) =>
  KIND_LABEL[k as Kind] ? tr(KIND_LABEL[k as Kind]) : String(k);
/* What each family covers, behind the ⓘ on the Kind picker. */
const KIND_HINT: Record<Kind, string> = {
  VAT: "Charged on sales, recoverable on purchases.",
  WHT: "Withheld at source, including the 15% on non-residents.",
  INCOME: "Corporate tax and the minimum tax.",
  PAYROLL: "CNPS, CFC, FNE, CAC, IRPP, RAV and TDL. Payroll reads these.",
  OTHER: "Business licence, stamp duty, property tax and the rest.",
};
const RATE_REQUIRED: ReadonlySet<Kind> = new Set(["VAT", "WHT", "INCOME"]);

/**
 * The row that says where a code posts, and whether that is usable.
 *
 * `postable` is the set the picker offers; without it (the list has not loaded)
 * only presence is judged, which is still the common case — a NULL side.
 */
function postingState(c: Code | null, postable?: Set<string> | null) {
  const debit = c?.posts_debit_account ? String(c.posts_debit_account) : null;
  const credit = c?.posts_credit_account ? String(c.posts_credit_account) : null;
  const missing = !debit || !credit;
  const notPostable = !missing && !!postable
    && (!postable.has(debit as string) || !postable.has(credit as string));
  return { debit, credit, missing, notPostable, ok: !missing && !notPostable };
}

/**
 * "4111 → 4432", or the gap, named.
 *
 * `reason` is the SERVER's verdict (`tax_jurisdiction.repo.unmappedCodes`), not a
 * second opinion computed here. `NOT_POSTABLE` is the half that matters: a code
 * holding `62 → 447` looks mapped to any check this component could do on its
 * own, and only the chart of accounts knows those are headings. Deriving it here
 * would mean fetching the account list onto a read-only screen to answer a
 * question the response already answered.
 */
function PostingCell({
  c,
  reason,
}: {
  c: Code | null;
  reason?: "MISSING" | "NOT_POSTABLE";
}) {
  const { debit, credit } = postingState(c);
  if (!reason)
    return (
      <span className="num text-sm">
        {debit} <span className="text-muted-foreground">→</span> {credit}
      </span>
    );
  return (
    <span className="flex flex-wrap items-center gap-1">
      <span className="num text-sm">{debit ?? "—"}</span>
      <span className="text-muted-foreground">→</span>
      <span className="num text-sm">{credit ?? "—"}</span>
      <Pill tone="bad">
        {reason === "MISSING" ? tr("Not Mapped") : tr("Not a Postable Account")}
      </Pill>
    </span>
  );
}

/**
 * A code whose posting is unusable, as `tax_jurisdiction.get` ships it.
 * `reason` is the server's: MISSING (a side is NULL) or NOT_POSTABLE (a side
 * names a heading rather than a postable leaf).
 */
type UnmappedCode = {
  tax_code_id: string;
  code: string;
  kind: string;
  reason: "MISSING" | "NOT_POSTABLE";
  posts_debit_account: string | null;
  posts_credit_account: string | null;
};
type UnmappedBy = Map<string, UnmappedCode["reason"]>;

/**
 * One side of the entry a tax code posts.
 *
 * A searchable typeahead over the postable chart of accounts, not a native
 * `<Select>`: a SYSCOHADA chart runs to hundreds of leaves, and scrolling one to
 * find 4431 is the gap the 1 October review hit — the account was there, just
 * never reached. `SearchSelect` hits `/chart-of-accounts?q=`, which ILIKEs the
 * code OR the French label, so "4431" and "tva" both land it. Same control and
 * endpoint the financial-dictionary form already uses for account fields.
 *
 * Beside the postable leaves it offers the client and supplier accounts, 4111 and
 * 4011, as the server accepts them (tax-codes.canPostTaxTo).
 *
 * Both sides offer the identical postable set — there is no debit-only /
 * credit-only narrowing, by design: a tax code is a self-balancing entry and
 * which leaf lands on which side is the accountant's call, not ours. `required`
 * and the empty placeholder surface the gap early; the server refuses a
 * half-mapped code regardless (rules.assertPostingAccounts).
 */
function AccountField({
  label,
  hint,
  about,
  value,
  onChange,
  required,
  error,
}: {
  label: string;
  hint?: string;
  /** Which OHADA account to pick, behind the ⓘ. The three worked examples are
   *  the fastest way to choose one and are reference rather than instruction,
   *  so they are not printed under every picker. */
  about?: string;
  value: string;
  onChange: (v: string) => void;
  required?: boolean;
  error?: string;
}) {
  return (
    <Field label={label} hint={hint} about={about} required={required} error={error}>
      <SearchSelect
        path="/chart-of-accounts?purpose=rule"
        label={label}
        value={value}
        placeholder={value || tr("Search account…")}
        getKey={(r) => String(r.code)}
        getLabel={(r) => `${r.code} · ${localName(r.label_en as string | null, r.label_fr as string | null)}`.trim()}
        filter={canPostTaxTo}
        onSelect={(r) => onChange(String(r.code))}
      />
    </Field>
  );
}

/* ─────────────────────────── new jurisdiction ─────────────────────────── */

function NewJurisdictionForm({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (id: string | null) => void;
}) {
  const [country, setCountry] = React.useState("CM");
  const [name, setName] = React.useState("");
  const [currency, setCurrency] = React.useState("XAF");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const toast = useToast();

  React.useEffect(() => {
    if (!open) return;
    setCountry("CM");
    setName("");
    setCurrency("XAF");
    setError(null);
  }, [open]);

  const canSubmit = !!name.trim() && !!country && !busy;

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const row = await tenant<{ jurisdiction_id?: string }>("/tax-jurisdictions", {
        method: "POST",
        body: {
          country_code: country.toUpperCase(),
          name: name.trim(),
          currency: currency ? currency.toUpperCase() : undefined,
        },
      });
      toast.success(tv("Jurisdiction {{name}} created.", { name: name.trim() }));
      onCreated(row?.jurisdiction_id ? String(row.jurisdiction_id) : null);
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={tr("New Jurisdiction")}
      description={tr("A jurisdiction holds the dated tax codes that invoices, purchases and payroll post with.")}
    >
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Country")} required>
            <CountrySelect
              value={country}
              onChange={setCountry}
              allowEmpty={false}
              label={tr("Country")}
            />
          </Field>
          <Field label={tr("Currency")}>
            <CurrencySelect
              value={currency}
              onChange={setCurrency}
              aria-label={tr("Currency")}
            />
          </Field>
          <Field label={tr("Name")} required className="sm:col-span-2">
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              // @french:keep the name of a jurisdiction, as an example
              placeholder="Cameroun (CEMAC)"
            />
          </Field>
        </div>
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button onClick={submit} loading={busy} disabled={!canSubmit}>
            {tr("Create Jurisdiction")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/**
 * Rename a jurisdiction or change its currency (TX-07). The country is not
 * offered: it is what the codes under it were written for, and a Cameroon rate
 * card relabelled as Gabon would still carry Cameroon's rates.
 */
function EditJurisdictionForm({
  jurisdiction,
  open,
  onClose,
  onSaved,
}: {
  jurisdiction: { id: string; name: string; currency: string };
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = React.useState(jurisdiction.name);
  const [currency, setCurrency] = React.useState(jurisdiction.currency);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const toast = useToast();

  React.useEffect(() => {
    if (!open) return;
    setName(jurisdiction.name);
    setCurrency(jurisdiction.currency);
    setError(null);
  }, [open, jurisdiction.name, jurisdiction.currency]);

  const changed =
    name.trim() !== jurisdiction.name || currency !== jurisdiction.currency;
  const canSubmit = !!name.trim() && !!currency && changed && !busy;

  async function submit() {
    setBusy(true);
    setError(null);
    const body: Record<string, string> = {};
    if (name.trim() !== jurisdiction.name) body.name = name.trim();
    if (currency !== jurisdiction.currency) body.currency = currency.toUpperCase();
    try {
      await tenant(`/tax-jurisdictions/${jurisdiction.id}`, { method: "PATCH", body });
      toast.success(tv("Jurisdiction {{name}} saved.", { name: name.trim() }));
      onSaved();
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={tr("Edit Jurisdiction")}>
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Name")} required>
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label={tr("Currency")} required>
            <CurrencySelect
              value={currency}
              onChange={setCurrency}
              allowEmpty={false}
              aria-label={tr("Currency")}
            />
          </Field>
        </div>
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button onClick={submit} loading={busy} disabled={!canSubmit}>
            {tr("Save Changes")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/* ─────────────────── add / amend a tax code (shared body) ─────────────── */

export type CodeTarget = {
  code: string;
  kind: Kind;
  current: Code | null;
  /** Every version of the code, newest first, when the caller has them. The
   *  open-ended one sets the earliest Effective From an amendment may take
   *  (TX-01); without them, `current` does. */
  versions?: Code[];
};


/** What saving a PAYROLL code did to the runs it reaches (PAY-06). */
type Recompute = {
  recomputed: { payroll_run_id: string; period_code: string }[];
  failed: { payroll_run_id: string; period_code: string; reason: string }[];
};


/**
 * Say what a payroll rate change did to the payroll, never nothing. A run that
 * could not be recomputed is named with the reason, and stays as it was.
 */
function reportRecompute(toast: ReturnType<typeof useToast>, r?: Recompute) {
  if (!r) return;
  if (r.recomputed.length)
    toast.success(
      tv("Payroll recomputed with the new rate: {{months}}", {
        months: r.recomputed.map((x) => periodLabel(x.period_code)).join(", "),
      }),
    );
  for (const f of r.failed)
    toast.error(
      tv("The {{month}} payroll was not recomputed and keeps the old rate: {{reason}}", {
        month: periodLabel(f.period_code),
        reason: f.reason,
      }),
    );
}

export function CodeFormModal({
  jurisdictionId,
  mode,
  target,
  open,
  onClose,
  onDone,
}: {
  jurisdictionId: string;
  mode: "add" | "amend";
  target?: CodeTarget | null;
  open: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const [code, setCode] = React.useState("");
  const [kind, setKind] = React.useState<Kind>("VAT");
  const [ratePercent, setRatePercent] = React.useState("");
  const [baseRule, setBaseRule] = React.useState("");
  const [appliesTo, setAppliesTo] = React.useState("");
  const [recoverable, setRecoverable] = React.useState(false);
  const [debit, setDebit] = React.useState("");
  const [credit, setCredit] = React.useState("");
  const [brackets, setBrackets] =
    React.useState<BracketsState>(emptyBracketsState());
  const [showAdvanced, setShowAdvanced] = React.useState(false);
  const [effectiveFrom, setEffectiveFrom] = React.useState(todayISO());
  const [effectiveTo, setEffectiveTo] = React.useState("");
  const minFrom = mode === "amend" ? amendMinDate(target) : null;
  const [legalRef, setLegalRef] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const toast = useToast();

  React.useEffect(() => {
    if (!open) return;
    setError(null);
    setEffectiveTo("");
    setBusy(false);
    if (mode === "amend" && target) {
      const c = target.current;
      setCode(target.code);
      setKind(target.kind);
      setRatePercent(c?.rate_percent != null ? String(c.rate_percent) : "");
      setBaseRule(c?.base_rule ? String(c.base_rule) : "");
      setAppliesTo(c?.applies_to ? String(c.applies_to) : "");
      setRecoverable(c?.recoverable === true);
      setDebit(c?.posts_debit_account ? String(c.posts_debit_account) : "");
      setCredit(c?.posts_credit_account ? String(c.posts_credit_account) : "");
      const b = parseBrackets(c?.brackets);
      setBrackets(b);
      setShowAdvanced(b.scaleOn || b.capOn || b.riskOn || b.bandsOn);
      setLegalRef(c?.legal_reference ? String(c.legal_reference) : "");
      // Today, unless the latest version starts later: then its next day, the
      // earliest the server accepts (TX-01).
      const min = amendMinDate(target);
      setEffectiveFrom(min && min > todayISO() ? min : todayISO());
    } else {
      setCode("");
      setKind("VAT");
      setRatePercent("");
      setBaseRule("");
      setAppliesTo("");
      setRecoverable(false);
      setDebit("");
      setCredit("");
      setBrackets(emptyBracketsState());
      setShowAdvanced(false);
      setLegalRef("");
      setEffectiveFrom(todayISO());
    }
  }, [open, mode, target]);

  const builtBrackets = buildBrackets(brackets);
  const hasRate = ratePercent !== "" && Number(ratePercent) >= 0;
  const rateSatisfied = !RATE_REQUIRED.has(kind) || hasRate || !!builtBrackets;
  // Meeting 7, 01:25:15 — a code with one side blank posts nowhere, and the
  // server now refuses it. Gating Save here means the person is told before they
  // press it rather than by a 422 afterwards.
  const mapped = !!debit && !!credit;
  const tooEarly = !!minFrom && !!effectiveFrom && effectiveFrom < minFrom;
  const canSubmit =
    !!code.trim() && !!effectiveFrom && !tooEarly && rateSatisfied && mapped && !busy;

  async function submit() {
    setBusy(true);
    setError(null);
    const body: Record<string, unknown> = {
      code: code.trim().toUpperCase(),
      kind,
      rate_percent: hasRate ? Number(ratePercent) : null,
      base_rule: baseRule || undefined,
      applies_to: appliesTo || undefined,
      recoverable,
      posts_debit_account: debit || undefined,
      posts_credit_account: credit || undefined,
      brackets: builtBrackets ?? undefined,
      effective_from: effectiveFrom,
      effective_to: effectiveTo || undefined,
      legal_reference: legalRef.trim() || undefined,
    };
    try {
      const path =
        mode === "amend"
          ? `/tax-jurisdictions/${jurisdictionId}/codes/supersede`
          : `/tax-jurisdictions/${jurisdictionId}/codes`;
      const saved = await tenant<{ payroll_recompute?: Recompute }>(path, {
        method: "POST",
        body,
      });
      const key = code.trim().toUpperCase();
      toast.success(
        mode === "amend"
          ? tv("{{code}} amended from {{date}}.", { code: key, date: dateFmt(effectiveFrom) })
          : tv("{{code}} added.", { code: key }),
      );
      reportRecompute(toast, saved?.payroll_recompute);
      onDone();
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  const title =
    mode === "amend"
      ? tv("Amend Rate: {{code}}", { code: target?.code ?? "" })
      : tr("Add Tax Code");
  const description =
    mode === "amend"
      ? tr("Enter the new values and the day they apply from. The current version ends the day before, and earlier months keep it.")
      : tr("A dated rate. Put the instrument in Code, for example TVA_STD or IS_MIN_REEL, and pick its family in Kind.");

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      size="lg"
    >
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Code")} required>
            <Input
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="TVA_STD"
              disabled={mode === "amend"}
            />
          </Field>
          <Field label={tr("Kind")} required about={tr(KIND_HINT[kind])}>
            <Select
              value={kind}
              onChange={(e) => setKind(e.target.value as Kind)}
              disabled={mode === "amend"}
            >
              {KINDS.map((k) => (
                <option key={k} value={k}>
                  {kindLabel(k)}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label={tr("Rate %")}
            about={
              RATE_REQUIRED.has(kind)
                ? tr("Required unless a scale is set below.")
                : tr("Optional for payroll and other taxes.")
            }
          >
            <Input
              type="number"
              min="0"
              step="0.0001"
              className="num text-right"
              value={ratePercent}
              onChange={(e) => setRatePercent(e.target.value)}
              placeholder="19.25"
            />
          </Field>
          {/* Pick lists of what the posting engine reads (D6). A stored value
              outside the list stays offered as itself, so an Amend that does
              not touch it is not refused for it. */}
          <Field
            label={tr("Applies To")}
            about={tr("A sales VAT code is offered on quotations only when it applies to Sales.")}
          >
            <Select value={appliesTo} onChange={(e) => setAppliesTo(e.target.value)}>
              <option value="">{tr("Not Set")}</option>
              {optionsWith(APPLIES_TO_OPTIONS, appliesTo).map((o) => (
                <option key={o.value} value={o.value}>
                  {tr(o.label)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={tr("Base Rule")}>
            <Select value={baseRule} onChange={(e) => setBaseRule(e.target.value)}>
              <option value="">{tr("Not Set")}</option>
              {optionsWith(BASE_RULE_OPTIONS, baseRule).map((o) => (
                <option key={o.value} value={o.value}>
                  {tr(o.label)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={tr("Legal Reference")}>
            <Input
              value={legalRef}
              onChange={(e) => setLegalRef(e.target.value)}
              // @french:keep a reference to the law, written in French
              placeholder="CGI TVA / LF 2026"
            />
          </Field>
          <AccountField
            label={tr("Debit Account")}
            about={tr("Input VAT 4452 on a purchase; the client 4111 on a sale; net pay 422 for an employee withholding.")}
            value={debit}
            onChange={setDebit}
            required
            error={!debit ? tr("Required: both sides of the entry.") : undefined}
          />
          <AccountField
            label={tr("Credit Account")}
            about={tr("Output VAT 4432 on a sale; the supplier 4011 on a purchase; the State or CNPS account for a withholding.")}
            value={credit}
            onChange={setCredit}
            required
            error={!credit ? tr("Required: both sides of the entry.") : undefined}
          />
          <Field
            label={tr("Effective From")}
            required
            error={
              tooEarly && minFrom
                ? tv("Choose {{date}} or later: the latest version starts the day before.", {
                    date: dateFmt(minFrom),
                  })
                : undefined
            }
          >
            <DateField
              value={effectiveFrom}
              onChange={setEffectiveFrom}
              min={minFrom ?? undefined}
              required
            />
          </Field>
          <Field label={tr("Effective To")} about={tr("Leave empty for no end date.")}>
            <DateField
              value={effectiveTo}
              onChange={setEffectiveTo}
            />
          </Field>
        </div>

        <Checkbox
          checked={recoverable}
          onCheckedChange={setRecoverable}
          label={tr("Recoverable")}
          about={tr("Input VAT the company can claim back.")}
        />

        <div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setShowAdvanced((v) => !v)}
          >
            {showAdvanced
              ? tr("Hide Scales & Caps")
              : tr("Scales, Caps & Risk Classes (IRPP / CNPS)")}
          </Button>
          {showAdvanced && (
            <div className="mt-2">
              <BracketsEditor state={brackets} onChange={setBrackets} />
            </div>
          )}
        </div>

        {!rateSatisfied && (
          <Callout tone="warn" title={tr("A rate or a scale is required")}>
            {tv("A {{family}} code needs a Rate % or a progressive scale.", {
              family: kindLabel(kind),
            })}
          </Callout>
        )}

        {!mapped && (
          <Callout tone="warn" title={tr("Both accounts are required")}>
            {tr("Choose the account the code debits and the account it credits. A code mapped on one side only posts nowhere.")}
          </Callout>
        )}
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button onClick={submit} loading={busy} disabled={!canSubmit}>
            {mode === "amend" ? tr("Amend Rate") : tr("Add Code")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/* ─────────────────────── code group table (per kind) ──────────────────── */

/** "01/01/2026 → Open", the window a version is in force. */
function windowLabel(v: Code | null): string {
  if (!v) return "";
  return `${dateFmt(v.effective_from)} → ${
    v.effective_to ? dateFmt(v.effective_to) : trc("Open", "state")
  }`;
}
const appliesLabel = (c: Code | null) =>
  c?.applies_to ? tr(optionLabel(APPLIES_TO_OPTIONS, c.applies_to)) : "—";
const iso10 = (d: unknown) => (d == null ? "" : String(d).slice(0, 10));
/** Has this version not started yet, by the day the server decides it by? */
const upcoming = (v: Code) => iso10(v.effective_from) > doualaToday();

/**
 * The version history of one code, with Withdraw on a version that has not
 * started yet (TX-03). Withdraw deletes it and the version before it runs on
 * again, so it is confirmed as destructive and names both.
 */
function VersionHistory({
  jurisdictionId,
  code,
  versions,
  current,
  mayWithdraw,
  onChanged,
}: {
  jurisdictionId: string;
  code: string;
  versions: Code[];
  current: Code | null;
  mayWithdraw: boolean;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [confirm, confirmDialog] = useConfirm();
  const [busyId, setBusyId] = React.useState<string | null>(null);

  async function withdraw(v: Code) {
    const from = iso10(v.effective_from);
    const previous = versions.find((x) => iso10(x.effective_from) < from) ?? null;
    const ok = await confirm({
      title: tv("Withdraw the {{code}} version from {{date}}?", {
        code,
        date: dateFmt(from),
      }),
      body: previous
        ? tv("It is deleted. {{rate}}, in force since {{since}}, runs on in its place.", {
            rate: rateLabel(previous),
            since: dateFmt(previous.effective_from),
          })
        : tr("It is deleted, and the code has no rate from that day."),
      confirmLabel: tr("Withdraw Version"),
      cancelLabel: tr("Keep It"),
      destructive: true,
    });
    if (!ok) return;
    setBusyId(String(v.tax_code_id));
    try {
      const res = await tenant<{ payroll_recompute?: Recompute }>(
        `/tax-jurisdictions/${jurisdictionId}/codes/${String(v.tax_code_id)}`,
        { method: "DELETE" },
      );
      toast.success(
        tv("The {{code}} version from {{date}} was withdrawn.", {
          code,
          date: dateFmt(from),
        }),
      );
      reportRecompute(toast, res?.payroll_recompute);
      onChanged();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="rounded-lg border bg-muted/20 p-3">
      {confirmDialog}
      <span className="mb-2 block text-xs font-medium text-muted-foreground">
        {tr("Version History")}
      </span>
      <ul className="space-y-1">
        {versions.map((v) => (
          <li
            key={String(v.tax_code_id ?? v.effective_from)}
            className="flex flex-wrap items-center gap-2 text-sm"
          >
            <span className="num font-medium">{rateLabel(v)}</span>
            <span className="text-muted-foreground">{windowLabel(v)}</span>
            {v === current && <Pill tone="ok">{tr("Current")}</Pill>}
            {upcoming(v) && <Pill tone="blue">{tr("Upcoming")}</Pill>}
            {v.legal_reference ? (
              <span className="micro text-muted-foreground">
                · {String(v.legal_reference)}
              </span>
            ) : null}
            {mayWithdraw && upcoming(v) && (
              <Button
                size="sm"
                variant="ghost"
                loading={busyId === String(v.tax_code_id)}
                onClick={() => void withdraw(v)}
              >
                {tr("Withdraw")}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function CodeGroupTable({
  jurisdictionId,
  groups,
  onAmend,
  onChanged,
  unmapped,
}: {
  jurisdictionId: string;
  groups: [string, Code[]][];
  onAmend: (t: CodeTarget) => void;
  onChanged: () => void;
  /** The server's verdict per code — see PostingCell for why it is not derived. */
  unmapped: UnmappedBy;
}) {
  const [openKey, setOpenKey] = React.useState<string | null>(null);
  // Amend Rate posts to /codes/supersede and Withdraw deletes a version: both
  // MOD-07 edit (tax_jurisdiction.routes.js).
  const mayAmend = useCan("MOD-07")("edit");
  // History is offered where there is something in it to read or to withdraw.
  const hasHistory = (vs: Code[]) => vs.length > 1 || (mayAmend && vs.some(upcoming));
  // The Actions column exists only when a row has something in it.
  const hasActions = mayAmend || groups.some(([, vs]) => hasHistory(vs));
  if (!groups.length)
    return (
      <EmptyState
        title={tr("No codes in this family yet")}
        hint={tr("Add one to make it available to account determination.")}
      />
    );

  const rows = groups.map(([key, versions]) => {
    const cur = currentVersion(versions);
    const kind = String(cur?.kind ?? versions[0]?.kind ?? "OTHER") as Kind;
    return { key, versions, cur, kind, isOpen: openKey === key };
  });
  type Row = (typeof rows)[number];

  const actions = (r: Row) =>
    mayAmend || hasHistory(r.versions) ? (
      <div className="flex flex-wrap gap-2">
        {mayAmend && (
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              onAmend({ code: r.key, kind: r.kind, current: r.cur, versions: r.versions })
            }
          >
            {tr("Amend Rate")}
          </Button>
        )}
        {hasHistory(r.versions) && (
          <Button
            size="sm"
            variant="ghost"
            aria-expanded={r.isOpen}
            onClick={() => setOpenKey(r.isOpen ? null : r.key)}
          >
            {r.isOpen
              ? tr("Hide History")
              : tv("History ({{count}})", { count: r.versions.length })}
          </Button>
        )}
      </div>
    ) : null;

  const history = (r: Row) => (
    <VersionHistory
      jurisdictionId={jurisdictionId}
      code={r.key}
      versions={r.versions}
      current={r.cur}
      mayWithdraw={mayAmend}
      onChanged={onChanged}
    />
  );

  // A phone gets one card per code (TX-06): seven columns do not fit 390px,
  // and the rate is the column a sideways-scrolling table cut off.
  return (
    <ResponsiveList
      items={rows}
      renderItem={(r) => (
        <RecordCard
          title={<span className="num">{r.key}</span>}
          pills={
            unmapped.get(r.key) ? (
              <Pill tone="bad">
                {unmapped.get(r.key) === "MISSING"
                  ? tr("Not Mapped")
                  : tr("Not a Postable Account")}
              </Pill>
            ) : undefined
          }
          meta={[
            [tr("Current Rate"), rateLabel(r.cur)],
            [tr("Applies To"), appliesLabel(r.cur)],
            [tr("Posts (Debit → Credit)"), <PostingCell key="p" c={r.cur} />],
            [tr("Effective Dates"), windowLabel(r.cur)],
            [tr("Legal Reference"), r.cur?.legal_reference ? String(r.cur.legal_reference) : "—"],
          ]}
        >
          {actions(r) && <div className="mt-2">{actions(r)}</div>}
          {r.isOpen && <div className="mt-2">{history(r)}</div>}
        </RecordCard>
      )}
    >
      <Table>
        <THead>
          <TR>
            <TH>{tr("Code")}</TH>
            <TH>{tr("Current Rate")}</TH>
            <TH>{tr("Applies To")}</TH>
            {/* Where it posts: the column whose absence let twelve half-mapped
                codes reach a live tenant review (meeting 7, 01:25:15). */}
            <TH>{tr("Posts (Debit → Credit)")}</TH>
            <TH>{tr("Effective Dates")}</TH>
            <TH>{tr("Legal Reference")}</TH>
            {hasActions && <TH>{tr("Actions")}</TH>}
          </TR>
        </THead>
        <TBody>
          {rows.map((r) => (
            <React.Fragment key={r.key}>
              <TR>
                <TD className="text-sm font-medium num">{r.key}</TD>
                <TD className="text-sm">{rateLabel(r.cur)}</TD>
                <TD className="text-sm">{appliesLabel(r.cur)}</TD>
                <TD>
                  <PostingCell c={r.cur} reason={unmapped.get(r.key)} />
                </TD>
                <TD className="text-sm">{windowLabel(r.cur)}</TD>
                <TD className="text-sm text-muted-foreground">
                  {r.cur?.legal_reference ? String(r.cur.legal_reference) : "—"}
                </TD>
                {hasActions && <TD>{actions(r)}</TD>}
              </TR>
              {r.isOpen && (
                <TR>
                  <TD colSpan={hasActions ? 7 : 6}>{history(r)}</TD>
                </TR>
              )}
            </React.Fragment>
          ))}
        </TBody>
      </Table>
    </ResponsiveList>
  );
}

/* ───────────────────────── jurisdiction 360 ───────────────────────────── */

/* The family tabs, in the address as `?tab=` (TX-05). Written out rather than
 * spread from TAX_KINDS: scripts/check-search-registry.js reads the literals
 * here, and every value has a tabs[] entry in screen-registry.json. */
const DOSSIER_TABS = ["Overview", "VAT", "WHT", "INCOME", "PAYROLL", "OTHER"] as const;
type DossierTab = (typeof DOSSIER_TABS)[number];
const tabLabel = (t: DossierTab) =>
  t === "Overview" ? tr("Overview") : kindLabel(t);

/**
 * The codes behind a count tile — "Tax Codes 14", "Withholding 5", "Payroll &
 * Social 6" — in the shared drill-in dialog. One row per CODE, as the tiles
 * count them (a code with three dated versions is one code), showing the
 * version in force today. The codes live on this screen, so a row has nowhere
 * else to go and the dialog has no "View more": its job is to answer "which
 * ones" without leaving the tab you are on.
 *
 * "VAT Standard" and "Corporate Tax (IS)" are single rates, not lists, and stay
 * inert.
 */
type CodeDrill = "all" | "WHT" | "PAYROLL";

/** The KPI tiles' names, which the drill-in dialog repeats as its title. */
const KPI_LABEL = {
  all: "Tax Codes",
  vat: "VAT Standard",
  income: "Corporate Tax (IS)",
  WHT: "Withholding",
  PAYROLL: "Payroll & Social",
} as const;

function TaxCodesDrill({
  kind,
  jurisdiction,
  groups,
  onClose,
}: {
  kind: CodeDrill;
  jurisdiction: string;
  groups: [string, Code[]][];
  onClose: () => void;
}) {
  return (
    <KpiDetailsModal
      open
      onClose={onClose}
      title={`${tr(KPI_LABEL[kind])} · ${jurisdiction}`}
      description={
        kind === "all"
          ? tr("Every tax code in this jurisdiction, with the rate in force today.")
          : tv("The {{family}} codes in this jurisdiction, with the rate in force today. Amend a rate from the {{family}} tab.", {
              family: kindLabel(kind),
            })
      }
      headers={[
        { label: tr("Code") },
        { label: tr("Family") },
        { label: tr("Current Rate") },
        { label: tr("Applies To") },
        { label: tr("Effective From") },
        { label: tr("Versions"), right: true },
      ]}
      rows={groups.map(([key, versions]) => {
        const cur = currentVersion(versions);
        const k = String(cur?.kind ?? versions[0]?.kind ?? "OTHER") as Kind;
        return {
          id: key,
          cells: [
            <span key="c" className="num font-medium">
              {key}
            </span>,
            kindLabel(k),
            rateLabel(cur),
            appliesLabel(cur),
            dateFmt(cur?.effective_from),
            num(versions.length),
          ],
        };
      })}
      emptyLabel={
        kind === "all"
          ? tr("No tax codes in this jurisdiction yet.")
          : tv("No {{family}} codes in this jurisdiction yet.", { family: kindLabel(kind) })
      }
    />
  );
}

type JurisdictionDossierData = Record<string, unknown> & {
  tax_codes?: Code[];
  unmapped_codes?: UnmappedCode[];
};

function JurisdictionDossier({ id }: { id: string }) {
  const reloadList = useRefresh();
  const toast = useToast();
  const [confirm, confirmDialog] = useConfirm();
  const d = useResource<JurisdictionDossierData>(
    () => tenant<JurisdictionDossierData>(`/tax-jurisdictions/${id}`),
    [id],
  );
  // The family is in the address (`?tab=`), so a link, Back or a reload lands
  // on it (TX-05).
  const [tab, setTab] = useUrlTab<DossierTab>(DOSSIER_TABS, "Overview");
  // Which count tile's codes are open, if any (TaxCodesDrill).
  const [drill, setDrill] = React.useState<CodeDrill | null>(null);
  const [addOpen, setAddOpen] = React.useState(false);
  const [editOpen, setEditOpen] = React.useState(false);
  const [amendTarget, setAmendTarget] = React.useState<CodeTarget | null>(null);
  const [rowBusy, setRowBusy] = React.useState(false);
  const [rowError, setRowError] = React.useState<string | null>(null);
  // Add Code is `create`; Edit, Activate and Deactivate are `edit`
  // (tax_jurisdiction.routes.js).
  const can = useCan("MOD-07");
  const mayAdd = can("create");
  const mayEdit = can("edit");

  const refreshAll = () => {
    d.reload();
    reloadList();
  };

  if (d.loading) return <LoadingRow label={tr("Loading jurisdiction…")} />;
  if (d.error || !d.data)
    return <ErrorState message={d.error ?? tr("Jurisdiction not found.")} />;

  const j = d.data;
  const name = String(j.name ?? "");
  const codes = Array.isArray(j.tax_codes) ? j.tax_codes : [];
  const groups = groupByCode(codes);
  const groupsByKind = (k: Kind): [string, Code[]][] =>
    [...groups.entries()].filter(
      ([, vs]) => String(currentVersion(vs)?.kind ?? vs[0]?.kind) === k,
    );

  const unmapped = Array.isArray(j.unmapped_codes) ? j.unmapped_codes : [];
  // Keyed by code so a row can flag its own gap with the same verdict the banner
  // reports — one source, so the two can never say different things.
  const unmappedBy: UnmappedBy = new Map(unmapped.map((u) => [u.code, u.reason]));
  const active = j.is_active !== false;
  const currency = String(j.currency ?? "XAF");
  const countByKind = (k: Kind) => groupsByKind(k).length;
  const vatStd = currentVersion(
    groups.get("TVA_STD") ?? groupsByKind("VAT")[0]?.[1] ?? [],
  );
  const isStd = currentVersion(
    groups.get("IS_STD") ?? groupsByKind("INCOME")[0]?.[1] ?? [],
  );
  // D5: Deactivate exists only where the server would allow it.
  const mayDeactivate = mayEdit && active && codes.length === 0;

  async function setActive(next: boolean) {
    if (!next) {
      const ok = await confirm({
        title: tv("Deactivate {{name}}?", { name }),
        body: tr("It stays in the list as inactive. You can activate it again later."),
        confirmLabel: tr("Deactivate Jurisdiction"),
        cancelLabel: tr("Keep It Active"),
        destructive: true,
      });
      if (!ok) return;
    }
    setRowBusy(true);
    setRowError(null);
    try {
      await tenant(`/tax-jurisdictions/${id}/active`, {
        method: "POST",
        body: { active: next },
      });
      toast.success(
        next
          ? tv("Jurisdiction {{name}} is active again.", { name })
          : tv("Jurisdiction {{name}} deactivated.", { name }),
      );
      refreshAll();
    } catch (e) {
      setRowError(errMsg(e));
    } finally {
      setRowBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {confirmDialog}
      {/* Header card — same surface as the entity / party 360s. */}
      <div className="rounded-xl border bg-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="truncate text-lg font-semibold text-foreground">
                {name}
              </h3>
              {/* One vocabulary with the list's pill (TX-09). */}
              <Pill tone={(active ? "ok" : "mute") as Tone}>
                {active ? tr("Active") : tr("Inactive")}
              </Pill>
              <Pill tone="mute">{String(j.country_code ?? "")}</Pill>
              <Pill tone="blue">{currency}</Pill>
            </div>
          </div>
          {(mayAdd || mayEdit) && (
            <div className="flex flex-wrap items-center gap-2">
              {mayAdd && (
                <Button size="sm" onClick={() => setAddOpen(true)}>
                  {tr("Add Code")}
                </Button>
              )}
              {mayEdit && (
                <Button size="sm" variant="outline" onClick={() => setEditOpen(true)}>
                  {tr("Edit")}
                </Button>
              )}
              {mayEdit && !active && (
                <Button size="sm" loading={rowBusy} onClick={() => void setActive(true)}>
                  {tr("Activate")}
                </Button>
              )}
              {mayDeactivate && (
                <Button
                  size="sm"
                  variant="outline"
                  loading={rowBusy}
                  onClick={() => void setActive(false)}
                >
                  {tr("Deactivate")}
                </Button>
              )}
              {mayEdit && active && codes.length > 0 && (
                <span className="text-sm text-muted-foreground">
                  {tr("Stays active while it has tax codes.")}
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      {rowError && <ErrorState message={rowError} />}

      {/* ── The gap, named, at the top ──────────────────────────────────────
          Meeting 7, 01:25:15. Twelve of twenty-one seeded codes were mapped on
          one side only or pointed at a non-postable heading, and the only place
          that was visible was inside the Amend dialog, one code at a time. It is
          here now, and it opens with the jurisdiction. */}
      {unmapped.length > 0 && (
        <Callout
          tone="bad"
          title={
            unmapped.length === 1
              ? tr("1 tax code is not fully mapped")
              : tv("{{count}} tax codes are not fully mapped", { count: unmapped.length })
          }
        >
          {tr("A code names the account it debits and the account it credits, and both must be postable accounts. Open the code's family below and use Amend Rate to fill it in.")}
          <ul className="mt-2 space-y-0.5">
            {unmapped.map((u) => (
              <li key={u.tax_code_id} className="num text-sm">
                {u.code}
                <span className="text-muted-foreground">
                  {": "}
                  {u.reason === "MISSING"
                    ? u.posts_debit_account
                      ? tr("credit account missing")
                      : u.posts_credit_account
                        ? tr("debit account missing")
                        : tr("both accounts missing")
                    : tr("points at a heading, not a postable account")}
                </span>
              </li>
            ))}
          </ul>
        </Callout>
      )}

      {codes.length === 0 && (
        <Callout tone="warn" title={tr("No tax codes yet")}>
          {tr("Invoices in this jurisdiction cannot post until it has tax codes. Add the standard ones (TVA_STD, IS_STD, the withholding and payroll codes) to start.")}
        </Callout>
      )}

      <KpiRow stack>
        <KpiTile
          label={tr(KPI_LABEL.all)}
          value={num(groups.size)}
          onClick={() => setDrill("all")}
        />
        <KpiTile
          label={tr(KPI_LABEL.vat)}
          value={
            percentFmt(vatStd?.rate_percent as number | null | undefined)
          }
          tone="info"
        />
        <KpiTile
          label={tr(KPI_LABEL.income)}
          value={
            percentFmt(isStd?.rate_percent as number | null | undefined)
          }
          tone="info"
        />
        <KpiTile
          label={tr(KPI_LABEL.WHT)}
          value={num(countByKind("WHT"))}
          onClick={() => setDrill("WHT")}
        />
        <KpiTile
          label={tr(KPI_LABEL.PAYROLL)}
          value={num(countByKind("PAYROLL"))}
          onClick={() => setDrill("PAYROLL")}
        />
      </KpiRow>
      {drill && (
        <TaxCodesDrill
          kind={drill}
          jurisdiction={name}
          groups={drill === "all" ? [...groups.entries()] : groupsByKind(drill)}
          onClose={() => setDrill(null)}
        />
      )}

      {/* One row on a phone — see `section-tabs.tsx`. The counts ride as the
          badge. The ⓘ is pinned with the strip, as its `aside`: beside it in a
          flex row the strip could not stick at all. */}
        <SectionTabs
          label={tr("Tax Families")}
          value={tab}
          onChange={setTab}
          sticky
          className="mb-4"
          tabs={DOSSIER_TABS.map((t) => ({
            value: t,
            label: tabLabel(t),
            shortLabel: t === "Overview" ? undefined : tr(KIND_SHORT[t]),
            count:
              t !== "Overview" && countByKind(t) > 0 ? countByKind(t) : undefined,
          }))}
          // A sibling of the tabs, never inside one (§3.17).
          aside={
            <InfoHint label={tr("About tax rates")}>
              {tr("Rates are versioned. To change one for a new Finance Law, open its family and use Amend Rate. Earlier months keep the old rate.")}
            </InfoHint>
          }
        />

      {tab === "Overview" ? (
        <div className="space-y-4">
          {groups.size === 0 ? (
            <EmptyState title={tr("Nothing configured")} hint={tr("Add a tax code to begin.")} />
          ) : (
            <OverviewTable groups={groups} unmappedBy={unmappedBy} />
          )}
          <RecordDetails kind="tax_jurisdiction" id={id} readWith={d.data} />
        </div>
      ) : (
        <CodeGroupTable
          jurisdictionId={id}
          groups={groupsByKind(tab)}
          onAmend={(t) => setAmendTarget(t)}
          onChanged={refreshAll}
          unmapped={unmappedBy}
        />
      )}

      <CodeFormModal
        jurisdictionId={id}
        mode="add"
        open={addOpen}
        onClose={() => setAddOpen(false)}
        onDone={refreshAll}
      />
      <CodeFormModal
        jurisdictionId={id}
        mode="amend"
        target={amendTarget}
        open={!!amendTarget}
        onClose={() => setAmendTarget(null)}
        onDone={refreshAll}
      />
      <EditJurisdictionForm
        jurisdiction={{ id, name, currency }}
        open={editOpen}
        onClose={() => setEditOpen(false)}
        onSaved={refreshAll}
      />
    </div>
  );
}

/** Every code with the rate in force today: cards on a phone (TX-06). */
function OverviewTable({
  groups,
  unmappedBy,
}: {
  groups: Map<string, Code[]>;
  unmappedBy: UnmappedBy;
}) {
  const rows = [...groups.entries()].map(([key, versions]) => {
    const cur = currentVersion(versions);
    const k = String(cur?.kind ?? versions[0]?.kind ?? "OTHER") as Kind;
    return { key, cur, k };
  });
  return (
    <ResponsiveList
      items={rows}
      renderItem={(r) => (
        <RecordCard
          title={<span className="num">{r.key}</span>}
          subtitle={kindLabel(r.k)}
          meta={[
            [tr("Current Rate"), rateLabel(r.cur)],
            [tr("Applies To"), appliesLabel(r.cur)],
            [tr("Posts (Debit → Credit)"), <PostingCell key="p" c={r.cur} reason={unmappedBy.get(r.key)} />],
            [tr("Effective From"), dateFmt(r.cur?.effective_from)],
          ]}
        />
      )}
    >
      <Table>
        <THead>
          <TR>
            <TH>{tr("Code")}</TH>
            <TH>{tr("Family")}</TH>
            <TH>{tr("Current Rate")}</TH>
            <TH>{tr("Applies To")}</TH>
            <TH>{tr("Posts (Debit → Credit)")}</TH>
            <TH>{tr("Effective From")}</TH>
          </TR>
        </THead>
        <TBody>
          {rows.map((r) => (
            <TR key={r.key}>
              <TD className="num text-sm font-medium">{r.key}</TD>
              <TD className="text-sm">{kindLabel(r.k)}</TD>
              <TD className="text-sm">{rateLabel(r.cur)}</TD>
              <TD className="text-sm">{appliesLabel(r.cur)}</TD>
              <TD>
                <PostingCell c={r.cur} reason={unmappedBy.get(r.key)} />
              </TD>
              <TD className="text-sm">{dateFmt(r.cur?.effective_from)}</TD>
            </TR>
          ))}
        </TBody>
      </Table>
    </ResponsiveList>
  );
}

/* ───────────────────────────── the page ───────────────────────────────── */

type JurisdictionRow = Record<string, unknown> & { jurisdiction_id?: string };

export function TaxJurisdictionsPage() {
  const can = useCan("MOD-07");
  const reload = useRefresh();
  const { sort, ...order } = useListOrder("/tax-jurisdictions", "country_code", {
    also: [
      { by: "country_code", label: tr("Country"), as: "name" },
      { by: "name", label: tr("Name"), as: "name" },
    ],
  });
  const { rows, error, loading } = useList<JurisdictionRow>("/tax-jurisdictions?limit=200", { sort });
  const [createOpen, setCreateOpen] = React.useState(false);
  const [q, setQ] = React.useState("");

  const list = React.useMemo(() => rows ?? [], [rows]);
  // The open jurisdiction is in the address (`?open=<id>`, TX-05), so a link,
  // Back or a reload lands on it.
  const {
    record: selected,
    id: selId,
    open: select,
    openId,
    close,
    preselect,
  } = useRecordParam(list, (r) => String(r.jurisdiction_id), { param: "open" });
  const filtered = q
    ? list.filter((r) =>
        `${String(r.name ?? "")} ${String(r.country_code ?? "")}`
          .toLowerCase()
          .includes(q.toLowerCase()),
      )
    : list;
  // Opens the first jurisdiction beside a desktop's detail pane — never on a
  // phone, where it is a full-screen sheet over the list (SplitPane onClose).
  React.useEffect(() => {
    if (!selId && list.length && isDesktopNow()) preselect(list[0]);
  }, [list, selId, preselect]);

  return (
    <section className={pageShell.wide}>
      <PageHeader
        eyebrow={<HubCrumb area="Master Data" to="/master" />}
        title={trc("Tax", "screen")}
        description={tr("Jurisdictions and their dated tax codes, which invoices, purchases and payroll post with.")}
        action={
          can("create") && (
            <Button onClick={() => setCreateOpen(true)}>{tr("New Jurisdiction")}</Button>
          )
        }
      />
      <HubTabs />

      {error ? (
        <ErrorState message={error} />
      ) : (
        <SplitPane
          storageKey="master.tax-jurisdictions"
          label={tr("Jurisdiction list width")}
          defaultSize={260}
          min={200}
          max={480}
          activeKind={tr("Tax jurisdiction")}
          active={!!selected}
          recordKey={selId}
          onClose={close}
          selectionInUrl
          sheetTitle={selected ? String(selected.name ?? "") : null}
        >
          <IndexPane>
            <Input
              placeholder={tr("Search jurisdiction…")}
              aria-label={tr("Search jurisdictions")}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <SortControl order={order} />
            <IndexList>
              {loading ? (
                <LoadingRow label={tr("Loading jurisdictions…")} />
              ) : list.length === 0 ? (
                <EmptyState
                  className="p-4"
                  title={tr("No jurisdictions yet")}
                  hint={can("create") ? tr("Create one to start adding tax codes.") : undefined}
                />
              ) : filtered.length === 0 ? (
                <EmptyState
                  className="p-4"
                  title={tv("Nothing matches “{{q}}”.", { q })}
                  action={
                    <Button size="sm" variant="outline" onClick={() => setQ("")}>
                      {tr("Clear Search")}
                    </Button>
                  }
                />
              ) : (
                filtered.map((r) => {
                  const id = String(r.jurisdiction_id);
                  const active = r.is_active !== false;
                  return (
                    <IndexRow
                      key={id}
                      selected={id === selId}
                      onClick={() => select(r)}
                      changedAt={r.changed_at}
                      className="items-center justify-between gap-2"
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-medium">
                          {String(r.name ?? "")}
                        </span>
                        <span className="micro text-muted-foreground">
                          {String(r.country_code ?? "")} ·{" "}
                          {String(r.currency ?? "")}
                        </span>
                      </span>
                      <Pill tone={active ? "ok" : "mute"}>
                        {active ? tr("Active") : tr("Inactive")}
                      </Pill>
                    </IndexRow>
                  );
                })
              )}
            </IndexList>
          </IndexPane>
          {selected ? (
            <JurisdictionDossier id={String(selected.jurisdiction_id)} />
          ) : (
            <EmptyState
              title={tr("No jurisdiction selected")}
              hint={tr("Choose a jurisdiction from the list, or create one to start adding tax codes.")}
            />
          )}
        </SplitPane>
      )}

      <NewJurisdictionForm
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(newId) => {
          reload();
          if (newId) openId(newId);
        }}
      />
    </section>
  );
}
