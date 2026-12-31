/**
 * The costing worksheet — a page on desktop, a sheet on a phone.
 *
 * ── WHY IT IS A ROUTE AND NO LONGER A MODAL ────────────────────────────────
 *
 * The costing was a `<Modal size="lg">` that could only be created, never
 * edited: `CostingForm` posted and closed, `CostingDetail` rendered read-only,
 * and the `PATCH /costings/:id` the API has always exposed had no caller at all.
 * A worksheet that carries a shipment strip, a fourteen-row grid, a VAT panel
 * and a workflow rail does not fit in a dialog, and a costing under review is
 * something a colleague should be able to be SENT — which needs an address.
 *
 * Same chrome as the operations file, the transit order and the delivery note
 * (FRONTEND_GUIDE §3.11): one body, a `<Record360Page>` for desktop and a
 * `<Dialog>` for phones, and the body renders from the RESPONSE because a sheet
 * opened from a pasted link has a uuid and nothing else.
 *
 * ── WHAT THE SCREEN IS FOR ─────────────────────────────────────────────────
 *
 * Pick the file, and the service type, the client, the carrier, the route and
 * the equipment all arrive with it. Press Suggest and the service's standard
 * charge set lands, priced. Fix the quantities and the two rates nobody could
 * know. Submit for approval: it goes straight into the Costing approval chain
 * (E2E-02, owner 17/12/2026; there is no validator and no Validate step any
 * more), and the sheet says whom it waits on. If they send it back it is a
 * draft again, with their reason on top: correct it and submit it again. If a
 * carrier bills you three weeks later, request an unlock, add the line, and the
 * approver sees exactly what moved.
 */
import { AccessLink } from "@/components/ui/access-link";
import * as React from "react";
import { useParams } from "react-router-dom";
import { Record360Page, Record360Header } from "@/components/record-360";
import { Dialog } from "@/components/ui/dialog";
import { RecordSheet, SHEET_ACTIONS } from "@/components/ui/record-sheet";
import { useSigningProof } from "@/components/signing/use-signing-proof";
import type { SigningProof } from "@/lib/signing-proof";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Field } from "@/components/ui/modal";
import { Callout } from "@/components/ui/callout";
import { Input } from "@/components/ui/input";
import { CurrencySelect } from "@/components/currency-select";
import { Segmented } from "@/components/ui/segmented";
import { ClientFamilies, FamilyBulkBar, FamilyPicker } from "@/components/client-families";
import {
  customFamilies,
  moveLines,
  useAnnouncer,
  useFamilyRegistry,
  useLineSelection,
  useNewFamily,
} from "@/lib/client-families-state";
import { Panel } from "@/components/ui/panel";
import { Pill, type Tone } from "@/components/ui/pill";
import { EmptyState } from "@/components/ui/states";
import { ScreenError } from "@/components/connection/screen-error";
import { SkeletonTable } from "@/components/ui/skeleton";
import { DraftBanner } from "@/components/ui/draft-banner";
import { useConfirm } from "@/components/ui/use-confirm";
import { usePrompt } from "@/components/ui/use-prompt";
import { useToast } from "@/components/ui/toast";
import { DocButton } from "@/components/doc-button";
import { RecordDetails } from "@/components/record-details";
import { ShipmentDetailsPanel } from "@/features/operations/shipment-details";
import { AskedShipmentPanel } from "./asked-shipment";
import { useFormDraft } from "@/lib/form-draft";
import { useDecimalsOf } from "@/lib/use-base-currency";
import { leaveQuestion, useLeaveGuard } from "@/lib/use-leave-guard";
import { useResource, useList, errMsg } from "@/lib/use-resource";
import { chargeRefusal, typePrices } from "@/lib/charge-refusal";
import { amount, money, dateFmt, dateTimeFmt } from "@/lib/format";
import { currentLocale, tr, trc, tv } from "@/lib/i18n";
import { costingName } from "@/lib/record-label";
import { readerName } from "@/lib/dict-label";
import { currencies as ccyLib } from "@shared";
import { listSalesTaxCodes } from "@/lib/masterdata-api";
import { defaultVat } from "@/lib/vat";
import * as api from "@/lib/costing-api";
import { LineGrid, VatPanel, TotalsFooter } from "./costing-lines";
import {
  BLANK_LINE,
  COSTING_BASE,
  computeTotals,
  lineKey,
  fromSaved,
  fromSuggestion,
  convertLines,
  noPrice,
  qtyText,
  stateLabel,
  stateTone,
  toPayload,
  toPrice,
  waitingWords,
  withVatDefault,
  type LineDraft,
} from "./costing-model";
import { SuggestDialog } from "./costing-suggest";
import { stoppedWords } from "@/lib/costing-request-api";
import { CreateQuotationButton } from "./create-quotation";
import { useCan, useCanMove } from "@/lib/route-access";
import { transitionActions } from "@praxis/shared";

const TONES: Record<string, Tone> = {
  DRAFT: "mute",
  SUBMITTED_FOR_VALIDATION: "warn",
  SUBMITTED_FOR_APPROVAL: "warn",
  APPROVED_LOCKED: "ok",
  UNLOCK_REQUESTED: "orange",
  REJECTED: "bad",
};
const tone = (s?: string | null): Tone => TONES[String(s || "")] || "mute";

/** Approved, so Create Quotation is offered (E2E-02). */
const APPROVED = new Set(["APPROVED_LOCKED", "UNLOCK_REQUESTED"]);

/* ── The amendment block ───────────────────────────────────────────────────── */

/**
 * What moved since the last approval.
 *
 * The point is that it is SHORT. An approver asked to re-approve a sheet after
 * an unlock should read three rows, not fourteen — so unchanged lines are
 * counted, never listed.
 */
function AmendmentBlock({
  a,
  currency,
  title,
  children,
}: {
  a: Omit<api.CostingAmendment, "since_revision" | "approved_at">;
  currency: string;
  title: string;
  /** What is said above the lines: which revision, or why it changes. */
  children: React.ReactNode;
}) {
  const now = (l: api.CostingAmendmentLine) => (l.price_missing ? tr("No price yet") : money(l.amount, currency));
  const row = (
    l: api.CostingAmendmentLine,
    kind: "added" | "changed" | "removed",
  ) => (
    <li
      key={`${kind}-${l.key}`}
      className="flex flex-wrap items-baseline gap-2 py-1"
    >
      <Pill
        tone={kind === "added" ? "ok" : kind === "removed" ? "bad" : "warn"}
      >
        {tr(
          kind === "added"
            ? "Added"
            : kind === "removed"
              ? "Removed"
              : "Changed",
        )}
      </Pill>
      <span className="text-sm text-foreground">{l.label}</span>
      <span className="num micro">
        {kind === "changed" && l.was_amount !== undefined && l.delta !== 0 ? `${money(l.was_amount, currency)} → ${now(l)}` : now(l)}
      </span>
      {!l.price_missing && l.delta !== 0 && (
        <span
          className={`num micro ${l.delta >= 0 ? "text-warn" : "text-ok"}`}
        >
          {l.delta >= 0 ? "+" : ""}
          {money(l.delta, currency)}
        </span>
      )}
    </li>
  );

  return (
    <Panel title={title}>
      {children}
      <ul className="divide-y">
        {a.changed.map((l) => row(l, "changed"))}
        {a.added.map((l) => row(l, "added"))}
        {a.removed.map((l) => row(l, "removed"))}
      </ul>
      <div className="mt-2 flex flex-wrap items-baseline gap-3 border-t pt-2">
        <span className="micro">
          {a.unchanged_count === 1
            ? tr("1 line unchanged")
            : tv("{{n}} lines unchanged", { n: a.unchanged_count })}
        </span>
        <span className="num text-sm text-foreground">
          {money(a.before_ht, currency)} → {money(a.after_ht, currency)}
        </span>
        <span className="num text-sm font-medium">
          {a.delta_ht >= 0 ? "+" : ""}
          {money(a.delta_ht, currency)}
          {a.delta_percent != null
            ? ` (${a.delta_percent > 0 ? "+" : ""}${a.delta_percent}%)`
            : ""}
        </span>
      </div>
    </Panel>
  );
}

/* ── Sent back by an approver ──────────────────────────────────────────────── */

/** Why it came back, on top of the sheet until it is submitted again. */
function SentBackNote({ back, mine }: { back: api.CostingReturn; mine: boolean }) {
  return (
    <Callout
      tone="warn"
      title={
        back.by_name
          ? tv("{{name}} sent this costing back", { name: back.by_name })
          : tr("An approver sent this costing back")
      }
    >
      {back.reason && <span className="block whitespace-pre-wrap break-words py-1">{back.reason}</span>}
      <span className="block text-muted-foreground">
        {back.at && <span className="num">{`${dateTimeFmt(back.at)} · `}</span>}
        {mine
          ? tr("Correct it, then submit it for approval again.")
          : tr("It is being corrected, then it goes for approval again.")}
      </span>
    </Callout>
  );
}

type Step = { key: string; label: string; who: string | null; at: string; reason?: string | null };

/** What was decided on the sheet, in order: a rejection stays in it, with its
 *  reason, after the costing is corrected and approved. */
function Trail({ steps, waiting }: { steps: Step[]; waiting: string | null }) {
  return (
    <Panel title={tr("Trail")}>
      {steps.length > 0 && (
        <dl className="space-y-2 text-sm">
          {steps.map((s) => (
            <div key={s.key} className="flex flex-wrap justify-between gap-x-2">
              <dt className="micro">{s.label}</dt>
              <dd className="text-right">
                {s.who}
                <span className="micro block">{dateTimeFmt(s.at)}</span>
              </dd>
              {s.reason && (
                <dd className="mt-1 w-full whitespace-pre-wrap break-words border-l-2 pl-2 text-foreground">{s.reason}</dd>
              )}
            </div>
          ))}
        </dl>
      )}
      {waiting && <p className={steps.length > 0 ? "micro mt-2" : "micro"}>{waiting}</p>}
    </Panel>
  );
}

/** What a new version changes on this line, for whoever decides it (CST-18). */
function ChangeMark({ line, currency }: { line: api.CostingNextVersion["lines"][number]; currency: string }) {
  if (!line.change) return null;
  if (line.change.kind === "ADDED") return <Pill tone="ok">{tr("Added")}</Pill>;
  const { was } = line.change;
  const moved = [
    was.qty !== Number(line.qty) && tv("Quantity was {{n}}", { n: qtyText(was.qty) }),
    was.unit_cost !== Number(line.unit_cost) && tv("Unit cost was {{amount}}", { amount: amount(was.unit_cost, currency) }),
    was.supplier_vat !== (Number(line.upstream_vat_amount) || 0) &&
      tv("Supplier's VAT was {{amount}}", { amount: amount(was.supplier_vat, currency) }),
    was.is_disbursement !== line.is_disbursement &&
      (was.is_disbursement ? tr("It was paid for the client") : tr("It was a cost of our own")),
  ].filter((s): s is string => Boolean(s));
  return (
    <>
      <Pill tone="warn">{tr("Changed")}</Pill>
      {moved.map((s) => (
        <span key={s}>{s}</span>
      ))}
    </>
  );
}

/* ── The body ──────────────────────────────────────────────────────────────── */

/** A long costing is document-sized; the shared cap would drop its rescue copy. */
const DRAFT_BYTES = 256 * 1024;
const keptHere = () =>
  tr("The lines you changed are not saved yet. This browser keeps a copy and offers it when you open the costing again.");

/** Whom a costing is for: its client, else the file or the request it prices. */
function whoFor(c: api.Costing): string | null | undefined {
  const priced = c.file || c.request;
  return priced?.client_name || priced?.ref;
}

export function CostingSheet360({
  id,
  variant = "page",
  onChanged,
  onUnsaved,
}: {
  id: string;
  variant?: "page" | "modal";
  onChanged?: () => void;
  /** Told when unsaved lines come and go, so the dialog around it can ask before closing. */
  onUnsaved?: (unsaved: boolean) => void;
}) {
  const res = useResource(() => api.getCosting(id), [id, currentLocale()]);
  const c = res.data;
  // Each step asks for its own grant, read from the maps the routes mount:
  // sending a costing on is the author's work, approving, rejecting and
  // granting an unlock are decisions.
  const mayMove = useCanMove("MOD-46", transitionActions.costingTransition);
  const mayUnlock = useCanMove("MOD-46", transitionActions.costingUnlock);
  // Changing the lines is `PATCH /costings/:id`, `edit` on MOD-46.
  const can = useCan("MOD-46");
  const vat = useResource(() => listSalesTaxCodes(), []);
  const vatCodes = React.useMemo(() => vat.data?.codes || [], [vat.data]);
  // Names for the trail (who validated an older sheet, who approved).
  const { rows: users } = useList<{
    user_id: string;
    full_name?: string | null;
    email?: string;
  }>("/costings/validators");

  const [confirm, confirmUi] = useConfirm();
  const [askReason, reasonUi] = usePrompt();
  const [confirmSign, signUi] = useSigningProof();
  const toast = useToast();
  const decimalsOf = useDecimalsOf();
  // Which slow action is running, so THAT button shows it is working and the
  // others wait (E2E-34: an eight second Validate with no busy sign).
  const [pending, setPending] = React.useState<string | null>(null);
  const busy = pending !== null;
  const [error, setError] = React.useState<string | null>(null);
  // What stopped an action is said on top of the sheet, and on a phone the
  // button is at the bottom of the screen: the reader is taken to it.
  const said = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (error) said.current?.scrollIntoView?.({ block: "center" });
  }, [error]);
  // Submitted while a charge had no price: its empty boxes are marked.
  const [markUnpriced, setMarkUnpriced] = React.useState(false);
  const [suggesting, setSuggesting] = React.useState(false);
  // The version whose approved sheet the reader asked for: a newer one is shown first again.
  const [inUse, setInUse] = React.useState<string | null>(null);

  // The edit buffer. Null until the sheet is loaded, then seeded once.
  const [lines, setLines] = React.useState<LineDraft[] | null>(null);
  const [remarks, setRemarks] = React.useState("");
  const [currency, setCurrency] = React.useState("XAF");
  // The sheet's ONE exchange rate: 1 <currency> = rate XAF. Every line is in
  // `currency`; there is no per-line currency (meeting 5). Kept as the typed
  // string so a half-typed "655." is not snapped to a number mid-edit.
  const [rateText, setRateText] = React.useState("1");
  const [rateSource, setRateSource] = React.useState<string | null>(null);
  const [dirty, setDirty] = React.useState(false);
  // "Detailed" is the costing; "By family" is what the client will read
  // (14130, meeting 5). Same lines, two views; families are set from the second.
  const [view, setView] = React.useState<"detailed" | "families">("detailed");
  // Meeting 6, G2: the order this sheet prints its families in (null = the
  // registry's), the lines ticked in either view, and the registry itself
  // for the detailed view's Family column.
  const [familyOrder, setFamilyOrder] = React.useState<string[] | null>(null);
  const selection = useLineSelection(lines?.length ?? 0);
  const registry = useFamilyRegistry();
  const [askFamily, askFamilyDialog] = useNewFamily();
  const [announce, announcer] = useAnnouncer();

  // A draft, which is where an approver who sends it back returns it.
  const correctable = c?.correctable ?? c?.status === "DRAFT";
  const editable = correctable && can("edit");

  React.useEffect(() => {
    if (!c) return;
    setLines((c.lines || []).map(fromSaved));
    setRemarks(c.remarks || "");
    setFamilyOrder(Array.isArray(c.family_order) && c.family_order.length ? c.family_order : null);
    setCurrency(c.currency || "XAF");
    setRateText(
      String(
        Number(c.exchange_rate_to_xaf) > 0 ? Number(c.exchange_rate_to_xaf) : 1,
      ),
    );
    setRateSource(null);
    setDirty(false);
  }, [c]);

  /*
   * Unsaved-work rescue (Q25).
   *
   * A DRAFT costing is already a server row, so the ordinary save path is the
   * PATCH below. This covers the gap that path cannot: the browser closing, a
   * tab crash, or a drop between edits. `useFormDraft` never restores silently
   * — it offers, through `<DraftBanner>` — which is what keeps it from becoming
   * the "autosave landing after a discard" defect CLAUDE.md records. And it
   * asks before the sheet is left (E2E-51).
   */
  const unsaved = Boolean(editable && dirty);
  const draftValues = React.useMemo(
    () => ({ lines, remarks, currency, rateText, familyOrder }),
    [lines, remarks, currency, rateText, familyOrder],
  );
  const draft = useFormDraft({
    key: `costing:${id}`,
    values: draftValues,
    label: c ? costingName(c.doc_number, whoFor(c)) : tr("Costing sheet"),
    enabled: Boolean(editable && lines),
    changed: unsaved,
    maxBytes: DRAFT_BYTES,
  });
  // A copy with no line and no remark has nothing to bring back.
  const kept = draft.pending && (draft.pending.values.lines?.length || draft.pending.values.remarks?.trim()) ? draft.pending : null;
  const leaveDialog = useLeaveGuard(unsaved, keptHere());
  React.useEffect(() => onUnsaved?.(unsaved), [onUnsaved, unsaved]);

  const { reload } = res;
  const refresh = React.useCallback(() => {
    reload();
    onChanged?.();
  }, [reload, onChanged]);

  async function save(): Promise<boolean> {
    if (!lines) return false;
    setPending("save");
    setError(null);
    try {
      await api.updateCosting(id, {
        currency,
        // Sent explicitly, so what is saved is the rate the pricer SAW — the
        // server only falls back to the Currencies quote when none is given.
        exchange_rate_to_xaf: sheetRate,
        remarks: remarks.trim() || null,
        family_order: familyOrder,
        lines: lines
          .filter((l) => l.label || l.dictionary_item_id)
          .map(toPayload),
      });
      draft.clear();
      setDirty(false);
      toast.success(tr("Costing saved"));
      refresh();
      return true;
    } catch (err) {
      setError(chargeRefusal(err));
      return false;
    } finally {
      setPending(null);
    }
  }

  async function transition(to: api.CostingAction, label: string, reason?: string) {
    // Approving is a signature: the signer's fingerprint or face first (the OS
    // prompt is the confirmation, no dialog of ours). Submitting is a hand-off.
    let proof: SigningProof | null = null;
    if (to === "APPROVE") {
      proof = await confirmSign({
        entityRef: `costing:${id}`,
        docType: "COSTING",
      });
      if (!proof) return;
    }
    setPending(to);
    setError(null);
    try {
      await api.setCostingStatus(id, to, { proof, reason });
      toast.success(label);
      refresh();
    } catch (err) {
      setError(chargeRefusal(err));
    } finally {
      setPending(null);
    }
  }

  /** Send it back to its author, who corrects it from the reason given here. The
   *  next version of an approved costing is only refused: the approved one stays. */
  async function reject() {
    const version = Boolean(c?.next_version);
    const reason = await askReason({
      title: version ? tr("Reject the new version?") : tr("Reject this costing?"),
      description: version
        ? tr("The approved costing stays as it is. Whoever proposed the version reads your reason.")
        : tr("It goes back to the person who prepared it. They read your reason, correct it and submit it again."),
      label: tr("Reason"),
      multiline: true,
      validate: (v) => (v.trim().length >= 3 ? null : tr("Say what to correct.")),
      confirmLabel: version ? tr("Reject the New Version") : tr("Reject Costing"),
    });
    if (reason) await transition("REJECT", version ? tr("New version rejected") : tr("Sent back with your reason."), reason);
  }

  /** Run one slow action with its own busy sign and its error on the sheet. */
  async function run(key: string, work: () => Promise<void>) {
    setPending(key);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setPending(null);
    }
  }

  /**
   * Submit for approval: save first if there are edits, then into the chain.
   * A charge nobody has priced is asked for first, as the server would.
   */
  async function submitForApproval() {
    const open = toPrice(lines || []);
    setMarkUnpriced(open.length > 0);
    if (open.length) {
      setView("detailed");
      setError(typePrices(open.map((l) => ({ name: l.label, box: l.container_type_label }))));
      return;
    }
    if (dirty) {
      const ok = await confirm({
        title: tr("Save your changes and submit?"),
        body: tr(
          "The lines you have edited are not saved yet. They are saved first, then the costing goes for approval.",
        ),
        confirmLabel: tr("Save and Submit"),
        cancelLabel: tr("Go Back"),
      });
      if (!ok) return;
      if (!(await save())) return;
    }
    await transition("SUBMIT_APPROVAL", tr("Submitted for approval"));
  }

  async function requestUnlock() {
    // A written reason is required by the server, and it is the audit answer to
    // "why is this approved costing open again" — so it is asked for properly,
    // never through a browser prompt.
    setUnlocking(true);
  }
  const [unlocking, setUnlocking] = React.useState(false);

  // EUR (and XOF) convert to XAF at a fixed parity — 655.957, BEAC/BCEAO —
  // which no one may overwrite (meeting 6, F1). The sheet shows it read-only and
  // prices with it whatever an older draft or a restored buffer typed.
  const fixedParity =
    currency !== "XAF" ? ccyLib.fixedParity(currency, "XAF") : null;
  const parsedRate = fixedParity ? fixedParity.rate : Number(rateText);
  const sheetRate = currency === "XAF" ? 1 : parsedRate > 0 ? parsedRate : 1;
  // Below this a save would store the fallback rate of 1, not the one typed.
  const canSave = currency === "XAF" || parsedRate > 0;

  /*
   * Print / preview renders the SAVED costing, and opening it leaves this
   * screen. With edits in the buffer that was two defects at once: the preview
   * came up without the lines just priced (on a new sheet, empty), and the
   * edits were gone on the way back. So an unsaved sheet is saved first, the
   * same offer Submit makes.
   */
  async function beforePreview(): Promise<boolean> {
    if (!dirty) return true;
    if (!canSave) {
      setError(
        tr(
          "Enter the exchange rate and save before previewing. The preview is printed from the saved costing.",
        ),
      );
      return false;
    }
    const ok = await confirm({
      title: tr("Save your changes before previewing?"),
      body: tr(
        "The preview is printed from the saved costing, so the lines you have edited are not on it until they are saved.",
      ),
      confirmLabel: tr("Save and Preview"),
      cancelLabel: tr("Go Back"),
    });
    return ok ? save() : false;
  }

  /**
   * Re-price every line at once into a new currency and/or rate (meeting 5).
   * One rate for the whole sheet, so a change moves every line together and
   * the pricer sees how many moved.
   */
  function convertAll(nextRate: number, label: string, into = currency) {
    if (!lines || !lines.length || nextRate === sheetRate) return;
    setLines(convertLines(lines, sheetRate, nextRate, decimalsOf(into)));
    toast.info(
      lines.length === 1
        ? tv("1 line converted: {{rate}}", { rate: label })
        : tv("{{n}} lines converted: {{rate}}", { n: lines.length, rate: label }),
    );
  }

  async function changeCurrency(next: string) {
    if (!next || next === currency) return;
    setDirty(true);
    if (next === "XAF") {
      convertAll(1, "XAF", next);
      setCurrency("XAF");
      setRateText("1");
      setRateSource(null);
      return;
    }
    // Default the rate from Currencies & FX; the pricer may overwrite it.
    let fx: api.CostingFxRate | null = null;
    try {
      fx = await api.costingFxRate(next);
    } catch {
      /* @silent:parse — no suggestion is a defined fallback: the rate field
         is left for the pricer to fill, and the callout below says so. */
    }
    setCurrency(next);
    if (fx && fx.found && fx.rate_to_xaf) {
      convertAll(fx.rate_to_xaf, `1 ${next} = ${fx.rate_to_xaf} XAF`, next);
      setRateText(String(fx.rate_to_xaf));
      setRateSource(
        fx.fixed
          ? `${tr("Fixed parity")} (${fx.authority ?? ""})`
          : fx.as_of_date
            ? `${tr("Currencies")} · ${dateFmt(fx.as_of_date)}`
            : tr("Currencies"),
      );
    } else {
      setRateText("");
      setRateSource(null);
      toast.info(
        tr(
          "No exchange rate on file for this currency. Enter the rate for this costing.",
        ),
      );
    }
  }

  if (res.loading && !c) return <SkeletonTable rows={6} cols={4} />;
  if (res.error)
    return (
      <ScreenError
        message={res.error}
        what={tr("Costing sheet")}
        onRetry={res.reload}
      />
    );
  if (!c)
    return (
      <EmptyState
        title={tr("Not found")}
        hint={tr("This costing could not be loaded.")}
      />
    );

  const ccy = currency || c.currency || "XAF";
  const file = c.file;
  // ENG-04: a sheet priced for a request before any file suggests from the
  // request's service, and answers the ask Sales sent from the lead.
  const request = !file ? c.request || null : null;
  const canSuggest = Boolean(c.dossier_id || request?.service_type_id);
  const ask = c.costing_request || null;
  const stopped = file ? null : stoppedWords(ask);
  // E2E-02 (owner, 17/12/2026): Create Quotation appears only once the costing is
  // APPROVED, never while it waits. The approval itself sends it to Sales (COST-5).
  const approved = APPROVED.has(c.status);
  const personName = (uid?: string | null) => {
    if (!uid) return null;
    const u = (users || []).find((x) => x.user_id === uid);
    return u ? u.full_name || u.email || null : null;
  };
  // The approval it waits on, if any: a chain step is decided from Approvals,
  // so the sheet links there instead of drawing an Approve button the chain
  // would refuse.
  const approval = c.approval || null;
  const next = c.next_version || null;
  // What is being decided: the sheet itself, or its next version (15872).
  const deciding = c.status === "SUBMITTED_FOR_APPROVAL" || next !== null;
  const inChain = deciding && approval?.in_chain === true;
  // The totals follow the lines as they are typed (E2E-33). A sheet nobody is
  // editing shows the ones it holds: they are what was approved.
  // While it is edited, every line is weighed as this company recovers its suppliers' VAT today.
  const keepsVat = editable && c.sales_vat ? !c.sales_vat.charged : null;
  const sheet = keepsVat === null ? lines || [] : (lines || []).map((l) => ({ ...l, vat_not_recovered: keepsVat }));
  const held = (!(editable && lines) && c.totals) || computeTotals(sheet, decimalsOf(ccy));
  // CST-18: what is being decided is shown first, the costing in use on request.
  // Nobody edits either: an approved costing is locked.
  const proposed = next && inUse !== next.costing_version_id ? next : null;
  const shown = proposed ? proposed.lines.map(fromSaved) : sheet;
  const totals = proposed ? proposed.totals : held;
  const going = new Set(next?.dropped);
  const mark = (i: number) => {
    if (proposed) return <ChangeMark line={proposed.lines[i]} currency={ccy} />;
    const id = c.lines?.[i]?.costing_line_id;
    return next && id && going.has(id) ? <Pill tone="bad">{tr("Removed in the new version")}</Pill> : null;
  };

  const existingKeys = new Set((lines || []).map(lineKey));

  // An older sheet still says who validated it; there is no such step any more.
  const steps: Step[] = [
    { key: "validated", label: tr("Validated"), who: personName(c.validated_by), at: c.validated_at },
    ...(c.returns || []).map((r, i) => ({ key: `returned-${i}`, label: tr("Sent Back"), who: r.by_name, at: r.at, reason: r.reason })),
    ...(c.versions_rejected || []).map((r, i) => ({ key: `version-${i}`, label: tr("New Version Rejected"), who: r.by_name, at: r.at, reason: r.reason })),
    { key: "approved", label: tr("Approved"), who: c.approved_by_name || personName(c.approver_id), at: c.approved_at },
    { key: "sent", label: tr("Sent to Sales"), who: null, at: ask?.priced_at },
  ]
    .filter((s): s is Step => Boolean(s.at))
    .sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
  const waits = c.status === "SUBMITTED_FOR_APPROVAL" || c.status === "SUBMITTED_FOR_VALIDATION";

  const actions = (
    <div className="flex flex-wrap items-center gap-2">
      <DocButton
        docType="COSTING"
        id={c.costing_id}
        title={costingName(c.doc_number, whoFor(c))}
        label={tr("Print / Preview")}
        beforeOpen={beforePreview}
      />
      {/* Meeting 6, G1: one click to a DRAFT quotation, priced directly, once
          the costing is approved (E2E-02). */}
      {approved && (
        <CreateQuotationButton
          costingId={c.costing_id}
          status={c.status}
          dirty={dirty}
        />
      )}
      {editable && (
        <>
          <Button
            variant="outline"
            onClick={() => setSuggesting(true)}
            disabled={!canSuggest || busy}
          >
            {tr("Suggest Charges")}
          </Button>
          <Button
            onClick={save}
            loading={pending === "save"}
            disabled={!dirty || !canSave || (busy && pending !== "save")}
          >
            {tr("Save")}
          </Button>
          {mayMove("SUBMIT_APPROVAL") && (
            <Button
              loading={pending === "SUBMIT_APPROVAL"}
              disabled={(lines || []).length === 0 || (busy && pending !== "SUBMIT_APPROVAL")}
              onClick={() => void submitForApproval()}
            >
              {tr("Submit for Approval")}
            </Button>
          )}
        </>
      )}
      {/* A costing the old flow left waiting for a validator: submitted into
          the chain the same way, so it is never stranded (E2E-02). */}
      {c.status === "SUBMITTED_FOR_VALIDATION" && mayMove("SUBMIT_APPROVAL") && (
        <Button
          loading={pending === "SUBMIT_APPROVAL"}
          disabled={busy && pending !== "SUBMIT_APPROVAL"}
          onClick={() => void transition("SUBMIT_APPROVAL", tr("Submitted for approval"))}
        >
          {tr("Submit for Approval")}
        </Button>
      )}
      {/* No approval chain configured: the decision is taken here. In a chain
          it is taken in Approvals, and the sheet links there instead. */}
      {deciding && !inChain && mayMove("APPROVE") && (
        <Button
          loading={pending === "APPROVE"}
          disabled={busy && pending !== "APPROVE"}
          onClick={() => void transition("APPROVE", next ? tr("New version approved") : tr("Costing approved"))}
        >
          {next ? tr("Approve the New Version") : tr("Approve")}
        </Button>
      )}
      {((deciding && !inChain) || c.status === "SUBMITTED_FOR_VALIDATION") &&
        mayMove("REJECT") && (
        <Button
          variant="outline"
          loading={pending === "REJECT"}
          disabled={busy && pending !== "REJECT"}
          onClick={() => void reject()}
        >
          {next ? tr("Reject the New Version") : tr("Reject")}
        </Button>
      )}
      {c.status === "APPROVED_LOCKED" && !next && mayUnlock("REQUEST_UNLOCK") && (
        <Button variant="outline" onClick={requestUnlock}>
          {tr("Request Unlock")}
        </Button>
      )}
      {c.status === "UNLOCK_REQUESTED" && mayUnlock("UNLOCK") && (
        <>
          <Button
            loading={pending === "UNLOCK"}
            disabled={busy && pending !== "UNLOCK"}
            onClick={() =>
              void run("UNLOCK", async () => {
                await api.unlockCosting(id, "UNLOCK");
                toast.success(tr("Reopened for editing"));
                refresh();
              })
            }
          >
            {tr("Grant Unlock")}
          </Button>
          <Button
            variant="outline"
            loading={pending === "DENY_UNLOCK"}
            disabled={busy && pending !== "DENY_UNLOCK"}
            onClick={() =>
              void run("DENY_UNLOCK", async () => {
                await api.unlockCosting(id, "DENY_UNLOCK");
                toast.info(tr("Unlock refused. The costing stays approved."));
                refresh();
              })
            }
          >
            {tr("Refuse")}
          </Button>
        </>
      )}
    </div>
  );

  const body = (
    <div className="space-y-4">
      {kept && (
        <DraftBanner
          savedAt={kept.savedAt}
          what={tr("costing")}
          onRestore={() => {
            const v = draft.restore();
            if (!v) return;
            setLines(v.lines);
            setRemarks(v.remarks);
            setFamilyOrder(v.familyOrder ?? null);
            setCurrency(v.currency);
            if (v.rateText) setRateText(v.rateText);
            setDirty(true);
          }}
          onDiscard={draft.discard}
        />
      )}

      {error && (
        <div ref={said}>
          <ScreenError message={error} what={tr("This action")} />
        </div>
      )}

      {c.sent_back && <SentBackNote back={c.sent_back} mine={editable} />}
      {/* Nobody is waiting for this price any more: say so before more work goes in. */}
      {stopped && <Callout tone="info">{stopped}</Callout>}

      {/* E2E-02: whom it waits on, and where that decision is taken. */}
      {c.status === "SUBMITTED_FOR_APPROVAL" && (
        <Callout
          tone="info"
          title={waitingWords(approval)}
          action={
            approval?.in_chain ? (
              <AccessLink
                className="text-sm font-medium text-primary-ink underline-offset-2 hover:underline"
                to={`/control/approvals?focus=${approval.approval_task_id}`}
              >
                {tr("Open in Approvals")}
              </AccessLink>
            ) : undefined
          }
        >
          {approval?.in_chain
            ? ask
              ? tr("It is decided in Approvals. Once approved, it goes to Sales by itself and Create Quotation appears.")
              : tr("It is decided in Approvals. Create Quotation appears once it is approved.")
            : ask
              ? tr("Once approved, it goes to Sales by itself and Create Quotation appears.")
              : tr("Create Quotation appears once it is approved.")}
        </Callout>
      )}
      {c.status === "SUBMITTED_FOR_VALIDATION" && (
        <Callout tone="warn" title={tr("Sent for validation before that step was retired")}>
          {tr("There is no validation step any more. Submit it for approval to send it to its approval chain.")}
        </Callout>
      )}

      {/* Why the sheet is open again, and what it cost last time. */}
      {c.unlock_reason && c.status !== "APPROVED_LOCKED" && (
        <Panel title={tr("Reopened")}>
          <p className="text-sm text-foreground">{c.unlock_reason}</p>
          {c.unlock_requested_at && (
            <p className="micro mt-1">{dateFmt(c.unlock_requested_at)}</p>
          )}
        </Panel>
      )}

      {/* 15872: the approved sheet below stays in force until this is decided. */}
      {next && (
        <>
          <Callout
            tone="info"
            title={tr("A new version of this costing is waiting for approval")}
            action={
              approval?.in_chain ? (
                <AccessLink
                  className="text-sm font-medium text-primary-ink underline-offset-2 hover:underline"
                  to={`/control/approvals?focus=${approval.approval_task_id}`}
                >
                  {tr("Open in Approvals")}
                </AccessLink>
              ) : undefined
            }
          >
            {tr("The approved costing stays in use until it is decided.")}
          </Callout>
          <AmendmentBlock a={next} currency={ccy} title={tr("New Version")}>
            <p className="mb-1 text-sm text-foreground">{next.reason}</p>
            <p className="micro mb-2">
              {next.requested_by
                ? tv("Proposed by {{name}} on {{date}}", { name: next.requested_by, date: dateFmt(next.requested_at) })
                : tv("Proposed on {{date}}", { date: dateFmt(next.requested_at) })}
            </p>
          </AmendmentBlock>
        </>
      )}

      {c.amendment && (
        <AmendmentBlock a={c.amendment} currency={ccy} title={tr("Changed Since It Was Approved")}>
          <p className="micro mb-2">
            {tv("Revision {{n}}, approved {{date}}", { n: c.amendment.since_revision, date: dateFmt(c.amendment.approved_at) })}
          </p>
        </AmendmentBlock>
      )}

      {/* The SSDC. A pricer prices the SHIPMENT, not a list of codes — and an
          approved sheet shows what it was approved WITH, not what the file says
          today, which is what `shipment_details_source` reports. Before a file
          exists, what Sales asked for stands here. */}
      {c.shipment_details && (
        <ShipmentDetailsPanel
          data={c.shipment_details}
          variant="summary"
          title={
            c.shipment_details_source === "SNAPSHOT"
              ? tr("Shipment as Approved")
              : tr("Shipment")
          }
        />
      )}
      {!c.dossier_id && ask && <AskedShipmentPanel id={ask.costing_request_id} />}

      {/* The lines are the sheet: they have the whole width until there is room
          for a column beside them (at 1400px it cut a quantity to one digit). */}
      <div className="grid gap-4 2xl:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="min-w-0 space-y-4">
          <Panel
            title={tr("Charges")}
            action={
              editable ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setLines([
                      ...(lines || []),
                      { ...BLANK_LINE },
                    ]);
                    setDirty(true);
                  }}
                >
                  {tr("Add Line")}
                </Button>
              ) : next ? (
                <Segmented
                  variant="solid"
                  label={tr("Version Shown")}
                  value={proposed ? "new" : "now"}
                  onChange={(v) => setInUse(v === "now" ? next.costing_version_id : null)}
                  options={[
                    { value: "new", label: tr("New Version") },
                    { value: "now", label: tr("In Use Now") },
                  ]}
                />
              ) : undefined
            }
          >
            {shown.length > 0 && (
              <div className="mb-3">
                <Segmented
                  label={tr("Charges View")}
                  value={view}
                  onChange={(v) => setView(v as "detailed" | "families")}
                  options={[
                    { value: "detailed", label: tr("Detailed") },
                    {
                      value: "families",
                      label: tr("By Family (as the Client Sees It)"),
                    },
                  ]}
                />
              </div>
            )}
            {shown.length === 0 ? (
              <EmptyState
                title={tr("No charges yet")}
                hint={
                  editable
                    ? tr("Press Suggest Charges to load the standard set for this file's service, then adjust it.")
                    : tr("This costing has no lines.")
                }
                action={
                  editable && canSuggest ? (
                    <Button onClick={() => setSuggesting(true)}>
                      {tr("Suggest Charges")}
                    </Button>
                  ) : undefined
                }
              />
            ) : view === "families" ? (
              <ClientFamilies
                lines={shown.map((l) => ({
                  ...l,
                  amount: noPrice(l) ? null : (Number(l.qty) || 0) * (Number(l.unit_cost) || 0),
                }))}
                currency={ccy}
                readOnly={!editable}
                selection={editable ? selection : undefined}
                order={familyOrder}
                onOrder={(next) => {
                  setFamilyOrder(next);
                  setDirty(true);
                }}
                onHeading={(index, heading) => {
                  setLines(moveLines(lines || [], [index], heading));
                  setDirty(true);
                }}
                onHeadingMany={(indices, heading) => {
                  setLines(moveLines(lines || [], indices, heading));
                  setDirty(true);
                }}
              />
            ) : (
              <>
              {editable && (
                <div className="mb-2">
                  <FamilyBulkBar
                    count={selection.selected.size}
                    registry={registry}
                    customs={customFamilies(lines || [], registry)}
                    onNew={askFamily}
                    onClear={selection.clear}
                    onMove={(heading) => {
                      const n = selection.selected.size;
                      setLines(moveLines(lines || [], selection.selected, heading));
                      setDirty(true);
                      selection.clear();
                      announce(n === 1 ? tr("1 line moved to its new family.") : tv("{{count}} lines moved to their new family.", { count: n }));
                    }}
                  />
                </div>
              )}
              <LineGrid
                lines={shown}
                mark={next ? mark : undefined}
                // A client's file is billed: the débours row of a service is
                // preset and our own cost is flagged (meeting 6, F2).
                fulfilment={file ? (file.client_name ? "billed" : "own") : request ? "billed" : null}
                dossierId={c.dossier_id}
                serviceTypeId={file?.service_type_id}
                currency={ccy}
                exchangeRate={sheetRate}
                vatCodes={vatCodes}
                companyVat={c.sales_vat}
                readOnly={!editable}
                markUnpriced={markUnpriced}
                onChange={(next) => {
                  setLines(next);
                  setDirty(true);
                }}
                selection={editable ? selection : undefined}
                familyCell={(l, i) => (
                  <FamilyPicker
                    line={l}
                    index={i}
                    registry={registry}
                    customs={customFamilies(lines || [], registry)}
                    readOnly={!editable}
                    onNew={askFamily}
                    onPick={(heading) => {
                      setLines(moveLines(lines || [], [i], heading));
                      setDirty(true);
                      announce(tv("“{{line}}” moved to its new family.", { line: l.label || tr("line") }));
                    }}
                  />
                )}
              />
              </>
            )}
            {askFamilyDialog}
            {leaveDialog}
            {announcer}
          </Panel>

          <TotalsFooter
            totals={totals}
            currency={ccy}
            unpriced={toPrice(shown).length}
            vatKept={shown.some((l) => l.vat_not_recovered)}
          />
          {/* 16640: its paper was signed with our own VAT counted, and still says so. */}
          {c.paper_totals && !proposed && (
            <Callout tone="info">
              {tv("The approved paper of this costing says {{amount}}: it was signed when our own VAT was counted as a cost.", {
                amount: money(c.paper_totals.total_ttc, ccy),
              })}
            </Callout>
          )}
          <VatPanel lines={shown} currency={ccy} />
        </div>

        <div className="grid content-start gap-4 lg:grid-cols-2 2xl:grid-cols-1">
          <Panel title={tr("Sheet")}>
            <div className="space-y-3">
              <Field
                label={tr("Currency")}
                about={tr(
                  "Every line is in this currency: one currency for the whole costing.",
                )}
              >
                {editable ? (
                  <CurrencySelect
                    value={currency}
                    onChange={(v) => void changeCurrency(v)}
                    allowEmpty={false}
                    aria-label={tr("Costing currency")}
                  />
                ) : (
                  <p className="num text-sm text-foreground">{ccy}</p>
                )}
              </Field>
              {ccy !== "XAF" && fixedParity && (
                <Field
                  label={`${tr("Exchange rate")} · 1 ${ccy} =`}
                  about={tr(
                    "Set by treaty, the same on every document. It cannot be changed.",
                  )}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <p
                      className="num text-sm text-foreground"
                      aria-label={tv("Exchange rate: 1 {{currency}} in XAF", { currency: ccy })}
                    >
                      {fixedParity.rate} XAF
                    </p>
                    <Pill tone="blue">
                      {tr("Fixed parity")} ({fixedParity.authority})
                    </Pill>
                  </div>
                </Field>
              )}
              {ccy !== "XAF" && !fixedParity && (
                <Field
                  label={`${tr("Exchange rate")} · 1 ${ccy} =`}
                  about={
                    rateSource
                      ? `${tr("From")} ${rateSource}. ${tr("Change it to convert every line at once.")}`
                      : tr(
                          "One rate for the whole costing. Change it to convert every line at once.",
                        )
                  }
                  required
                >
                  {editable ? (
                    <div className="flex items-center gap-2">
                      <Input
                        type="number"
                        min="0"
                        step="0.000001"
                        className="num text-right"
                        aria-label={tv("Exchange rate: 1 {{currency}} in XAF", { currency: ccy })}
                        value={rateText}
                        onChange={(e) => {
                          const next = Number(e.target.value);
                          if (next > 0)
                            convertAll(next, `1 ${ccy} = ${next} XAF`);
                          setRateText(e.target.value);
                          setRateSource(null);
                          setDirty(true);
                        }}
                      />
                      <span className="micro">XAF</span>
                    </div>
                  ) : (
                    <p className="num text-sm text-foreground">
                      {String(c.exchange_rate_to_xaf ?? 1)} XAF
                    </p>
                  )}
                </Field>
              )}
              {editable && ccy !== "XAF" && !(parsedRate > 0) && (
                <p className="micro text-bad">
                  {tr("Enter the exchange rate before saving.")}
                </p>
              )}
              <Field
                label={tr("Remarks")}
                about={tr("Context for the approver")}
              >
                {editable ? (
                  <Textarea
                    rows={3}
                    value={remarks}
                    onChange={(e) => {
                      setRemarks(e.target.value);
                      setDirty(true);
                    }}
                  />
                ) : (
                  <p className="text-sm text-foreground">{c.remarks || tr("No remarks")}</p>
                )}
              </Field>
            </div>
          </Panel>

          <Trail
            steps={steps}
            waiting={waits ? waitingWords(approval) : steps.length ? null : tr("Not yet submitted.")}
          />

          <RecordDetails kind="costing" id={id} readWith={c} />
        </div>
      </div>

      {suggesting && canSuggest && (
        <SuggestDialog
          dossierId={c.dossier_id || null}
          quoteRequestId={request?.quote_request_id || null}
          currency={ccy}
          exchangeRate={sheetRate}
          existingKeys={existingKeys}
          vatCodes={vatCodes}
          companyVat={c.sales_vat}
          onClose={() => setSuggesting(false)}
          onImport={(picked) => {
            // Tops up (Q2): only charges not already on the sheet arrive, and a
            // line you have typed into is never touched. A charge paid for the
            // client is born with its supplier's VAT (12768).
            setLines([
              ...(lines || []),
              ...picked.map((s) =>
                withVatDefault(fromSuggestion(s), defaultVat(vatCodes, c.sales_vat), decimalsOf(ccy)),
              ),
            ]);
            setDirty(true);
            toast.success(
              picked.length === 1 ? tr("1 charge added") : tv("{{n}} charges added", { n: picked.length }),
            );
          }}
        />
      )}

      {unlocking && (
        <UnlockDialog
          id={id}
          onClose={() => setUnlocking(false)}
          onDone={() => {
            setUnlocking(false);
            refresh();
          }}
        />
      )}

      {confirmUi}
      {reasonUi}
      {signUi}
    </div>
  );

  const priced = file || request;
  const pills = (
    <>
      <Pill tone={stateTone(c, tone)}>{stateLabel(c)}</Pill>
      {/* The one currency of the sheet, whichever it is (COST-10). */}
      <Pill tone={ccy !== "XAF" ? "orange" : "mute"}>{`${tr("Currency")} ${ccy}`}</Pill>
    </>
  );
  /** The file or the request it prices, as a way there. */
  const pricedLink = (text: string) => (
    <AccessLink
      className="underline-offset-2 hover:underline"
      whenDenied="text"
      to={
        file
          ? `/operations/files/${file.dossier_id}`
          : request?.lead_id
            ? `/sales/leads/${request.lead_id}?request=${request.quote_request_id}`
            : "/sales/leads"
      }
    >
      {text}
    </AccessLink>
  );
  const meta = [
    readerName(priced?.service_name_en, priced?.service_name_fr, priced?.service_type_key),
    file?.rate_provider_name,
    `${tr("Total")} ${money(totals.total_ttc, ccy)}`,
    c.created_at ? `${trc("Raised", "costing")} ${dateFmt(c.created_at)}` : null,
  ];

  /*
   * On a phone the record is a full-screen sheet, and its actions sit in a bar
   * pinned to the bottom — where the thumb already is — rather than wrapped
   * across the top of a long sheet the reader has scrolled away from. The
   * sheet's own title is the costing's number, so its card is headed by whom
   * it is priced for.
   */
  if (variant === "modal")
    return (
      <>
        <div className="mb-4">
          <Record360Header
            title={priced?.client_name || priced?.ref || tr("Costing")}
            pills={pills}
            subtitle={priced?.client_name && priced.ref ? pricedLink(priced.ref) : undefined}
            meta={meta}
          />
        </div>
        {body}
        <div className={SHEET_ACTIONS}>
          {actions}
        </div>
      </>
    );

  return (
    <div className="space-y-4">
      <Record360Header
        title={costingName(c.doc_number, whoFor(c))}
        titleClassName="num"
        pills={pills}
        subtitle={priced ? pricedLink([priced.ref, priced.client_name].filter(Boolean).join(" · ")) : undefined}
        meta={meta}
        actions={actions}
      />
      {body}
    </div>
  );
}

/* ── The unlock dialog ─────────────────────────────────────────────────────── */

/**
 * Asking to reopen an approved costing.
 *
 * The reason is required by the server and is the audit answer to "why is this
 * approved costing open again", so it is a labelled field in a real dialog —
 * never `window.prompt`, which the browser draws, cannot translate, and blocks
 * the event loop while it is open.
 */
function UnlockDialog({
  id,
  onClose,
  onDone,
}: {
  id: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const toast = useToast();

  return (
    <Dialog
      open
      onClose={onClose}
      title={tr("Reopen this costing?")}
      description={tr(
        "An approver decides. Say what changed (a carrier bill that arrived late, a rate that was wrong) so they can judge it.",
      )}
    >
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            await api.unlockCosting(id, "REQUEST_UNLOCK", reason.trim());
            toast.success(tr("Unlock requested"));
            onDone();
          } catch (err) {
            setError(errMsg(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        <Field label={tr("Why Does It Need Reopening?")} required>
          <Textarea
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={tr(
              "Maersk detention: container held 3 days past free time",
            )}
          />
        </Field>
        {error && <ScreenError message={error} what={tr("The unlock request")} />}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {tr("Cancel")}
          </Button>
          <Button type="submit" loading={busy} disabled={!reason.trim()}>
            {tr("Request Unlock")}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/* ── The two shells ────────────────────────────────────────────────────────── */

export function CostingSheet360Modal({
  id,
  reference,
  onClose,
  onChanged,
}: {
  id: string;
  reference?: string | null;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const [unsaved, setUnsaved] = React.useState(false);
  const [confirm, confirmDialog] = useConfirm();
  const close = async () => {
    if (!unsaved || (await confirm(leaveQuestion(keptHere())))) onClose();
  };
  // Full screen, not a bottom sheet: a costing is a long list of lines and
  // totals, and the selection already lives in `?focus=`, so Back closes it.
  return (
    <RecordSheet
      open
      onClose={() => void close()}
      ownsHistory={false}
      eyebrow={tr("Costing")}
      title={reference || tr("Costing Sheet")}
    >
      <CostingSheet360 id={id} variant="modal" onChanged={onChanged} onUnsaved={setUnsaved} />
      {confirmDialog}
    </RecordSheet>
  );
}

export function CostingSheet360Page() {
  const { costingId = "" } = useParams();
  return (
    <Record360Page
      basePath={COSTING_BASE}
      backLabel={trc("Costing", "list")}
      id={costingId}
    >
      <CostingSheet360 id={costingId} variant="page" />
    </Record360Page>
  );
}
