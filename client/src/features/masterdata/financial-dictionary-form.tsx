/**
 * Financial dictionary — the create/edit wizard.
 *
 * UX per the spec's long-form playbook: a 3-step wizard (Basic → Advanced →
 * Review) with a progress header, single-column top-labelled fields, inline
 * validation, segmented/chips/toggles for small choices, a Direction-prefiltered
 * SYSCOHADA account popover, and client-side autosave so a dropped session does
 * not lose typing. There is NO database draft (Q17): an item is only ever
 * persisted complete, with its OHADA mapping — the autosave is the browser's,
 * not the ledger's.
 *
 * Basic step alone is enough to create a valid item; Advanced + Review are
 * optional passes. Required fields all live in Basic by design.
 */
import * as React from "react";
import { readerName } from "@/lib/dict-label";
import { screenLang, tr, trc, tv } from "@/lib/i18n";
import { Modal, Field, Select } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Segmented } from "@/components/ui/segmented";
import { SearchSelect } from "@/components/ui/search-select";
import { Pill } from "@/components/ui/pill";
import { ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { useResource, errMsg } from "@/lib/use-resource";
import { money } from "@/lib/format";
import { CurrencySelect } from "@/components/currency-select";
import * as api from "@/lib/masterdata-api";
import * as ops from "@/lib/operations-api";
import * as fin from "@/lib/finance-api";
import { useAuth } from "@/app/auth/auth-context";
import { PostingSuggestionPanel } from "./posting-suggestion";
import { dictionaryPosting, serviceScope } from "@shared";
import { withClears } from "@/lib/clear-on-edit";
import { InfoHint } from "@/components/ui/info-hint";
import { useConfirm } from "@/components/ui/use-confirm";
import { useCan } from "@/lib/route-access";
import { useBaseCurrency } from "@/lib/use-base-currency";
import {
  APPLICABILITY_LABEL,
  DIRECTION_LABEL,
  applicabilityLabel,
  categoryLabel,
  contextLabel,
  directionLabel,
  receiptLabel,
  refLabel,
  taxCodeLabel,
} from "./financial-dictionary-labels";

/**
 * What the edit may empty: the nullable optional text and picks. `currency`
 * is NOT NULL with a default, and the labels, category and direction are
 * required, so none of those is listed.
 */
const DICT_CLEARABLE = [
  "label_en",
  "description",
  "subcategory",
  "unit_of_measure",
  "provider_kind",
  "proof_source",
] as const;

type Ctx = api.PostingContext;
type RuleRow = {
  applies_context: Ctx;
  debit_account: string;
  credit_account: string;
  tax_code_id: string;
  is_disbursement: boolean;
};
type TierRow = { service_type_id: string; tier: api.Tier };

const DIRECTIONS: { value: api.Direction; label: string; letter: string }[] = [
  { value: "REVENUE", label: DIRECTION_LABEL.REVENUE, letter: "R" },
  { value: "EXPENSE", label: DIRECTION_LABEL.EXPENSE, letter: "E" },
  { value: "DISBURSEMENT", label: DIRECTION_LABEL.DISBURSEMENT, letter: "D" },
  { value: "ASSET", label: DIRECTION_LABEL.ASSET, letter: "A" },
];
const CATEGORIES = [
  "service",
  "disbursement",
  "overhead",
  "asset",
  "other",
] as const;
const CONTEXTS: Ctx[] = ["sale", "purchase", "disbursement"];
const APPLIC: { value: api.ApplicabilityMode; label: string }[] = [
  { value: "SERVICE_SCOPED", label: APPLICABILITY_LABEL.SERVICE_SCOPED },
  { value: "ANY_OPERATIONS", label: APPLICABILITY_LABEL.ANY_OPERATIONS },
  { value: "NON_OPERATIONAL", label: APPLICABILITY_LABEL.NON_OPERATIONAL },
];
const RECEIPT: api.ReceiptRequirement[] = [
  "NOT_REQUIRED",
  "CONDITIONALLY_REQUIRED",
  "ALWAYS_REQUIRED",
];
const DRAFT_KEY = "fd-wizard-draft-v1";

// Which SYSCOHADA class each account side naturally belongs to, so the picker
// opens already narrowed (removable). Class 6 charge, 7 revenue, 2 asset, 4 third-party.
function preferClass(
  ctx: Ctx,
  side: "debit" | "credit",
  direction: api.Direction,
): number | undefined {
  // A charge we only pass on clears through class 4 (4731) on every side.
  if (direction === "DISBURSEMENT") return 4;
  if (ctx === "sale") return side === "credit" ? 7 : 4;
  if (ctx === "purchase")
    return side === "debit" ? (direction === "ASSET" ? 2 : 6) : 4;
  return 4; // disbursement clears through class 4 (4731)
}

/**
 * SYSCOHADA normal balance from an account class. Classes 1 (capital) and 7
 * (revenue) are credit-normal; 2/3/5/6 (assets, stock, treasury, charges) are
 * debit-normal. Class 4 (third parties) genuinely goes both ways — a supplier
 * account is credit-normal and a client account is debit-normal — so the side
 * the user is filling in is the better guess there than any fixed default.
 */
function defaultBalance(cls: number, side: "debit" | "credit"): "D" | "C" {
  if (cls === 1 || cls === 7) return "C";
  if (cls === 2 || cls === 3 || cls === 5 || cls === 6) return "D";
  return side === "debit" ? "D" : "C";
}

/**
 * Mint a missing CoA leaf without leaving the wizard.
 *
 * WHY THIS IS A PANEL AND NOT A ONE-CLICK "add". A dictionary item cannot be
 * saved without its OHADA mapping, so hitting an account that does not exist
 * yet is a dead end — the user abandons a half-filled wizard, goes to MOD-06,
 * creates the account, and starts again. That is the gap this closes.
 *
 * But creating a chart-of-accounts row from a search term alone would be worse
 * than the dead end: `class` and `normal_balance` are not optional and are not
 * guessable from a label, and a wrong normal_balance silently reverses every
 * balance that account ever reports. So the panel DERIVES sane defaults from
 * the code (class = first digit, parent = longest existing ancestor, balance =
 * SYSCOHADA convention) and shows them for confirmation. Every field is
 * visible and editable before anything is written.
 *
 * Deliberately inline rather than a nested <Modal>: the wizard is already a
 * modal, and stacking a second dialog inside it breaks the focus trap.
 */
function NewAccountPanel({
  term,
  side,
  onCancel,
  onCreated,
}: {
  term: string;
  side: "debit" | "credit";
  onCancel: () => void;
  onCreated: (code: string) => void;
}) {
  const accounts = useResource(() => fin.listAccounts(), []);
  const looksLikeCode = /^\d{2,}$/.test(term.trim());
  const [code, setCode] = React.useState(looksLikeCode ? term.trim() : "");
  const [labelFr, setLabelFr] = React.useState(
    looksLikeCode ? "" : term.trim(),
  );
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);

  const cls = Number(code[0]) || 0;
  const valid =
    /^\d{2,}$/.test(code) && cls >= 1 && cls <= 9 && labelFr.trim().length > 0;
  const [balance, setBalance] = React.useState<"D" | "C" | "">("");
  const effectiveBalance: "D" | "C" = balance || defaultBalance(cls, side);

  // The FK needs a parent that EXISTS, so take the longest existing code that is
  // a strict prefix of the new one — "6272" under "627" if that exists, else
  // "62", else none. Guessing `code.slice(0, -1)` would fail on a gap.
  const parent = React.useMemo(() => {
    const rows = accounts.data || [];
    const candidates = rows
      .map((a) => String(a.code))
      .filter((c) => c.length < code.length && code.startsWith(c))
      .sort((a, b) => b.length - a.length);
    return candidates[0];
  }, [accounts.data, code]);

  const exists = (accounts.data || []).some((a) => String(a.code) === code);

  async function create() {
    setBusy(true);
    setErr(null);
    try {
      const row = await fin.createAccount({
        code: code.trim(),
        label_fr: labelFr.trim(),
        class: cls,
        normal_balance: effectiveBalance,
        is_postable: true, // a leaf is what the picker needs; a header cannot be posted to
        parent_code: parent,
      });
      onCreated(String(row.code));
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-2 rounded-lg border border-dashed bg-muted/30 p-3">
      <p className="mb-2 text-xs font-semibold text-foreground">
        {tr("New Account")}
      </p>
      <div className="grid gap-2 sm:grid-cols-2">
        <Field label={tr("Code")} required>
          <Input
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
            placeholder="6272"
            className="num"
          />
        </Field>
        <Field label={tr("Label (FR)")} required>
          <Input
            value={labelFr}
            onChange={(e) => setLabelFr(e.target.value)}
            placeholder="Frais de transit" // @french:keep the sample for the French label
          />
        </Field>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <Segmented
          label={tr("Normal balance")}
          value={effectiveBalance}
          onChange={(v) => setBalance(v as "D" | "C")}
          options={[
            { value: "D", label: tr("Debit") },
            { value: "C", label: tr("Credit") },
          ]}
        />
        <span className="micro">
          {[
            cls ? tv("Class {{n}}", { n: cls }) : "",
            parent ? tv("under {{code}}", { code: parent }) : tr("no parent account"),
            accounts.loading ? tr("checking the chart…") : "",
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </div>
      {exists && (
        <p className="mt-2 text-xs text-warn">
          {tv("{{code}} already exists. Pick it from the list instead.", { code })}
        </p>
      )}
      {err && (
        <div className="mt-2">
          <ErrorState message={err} />
        </div>
      )}
      <div className="mt-3 flex gap-2">
        <Button
          type="button"
          size="sm"
          loading={busy}
          disabled={!valid || exists}
          onClick={create}
        >
          {tr("Create and Select")}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          {tr("Cancel")}
        </Button>
      </div>
    </div>
  );
}

function AccountField({
  label,
  value,
  onChange,
  preferredClass,
  side,
  createRequest = null,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  preferredClass?: number;
  side: "debit" | "credit";
  /** An account the AI suggestion named and the chart lacks (meeting 6, F3):
   *  opens the "create account" panel pre-filled — never a silent mint. */
  createRequest?: string | null;
}) {
  const [restrict, setRestrict] = React.useState<boolean>(!!preferredClass);
  // The server lists what a rule may name, class included: the picker reads a
  // page at a time, and filtering that here left it empty (E2E-65).
  const path = `/chart-of-accounts?purpose=rule${restrict && preferredClass ? `&class=${preferredClass}` : ""}`;
  const [creating, setCreating] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (createRequest) setCreating(createRequest);
  }, [createRequest]);
  const toast = useToast();
  // Creating an account is a Chart of Accounts write (MOD-06 create): offered
  // only to a role the server would let do it (services audit FD-06).
  const canMint = useCan("MOD-06")("create");
  return (
    <Field label={label}>
      <SearchSelect
        path={path}
        value={value}
        label={label}
        placeholder={value || tr("Search account…")}
        getKey={(r) => String(r.code)}
        getLabel={(r) => `${r.code}: ${readerName(r.label_en as string, r.label_fr as string)}`.trim()}
        onSelect={(r) => onChange(String(r.code))}
        // Only reachable when the search returned nothing — SearchSelect gates
        // the "Add …" action on an empty result, so this never competes with
        // picking an account that already exists.
        onCreate={canMint ? (t) => setCreating(t) : undefined}
        createLabel={(t) => tv("Create Account “{{t}}”", { t })}
      />
      {creating !== null && canMint && (
        <NewAccountPanel
          term={creating}
          side={side}
          onCancel={() => setCreating(null)}
          onCreated={(code) => {
            setCreating(null);
            onChange(code);
            toast.success(tv("Account {{code}} created", { code }));
          }}
        />
      )}
      {preferredClass ? (
        <button
          type="button"
          onClick={() => setRestrict((v) => !v)}
          className="mt-1 text-xs text-muted-foreground underline"
        >
          {restrict
            ? tv("Showing class {{n}} only: browse all", { n: preferredClass })
            : tv("Show class {{n}} only", { n: preferredClass })}
        </button>
      ) : null}
    </Field>
  );
}

export function DictForm({
  row,
  onClose,
  onSaved,
  initialSuggestion = null,
}: {
  row: api.DictFull | null;
  onClose: () => void;
  onSaved: () => void;
  /** A suggestion to show beside the current posting — the posting review
   *  opens a mismatched line with it (meeting 6, F8). */
  initialSuggestion?: api.PostingSuggestion | null;
}) {
  const isNew = row === null;
  const toast = useToast();
  const { user } = useAuth();
  const can = useCan("MOD-05");
  const canMint = can("create", "MOD-06");
  // A price on create opens the line's standard expense rate, which the server
  // allows only with Expense Rates create (services audit FD-07).
  const canPrice = can("create", "MOD-10");
  const baseCurrency = useBaseCurrency();
  const [confirm, confirmElement] = useConfirm();
  // Its own switch, not the assistant's (meeting 6, F7).
  const aiPosting = user?.ai_features?.dictionary_posting === true;
  const services = useResource(
    () => ops.listServiceTypes({ includeInactive: false }),
    [],
  );
  const taxCodes = useResource(() => api.listSalesTaxCodes(), []);
  // A purchase rule recovers input VAT, which the sales list leaves out.
  const purchaseTaxCodes = useResource(
    () => api.listVatTaxCodes("purchases"),
    [],
  );
  const subcats = useResource(() => api.listDictRefs("SUBCATEGORY"), []);
  // Retired headings too, so a line still filed under one shows it as retired
  // instead of pretending it has none (services audit FD-04).
  const headings = useResource(
    () => api.listDictRefs("CLIENT_HEADING", true),
    [],
  );
  const units = useResource(() => api.listDictRefs("UNIT"), []);
  const proofSources = useResource(() => api.listDictRefs("PROOF_SOURCE"), []);
  const providers = useResource(() => api.listDictRefs("PROVIDER_KIND"), []);

  const [step, setStep] = React.useState(1);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // One flat state object → trivial autosave.
  const [f, setF] = React.useState(() => ({
    label_fr: row?.label_fr ?? "",
    label_en: row?.label_en ?? "",
    description: row?.description ?? "",
    category: row?.category ?? "service",
    direction: (row?.direction ?? "REVENUE") as api.Direction,
    applicability_mode: (row?.applicability_mode ??
      "ANY_OPERATIONS") as api.ApplicabilityMode,
    subcategory: row?.subcategory ?? "",
    client_heading_ref_id: row?.client_heading_ref_id ?? "",
    unit_of_measure: row?.unit_of_measure ?? "",
    default_price: row?.default_price != null ? String(row.default_price) : "",
    currency: row?.currency ?? "",
    provider_kind: row?.provider_kind ?? "",
    proof_source: row?.proof_source ?? "",
    pricing_mode: (row?.pricing_mode ?? "FLAT") as api.PricingMode,
    is_billable: row?.is_billable ?? true,
    is_disbursement: row?.is_disbursement ?? false,
    requires_justification: row?.requires_justification ?? false,
    receipt_requirement: (row?.receipt_requirement ??
      "NOT_REQUIRED") as api.ReceiptRequirement,
    disbursement_vat_transparent: row?.disbursement_vat_transparent ?? true,
  }));
  const set = (patch: Partial<typeof f>) => setF((s) => ({ ...s, ...patch }));

  /*
   * The AI-suggested OHADA posting (meeting 6, F3 / F8).
   *
   * Asked once the label and category are filled, and again only when the
   * label, the category or a CHOSEN direction changes — not per keystroke
   * (debounced, and the question key is remembered). The direction is part of
   * the question only once the person has picked one; until then the answer
   * proposes it. On a new line the suggestion pre-fills an untouched posting;
   * on an edit (a changed direction) it is shown beside the current posting
   * to accept or not. Nothing is saved without the person pressing Save.
   */
  const [directionChosen, setDirectionChosen] = React.useState(!isNew);
  const [suggestion, setSuggestion] =
    React.useState<api.PostingSuggestion | null>(initialSuggestion);
  const [suggesting, setSuggesting] = React.useState(false);
  const [suggestError, setSuggestError] = React.useState<string | null>(null);
  const [applied, setApplied] = React.useState<api.PostingSuggestion | null>(
    null,
  );
  const [checked, setChecked] = React.useState(false);
  const [mintRequest, setMintRequest] = React.useState<{
    i: number;
    side: "debit" | "credit";
    code: string;
  } | null>(null);
  const askedKey = React.useRef<string>("");

  const [rules, setRules] = React.useState<RuleRow[]>(
    (row?.posting_rules || []).map((r) => ({
      applies_context: r.applies_context,
      debit_account: r.debit_account ?? "",
      credit_account: r.credit_account ?? "",
      tax_code_id: r.tax_code_id ?? "",
      is_disbursement: !!r.is_disbursement,
    })),
  );
  const [tiers, setTiers] = React.useState<TierRow[]>(
    (row?.service_tiers || []).map((t) => ({
      service_type_id: t.service_type_id,
      tier: t.tier,
    })),
  );
  React.useEffect(() => {
    if (rules.length === 0)
      setRules([
        {
          applies_context: "sale",
          debit_account: "",
          credit_account: "",
          tax_code_id: "",
          is_disbursement: false,
        },
      ]);
  }, [rules.length]);

  // Autosave (new items only) — restore on mount, persist on change, clear on exit.
  React.useEffect(() => {
    if (!isNew) return;
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      if (raw) {
        const d = JSON.parse(raw);
        if (d.f) setF((s) => ({ ...s, ...d.f }));
        if (Array.isArray(d.rules) && d.rules.length) setRules(d.rules);
        if (Array.isArray(d.tiers)) setTiers(d.tiers);
      }
    } catch {
      /* @silent:parse — a malformed draft starts the form empty */
    }
  }, [isNew]);
  React.useEffect(() => {
    if (!isNew) return;
    const h = setTimeout(() => {
      try {
        localStorage.setItem(DRAFT_KEY, JSON.stringify({ f, rules, tiers }));
      } catch {
        /* @silent:storage — over quota, the draft is simply not kept */
      }
    }, 400);
    return () => clearTimeout(h);
  }, [isNew, f, rules, tiers]);
  const clearDraft = () => {
    try {
      localStorage.removeItem(DRAFT_KEY);
    } catch {
      /* @silent:storage — nothing to clear */
    }
  };

  const setRule = (i: number, patch: Partial<RuleRow>) =>
    setRules((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  // A new rule takes a context no rule has yet: two rules of one context are
  // refused (services audit FD-02), so offering one would be a dead end.
  const addRule = () =>
    setRules((rs) => [
      ...rs,
      {
        applies_context:
          CONTEXTS.find((c) => !rs.some((r) => r.applies_context === c)) ??
          "purchase",
        debit_account: "",
        credit_account: "",
        tax_code_id: "",
        is_disbursement: f.direction === "DISBURSEMENT",
      },
    ]);
  const delRule = (i: number) =>
    setRules((rs) => (rs.length === 1 ? rs : rs.filter((_, j) => j !== i)));

  const rulesBlank = rules.every((r) => !r.debit_account && !r.credit_account);
  const sameAsApplied =
    !!applied &&
    rules.length === applied.rules.length &&
    rules.every(
      (r, i) =>
        r.applies_context === applied.rules[i].applies_context &&
        r.debit_account === (applied.rules[i].debit_account ?? "") &&
        r.credit_account === (applied.rules[i].credit_account ?? ""),
    );

  function applySuggestion(s: api.PostingSuggestion) {
    if (!directionChosen)
      set({ direction: s.direction, is_disbursement: s.is_disbursement });
    else set({ is_disbursement: s.is_disbursement });
    setRules(
      s.rules.map((r) => ({
        applies_context: r.applies_context,
        debit_account: r.debit_account ?? "",
        credit_account: r.credit_account ?? "",
        tax_code_id: r.tax_code_id ?? "",
        is_disbursement: r.is_disbursement,
      })),
    );
    setApplied(s);
    setChecked(false);
  }

  const ask = React.useCallback(
    async (fresh: boolean) => {
      const label_fr = f.label_fr.trim();
      const label_en = f.label_en.trim();
      // An edit asks only when the direction changed (F8 "editing a line").
      const direction = directionChosen ? f.direction : null;
      // The API's own request shape: a question it would refuse is not asked
      // (a one-letter label, a category it does not know).
      const question = dictionaryPosting.request.safeParse({
        label_fr: label_fr || label_en,
        label_en: label_en || null,
        category: f.category,
        direction,
        // A billable line is suggested its Sale rule too (decision D4).
        is_billable: f.is_billable,
        fresh: fresh || undefined,
        language: screenLang(),
      });
      if (!question.success) return;
      setSuggesting(true);
      setSuggestError(null);
      try {
        const s = await api.suggestDictPosting(question.data);
        setSuggestion(s);
        // A new line's untouched posting is pre-filled; anything a person
        // has typed is left alone and the suggestion offered beside it.
        if (isNew && (rulesBlank || sameAsApplied)) applySuggestion(s);
      } catch (e) {
        setSuggestError(errMsg(e));
      } finally {
        setSuggesting(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the inputs are the question key below
    [
      f.label_fr,
      f.label_en,
      f.category,
      f.direction,
      f.is_billable,
      directionChosen,
      isNew,
      rulesBlank,
      sameAsApplied,
    ],
  );

  // A billable line with no Sale rule cannot be saved (decision D4), so an
  // edit in that state asks the AI for the posting even with its direction
  // unchanged: "Use this posting" then fills what Save needs.
  const needsSale =
    f.is_billable && !dictionaryPosting.hasSaleRule(rules);

  React.useEffect(() => {
    if (!aiPosting) return;
    const label = f.label_en.trim() || f.label_fr.trim();
    if (label.length < 3 || !f.category) return;
    if (!isNew && f.direction === row?.direction && !needsSale) return;
    const key = [
      f.label_fr.trim().toLowerCase(),
      f.label_en.trim().toLowerCase(),
      f.category,
      directionChosen ? f.direction : "*",
      f.is_billable ? "billable" : "",
    ].join("|");
    if (key === askedKey.current) return;
    const h = setTimeout(() => {
      askedKey.current = key;
      void ask(false);
    }, 900);
    return () => clearTimeout(h);
  }, [
    aiPosting,
    f.label_fr,
    f.label_en,
    f.category,
    f.direction,
    directionChosen,
    isNew,
    row?.direction,
    needsSale,
    f.is_billable,
    ask,
  ]);

  // A low-confidence posting carries "Check this one" until a person confirms it.
  const unconfirmed =
    !!applied && applied.check_needed && sameAsApplied && !checked;

  const codeLetter =
    DIRECTIONS.find((d) => d.value === f.direction)?.letter ?? "X";
  // A direction change on an edit gives the line the next free code of its
  // new letter (services audit FD-09): shown, and confirmed on Save.
  const recoded = !isNew && !!row && f.direction !== row.direction;

  // Validation — everything required lives in Basic.
  const scoped = f.applicability_mode === "SERVICE_SCOPED";
  const overhead = f.applicability_mode === "NON_OPERATIONAL";
  /*
   * The services are sent only when someone changed them (E2E-67). This form
   * used to send an empty list for every line open to any operation, and the
   * server took it at its word: correcting an account took the line off all its
   * services, and Suggest Charges stopped offering it.
   */
  const savedTiers = row?.service_tiers || [];
  const asTierList = (rows: TierRow[]) =>
    rows.map((t) => ({ service_type_id: t.service_type_id, tier: t.tier }));
  const tierKey = (rows: TierRow[]) =>
    rows.map((t) => `${t.service_type_id}:${t.tier}`).sort().join();
  const servicesToSend = overhead
    ? isNew || !savedTiers.length
      ? undefined
      : []
    : tierKey(tiers) === tierKey(savedTiers)
      ? undefined
      : asTierList(tiers);
  const rulesComplete = rules.every((r) => r.debit_account && r.credit_account);
  // The shared rules (packages/shared): one rule per context, and a Sale rule
  // on a billable line. The empty-account case is the fields' own red state.
  const postingProblems = dictionaryPosting
    .postingProblems({ is_billable: f.is_billable, posting_rules: rules })
    .filter(
      (m) =>
        m !== dictionaryPosting.RULE_MESSAGES.accounts &&
        m !== dictionaryPosting.RULE_MESSAGES.none,
    );
  const basicValid =
    !!f.label_fr &&
    !!f.category &&
    !!f.direction &&
    rules.length > 0 &&
    rulesComplete &&
    postingProblems.length === 0 &&
    (!scoped || tiers.length > 0);
  const canSave = basicValid && !busy && !unconfirmed;

  function payload(): api.DictInput {
    return {
      label_fr: f.label_fr.trim(),
      label_en: f.label_en.trim() || undefined,
      description: f.description.trim() || undefined,
      category: f.category as api.DictInput["category"],
      direction: f.direction,
      applicability_mode: f.applicability_mode,
      subcategory: f.subcategory || undefined,
      // Sent only when it changed (services audit FD-04): a line filed under a
      // heading that has since been retired still saves. null (not undefined)
      // on an edit, so clearing the heading is saved.
      client_heading_ref_id: isNew
        ? f.client_heading_ref_id || undefined
        : f.client_heading_ref_id === (row?.client_heading_ref_id ?? "")
          ? undefined
          : f.client_heading_ref_id || null,
      unit_of_measure: f.unit_of_measure || undefined,
      // A price is only ever sent on CREATE, where the server opens it as the
      // line's standard expense rate. After that the price lives on Expense
      // rates (and the overview's pencil), not on this form (14120).
      default_price:
        !isNew || !canPrice || f.default_price === ""
          ? undefined
          : Number(f.default_price),
      currency: f.currency || (isNew ? baseCurrency : undefined),
      provider_kind: f.provider_kind || undefined,
      proof_source: f.proof_source || undefined,
      pricing_mode: f.pricing_mode,
      is_billable: f.is_billable,
      is_disbursement:
        f.direction === "DISBURSEMENT" ? true : f.is_disbursement,
      requires_justification: f.requires_justification,
      receipt_requirement: f.receipt_requirement,
      // Only a disbursement passes a supplier's VAT through; the box is
      // hidden on other lines, so its default must not be saved on them.
      disbursement_vat_transparent:
        f.direction === "DISBURSEMENT" ? f.disbursement_vat_transparent : false,
      posting_rules: rules.map((r) => ({
        applies_context: r.applies_context,
        debit_account: r.debit_account || undefined,
        credit_account: r.credit_account || undefined,
        tax_code_id: r.tax_code_id || undefined,
        is_disbursement: r.is_disbursement,
      })),
      service_tiers: servicesToSend,
      // Where the posting came from, for the audit trail: the server compares
      // it with what is saved and records "accepted" or "changed" (F3).
      posting_suggestion: applied
        ? {
            source: applied.source,
            model: applied.model,
            cache_entry_id: applied.cache_entry_id,
            confidence: applied.confidence,
            direction: applied.direction,
            suggested_rules: applied.rules.map((r) => ({
              applies_context: r.applies_context,
              debit_account: r.debit_account,
              credit_account: r.credit_account,
            })),
            checked,
          }
        : undefined,
    };
  }

  async function submit() {
    if (!basicValid) {
      setStep(1);
      return;
    }
    if (
      recoded &&
      !(await confirm({
        title: tr("Give this line a new code?"),
        body: tv(
          "Changing the direction to {{direction}} moves {{code}} to the next free #{{letter}} code.",
          {
            direction: directionLabel(f.direction),
            code: row?.code ?? "",
            letter: codeLetter,
          },
        ),
        confirmLabel: tr("Change Direction"),
        cancelLabel: tr("Keep the Code"),
      }))
    )
      return;
    // An overhead never goes on a file, so it leaves the services that offer it
    // today. Said, and confirmed, before it is saved.
    if (
      overhead &&
      savedTiers.length > 0 &&
      !(await confirm({
        title: tr("Take this line off its services?"),
        body: tv(
          "Suggest Charges offers it today on {{services}}. An overhead is never offered on a file, so saving takes it off them.",
          {
            services: savedTiers
              .map((t) => readerName(t.name_en, t.name_fr))
              .join(", "),
          },
        ),
        confirmLabel: tr("Take It Off and Save"),
        cancelLabel: tr("Keep Editing"),
      }))
    )
      return;
    setBusy(true);
    setError(null);
    try {
      if (isNew) await api.createDict(payload());
      else
        // An emptied box is sent as null, or the update (which merges onto the
        // stored row) would keep the old value (see clear-emptied.ts).
        await api.updateDict(
          row!.dictionary_item_id,
          withClears(payload(), row, DICT_CLEARABLE),
        );
      clearDraft();
      toast.success(isNew ? tr("Dictionary item created") : tr("Changes saved"));
      onSaved();
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  const serviceRows = services.data || [];
  // B1 (class E — degraded read). listSalesTaxCodes now returns
  // { codes, degraded, failed_jurisdictions }; unwrap the codes here and
  // surface the degradation warning below the picker rather than silently
  // shipping a shorter list.
  const taxRows = taxCodes.data?.codes || [];
  const purchaseTaxRows = purchaseTaxCodes.data?.codes || [];
  const taxRowsFor = (ctx: Ctx) =>
    ctx === "purchase" ? purchaseTaxRows : taxRows;
  const taxDegraded =
    taxCodes.data?.degraded === true ||
    purchaseTaxCodes.data?.degraded === true;
  const STEPS = [tr("Basics"), tr("Details"), trc("Review", "step")];
  // X-06: a new line is priced in the company's base currency, not XAF.
  const currency = f.currency || baseCurrency;

  return (
    <Modal
      open
      onClose={() => {
        clearDraft();
        onClose();
      }}
      size="lg"
      title={
        isNew
          ? tr("New Dictionary Item")
          : tv("Edit {{code}}", { code: row?.code ?? "" })
      }
      description={tr(
        "A priced line with its OHADA posting rules: the single source every quote, invoice and costing reads.",
      )}
    >
      {/* Progress */}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {STEPS.map((s, i) => (
          <button
            key={s}
            type="button"
            onClick={() => setStep(i + 1)}
            className={`flex items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold ${step === i + 1 ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
          >
            <span className="grid h-4 w-4 place-items-center rounded-full border text-[10px]">
              {i + 1}
            </span>
            {s}
          </button>
        ))}
        <span className="ml-auto num text-xs text-muted-foreground">
          {tr("Code")}{" "}
          {isNew
            ? `#${codeLetter}•••`
            : recoded
              ? tv("{{code}}, becomes #{{letter}}•••", {
                  code: row?.code ?? "",
                  letter: codeLetter,
                })
              : row?.code}
        </span>
      </div>

      <div className="max-h-[62vh] space-y-4 overflow-auto pr-1">
        {step === 1 && (
          <>
            <Field
              label={trc("Direction", "line")}
              about={tr("Sets the code letter and prefilters the account picker.")}
            >
              <Segmented
                label={trc("Direction", "line")}
                value={f.direction}
                onChange={(v) => {
                  setDirectionChosen(true);
                  set({ direction: v });
                }}
                options={DIRECTIONS.map((d) => ({
                  value: d.value,
                  label: trc(d.label, "line"),
                }))}
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={tr("Name (FR)")} required>
                <Input
                  value={f.label_fr}
                  onChange={(e) => set({ label_fr: e.target.value })}
                  placeholder="Frais portuaires (THC)" // @french:keep the sample for the French name
                />
              </Field>
              <Field label={tr("Name (EN)")}>
                <Input
                  value={f.label_en}
                  onChange={(e) => set({ label_en: e.target.value })}
                  placeholder="Port charges (THC)" // @french:keep the sample for the English name
                />
              </Field>
              <Field label={tr("Category")} required>
                <Select
                  value={f.category}
                  onChange={(e) => set({ category: e.target.value })}
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {categoryLabel(c)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={tr("Sub-Category")}>
                <Select
                  value={f.subcategory}
                  onChange={(e) => set({ subcategory: e.target.value })}
                >
                  <option value="">—</option>
                  {(subcats.data || []).map((r) => (
                    <option key={r.code} value={r.code}>
                      {readerName(r.name_en, r.name_fr)}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            {/* 14130 — the family this line prints under on a quotation and an
                invoice. The costing keeps the detail; the client reads the
                family ("Customs Formalities"). A pricer can still move a line
                to another family on one document. */}
            <Field
              label={tr("Client Heading")}
              about={tr(
                "What the client reads on a quotation or invoice. Lines under one heading print as one line. What is taxed and what is paid on the client's behalf stand under the total.",
              )}
            >
              <Select
                value={f.client_heading_ref_id}
                onChange={(e) => set({ client_heading_ref_id: e.target.value })}
              >
                <option value="">{tr("Other Charges (no heading)")}</option>
                {(headings.data || [])
                  .filter(
                    (r) =>
                      r.is_active !== false ||
                      r.ref_id === row?.client_heading_ref_id,
                  )
                  .map((r) => (
                    <option key={r.ref_id} value={r.ref_id}>
                      {r.is_active === false
                        ? tv("{{name}} (retired)", {
                            name: readerName(r.name_en, r.name_fr),
                          })
                        : readerName(r.name_en, r.name_fr)}
                    </option>
                  ))}
              </Select>
            </Field>

            <Field
              label={tr("Applicability")}
              about={tr(
                "Where this line surfaces. Overhead / admin lines never appear in a service pick-list.",
              )}
            >
              <Segmented
                label={tr("Applicability")}
                value={f.applicability_mode}
                onChange={(v) => set({ applicability_mode: v })}
                options={APPLIC.map((a) => ({ ...a, label: tr(a.label) }))}
              />
            </Field>
            {!overhead && (
              <ServiceTiersEditor
                rows={tiers}
                setRows={setTiers}
                services={serviceRows}
                optional={!scoped}
              />
            )}

            {/* OHADA mapping — mandatory, so it lives in Basics. */}
            <div className="rounded-lg border p-3">
              <div className="mb-2 flex items-center justify-between">
                <div className="flex items-center gap-1">
                  <span className="text-sm font-semibold text-foreground">
                    {tr("OHADA Posting")}
                  </span>
                  <InfoHint label={tr("About OHADA Posting")}>
                    {tr(
                      "Every line maps to accounts before it can be saved: one rule per context, and a Sale rule when the line is billable.",
                    )}
                  </InfoHint>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={addRule}
                  disabled={rules.length >= CONTEXTS.length}
                >
                  {tr("+ Rule")}
                </Button>
              </div>
              {aiPosting && (suggestion || suggesting || suggestError) && (
                <div className="mb-3">
                  <PostingSuggestionPanel
                    suggestion={suggestion}
                    loading={suggesting}
                    error={suggestError}
                    applied={
                      !!applied && applied === suggestion && sameAsApplied
                    }
                    checked={checked}
                    onChecked={setChecked}
                    onApply={
                      suggestion ? () => applySuggestion(suggestion) : undefined
                    }
                    onSearchAgain={() => void ask(true)}
                    onMint={
                      canMint
                        ? (code, i, side) => setMintRequest({ i, side, code })
                        : undefined
                    }
                  />
                  {unconfirmed && (
                    <p className="mt-1 micro text-bad">
                      {tr(
                        "Tick “I checked this posting” before saving: the suggestion is low confidence.",
                      )}
                    </p>
                  )}
                </div>
              )}
              <div className="space-y-3">
                {rules.map((r, i) => (
                  <div key={i} className="rounded-md border bg-muted/30 p-2">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <Segmented
                        label={tr("Context")}
                        value={r.applies_context}
                        onChange={(v) =>
                          setRule(i, {
                            applies_context: v as Ctx,
                            // A sales VAT code is not a purchase one: a code
                            // the new side does not offer is cleared.
                            tax_code_id: taxRowsFor(v as Ctx).some(
                              (t) => t.tax_code_id === r.tax_code_id,
                            )
                              ? r.tax_code_id
                              : "",
                          })
                        }
                        options={CONTEXTS.map((c) => ({
                          value: c,
                          label: contextLabel(c),
                        }))}
                      />
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={rules.length === 1}
                        onClick={() => delRule(i)}
                        aria-label={tv("Remove the {{context}} Rule", {
                          context: contextLabel(r.applies_context),
                        })}
                      >
                        ✕
                      </Button>
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <AccountField
                        label={tr("Debit")}
                        side="debit"
                        value={r.debit_account}
                        createRequest={
                          mintRequest &&
                          mintRequest.i === i &&
                          mintRequest.side === "debit"
                            ? mintRequest.code
                            : null
                        }
                        onChange={(v) => setRule(i, { debit_account: v })}
                        preferredClass={preferClass(
                          r.applies_context,
                          "debit",
                          f.direction,
                        )}
                      />
                      <AccountField
                        label={tr("Credit")}
                        side="credit"
                        value={r.credit_account}
                        createRequest={
                          mintRequest &&
                          mintRequest.i === i &&
                          mintRequest.side === "credit"
                            ? mintRequest.code
                            : null
                        }
                        onChange={(v) => setRule(i, { credit_account: v })}
                        preferredClass={preferClass(
                          r.applies_context,
                          "credit",
                          f.direction,
                        )}
                      />
                      <Field
                        label={tr("Tax Code")}
                        about={
                          r.is_disbursement
                            ? tr("Disbursement lines carry no tax of ours.")
                            : undefined
                        }
                      >
                        <Select
                          value={r.tax_code_id}
                          disabled={r.is_disbursement}
                          onChange={(e) =>
                            setRule(i, { tax_code_id: e.target.value })
                          }
                        >
                          <option value="">{tr("None")}</option>
                          {taxRowsFor(r.applies_context).map((t) => (
                            <option key={t.tax_code_id} value={t.tax_code_id}>
                              {taxCodeLabel(t)}
                            </option>
                          ))}
                        </Select>
                        {taxDegraded && (
                          <p className="mt-1 text-[11px] text-[rgb(var(--warn))]">
                            {tr(
                              "Some jurisdictions' tax codes could not load, so this list is partial.",
                            )}
                          </p>
                        )}
                      </Field>
                      <div className="flex items-end">
                        <Checkbox
                          checked={r.is_disbursement}
                          onCheckedChange={(v) =>
                            setRule(i, {
                              is_disbursement: !!v,
                              tax_code_id: v ? "" : r.tax_code_id,
                            })
                          }
                          label={
                            <span className="text-xs">
                              {tr("Disbursement (pass-through)")}
                            </span>
                          }
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              {postingProblems.length > 0 && (
                <div className="mt-2 space-y-1" role="alert">
                  {postingProblems.map((m) => (
                    <p key={m} className="text-xs text-bad">
                      {tr(m)}
                    </p>
                  ))}
                </div>
              )}
            </div>

            {/* Compliance controls — Basic per Q4. */}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={tr("Receipt Requirement")}>
                <Select
                  value={f.receipt_requirement}
                  onChange={(e) =>
                    set({
                      receipt_requirement: e.target
                        .value as api.ReceiptRequirement,
                    })
                  }
                >
                  {RECEIPT.map((r) => (
                    <option key={r} value={r}>
                      {receiptLabel(r)}
                    </option>
                  ))}
                </Select>
              </Field>
              <div className="flex items-end gap-4">
                <Checkbox
                  checked={f.requires_justification}
                  onCheckedChange={(v) => set({ requires_justification: !!v })}
                  label={
                    <span className="text-sm">
                      {tr("Justification Required")}
                    </span>
                  }
                />
                <Checkbox
                  checked={f.is_billable}
                  onCheckedChange={(v) => set({ is_billable: !!v })}
                  label={<span className="text-sm">{tr("Billable")}</span>}
                />
              </div>
            </div>
          </>
        )}

        {step === 2 && (
          <>
            <Field label={tr("Description")}>
              <Textarea
                value={f.description}
                onChange={(e) => set({ description: e.target.value })}
                rows={2}
                placeholder={tr("Optional notes or definition")}
              />
            </Field>
            <Field
              label={tr("Pricing")}
              about={tr(
                "Formula-priced items (Demurrage, Storage…) are calculated by the Extra Charges Simulation module from a tariff; the Expense Rates tab still keeps a reference rate for them.",
              )}
            >
              <Segmented
                label={tr("Pricing")}
                value={f.pricing_mode}
                onChange={(v) => set({ pricing_mode: v as api.PricingMode })}
                options={[
                  { value: "FLAT", label: tr("Flat Rate Card") },
                  { value: "FORMULA", label: tr("Formula (Tariff-Based)") },
                ]}
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={tr("Unit of Measure")}>
                <Select
                  value={f.unit_of_measure}
                  onChange={(e) => set({ unit_of_measure: e.target.value })}
                >
                  <option value="">—</option>
                  {(units.data || []).map((r) => (
                    <option key={r.code} value={r.code}>
                      {readerName(r.name_en, r.name_fr)}
                    </option>
                  ))}
                </Select>
              </Field>
              {isNew && !canPrice ? null : isNew ? (
                <Field
                  label={tr("Standard Rate")}
                  about={tr(
                    "Optional. Saved as this line's standard expense rate from today. Leave it empty if the price is not known yet.",
                  )}
                >
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    className="num text-right"
                    value={f.default_price}
                    onChange={(e) => set({ default_price: e.target.value })}
                  />
                </Field>
              ) : (
                <Field
                  label={tr("Standard Rate")}
                  about={tr(
                    "Changed from the pencil on the overview or from Expense Rates, so the price has one home and a history.",
                  )}
                >
                  <p className="flex min-h-9 items-center text-sm text-foreground">
                    {row?.default_price != null
                      ? money(
                          Number(row.default_price),
                          row.default_price_currency || currency,
                        )
                      : tr("Not set")}
                  </p>
                </Field>
              )}
              <Field label={tr("Currency")}>
                <CurrencySelect
                  value={currency}
                  onChange={(v) => set({ currency: v })}
                  allowEmpty={false}
                  aria-label={tr("Currency")}
                />
              </Field>
              <Field
                label={tr("Provider Kind")}
                about={tr(
                  "For rate items: shipping line, customs, port authority.",
                )}
              >
                <Select
                  value={f.provider_kind}
                  onChange={(e) => set({ provider_kind: e.target.value })}
                >
                  <option value="">—</option>
                  {(providers.data || []).map((r) => (
                    <option key={r.code} value={r.code}>
                      {readerName(r.name_en, r.name_fr)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={tr("Proof Source")}>
                <Select
                  value={f.proof_source}
                  onChange={(e) => set({ proof_source: e.target.value })}
                >
                  <option value="">—</option>
                  {(proofSources.data || []).map((r) => (
                    <option key={r.code} value={r.code}>
                      {readerName(r.name_en, r.name_fr)}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            {(f.direction === "DISBURSEMENT" || f.is_disbursement) && (
              <Checkbox
                checked={f.disbursement_vat_transparent}
                onCheckedChange={(v) =>
                  set({ disbursement_vat_transparent: !!v })
                }
                label={
                  <span className="text-sm">
                    {tr("Show the upstream supplier VAT to the client")}{" "}
                    <span className="text-muted-foreground">
                      {tr("(pass-through, not retained by us)")}
                    </span>
                  </span>
                }
              />
            )}
          </>
        )}

        {step === 3 && (
          <div className="space-y-3 text-sm">
            <ReviewRow
              k={tr("Code")}
              v={
                isNew
                  ? `#${codeLetter}••• (${tr("auto")})`
                  : recoded
                    ? tv("{{code}}, becomes #{{letter}}•••", {
                        code: row?.code ?? "",
                        letter: codeLetter,
                      })
                    : row?.code
              }
            />
            <ReviewRow
              k={tr("Name")}
              v={`${f.label_fr}${f.label_en ? " · " + f.label_en : ""}`}
            />
            <ReviewRow
              k={tr("Direction / Category")}
              v={
                <>
                  <Pill tone="blue">{directionLabel(f.direction)}</Pill>{" "}
                  <span className="text-muted-foreground">
                    {categoryLabel(f.category)}
                    {f.subcategory
                      ? ` · ${refLabel(subcats.data, f.subcategory)}`
                      : ""}
                  </span>
                </>
              }
            />
            <ReviewRow
              k={tr("Applicability")}
              v={
                applicabilityLabel(f.applicability_mode) +
                (scoped
                  ? ` · ${tv("{{n}} service(s)", { n: tiers.length })}`
                  : "")
              }
            />
            <ReviewRow
              k={tr("Posting Rules")}
              v={
                <div className="space-y-0.5">
                  {rules.map((r, i) => (
                    <div key={i} className="num text-xs">
                      {contextLabel(r.applies_context)}:{" "}
                      {r.debit_account || "—"} → {r.credit_account || "—"}
                      {r.is_disbursement ? ` · ${tr("Disbursement")}` : ""}
                    </div>
                  ))}
                </div>
              }
            />
            <ReviewRow
              k={trc("Compliance", "line")}
              v={`${receiptLabel(f.receipt_requirement)}${f.requires_justification ? ` · ${tr("Justification Required")}` : ""}${f.is_billable ? ` · ${tr("Billable")}` : ""}`}
            />
            {isNew && canPrice && f.default_price ? (
              <ReviewRow
                k={tr("Standard Rate")}
                v={money(Number(f.default_price), currency)}
              />
            ) : null}
            {!basicValid && (
              <ErrorState
                message={
                  postingProblems[0]
                    ? tr(postingProblems[0])
                    : tr("Some required fields are missing: go back to Basics.")
                }
              />
            )}
          </div>
        )}
        {error && <ErrorState message={error} />}
      </div>

      <div className="mt-4 flex items-center justify-between border-t pt-4">
        <div>
          {step > 1 && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => setStep(step - 1)}
            >
              ← {tr("Back")}
            </Button>
          )}
        </div>
        <div className="flex gap-2">
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              clearDraft();
              onClose();
            }}
          >
            {tr("Cancel")}
          </Button>
          {step < 3 && (
            <Button
              type="button"
              variant="outline"
              onClick={() => setStep(step + 1)}
            >
              {tr("Next")} →
            </Button>
          )}
          <Button
            type="button"
            loading={busy}
            disabled={!canSave}
            onClick={submit}
          >
            {isNew ? tr("Create Item") : tr("Save Changes")}
          </Button>
        </div>
      </div>
      {confirmElement}
    </Modal>
  );
}

function ReviewRow({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[140px_1fr] gap-2 border-b pb-2">
      <span className="text-muted-foreground">{k}</span>
      <span className="text-foreground">{v}</span>
    </div>
  );
}

/** The groups a line can be put on in one press (CST-09). Land is road and
 *  rail; a storage or customs service is reached by All Services. */
const SERVICE_GROUPS: { label: string; modes: string[] | null }[] = [
  { label: "All Services", modes: null },
  { label: "All Sea", modes: ["SEA"] },
  { label: "All Air", modes: ["AIR"] },
  { label: "All Land", modes: ["ROAD", "RAIL"] },
];

function ServiceTiersEditor({
  rows,
  setRows,
  services,
  optional,
}: {
  rows: TierRow[];
  setRows: React.Dispatch<React.SetStateAction<TierRow[]>>;
  services: ops.ServiceType[];
  /** A line open to any operation: its services only say where Suggest Charges
   *  offers it by itself. It can be added to any file without one. */
  optional: boolean;
}) {
  const add = () => {
    const used = new Set(rows.map((r) => r.service_type_id));
    const next = services.find((s) => !used.has(s.service_type_id));
    if (next)
      setRows((rs) => [
        ...rs,
        // Optional until someone says otherwise: marking a line core is a
        // decision, and the default must not add it to every suggestion.
        { service_type_id: next.service_type_id, tier: "FULL" },
      ]);
  };
  const groups = SERVICE_GROUPS.map(({ label, modes }) => ({
    label,
    ids: services
      .filter((s) => !modes || modes.includes(serviceScope.modeOf(s)))
      .map((s) => s.service_type_id),
  })).filter((g) => g.ids.length > 0);
  const coreIds = new Set(
    rows.filter((r) => r.tier === "BASIC").map((r) => r.service_type_id),
  );
  // Core on every service of the group: the ones already here are ticked, the
  // missing ones added, and a service outside the group is left as it is.
  const applyCore = (ids: string[]) =>
    setRows((rs) => {
      const have = new Set(rs.map((r) => r.service_type_id));
      return [
        ...rs.map((r) =>
          ids.includes(r.service_type_id) ? { ...r, tier: "BASIC" as const } : r,
        ),
        ...ids
          .filter((id) => !have.has(id))
          .map((id) => ({ service_type_id: id, tier: "BASIC" as const })),
      ];
    });
  const nameOf = (r: TierRow) => {
    const s = services.find((x) => x.service_type_id === r.service_type_id);
    return s ? readerName(s.name_en, s.name_fr) : "";
  };
  return (
    <div className="rounded-lg border p-3">
      <div className="mb-2 flex items-center justify-between">
        <div className="flex items-center gap-1">
          <span className="text-sm font-semibold text-foreground">
            {optional ? tr("Suggested On") : tr("Service Types")}
          </span>
          {/* One tick, not three tiers (meeting 5, 01:42:48 — setting up
              Basic/Advanced/Full on every line was the burden). A core line
              is offered ticked by Suggest charges; every other mapped line is
              offered under "More charges". */}
          <InfoHint label={optional ? tr("About Suggested On") : tr("About Service Types")}>
            {optional
              ? `${tr("This line can be added to any file. On the services listed here, Suggest Charges also offers it by itself.")} `
              : ""}
            {tr(
              "Tick Core when this line belongs on almost every file of that service. Suggest charges offers it ticked. Other services list it under More charges.",
            )}{" "}
            {tr(
              "Apply as Core puts it on many services at once, ticked Core: all of them, or only sea, air or land (road and rail). Remove any you do not want before you save.",
            )}
          </InfoHint>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={add}
          disabled={rows.length >= services.length}
        >
          {tr("+ Service")}
        </Button>
      </div>
      {groups.length > 0 && (
        <div
          role="group"
          aria-label={tr("Apply as Core")}
          className="mb-3 flex flex-wrap items-center gap-2"
        >
          <span className="text-xs text-muted-foreground" aria-hidden>
            {tr("Apply as Core")}
          </span>
          {groups.map((g) => (
            <Button
              key={g.label}
              type="button"
              size="sm"
              variant="outline"
              onClick={() => applyCore(g.ids)}
              disabled={g.ids.every((id) => coreIds.has(id))}
            >
              {tr(g.label)} ({g.ids.length})
            </Button>
          ))}
        </div>
      )}
      {rows.length === 0 ? (
        <p className={optional ? "text-xs text-muted-foreground" : "text-xs text-bad"}>
          {optional
            ? tr("No service offers it by itself.")
            : tr("Add at least one service for a service-scoped line.")}
        </p>
      ) : (
        <div className="space-y-2">
          {rows.map((r, i) => (
            <div key={i} className="flex items-center gap-2">
              <Select
                value={r.service_type_id}
                onChange={(e) =>
                  setRows((rs) =>
                    rs.map((x, j) =>
                      j === i ? { ...x, service_type_id: e.target.value } : x,
                    ),
                  )
                }
                className="flex-1"
              >
                {services.map((s) => (
                  <option key={s.service_type_id} value={s.service_type_id}>
                    {readerName(s.name_en, s.name_fr)}
                  </option>
                ))}
              </Select>
              <Checkbox
                checked={r.tier === "BASIC"}
                onCheckedChange={(on) =>
                  setRows((rs) =>
                    rs.map((x, j) =>
                      j === i ? { ...x, tier: on ? "BASIC" : "FULL" } : x,
                    ),
                  )
                }
                label={
                  <span className="text-sm">
                    {tr("Core")}
                    <span className="sr-only">
                      {": "}
                      {nameOf(r)}
                    </span>
                  </span>
                }
              />
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}
                aria-label={tv("Remove {{service}}", {
                  service: nameOf(r) || tr("Service"),
                })}
              >
                ✕
              </Button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
