/**
 * The quotation: one page at /sales/quotations/<id> (owner, 17/12/2026).
 *
 *   "We were supposed to get just the quotation worksheet here. And a tab that
 *    shows the projected/estimated margin. No more Full Proposal. We have just
 *    the commercial terms."
 *
 *   Worksheet  the details, the lines by family with cost, price and margin,
 *              how each family prints, the notes and the terms.
 *   Margin     the projected margin by family, large totals and bars that move
 *              as prices are typed.
 *   Preview    the one render the public page and the PDF also show.
 *
 * Approval (owner, 17/12/2026): a draft is sent for approval on the Quotation
 * chain (Approvals > Chains, the CEO first). While it waits it is locked;
 * Withdraw unlocks it. Approving it numbers it and signs it for us (QUO-7,
 * 27/12/2026). Only an approved draft is sent; a change after approval takes the
 * approval and our signature off. A sent quotation is revised into a new version.
 *
 * Record Acceptance, Revise and Revoke are irreversible, so each says what it
 * does first: Revise and Revoke in a `useConfirm()`, Record Acceptance in the
 * window that asks for its proof (accept-dialog.tsx).
 */
import * as React from "react";
import { Navigate, useNavigate, useParams } from "react-router-dom";
import type { QuotationLanguage } from "@shared";
import { lineMoney, quotation as shared, transitionActions } from "@praxis/shared";
import { tr, trc, tv } from "@/lib/i18n";
import { costingName } from "@/lib/record-label";
import { pageShell } from "@/lib/layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { DateField } from "@/components/ui/date-field";
import { Field, Select } from "@/components/ui/modal";
import { Pill } from "@/components/ui/pill";
import { Callout } from "@/components/ui/callout";
import { InfoHint } from "@/components/ui/info-hint";
import { Segmented } from "@/components/ui/segmented";
import { Tabs } from "@/components/ui/tabs";
import { MoreMenu } from "@/components/ui/more-menu";
import { DropdownItem } from "@/components/ui/dropdown-menu";
import { AccessLink } from "@/components/ui/access-link";
import { useConfirm } from "@/components/ui/use-confirm";
import { usePrompt } from "@/components/ui/use-prompt";
import { useToast } from "@/components/ui/toast";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { DraftBanner } from "@/components/ui/draft-banner";
import { PageHeader } from "@/components/data-list";
import { HubCrumb } from "@/components/tabbed-hub";
import { CurrencySelect } from "@/components/currency-select";
import { RecordDetails } from "@/components/record-details";
import { useCan, useCanMove } from "@/lib/route-access";
import { dateFmt, money } from "@/lib/format";
import { useFormDraft } from "@/lib/form-draft";
import { useFamilyRegistry } from "@/lib/client-families-state";
import { useDecimalsOf } from "@/lib/use-base-currency";
import { useLeaveGuard } from "@/lib/use-leave-guard";
import { useRevealInvalid } from "@/lib/use-reveal-invalid";
import { chargeRefusal } from "@/lib/charge-refusal";
import { errMsg } from "@/lib/use-resource";
import { usePaperLanguage } from "@/lib/paper-languages";
import { useSalesTaxCodes } from "@/lib/use-sales-tax-codes";
import { asksVatReason } from "@/lib/vat";
import {
  convertQuotation,
  downloadQuotationPdf,
  getQuotation,
  proFormaHref,
  quotationHref,
  reviseQuotation,
  revokeQuotationLink,
  shareQuotation,
  submitQuotationForApproval,
  updateQuotation,
  withdrawQuotationApproval,
  type FromCostingPreview,
  type Quotation,
  type QuotationPatch,
} from "@/lib/quotation-api";
import { headingLabel, resolveHeading } from "@/lib/client-headings";
import { SignatureSides } from "@/features/operations/paper-signatures";
import { requestHref } from "@/features/sales/old-links";
import { SignDocumentModal } from "@/features/vault/sign-document";
import { ImportCostingDialog } from "./quotation-lines";
import { QuotationRate } from "./quotation-rate";
import { cleanLines, linesAtCost, partyName, toQLine, useCopy } from "./quotation-model";
import { Accepted, AcceptDialog } from "./accept-dialog";
import { ProFormaDialog } from "./pro-forma-dialog";
import { DepositInvoiceDialog } from "@/features/finance/deposit-invoice-dialog";
import { startFrom } from "@/lib/deposit-invoice-api";
import { useDepositRights } from "@/features/finance/deposit-views";
import { DeclineDialog, QuotationPreview, SendDialog, ViewsDialog } from "./quotation-dialogs";
import { MarginView, Totals, Worksheet } from "./quotation-worksheet";
import { importLines, type Sheet } from "./quotation-worksheet-model";
import { LANGUAGE_OPTIONS, approvalLabel, approvalTone, statusLabel, statusTone } from "./quotation-words";

type Lang = "EN" | "FR";
type DialogKind = null | "send" | "sign" | "accept" | "pro-forma" | "deposit" | "decline" | "views" | "import";
type Tab = "worksheet" | "margin" | "preview";

/** A long quotation is document-sized; the shared cap would drop its rescue copy. */
const DRAFT_BYTES = 256 * 1024;

/** `/sales/quotations/<id>`. A placeholder id from an old link goes back to the list. */
export function QuotationEditorPage() {
  const { quotationId = "" } = useParams();
  // @access:open a malformed id goes back to the list this editor belongs to, under the same MOD-27 grant that opened it
  if (!/^[0-9a-f-]{36}$/i.test(quotationId)) return <Navigate to="/sales/quotations" replace />;
  return <QuotationEditor key={quotationId} id={quotationId} />;
}

const EMPTY_SHEET: Sheet = { lines: [], familyOrder: null, billing: {}, prices: {}, units: {} };

/** The stored quotation as the worksheet holds it. */
const sheetOf = (q: Quotation, decimals: number): Sheet => ({
  lines: (q.lines || []).map((l) => toQLine(l, decimals)),
  familyOrder: Array.isArray(q.family_order) && q.family_order.length ? q.family_order : null,
  billing: { ...q.family_billing },
  prices: { ...q.family_prices },
  units: { ...q.family_units },
});

/** What the worksheet saves, and Preview shows before it is saved. */
const bodyOf = (s: Sheet) => ({ lines: cleanLines(s.lines), family_order: s.familyOrder, family_billing: s.billing, family_prices: s.prices, family_units: s.units });

function QuotationEditor({ id }: { id: string }) {
  const navigate = useNavigate();
  const toast = useToast();
  const can = useCan("MOD-27");
  // The signature engine is the Vault's: signing for the company is `approve` there.
  const canSign = useCan("MOD-64");
  const mayMove = useCanMove("MOD-27", transitionActions.quotationTransition);
  const [confirm, confirmDialog] = useConfirm();
  const [prompt, promptDialog] = usePrompt();
  const copy = useCopy();
  const copyNotes = useCopy("notes");
  const decimalsOf = useDecimalsOf();
  // Read when a quotation arrives: the currency table arriving later loads nothing again.
  const decimalsRef = React.useRef(decimalsOf);
  decimalsRef.current = decimalsOf;

  const [q, setQ] = React.useState<Quotation | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [stored, setSheet] = React.useState<Sheet>(EMPTY_SHEET);
  const registry = useFamilyRegistry();
  const [dirty, setDirty] = React.useState(false);
  const [tab, setTab] = React.useState<Tab>("worksheet");
  const [dialog, setDialog] = React.useState<DialogKind>(null);
  const deposits = useDepositRights();
  /** The families open in the worksheet, and whether the reasons for no VAT were asked for. */
  const [open, setOpen] = React.useState<ReadonlySet<string>>(new Set());
  const [reasonsAsked, setReasonsAsked] = React.useState(false);
  const { formRef: worksheetRef, reveal } = useRevealInvalid<HTMLElement>();
  const [saving, setSaving] = React.useState<"idle" | "saving" | "saved" | "error">("idle");
  const [saveError, setSaveError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const chain = React.useRef<Promise<unknown>>(Promise.resolve());

  const status = q?.status || "DRAFT";
  const pending = q?.approval_state === "PENDING";
  const editable = status === "DRAFT" && can("edit") && !pending;
  const tax = useSalesTaxCodes(Boolean(q));
  // A draft from before a charge paid for the client was locked at its cost is
  // shown, and saved, at that cost (QUO-04). A sent quotation stays as sent.
  const sheet = React.useMemo(() => (editable ? { ...stored, lines: linesAtCost(stored.lines) } : stored), [editable, stored]);
  const { lines, familyOrder } = sheet;
  const setBack = editable ? stored.lines.filter(lineMoney.pricedOffCost) : [];
  const toSave = dirty || setBack.length > 0;

  /** Take the stored quotation as the truth: lines, families and how each prints. */
  const adopt = React.useCallback((next: Quotation) => {
    setQ(next);
    setSheet(sheetOf(next, decimalsRef.current(next.currency)));
    setDirty(false);
  }, []);

  const load = React.useCallback(async () => {
    try {
      adopt(await getQuotation(id));
      setError(null);
    } catch (e) {
      setError(errMsg(e));
    }
  }, [id, adopt]);
  React.useEffect(() => {
    void load();
  }, [load]);

  // The company's one language for quotations, when it has one (LAN-01).
  const { only: companyLanguage } = usePaperLanguage("QUOTATION");

  // The worksheet is saved by a button, so typed lines are kept in this browser
  // until then, and leaving asks first (E2E-51, the costing sheet's twin).
  const unsaved = editable && dirty;
  const draft = useFormDraft({
    key: `quotation:${id}`,
    values: sheet,
    label: q?.doc_number || tr("Quotation"),
    enabled: Boolean(q) && editable,
    changed: unsaved,
    maxBytes: DRAFT_BYTES,
  });
  const dropDraft = draft.clear;
  const leaveDialog = useLeaveGuard(
    unsaved,
    tr("The lines you changed are not saved yet. This browser keeps a copy and offers it when you open the quotation again."),
  );

  /** One PATCH at a time, in order; a worksheet dirty on screen stays unless this save carries it. */
  const save = React.useCallback(
    (patch: QuotationPatch) => {
      const run = async () => {
        setSaving("saving");
        setSaveError(null);
        try {
          const out = await updateQuotation(id, patch);
          if (patch.lines) {
            adopt(out);
            dropDraft();
          } else setQ(out);
          setSaving("saved");
          return true;
        } catch (e) {
          setSaving("error");
          setSaveError(chargeRefusal(e));
          return false;
        }
      };
      const saved = chain.current.then(run, run);
      chain.current = saved;
      return saved;
    },
    [id, adopt, dropDraft],
  );

  if (error && !q) {
    return (
      <section className={pageShell.wide}>
        <ErrorState message={error} />
      </section>
    );
  }
  if (!q) return <LoadingRow label={tr("Loading quotation…")} />;

  const party = partyName(q);
  const ccy = q.currency || "XAF";
  const language = (q.language === "FR" ? "FR" : "EN") as Lang;
  const stamp = `${q.updated_at || ""}|${q.total_ttc}|${status}`;
  const superseded = Boolean(q.superseded_at);

  async function act(fn: () => Promise<unknown>, done?: string) {
    setBusy(true);
    try {
      await fn();
      if (done) toast.success(done);
      await load();
    } catch (e) {
      toast.error(chargeRefusal(e));
    } finally {
      setBusy(false);
    }
  }

  /** The same figures in another currency: said, because the total looks like another price. */
  async function onCurrency(currency: string) {
    if (!(await save({ currency }))) return;
    toast.info(
      Object.keys(sheet.prices).length > 0
        ? tv("Now in {{currency}}. Every figure stays as you typed it, family prices included. Nothing was converted.", { currency })
        : tv("Now in {{currency}}. Every figure stays as you typed it. Nothing was converted.", { currency }),
    );
  }

  async function onSubmitForApproval() {
    if (!q) return;
    // A service without VAT says why (owner, 23/12/2026): the first that does not is shown, wherever it is.
    const owed = lines.filter((l) => l.label.trim() && asksVatReason(l, tax.codes, q.sales_vat) && !lineMoney.vatReasonGiven(l.vat_reason));
    if (owed.length > 0) {
      setTab("worksheet");
      setOpen((now) => new Set([...now, ...owed.map((l) => resolveHeading(l, registry).key)]));
      setReasonsAsked(true);
      reveal();
      return;
    }
    // Asked of the lines the server will hold: an empty one at the end is not a charge.
    const kept = cleanLines(lines);
    if (toSave && !(await save(bodyOf(sheet)))) return;
    // A line of a family sold at one price comes to its share, not to its price for one.
    const shares = lines.filter((l) => l.label.trim());
    const figures = shared.figuresOf(kept.map((l, i) => ({ ...l, line_ht: shares[i].line_ht })), { ownCost: q.own_cost_total, decimals: decimalsOf(ccy) });
    if (shared.needsLossReason(figures)) {
      // At or below cost (owner, 23/12/2026): the approver must know it was meant.
      const reason = await prompt({
        title: tr("No profit here. Why send it?"),
        description: tr("It goes to the Quotation approval chain and is locked while it waits. The approver reads your reason."),
        label: tr("Reason"),
        hint: tv("Price {{price}}, cost {{cost}}. The approver reads your reason.", {
          price: money(figures.price, ccy),
          cost: money(figures.cost, ccy),
        }),
        multiline: true,
        defaultValue: q.loss_reason || "",
        validate: (v) => (v.trim().length < shared.LOSS_REASON_MIN ? tr("At least 10 characters.") : null),
        confirmLabel: tr("Send for Approval"),
      });
      if (reason === null) return;
      await act(() => submitQuotationForApproval(id, reason), tr("Sent for approval"));
      return;
    }
    const ok = await confirm({
      title: tr("Send this quotation for approval?"),
      body: tr("It goes to the Quotation approval chain and is locked while it waits. Once approved, you can send it to the client."),
      confirmLabel: tr("Send for Approval"),
    });
    if (!ok) return;
    await act(() => submitQuotationForApproval(id), tr("Sent for approval"));
  }

  async function onWithdraw() {
    const ok = await confirm({
      title: tr("Withdraw from approval?"),
      body: tr("The approval request is cancelled and you can change the quotation again. Send it for approval when it is ready."),
      confirmLabel: tr("Withdraw"),
      cancelLabel: tr("Keep Waiting"),
    });
    if (!ok) return;
    await act(() => withdrawQuotationApproval(id), tr("Withdrawn from approval"));
  }

  async function onRevise() {
    if (!q) return;
    const ok = await confirm({
      title: tv("Revise {{number}} into version {{next}}?", { number: q.doc_number || tr("this quotation"), next: (q.version || 1) + 1 }),
      body: tr("A draft copy opens with the same lines, notes and terms, to be approved again. Sending it withdraws this version and its link."),
      confirmLabel: tr("Revise Quotation"),
    });
    if (!ok) return;
    setBusy(true);
    try {
      const next = await reviseQuotation(id);
      navigate(quotationHref(next.quotation_id));
    } catch (e) {
      toast.error(errMsg(e));
      setBusy(false);
    }
  }

  async function onRevoke() {
    if (!q) return;
    const ok = await confirm({
      title: tr("Revoke the link?"),
      body: `${party}: ${tr("the link stops working at once, for everyone who has it.")}`,
      confirmLabel: tr("Revoke Link"),
      cancelLabel: tr("Keep It"),
      destructive: true,
    });
    if (!ok) return;
    await act(() => revokeQuotationLink(id), tr("Link revoked"));
  }

  async function onCopyLink() {
    if (!q) return;
    // The token is shown once and stored only as a hash, so copying a link
    // means making a new one, which retires the one already sent.
    if (q.share_active) {
      const ok = await confirm({
        title: tr("Make a new link?"),
        body: tr("The new link is copied, and the one already sent stops working."),
        confirmLabel: tr("Make New Link"),
      });
      if (!ok) return;
    }
    setBusy(true);
    try {
      const out = await shareQuotation(id);
      await copy(out.url);
      await load();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  /** The worksheet with a costing's lines in the place of its own, the prices typed for its families kept where they can be. */
  const imported = (p: FromCostingPreview) => {
    const decimals = decimalsOf(ccy);
    return importLines(sheet, p.lines.map((l) => toQLine(l, decimals)), { registry, taxCodes: tax.codes, decimals });
  };

  const answerable = status === "SENT" && !superseded;
  const approved = q.approval_state === "APPROVED";
  const accepted = ["ACCEPTED", "CONVERTED"].includes(status);
  let primary: React.ReactNode = null;
  if (status === "DRAFT" && !superseded) {
    if (pending && can("edit")) {
      primary = (
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void onWithdraw()}>
          {tr("Withdraw")}
        </Button>
      );
    } else if (q.awaits_our_signature) {
      primary = canSign("approve") ? (
        <Button size="sm" disabled={toSave || busy} title={toSave ? tr("Save the worksheet first") : undefined} onClick={() => setDialog("sign")}>
          {tr("Sign")}
        </Button>
      ) : null;
    } else if (approved && mayMove("SENT")) {
      primary = (
        <Button size="sm" disabled={toSave || busy} title={toSave ? tr("Save the worksheet first") : undefined} onClick={() => setDialog("send")}>
          {tr("Send")}
        </Button>
      );
    } else if (!approved && can("edit")) {
      primary = (
        <Button size="sm" disabled={busy || lines.length === 0} onClick={() => void onSubmitForApproval()}>
          {tr("Send for Approval")}
        </Button>
      );
    }
  } else if (status === "SENT" && !superseded && mayMove("SENT")) {
    primary = (
      <Button size="sm" disabled={busy} onClick={() => setDialog("send")}>
        {tr("Send Again")}
      </Button>
    );
  } else if (accepted) {
    // The paper to pay on (BIL-01). The deposit is asked for once, then changed beside the paper.
    primary = (
      <Button size="sm" disabled={busy} onClick={() => (can("edit") && !q.deposit_asked?.basis ? setDialog("pro-forma") : navigate(proFormaHref(id)))}>
        {tr("Pro Forma")}
      </Button>
    );
  }

  const menu = (
    <MoreMenu label={tr("Quotation actions")}>
      <DropdownItem onSelect={() => void downloadQuotationPdf(id, language, q.doc_number || "quotation").catch((e) => toast.error(errMsg(e)))}>
        {tr("Download PDF")}
      </DropdownItem>
      {q.sent_at ? <DropdownItem onSelect={() => setDialog("views")}>{tr("Views")}</DropdownItem> : null}
      {accepted && q.dossier_id && deposits.ask ? <DropdownItem onSelect={() => setDialog("deposit")}>{tr("Ask for a Deposit")}</DropdownItem> : null}
      {status === "SENT" && !superseded && can("edit") ? <DropdownItem onSelect={() => void onCopyLink()}>{tr("Copy Link")}</DropdownItem> : null}
      {answerable && can("approve") ? <DropdownItem onSelect={() => setDialog("accept")}>{tr("Record Acceptance")}</DropdownItem> : null}
      {answerable && mayMove("REJECTED") ? <DropdownItem onSelect={() => setDialog("decline")}>{tr("Record Decline")}</DropdownItem> : null}
      {["SENT", "REJECTED", "EXPIRED"].includes(status) && !q.open_revision_id && can("create") ? (
        <DropdownItem onSelect={() => void onRevise()}>{tr("Revise")}</DropdownItem>
      ) : null}
      {status === "ACCEPTED" && can("edit") ? (
        <DropdownItem onSelect={() => void act(() => convertQuotation(id), tr("Invoice draft created"))}>{tr("Create Invoice Draft")}</DropdownItem>
      ) : null}
      {q.share_active && can("edit") ? (
        <DropdownItem destructive onSelect={() => void onRevoke()}>
          {tr("Revoke Link")}
        </DropdownItem>
      ) : null}
    </MoreMenu>
  );

  // Why the language cannot change, said beside the switch: it is never dead without a reason.
  const languageLock =
    editable ? null
    : status !== "DRAFT" ? tr("The language is fixed once the quotation is sent.")
    : pending ? tr("The language is fixed while the quotation waits for approval.")
    : tr("Your role can read this quotation but not change its language.");

  // Nothing to pick once it is in the company's one language. A draft begun in
  // the other keeps the switch, which is how it is moved.
  const oneLanguage = companyLanguage?.toUpperCase() === language;
  const clientLanguage = !companyLanguage && (q.client_language === "FR" || q.client_language === "EN") ? q.client_language : null;

  const callouts = (
    <>
      {editable && !approved && clientLanguage && clientLanguage !== language ? (
        <Callout
          tone="info"
          title={clientLanguage === "FR" ? tr("This client writes in French.") : tr("This client writes in English.")}
          action={
            <Button size="sm" variant="outline" icon={null} onClick={() => void save({ language: clientLanguage })}>
              {clientLanguage === "FR" ? tr("Switch to French") : tr("Switch to English")}
            </Button>
          }
        >
          {clientLanguage === "FR" ? tr("The quotation is in English.") : tr("The quotation is in French.")}
        </Callout>
      ) : null}
      {setBack.length > 0 ? (
        <Callout tone="info" title={tr("Set back to cost.")}>
          {tv("What we pay for the client is billed at what it cost us: {{names}}. Save the worksheet to keep it.", { names: setBack.map((l) => l.label).join(", ") })}
        </Callout>
      ) : null}
      {superseded ? <Callout tone="warn" title={tr("A newer version has been sent.")}>{tr("This version is withdrawn and its link no longer opens.")}</Callout> : null}
      {q.open_revision_id ? (
        <Callout tone="info" title={tr("A revision is being drafted.")}>
          <AccessLink to={quotationHref(q.open_revision_id)} className="text-primary-ink underline">
            {tr("Open the Revision")}
          </AccessLink>
        </Callout>
      ) : null}
      {status === "DRAFT" && pending ? (
        <Callout tone="info" title={tr("Waiting for approval.")}>
          {tr("It is locked while the approver decides. Withdraw it to change it.")}
        </Callout>
      ) : null}
      {status === "DRAFT" && q.approval_state && q.loss_reason ? (
        <Callout tone="warn" title={tr("Priced at or below its cost.")}>
          {tv("Reason given: {{reason}}", { reason: q.loss_reason })}
        </Callout>
      ) : null}
      {status === "DRAFT" && q.approval_state && lines.some((l) => l.vat_reason) ? (
        <Callout tone="warn" title={tr("Sold without VAT.")}>
          {lines.map((l, i) => (l.vat_reason ? <p key={i}>{tv("{{line}}: {{reason}}", { line: l.label, reason: l.vat_reason })}</p> : null))}
        </Callout>
      ) : null}
      {status === "DRAFT" && q.approval_state === "REJECTED" ? (
        <Callout tone="warn" title={tr("Not approved.")}>
          {q.approval_note || tr("The approver gave no reason.")}
        </Callout>
      ) : null}
      {status === "DRAFT" && approved ? (
        q.awaits_our_signature ? (
          <Callout tone="warn" title={tr("Approved.")}>{tr("It waits for our signature before it can go to the client.")}</Callout>
        ) : (
          <Callout tone="ok" title={q.our_signature ? tr("Approved and signed.") : tr("Approved.")}>
            {tr("Send it to the client when you are ready.")}{" "}
            {q.our_signature ? tr("A change takes the approval and the signature off, and it is approved again.") : null}
          </Callout>
        )
      ) : null}
      {status === "REJECTED" && q.decline_reason ? <Callout tone="warn" title={tr("Declined.")}>{q.decline_reason}</Callout> : null}
      {accepted && (q.answered_by_name || q.acceptance_how) ? <Accepted q={q} /> : null}
    </>
  );

  // Ours from the day it is approved, theirs from the day they answer: optional, an order or an email accepts it too.
  const signatures =
    q.our_signature || q.client_signature || q.awaits_our_signature ? (
      <SignatureSides
        ours={q.our_signature}
        missing={q.awaits_our_signature ? tr("Not yet") : null}
        client={
          q.client_signature ? { who: q.client_signature.name, about: tv("Online, {{date}}", { date: dateFmt(q.client_signature.signed_at) }), done: true }
          : accepted ? { who: q.answered_by_name || tr("Accepted"), about: q.answered_at ? dateFmt(q.answered_at) : null, done: true }
          : { who: tr("Not yet"), about: null, done: false }
        }
      />
    ) : null;

  const worksheet = (
    <div className="space-y-4">
      {/* The prices first: the rest starts filled in, and a first quotation rarely changes it (QUO-06). */}
      <section ref={worksheetRef} className="lux-card space-y-3 p-4" aria-labelledby="q-lines">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="q-lines" className="text-base font-semibold">{tr("Worksheet")}</h2>
          {editable ? (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => setDialog("import")}>
                {tr("Import From Costing")}
              </Button>
              <Button size="sm" disabled={!toSave} onClick={() => void save(bodyOf(sheet))}>
                {tr("Save Worksheet")}
              </Button>
            </div>
          ) : null}
        </div>
        <Worksheet
          sheet={sheet}
          onSheet={(change) => {
            setSheet(change);
            setDirty(true);
          }}
          registry={registry}
          currency={ccy}
          readOnly={!editable}
          taxCodes={tax.codes}
          taxCodesDegraded={tax.degraded}
          companyVat={q.sales_vat}
          open={open}
          onOpen={setOpen}
          asked={reasonsAsked}
        />
        <Totals lines={lines} currency={ccy} taxCodes={tax.codes} ownCost={Number(q.own_cost_total) || 0} />
        <QuotationRate quotation={q} />
      </section>

      <section className="lux-card space-y-3 p-4" aria-labelledby="q-details">
        <h2 id="q-details" className="text-base font-semibold">{tr("Details")}</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Field label={tr("Title")}>
            <Input defaultValue={q.title || ""} readOnly={!editable} maxLength={200} onBlur={(e) => editable && e.target.value !== (q.title || "") && void save({ title: e.target.value.trim() || null })} />
          </Field>
          <Field label={tr("Valid Until")}>
            <DateField value={q.valid_until ? String(q.valid_until).slice(0, 10) : ""} disabled={!editable} onChange={(v) => void save({ valid_until: v || null })} />
          </Field>
          <Field label={tr("Payment Days")} about={tr("Days the client has to pay after the invoice. Starts with the client's own terms.")}>
            <Input
              type="number"
              min="0"
              max="365"
              step="1"
              defaultValue={q.payment_terms_days ?? ""}
              readOnly={!editable}
              onBlur={(e) => {
                if (!editable) return;
                const raw = e.target.value.trim();
                const v = raw === "" ? null : Math.max(0, Math.min(365, Math.round(Number(raw))));
                if (v !== null && Number.isNaN(v)) return;
                if (v !== (q.payment_terms_days ?? null)) void save({ payment_terms_days: v });
              }}
            />
          </Field>
          <Field label={tr("Currency")}>
            <CurrencySelect value={ccy} allowEmpty={false} disabled={!editable} onChange={(code) => code !== ccy && void onCurrency(code)} />
          </Field>
          <Field label={tr("Quote Model")}>
            <Select value={q.quote_model || "HT_ON_TOP"} disabled={!editable} onChange={(e) => void save({ quote_model: e.target.value as "HT_ON_TOP" | "TTC" })}>
              <option value="HT_ON_TOP">{tr("HT Plus VAT")}</option>
              <option value="TTC">{tr("TTC")}</option>
            </Select>
          </Field>
        </div>
      </section>

      <section className="lux-card space-y-3 p-4" aria-labelledby="q-notes">
        <h2 id="q-notes" className="text-base font-semibold">{tr("Notes")}</h2>
        {/* What the costing says to our own people, read here so nobody opens it for that (QUO-31). */}
        {q.costing?.notes ? (
          <div role="group" aria-labelledby="q-costing-notes" className="space-y-2 rounded-lg border border-border bg-muted/40 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <h3 id="q-costing-notes" className="text-sm font-medium">{tr("Notes From the Costing")}</h3>
              <Pill tone="mute">{tr("Internal")}</Pill>
              <InfoHint label={tr("About the notes from the costing")}>{tr("Written on the costing for our own people. They are never printed, and the client never reads them.")}</InfoHint>
              <Button size="sm" variant="outline" className="ml-auto" onClick={() => void copyNotes(q.costing?.notes || "")}>
                {tr("Copy")}
              </Button>
            </div>
            <p className="whitespace-pre-line break-words text-sm">{q.costing.notes}</p>
          </div>
        ) : null}
        <Field label={tr("Notes")} about={tr("Start a line with a dash for a bullet, or with 1. for a numbered list. Indent with two spaces to nest. They print as typed.")}>
          <Textarea
            rows={6}
            defaultValue={q.notes || ""}
            readOnly={!editable}
            maxLength={8000}
            onBlur={(e) => editable && e.target.value !== (q.notes || "") && void save({ notes: e.target.value.trim() ? e.target.value : null })}
          />
        </Field>
        <Field label={tr("Terms")} about={tr("Starts with the standard terms from Quotation Settings, in the quotation's language. Changes here apply to this quotation only.")}>
          <Textarea
            rows={8}
            defaultValue={q.terms || ""}
            key={`terms-${q.language}-${q.updated_at || ""}`}
            readOnly={!editable}
            onBlur={(e) => editable && e.target.value !== (q.terms || "") && void save({ terms: e.target.value.trim() ? e.target.value : null })}
          />
        </Field>
      </section>
    </div>
  );

  return (
    <section className={pageShell.wide}>
      <PageHeader
        eyebrow={<HubCrumb area="Quotations" to="/sales/quotations" />}
        title={`${q.doc_number || tr("Draft Quotation")}${q.version > 1 ? ` v${q.version}` : ""}`}
        action={
          <div className="flex flex-wrap items-center gap-2">
            {/* Once sent for approval, that alone, as on a transit order. */}
            {status === "DRAFT" && q.approval_state === "PENDING" ? null : <Pill tone={statusTone(status)}>{statusLabel(status)}</Pill>}
            {status === "DRAFT" && q.approval_state ? <Pill tone={approvalTone(q.approval_state)}>{approvalLabel(q.approval_state)}</Pill> : null}
            {!oneLanguage && (
              <div className="flex items-center gap-1">
                {/* Locked, the language it is in stays readable and the other one is greyed. */}
                <Segmented
                  label={tr("Language")}
                  value={language as QuotationLanguage}
                  options={languageLock ? LANGUAGE_OPTIONS.map((o) => ({ ...o, disabled: o.value !== language })) : LANGUAGE_OPTIONS}
                  onChange={(v) => editable && void save({ language: v })}
                />
                {languageLock ? <InfoHint label={tr("About the language")}>{languageLock}</InfoHint> : null}
              </div>
            )}
            {/* One piece: on a phone the menu never falls to a line of its own. */}
            <div className="flex items-center gap-2">
              {primary}
              {menu}
            </div>
          </div>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
        {q.lead ? (
          <AccessLink to={`/sales/leads/${q.lead.lead_id}`} whenDenied="text" className="font-medium text-primary-ink underline">
            {party}
          </AccessLink>
        ) : (
          <span className="font-medium text-foreground">{party}</span>
        )}
        {q.quote_request ? (
          <AccessLink to={requestHref(q.quote_request.lead_id, q.quote_request.quote_request_id)} whenDenied="text" className="text-primary-ink underline">
            {q.quote_request.public_ref || q.quote_request.title || tr("Request")}
          </AccessLink>
        ) : null}
        {q.costing ? (
          <AccessLink to={`/costing/costing/${q.costing.costing_id}`} whenDenied="text" className="text-primary-ink underline">
            {q.costing.doc_number ? `${trc("Costing", "sheet")} ${q.costing.doc_number}` : costingName()}
          </AccessLink>
        ) : null}
        {q.valid_until ? <span>{`${tr("Valid until")} ${dateFmt(q.valid_until)}`}</span> : null}
        {q.viewed_at ? <span>{`${tr("Viewed")} ${dateFmt(q.viewed_at)}`}</span> : q.sent_at ? <span>{tr("Not viewed yet")}</span> : null}
        <span className="ml-auto" role="status" aria-live="polite">
          {saving === "saving" ? tr("Saving…") : saving === "saved" ? tr("Saved") : dirty ? tr("Not saved yet") : ""}
        </span>
      </div>
      {saving === "error" && saveError ? <ErrorState message={saveError} /> : null}
      <div className="mb-4 space-y-2">
        {draft.pending ? (
          <DraftBanner
            savedAt={draft.pending.savedAt}
            what={tr("quotation")}
            onRestore={() => {
              const v = draft.restore();
              if (!v) return;
              // One kept before families had a price names none.
              setSheet({ ...EMPTY_SHEET, ...v });
              setDirty(true);
              setTab("worksheet");
            }}
            onDiscard={draft.discard}
          />
        ) : null}
        {callouts}
        {signatures}
      </div>

      <Tabs
        value={tab}
        onValueChange={(v) => setTab(v as Tab)}
        label={tr("Quotation")}
        tabs={[
          { value: "worksheet", label: tr("Worksheet"), content: worksheet },
          { value: "margin", label: tr("Margin"), content: <MarginView lines={lines} currency={ccy} taxCodes={tax.codes} familyOrder={familyOrder} ownCost={Number(q.own_cost_total) || 0} ownCosts={q.own_costs} /> },
          {
            value: "preview",
            label: tr("Preview"),
            content:
              tab === "preview" ? (
                <div className="space-y-2">
                  {toSave ? <p className="text-sm text-muted-foreground">{tr("Your changes are shown here and not saved yet.")}</p> : null}
                  <QuotationPreview id={id} language={language} stamp={stamp} unsaved={toSave ? bodyOf(sheet) : null} />
                </div>
              ) : null,
          },
        ]}
      />

      <RecordDetails kind="quotation" id={id} readWith={q} className="mt-6" />

      <SendDialog open={dialog === "send"} onClose={() => setDialog(null)} q={q} language={language} onSent={(r) => adopt(r.quotation)} />
      <SignDocumentModal
        open={dialog === "sign"}
        entityRef={`quotation:${id}`}
        docType="QUOTATION"
        reasonCode="APPROVED"
        onClose={() => setDialog(null)}
        onSaved={() => void load()}
      />
      <AcceptDialog
        open={dialog === "accept"}
        onClose={() => setDialog(null)}
        q={q}
        onDone={() => {
          setDialog(null);
          toast.success(tr("Acceptance recorded"));
          void load();
        }}
      />
      <ProFormaDialog open={dialog === "pro-forma"} onClose={() => setDialog(null)} q={q} opens onSaved={() => navigate(proFormaHref(id))} />
      <DepositInvoiceDialog open={dialog === "deposit"} start={startFrom(q)} onClose={() => setDialog(null)} />
      <DeclineDialog
        open={dialog === "decline"}
        onClose={() => setDialog(null)}
        q={q}
        onDone={() => {
          setDialog(null);
          toast.success(tr("Decline recorded"));
          void load();
        }}
      />
      <ViewsDialog open={dialog === "views"} onClose={() => setDialog(null)} q={q} />
      <ImportCostingDialog
        open={dialog === "import"}
        onClose={() => setDialog(null)}
        prices={(p) => {
          const { kept, cleared } = imported(p);
          const name = (key: string) => {
            const heading = [...lines, ...p.lines].map((l) => resolveHeading(l, registry)).find((h) => h.key === key);
            return heading ? headingLabel(heading) : key;
          };
          return { kept: kept.map(name), cleared: cleared.map(name) };
        }}
        onImport={(p) => {
          setDialog(null);
          void save({ ...bodyOf(imported(p).sheet), costing_id: p.costing.costing_id, margin_percent: null });
        }}
      />
      {confirmDialog}
      {leaveDialog}
      {promptDialog}
    </section>
  );
}
