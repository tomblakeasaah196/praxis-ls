/**
 * The cash-request worksheet — a page on desktop, a sheet on a phone.
 *
 * ── WHY IT IS A ROUTE, AND WHY IT MIRRORS THE COSTING ──────────────────────
 *
 * The cash request was a `<Modal size="lg">` that could only be created, never
 * edited: the form posted and closed, and `PATCH /cash-requests/:id` — a route
 * the API has always exposed — had no caller at all. The same three arguments
 * that moved the costing onto its own route apply here: a document carrying a
 * file strip, a nine-column grid, a payments table and a workflow rail does not
 * fit in a dialog; a request awaiting approval has to be SENDABLE, which needs
 * an address; and the body must render from the RESPONSE, because a request
 * opened from a pasted link has a uuid and nothing else (FRONTEND_GUIDE §3.11).
 *
 * ── THE THING THIS SCREEN EXISTS TO SHOW ───────────────────────────────────
 *
 * A costing is the operations file's fulfilment budget, and this document draws
 * it down. So the grid is not a list of amounts — every row carries what the
 * budget authorised, what is already claimed against it, what this request
 * wants, and what would be left. Pick the file and the lines arrive already
 * defaulted to what remains; untick what this request is not for.
 *
 * Nothing here decides what is ALLOWED. The server re-derives every gate
 * (`assertFundable`) and a 422 is always the last word; this decides what to
 * offer, and explains a refusal before the person meets it.
 */
import * as React from "react";
import { useParams, useLocation } from "react-router-dom";
import { useAuth } from "@/app/auth/auth-context";
import { AccessLink } from "@/components/ui/access-link";
import { Record360Page } from "@/components/record-360";
import { RecordSheet, SHEET_ACTIONS } from "@/components/ui/record-sheet";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { PencilIcon } from "@/components/ui/icons";
import { Tooltip } from "@/components/ui/tooltip";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { MeterGroup } from "@/components/ui/meter";
import { EmptyState } from "@/components/ui/states";
import { ScreenError } from "@/components/connection/screen-error";
import { SkeletonTable } from "@/components/ui/skeleton";
import { DraftBanner } from "@/components/ui/draft-banner";
import { useConfirm } from "@/components/ui/use-confirm";
import { usePrompt } from "@/components/ui/use-prompt";
import { VaultPreviewDialog, type VaultPreviewDocument } from "@/components/vault-preview-dialog";
import { useToast } from "@/components/ui/toast";
import { DocButton } from "@/components/doc-button";
import { RecordDetails } from "@/components/record-details";
import { WorksheetHeader } from "@/components/worksheet";
import { useFormDraft } from "@/lib/form-draft";
import { useDecimalsOf } from "@/lib/use-base-currency";
import { leaveQuestion, useLeaveGuard } from "@/lib/use-leave-guard";
import { useCan } from "@/lib/route-access";
import { useResource, errMsg } from "@/lib/use-resource";
import { money, num, dateFmt, todayISO } from "@/lib/format";
import { tr, trc, trx, tv } from "@/lib/i18n";
import { serverWords } from "@/lib/server-words";
import * as api from "@/lib/costing-api";
import { CashRequestButtons } from "./cash-request-buttons";
import { CashLineGrid, CashTotalsFooter } from "./cash-request-lines";
import { COSTING_BASE, statusLabel as costingStatusLabel } from "./costing-model";
import {
  CASH_REQUEST_BASE,
  computeTotals,
  fromSaved,
  isEditable,
  isOverBudget,
  methodLabel,
  pickedLines,
  categoryLabel,
  requestName,
  statusLabel,
  statusTone,
  toPayload,
  BILL_BASE,
  BLANK_LINE,
  type LineDraft,
} from "./cash-request-model";
import { usePaymentMethod } from "./use-payment-method";
import { useRequestMoves } from "./use-request-moves";

/* ── The budget banner ─────────────────────────────────────────────────────── */

/**
 * The legacy's best idea, kept: the moment a file is chosen its costing is
 * checked, and the answer is a red STOP or a green go with the import beside
 * it. It is the clearest thing on that screen and it puts the refusal where the
 * person can still act on it.
 *
 * Ours adds the way forward — the costing is a LINK, so "request an unlock and
 * amend it" is one click rather than a hunt through another module.
 */
function BudgetBanner({ control }: { control: api.BudgetControl }) {
  const ref = control.costing_doc_number || tr("The costing");
  const link = control.costing_id ? (
    <AccessLink
      className="underline underline-offset-2"
      to={`${COSTING_BASE}/${control.costing_id}`}
      whenDenied="text"
    >
      {ref}
    </AccessLink>
  ) : (
    ref
  );

  if (control.can_fund === false) {
    return (
      <Callout tone="bad" title={tr("This file's budget is not approved")}>
        {trx("{{costing}} is {{status}}. No cash can be raised against this file until its budget is approved.", {
          costing: link,
          status: costingStatusLabel(control.costing_status),
        })}
      </Callout>
    );
  }
  if (control.is_over_budget) {
    return (
      <Callout
        tone="warn"
        title={tr("This request claims more than the budget has left")}
      >
        {trx("Lines over what {{costing}} has available: {{n}}. Say why below: the request can be submitted, but it cannot be approved until the costing is unlocked and amended.", {
          costing: link,
          n: num(control.breaches.length),
        })}
      </Callout>
    );
  }
  if (control.unbudgeted_line_count > 0) {
    return (
      <Callout
        tone="warn"
        title={tr("Some lines are not drawn from the budget")}
      >
        {trx("Every spend on an operations file goes through its costing. Import the line from {{costing}}, or request an unlock and add it to the sheet first.", {
          costing: link,
        })}
      </Callout>
    );
  }
  return (
    <Callout tone="ok" title={tr("Budget approved")}>
      {trx("{{costing}}: {{amount}} available on this file.", {
        costing: link,
        amount: money(control.remaining_before, control.currency),
      })}
    </Callout>
  );
}

/** The four numbers a validator and an approver need, in one block. */
function BudgetControlPanel({ control }: { control: api.BudgetControl }) {
  const ccy = control.currency || "XAF";
  const invoiced = control.invoiced ?? [];
  const row = (label: string, value: number, tone?: string) => (
    <div className="flex items-baseline justify-between gap-3">
      <span className="micro">{label}</span>
      <span className={`num whitespace-nowrap text-sm tabular-nums ${tone || "text-foreground"}`}>
        {money(value, ccy)}
      </span>
    </div>
  );
  return (
    <Panel title={tr("Budgetary Control")}>
      <div className="space-y-1.5">
        {row(tr("Budget on this file"), control.budget_total)}
        {row(tr("Committed by other requests"), control.committed_elsewhere)}
        {invoiced.length > 0 && row(tr("Invoiced by suppliers"), invoiced.reduce((s, l) => s + l.amount, 0))}
        {row(tr("Available to this request"), control.remaining_before)}
        {row(tr("Claimed here"), control.claimed_here)}
        {row(
          tr("Remaining after this"),
          control.remaining_after,
          control.remaining_after < 0
            ? "font-medium text-[rgb(var(--bad))]"
            : undefined,
        )}
      </div>
      {invoiced.length > 0 && (
        <ul className="mt-3 space-y-1 border-t border-border pt-2 text-xs text-muted-foreground">
          {invoiced.map((l) => (
            <li key={l.costing_line_id}>
              {trx("{{line}}: {{amount}} on supplier invoice {{ref}}", {
                line: l.label || "—",
                amount: money(l.amount, ccy),
                ref: (
                  <AccessLink className="underline underline-offset-2" to={`${BILL_BASE}/${l.supplier_invoice_id}`} whenDenied="text">
                    {l.bill}
                  </AccessLink>
                ),
              })}
            </li>
          ))}
        </ul>
      )}
      {control.is_over_budget && (
        <ul className="mt-3 space-y-1 border-t border-border pt-2">
          {control.breaches.map((b) => (
            <li
              key={b.costing_line_id}
              className="flex flex-wrap items-baseline gap-2"
            >
              <Pill tone="bad">{tr("Over")}</Pill>
              <span className="text-sm text-foreground">{b.label || "—"}</span>
              <span className="num micro">
                {money(b.claim, ccy)} {tr("of")} {money(b.remaining, ccy)}
              </span>
              <span className="num micro text-[rgb(var(--bad))]">
                +{money(b.excess, ccy)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/* ── The payments ────────────────────────────────────────────────────── */

/**
 * Every instalment, and who took it.
 *
 * Partial disbursement has been recorded correctly since 10719 and surfaced as
 * a single number. A request the treasury funded in two tranches is two
 * movements of money, two régie advances and two acknowledgements, and this is
 * where they become visible.
 */
function PaymentsPanel({
  request,
  currency,
  onAcknowledge,
  busy,
  self = false,
}: {
  request: api.CashRequestDetail;
  currency: string;
  onAcknowledge: (paymentId: string) => void;
  busy: boolean;
  /** My Requests: the receipt's document page is Finance's (MOD-49). */
  self?: boolean;
}) {
  // `request.payments`, not a `|| []` fallback held in a local: the fallback is
  // a fresh array on every render, so the memo below would recompute on each
  // one (react-hooks/exhaustive-deps, an error in this codebase). The empty
  // case is handled inside the memo instead.
  const payments = request.payments;
  const me = useAuth().user?.user_id;
  const mayWrite = useCan("MOD-49")("edit") || self;
  const requested = Number(request.amount || 0);
  const paid = Number(request.disbursed_amount || 0);
  const outstanding = Math.round((requested - paid) * 100) / 100;

  /*
   * The balance after each instalment, and the reference its receipt prints.
   *
   * Both are derived from the SAME ordering the server uses to number a receipt
   * (`paid_on`, then when it was recorded, then the payment id; see the
   * CASH_PAYMENT_RECEIPT projection), so the "R2" on this screen and the "R2" on
   * the paper are the same tranche. Two payments released on one day would
   * otherwise order arbitrarily here and deterministically there, and the two
   * would disagree.
   */
  const unnumbered = tr("Payment Request");
  const rows = React.useMemo(() => {
    const ordered = [...(payments || [])].sort(
      (a, b) =>
        String(a.paid_on).localeCompare(String(b.paid_on)) ||
        String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")) ||
        a.cash_request_payment_id.localeCompare(b.cash_request_payment_id),
    );
    let running = 0;
    return ordered.map((p, i) => {
      running = Math.round((running + Number(p.amount || 0)) * 100) / 100;
      return {
        ...p,
        balance: Math.round((requested - running) * 100) / 100,
        receipt_number: `${request.doc_number || unnumbered} / R${i + 1}`,
      };
    });
  }, [payments, requested, request.doc_number, unnumbered]);

  return (
    <Panel title={trc("Disbursement", "payment")}>
      {/* One scale, so "paid" and "outstanding" are read against the request
          rather than against each other. */}
      <MeterGroup
        ariaLabel={tr("How much of this request has been disbursed")}
        max={requested || 1}
        rows={[
          {
            label: tr("Requested"),
            value: requested,
            display: money(requested, currency),
            tone: "neutral",
          },
          {
            label: tr("Disbursed"),
            value: paid,
            display: money(paid, currency),
            tone: "accent",
          },
          {
            label: trc("Outstanding", "payout"),
            value: outstanding,
            display: money(outstanding, currency),
            tone: outstanding > 0 ? "warn" : "ok",
          },
        ]}
      />

      {rows.length === 0 ? (
        <p className="micro mt-3">{tr("Nothing has been paid out yet.")}</p>
      ) : (
        // A list and not a table: in this narrow panel the columns ran off the
        // right edge, and with them the two buttons.
        <ul className="mt-3 divide-y divide-border border-t border-border">
          {rows.map((p) => (
            <li key={p.cash_request_payment_id} className="space-y-1.5 py-3 last:pb-0">
              <div className="flex items-baseline justify-between gap-3">
                <span className="num text-sm">{dateFmt(p.paid_on)}</span>
                <span className="num text-right text-sm font-medium tabular-nums">
                  {money(p.amount, currency)}
                  {p.account_amount != null && p.account_currency && p.account_currency !== currency && (
                    <span className="micro block" title={p.account_label || undefined}>
                      {money(p.account_amount, p.account_currency)}
                    </span>
                  )}
                </span>
              </div>
              {/* Running, not final: a request paid in parts is read to answer
                  "how much is left". The same figure as on this payment's receipt. */}
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <span className="micro num">{tv("Left after it: {{amount}}", { amount: money(p.balance, currency) })}</span>
                {p.received_at ? (
                  <span className="micro">
                    {trc("Received", "date")} {dateFmt(p.received_at)}
                    {p.received_ack_kind === "WET_SCAN" ? ` · ${tr("signed on paper")}` : ""}
                  </span>
                ) : (
                  <Pill tone="warn">{tr("Not acknowledged")}</Pill>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 empty:hidden">
                {/* The receipt names whoever presses this, and carries their seal:
                    nobody presses it in the place of the person who got the money. */}
                {!p.received_at && (me && p.receiver_user_id === me && mayWrite ? (
                  <Button size="sm" variant="outline" loading={busy} onClick={() => onAcknowledge(p.cash_request_payment_id)}>
                    {tr("Acknowledge Receipt")}
                  </Button>
                ) : p.receiver_name ? (
                  <span className="micro">{tv("Waiting for {{name}} to acknowledge the cash", { name: p.receiver_name })}</span>
                ) : null)}
                {/* Every payment has its own receipt (owner Q16 C): what was paid
                    and what is still to run, signed by who gave it and who took it. */}
                {!self && (
                  <DocButton docType="CASH_PAYMENT_RECEIPT" id={p.cash_request_payment_id} title={p.receipt_number} label={tr("Receipt")} />
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/* ── The body ──────────────────────────────────────────────────────────────── */

type BudgetLines = api.CostingBudget["lines"];

/** What is left to ask for on each budget line: what its supplier already invoiced is paid from the invoice. */
const leftToAsk = (lines: BudgetLines = [], invoiced: api.BudgetControl["invoiced"] = []): BudgetLines =>
  lines.map((b) => {
    const billed = invoiced.find((x) => x.costing_line_id === b.costing_line_id)?.amount ?? 0;
    return billed ? { ...b, remaining: Math.max(0, Number(b.remaining) - billed) } : b;
  });

/** Typed lines, against what the budget has left now. */
const onBudget = (lines: LineDraft[], budget: BudgetLines) =>
  lines.map((l) => {
    const b = l.costing_line_id && budget.find((x) => x.costing_line_id === l.costing_line_id);
    return b ? { ...l, remaining: Number(b.remaining), budget: Number(b.budget) } : l;
  });

const keptHere = () =>
  tr("The lines you changed are not saved yet. This browser keeps a copy and offers it when you open the request again.");

export function CashRequest360({
  id,
  variant = "page",
  onChanged,
  onUnsaved,
  port = api.FINANCE_REQUESTS,
}: {
  id: string;
  variant?: "page" | "modal";
  onChanged?: () => void;
  /** Whether lines are typed and not saved, for the window around this. */
  onUnsaved?: (unsaved: boolean) => void;
  /** Whose routes: Finance's (the default) or the requester's own (My Requests). */
  port?: api.CashRequestPort;
}) {
  const res = useResource(() => port.get(id), [id, port]);
  const cr = res.data;
  // My Requests (TRX-71) is the requester's own door and needs no MOD-49 grant:
  // it offers what /payment-requests/mine accepts, and none of Finance's decisions.
  const self = port.self;
  const may = useRequestMoves(cr, self);

  const [lines, setLines] = React.useState<LineDraft[] | null>(null);
  const [dirty, setDirty] = React.useState(false);
  /** The request whose lines were typed over and are not saved. */
  const edited = React.useRef<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [confirm, confirmUi] = useConfirm();
  const [ask, askUi] = usePrompt();
  const [preview, setPreview] = React.useState<VaultPreviewDocument | null>(null);
  const toast = useToast();

  const editable = may.edit;
  const control = cr?.budget_control || null;

  /*
   * The budget the lines are measured against. Loaded for THIS request, so the
   * ledger leaves its own claims out — otherwise an approved request would be
   * measured against a balance it is itself inside, and every line would read
   * as over budget.
   */
  const budgetRes = useResource(
    () => (cr ? port.budget(cr) : Promise.resolve(null)),
    [cr?.costing_id, id, port],
  );

  const invoiced = cr?.budget_control?.invoiced;
  const budget = React.useMemo(() => leftToAsk(budgetRes.data?.lines, invoiced), [budgetRes.data, invoiced]);

  React.useEffect(() => {
    if (!cr) return;
    const byLine = new Map(budget.map((b) => [b.costing_line_id, b]));
    // Read again while somebody types (a payment acknowledged, a setting
    // changed): their lines stay, and only what the budget has left is new.
    if (edited.current === id && isEditable(cr.status)) {
      setLines((now) => onBudget(now || [], budget));
      return;
    }
    edited.current = null;
    setLines(
      (cr.lines || []).map((l) =>
        fromSaved(
          l,
          l.costing_line_id ? byLine.get(l.costing_line_id) : undefined,
        ),
      ),
    );
    setDirty(false);
  }, [cr, budget, id]);

  /* Nothing typed on the lines is lost (CST-20), as on the costing sheet. */
  const unsaved = Boolean(editable && dirty);
  const draftValues = React.useMemo(() => ({ lines }), [lines]);
  const draft = useFormDraft({
    key: `payment-request:${id}`,
    values: draftValues,
    label: cr?.doc_number || tr("Payment Request"),
    enabled: Boolean(editable && lines),
    changed: unsaved,
  });
  const kept = draft.pending?.values.lines?.length ? draft.pending : null;
  const leaveDialog = useLeaveGuard(unsaved, keptHere());
  React.useEffect(() => onUnsaved?.(unsaved), [onUnsaved, unsaved]);

  function change(next: LineDraft[]) {
    edited.current = id;
    setLines(next);
    setDirty(true);
  }
  /** What is on screen is what is stored. */
  function settled() {
    edited.current = null;
    setDirty(false);
    draft.clear();
  }

  const { reload } = res;
  const refresh = React.useCallback(() => {
    reload();
    budgetRes.reload();
    onChanged?.();
  }, [reload, budgetRes, onChanged]);

  const ccy = cr?.currency || budgetRes.data?.currency || "XAF";
  const decimals = useDecimalsOf()(ccy);
  // The totals follow the lines as they are typed. A request nobody is editing
  // shows the ones it was approved with, cents and all when it holds some.
  const totals = (!(editable && lines) && cr?.totals) || computeTotals(lines || [], decimals);
  const overBudget = (lines || []).some((l) => isOverBudget(l, decimals));

  const submitted = !!cr?.justification_submitted_at && ["DISBURSED", "CLOSED_SHORT"].includes(cr?.status || "");
  const receipts = (cr?.lines || []).filter((l) => l.proof_vault_id);

  async function confirmJustification() {
    const date = await ask({
      title: tr("Confirm This Justification?"),
      description: tr("What each line spent is posted and the advance is cleared. You cannot confirm a justification you submitted or an advance you hold."),
      label: tr("Posting Date"),
      type: "date",
      defaultValue: todayISO(),
      confirmLabel: tr("Confirm and Post"),
    });
    if (date === null) return;
    await act(
      () => api.confirmCashRequestJustification(id, { entry_date: date || undefined }),
      tr("Justification confirmed"),
    );
  }

  async function sendBack() {
    const reason = await ask({
      title: tr("Send This Justification Back?"),
      description: tr("Nothing is posted. The requester sees your reason and can submit again."),
      label: tr("Reason"),
      multiline: true,
      validate: (v) => (v.trim() ? null : tr("Say why, so the requester can fix it.")),
      confirmLabel: tr("Send Back"),
    });
    if (!reason) return;
    await act(() => api.returnCashRequestJustification(id, reason), tr("Sent back"));
  }

  /** Run one action, surfacing its refusal rather than swallowing it. */
  async function act(fn: () => Promise<unknown>, success: string) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      toast.success(success);
      refresh();
      return true;
    } catch (err) {
      setError(errMsg(err));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!lines) return false;
    return act(
      async () => {
        await port.update(id, { lines: pickedLines(lines).map(toPayload) });
        settled();
      },
      tr("Saved"),
    );
  }

  /** With the lines on screen: the server takes the two together. */
  const [askMethod, methodUi] = usePaymentMethod(cr, async ({ method, details }) => {
    await port.update(id, { lines: pickedLines(lines || []).map(toPayload), disbursement_method: method || undefined, disbursement_details: details });
    settled();
    refresh();
  });

  /** Seed the sheet from the budget, defaulted to what each line has LEFT. */
  async function importFromBudget() {
    if (
      (lines || []).length > 0 &&
      !(await confirm({
        title: tr("Load the budget again?"),
        body: tr("The lines here are replaced by what each budget line has left. What you typed on them goes."),
        confirmLabel: tr("Load From Budget"),
      }))
    )
      return;
    await act(async () => {
      await port.importCosting(id);
      settled();
    }, tr("Budget lines loaded"));
  }

  /*
   * Why the budget could not be pulled in when the request was created.
   *
   * The register's New-request dialog creates the request and immediately loads
   * its costing lines, so the sheet normally opens populated. When that load is
   * refused — an unapproved costing, a fully-claimed one — the reason travels
   * here in the navigation state rather than being shown on a dialog that is
   * closing: this is the screen with the "Load from budget" button on it, so
   * this is where a reader can act on the answer.
   */
  const loadFailed =
    (useLocation().state as { loadFailed?: string } | null)?.loadFailed || null;

  // Until its lines are in, nothing says that it has none, or offers to load them again.
  if (cr ? !lines : res.loading) return <SkeletonTable rows={6} cols={5} />;
  if (res.error)
    return (
      <ScreenError
        message={res.error}
        what={tr("Payment Request")}
        onRetry={res.reload}
      />
    );
  if (!cr)
    return (
      <EmptyState
        title={tr("Not found")}
        hint={tr("This payment request could not be loaded.")}
      />
    );

  const actions = (
    <CashRequestButtons
      request={cr}
      may={may}
      port={port}
      lines={{ count: (lines || []).length, unsaved, overBudget, total: totals.total_payable, save, saving: busy, askMethod, load: () => void importFromBudget() }}
      onChanged={refresh}
    />
  );

  const body = (
    <div className="space-y-4">
      {error && <ScreenError message={error} what={tr("This action")} />}
      {kept && (
        <DraftBanner
          savedAt={kept.savedAt}
          what={tr("payment request")}
          onRestore={() => {
            const v = draft.restore();
            if (v?.lines) change(onBudget(v.lines, budget));
          }}
          onDiscard={draft.discard}
        />
      )}

      {may.turn && <p className="text-sm text-muted-foreground">{may.turn}</p>}

      {/* Why the request came back, and what to fix. */}
      {cr.rejection_reason && cr.status !== "REJECTED" && (
        <Callout tone="warn" title={tr("This was rejected once")}>
          {serverWords(cr.rejection_reason)}
        </Callout>
      )}
      {cr.status === "REJECTED" && cr.rejection_reason && (
        <Callout tone="bad" title={trc("Rejected", "request")}>
          {serverWords(cr.rejection_reason)}
          {cr.rejected_at ? ` · ${dateFmt(cr.rejected_at)}` : ""}
        </Callout>
      )}
      {/* 15570: the requester submitted what they spent; Finance checks it.
          Only the confirmation posts, and never by the requester. */}
      {submitted && self && (
        <Callout tone="info" title={tr("With Finance for checking")}>
          {tr("Your justification was submitted")} {dateFmt(cr.justification_submitted_at)}.{" "}
          {tr("Nothing is recorded until Finance confirms it.")}
        </Callout>
      )}
      {submitted && !self && (
        <Callout
          tone="warn"
          title={tr("Justification to check")}
          action={
            may.check && (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" loading={busy} onClick={() => void confirmJustification()}>
                  {tr("Confirm Justification")}
                </Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void sendBack()}>
                  {tr("Send Back")}
                </Button>
              </div>
            )
          }
        >
          {tr("Submitted")} {dateFmt(cr.justification_submitted_at)}.{" "}
          {tr("Check what each line spent against its receipt. Confirming posts it and clears the advance.")}
          {receipts.length > 0 && (
            <span className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
              {receipts.map((l) => (
                <button
                  key={l.cash_request_line_id || l.proof_vault_id}
                  type="button"
                  className="text-sm text-primary-ink underline underline-offset-2"
                  onClick={() =>
                    setPreview({ doc_id: l.proof_vault_id!, title: `${tr("Receipt")}: ${l.label || ""}` })
                  }
                >
                  {`${tr("Receipt")}: ${l.label || ""}`}
                </button>
              ))}
            </span>
          )}
        </Callout>
      )}
      {!submitted && cr.justification_returned_at && cr.status === "DISBURSED" && (
        <Callout tone="warn" title={tr("Justification sent back")}>
          {cr.justification_return_reason}
          {` · ${dateFmt(cr.justification_returned_at)}`}
        </Callout>
      )}
      {cr.settlement_reason && (
        <Callout tone="info" title={tr("Settled short")}>
          {cr.settlement_reason}
        </Callout>
      )}
      {cr.over_budget_reason && (
        <Callout tone="warn" title={tr("Raised over budget")}>
          {cr.over_budget_reason}
        </Callout>
      )}

      {loadFailed && (lines || []).length === 0 && (
        <Callout tone="warn" title={tr("The budget could not be loaded")}>
          {loadFailed}
        </Callout>
      )}
      {control && <BudgetBanner control={control} />}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="space-y-4">
          <Panel
            title={tr("What the Money Is For")}
            action={
              // A request with no costing (an overhead one) is typed line by line.
              editable && !cr.costing_id ? (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => change([...(lines || []), { ...BLANK_LINE }])}>
                  {tr("Add Line")}
                </Button>
              ) : undefined
            }
          >
            {(lines || []).length === 0 ? (
              <EmptyState
                title={tr("No lines yet")}
                hint={
                  cr.costing_id
                    ? tr("Press Load From Budget to bring in this file's approved costing, already defaulted to what each line has left.")
                    : editable
                      ? tr("Press Add Line and say what the money is for.")
                      : tr("This request has no linked costing.")
                }
                action={
                  editable && cr.costing_id ? (
                    <Button onClick={importFromBudget} loading={busy}>
                      {tr("Load From Budget")}
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <CashLineGrid
                lines={lines || []}
                currency={ccy}
                readOnly={!editable}
                onChange={change}
              />
            )}
          </Panel>
          {(lines || []).length > 0 && (
            <CashTotalsFooter totals={totals} currency={ccy} />
          )}
        </div>

        <div className="space-y-4">
          {control && <BudgetControlPanel control={control} />}
          <PaymentsPanel
            request={cr}
            currency={ccy}
            busy={busy}
            self={self}
            onAcknowledge={(paymentId) =>
              act(
                () => port.acknowledge(id, paymentId),
                tr("Receipt acknowledged"),
              )
            }
          />
          <Panel title={tr("Request")}>
            <div className="space-y-1.5">
              <div className="flex items-baseline justify-between gap-3">
                <span className="micro">{tr("Beneficiary")}</span>
                <span className="text-sm text-foreground">
                  {cr.beneficiary || "—"}
                </span>
              </div>
              {cr.source && (
                <div className="flex items-baseline justify-between gap-3">
                  <span className="micro">{tr("Raised From")}</span>
                  <span className="text-sm text-foreground">{tr(cr.source.label)}</span>
                </div>
              )}
              {cr.due_on && (
                <div className="flex items-baseline justify-between gap-3">
                  <span className="micro">{tr("Due Date")}</span>
                  <span className="num text-sm text-foreground">{dateFmt(cr.due_on)}</span>
                </div>
              )}
              <div className="flex items-baseline justify-between gap-3">
                <span className="micro">{tr("Cash Advance")}</span>
                <span className="flex items-center gap-2 text-sm text-foreground">
                  {cr.is_cash_advance === false ? tr("No") : tr("Yes")}
                  {/* TRX-31: Finance may change it before approval, never after. */}
                  {may.advance && (
                    <Button
                      size="sm"
                      variant="ghost"
                      loading={busy}
                      onClick={() =>
                        act(
                          () => api.setCashAdvance(id, cr.is_cash_advance === false),
                          tr("Saved"),
                        )
                      }
                    >
                      {tr("Change")}
                    </Button>
                  )}
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-3">
                <span className="micro">{trc("Method", "payment")}</span>
                <span className="inline-flex items-center gap-1 whitespace-nowrap text-sm text-foreground">
                  {(cr.disbursement_method || !may.edit) && methodLabel(cr.disbursement_method)}
                  {may.edit && !cr.disbursement_method && (
                    <Button size="sm" variant="outline" onClick={() => void askMethod()} aria-label={tr("Choose How It Is Paid")}>{tr("Choose")}</Button>
                  )}
                  {may.edit && cr.disbursement_method && (
                    <Tooltip content={tr("Change How It Is Paid")}>
                      <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => void askMethod()} aria-label={tr("Change How It Is Paid")}><PencilIcon width={16} height={16} aria-hidden /></Button>
                    </Tooltip>
                  )}
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-3">
                <span className="micro">{tr("Currency")}</span>
                <span className="num text-sm text-foreground">{ccy}</span>
              </div>
              {cr.approved_at && (
                <div className="flex items-baseline justify-between gap-3">
                  <span className="micro">{trc("Approved", "date")}</span>
                  <span className="num text-sm text-foreground">
                    {dateFmt(cr.approved_at)}
                  </span>
                </div>
              )}
            </div>
          </Panel>

          <RecordDetails kind="cash_request" id={id} readWith={cr} />
        </div>
      </div>

      {confirmUi}
      {leaveDialog}
      {askUi}
      {methodUi}
      <VaultPreviewDialog document={preview} onClose={() => setPreview(null)} />
    </div>
  );

  const head = {
    title: requestName(cr),
    titleClassName: "num",
    pills: <Pill tone={statusTone(cr.status)}>{statusLabel(cr.status)}</Pill>,
    meta: [cr.beneficiary, categoryLabel(cr.category || "OPS"), tv("{{amount}} requested", { amount: money(totals.total_payable, ccy) })],
  };
  // A phone: the buttons pinned to the bottom, within thumb reach, as on the
  // costing sheet, so the two worksheets behave alike.
  if (variant === "modal")
    return (
      <div className="space-y-4">
        <WorksheetHeader variant="modal" {...head} />
        {body}
        <div className={SHEET_ACTIONS}>{actions}</div>
      </div>
    );

  return (
    <Record360Page basePath={CASH_REQUEST_BASE} backLabel={tr("Payment Requests")} id={id}>
      <WorksheetHeader {...head} actions={actions} />
      {body}
    </Record360Page>
  );
}

/** The phone shell: full screen over the register, closed by Back. */
export function CashRequest360Modal({
  id,
  reference,
  onClose,
  onChanged,
  port,
}: {
  id: string;
  reference?: string | null;
  onClose: () => void;
  onChanged?: () => void;
  port?: api.CashRequestPort;
}) {
  const [unsaved, setUnsaved] = React.useState(false);
  const [confirm, confirmUi] = useConfirm();
  const close = async () => {
    if (!unsaved || (await confirm(leaveQuestion(keptHere())))) onClose();
  };
  return (
    <RecordSheet
      open
      onClose={() => void close()}
      ownsHistory={false}
      eyebrow={tr("Payment Request")}
      title={reference || tr("Payment Request")}
    >
      <CashRequest360 id={id} variant="modal" onChanged={onChanged} onUnsaved={setUnsaved} port={port} />
      {confirmUi}
    </RecordSheet>
  );
}

/** Route entry. The id comes from the URL, so a pasted link lands on the sheet. */
export function CashRequest360Page() {
  const { cashRequestId } = useParams();
  if (!cashRequestId)
    return (
      <EmptyState
        title={tr("Not found")}
        hint={tr("No payment request id in the URL.")}
      />
    );
  return <CashRequest360 id={cashRequestId} />;
}
