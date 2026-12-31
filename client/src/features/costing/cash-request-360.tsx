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
import { AccessLink } from "@/components/ui/access-link";
import { Record360Page, Record360Header } from "@/components/record-360";
import { RecordSheet, SHEET_ACTIONS } from "@/components/ui/record-sheet";
import { useSigningProof } from "@/components/signing/use-signing-proof";
import { useDecideApproval, type DecideAction } from "@/features/governance/use-decide-approval";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Field } from "@/components/ui/modal";
import { Textarea } from "@/components/ui/textarea";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { MeterGroup } from "@/components/ui/meter";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { ScreenError } from "@/components/connection/screen-error";
import { SkeletonTable } from "@/components/ui/skeleton";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { DraftBanner } from "@/components/ui/draft-banner";
import { useConfirm } from "@/components/ui/use-confirm";
import { usePrompt } from "@/components/ui/use-prompt";
import { VaultPreviewDialog, type VaultPreviewDocument } from "@/components/vault-preview-dialog";
import { useToast } from "@/components/ui/toast";
import { DocButton } from "@/components/doc-button";
import { RecordDetails } from "@/components/record-details";
import { useFormDraft } from "@/lib/form-draft";
import { useDecimalsOf } from "@/lib/use-base-currency";
import { leaveQuestion, useLeaveGuard } from "@/lib/use-leave-guard";
import { useResource, errMsg } from "@/lib/use-resource";
import { amount, money, num, dateFmt, todayISO } from "@/lib/format";
import { tr, trc, trx, tv } from "@/lib/i18n";
import { serverWords } from "@/lib/server-words";
import * as api from "@/lib/costing-api";
import { CashLineGrid, CashTotalsFooter } from "./cash-request-lines";
import { ReconcileFile, JustifyForm, WaitingStepActions } from "./cash-request-actions";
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
  BLANK_LINE,
  type LineDraft,
} from "./cash-request-model";
import { useCan, useCanMove } from "@/lib/route-access";
import { transitionActions } from "@praxis/shared";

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
  const ref = control.costing_doc_number || tr("the costing");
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
  const row = (label: string, value: number, tone?: string) => (
    <div className="flex items-baseline justify-between gap-3">
      <span className="micro">{label}</span>
      <span className={`num text-sm tabular-nums ${tone || "text-foreground"}`}>
        {money(value, ccy)}
      </span>
    </div>
  );
  return (
    <Panel title={tr("Budgetary Control")}>
      <div className="space-y-1.5">
        {row(tr("Budget on this file"), control.budget_total)}
        {row(tr("Committed by other requests"), control.committed_elsewhere)}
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

/* ── The payments table ────────────────────────────────────────────────────── */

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
        <div className="mt-3 overflow-x-auto">
          <Table>
            <THead>
              <TR>
                <TH>{tr("Paid on")}</TH>
                <TH className="text-right">{tr("Amount")}</TH>
                <TH className="text-right">{tr("Balance")}</TH>
                <TH>{trc("Received", "date")}</TH>
                <TH />
              </TR>
            </THead>
            <TBody>
              {rows.map((p) => (
                <TR key={p.cash_request_payment_id}>
                  <TD className="num">{dateFmt(p.paid_on)}</TD>
                  {/* The currency is in the three figures above: repeated in
                      each cell, it pushed the date received out of the panel. */}
                  <TD className="num whitespace-nowrap text-right tabular-nums">
                    {amount(p.amount, currency)}
                    {p.account_amount != null && p.account_currency && p.account_currency !== currency && (
                      <span className="micro block" title={p.account_label || undefined}>
                        {money(p.account_amount, p.account_currency)}
                      </span>
                    )}
                  </TD>
                  {/* Running, not final: a request paid in tranches is read to
                      answer "how much is left", and nobody should have to
                      subtract down a column to find out. Same figure the
                      printed receipt for this instalment carries. */}
                  <TD className="num whitespace-nowrap text-right tabular-nums">
                    {amount(p.balance, currency)}
                  </TD>
                  <TD>
                    {p.received_at ? (
                      <span className="micro">
                        {dateFmt(p.received_at)}
                        {p.received_ack_kind === "WET_SCAN"
                          ? ` · ${tr("signed on paper")}`
                          : ""}
                      </span>
                    ) : (
                      <Pill tone="warn">{tr("Not acknowledged")}</Pill>
                    )}
                  </TD>
                  <TD>
                    <div className="flex items-center justify-end gap-2">
                      {!p.received_at && (
                        <Button
                          size="sm"
                          variant="outline"
                          loading={busy}
                          onClick={() =>
                            onAcknowledge(p.cash_request_payment_id)
                          }
                        >
                          {tr("Acknowledge receipt")}
                        </Button>
                      )}
                      {/* Every instalment has its own receipt (owner Q16 C) —
                          the request's details, the approval date, what was
                          paid and what is still to run, signed by the person
                          who released it and the person who took it. */}
                      {!self && (
                        <DocButton
                          docType="CASH_PAYMENT_RECEIPT"
                          id={p.cash_request_payment_id}
                          title={p.receipt_number}
                          label={tr("Receipt")}
                        />
                      )}
                    </div>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </div>
      )}
    </Panel>
  );
}

/* ── A reason, asked properly ──────────────────────────────────────────────── */

/**
 * Three of this document's acts need a written reason — rejecting, claiming
 * over budget, and settling a request short — and the server refuses without
 * one. Asked in a `<Dialog>` with a real `<Field>`, never through a browser
 * prompt: a native dialog is drawn by the browser, so it discards the tenant's
 * branding at the exact moment the product asks them to explain themselves
 * (CLAUDE.md, FRONTEND_GUIDE §3.10).
 */
function ReasonDialog({
  open,
  title,
  description,
  confirmLabel,
  destructive,
  busy,
  error,
  onClose,
  onConfirm,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
  busy: boolean;
  /** Why it was refused: the window stays, with what was typed. */
  error?: string | null;
  onClose: () => void;
  onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = React.useState("");
  React.useEffect(() => {
    if (open) setReason("");
  }, [open]);
  if (!open) return null;
  return (
    <Dialog open onClose={onClose} title={title} description={description}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (reason.trim()) onConfirm(reason.trim());
        }}
      >
        <Field label={tr("Reason")} required>
          <Textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
            placeholder={tr("What should the next person know?")}
          />
        </Field>
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {tr("Cancel")}
          </Button>
          <Button
            type="submit"
            loading={busy}
            disabled={!reason.trim()}
            variant={destructive ? "destructive" : "default"}
          >
            {confirmLabel}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/* ── The body ──────────────────────────────────────────────────────────────── */

/** Typed lines, against what the budget has left now. */
const onBudget = (lines: LineDraft[], budget: api.CostingBudget | null) =>
  lines.map((l) => {
    const b = l.costing_line_id && budget?.lines.find((x) => x.costing_line_id === l.costing_line_id);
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
  // Four people act on one request: the requester (`edit`), finance
  // (`validate`), a manager (`approve`) and the cashier (`disburse`). Each is
  // offered only their own step. The map is the one the route mounts.
  //
  // My Requests (TRX-71) is the requester's own door and needs no MOD-49
  // grant, so it offers exactly what /payment-requests/mine accepts: submit a
  // draft, reopen a rejected one, acknowledge a payment, justify an overhead
  // advance. None of Finance's decisions.
  const self = port.self;
  const grantCan = useCan("MOD-49");
  const grantMove = useCanMove("MOD-49", transitionActions.cashRequestTransition);
  const can: typeof grantCan = self ? () => false : grantCan;
  const mayMove: typeof grantMove = self
    ? (to) => to === "SUBMITTED" || to === "DRAFT"
    : grantMove;
  const [justifying, setJustifying] = React.useState(false);

  const [lines, setLines] = React.useState<LineDraft[] | null>(null);
  const [dirty, setDirty] = React.useState(false);
  /** The request whose lines were typed over and are not saved. */
  const edited = React.useRef<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [reasonFor, setReasonFor] = React.useState<
    null | "REJECT" | "OVER_BUDGET" | "CLOSE"
  >(null);

  const [confirm, confirmUi] = useConfirm();
  const [ask, askUi] = usePrompt();
  const [preview, setPreview] = React.useState<VaultPreviewDocument | null>(null);
  const [confirmSign, signUi] = useSigningProof();
  const [decide, decideUi] = useDecideApproval();
  const toast = useToast();

  const editable = isEditable(cr?.status);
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

  React.useEffect(() => {
    if (!cr) return;
    const byLine = new Map(
      (budgetRes.data?.lines || []).map((b) => [b.costing_line_id, b]),
    );
    // Read again while somebody types (a payment acknowledged, a setting
    // changed): their lines stay, and only what the budget has left is new.
    if (edited.current === id && isEditable(cr.status)) {
      setLines((now) => onBudget(now || [], budgetRes.data));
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
  }, [cr, budgetRes.data, id]);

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

  /** Run one action, surfacing its refusal rather than swallowing it. */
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

  /** Open the window that asks for a reason, without an earlier refusal in it. */
  function askWhy(what: typeof reasonFor) {
    setError(null);
    setReasonFor(what);
  }

  /** True when it is over its budget: it is then said why it cannot be approved. */
  async function overItsBudget() {
    if (!control?.is_over_budget) return false;
    await confirm({
      title: tr("This request is over budget"),
      body: tr(
        "It cannot be approved until the costing is unlocked and amended. Open the costing to request an unlock.",
      ),
      confirmLabel: tr("I understand"),
    });
    return true;
  }

  /** The step of its approval chain that waits is answered here as in Approvals. */
  async function answer(step: api.WaitingStep, action: DecideAction) {
    if (action !== "reject" && cr?.status === "VALIDATED" && (await overItsBudget())) return;
    setBusy(true);
    setError(null);
    try {
      if (await decide(step, action)) refresh();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    if (dirty && !(await save())) return;
    if (overBudget) {
      askWhy("OVER_BUDGET");
      return;
    }
    await act(
      () => port.transition(id, "SUBMITTED"),
      tr("Submitted"),
    );
  }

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

  const step = !self && ["SUBMITTED", "VALIDATED"].includes(cr.status) ? cr.approval : null;
  const actions = (
    <div className="flex flex-wrap items-center gap-2">
      {!self && (
        <DocButton
          docType="CASH_REQUEST"
          id={cr.cash_request_id}
          title={requestName(cr)}
          label={tr("Print / Preview")}
        />
      )}
      {editable && (
        <>
          {/* A request with no costing (an overhead one) is typed line by
              line: there is nothing to load, so a blank line to fill in. */}
          {!cr.costing_id && (
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => change([...(lines || []), { ...BLANK_LINE }])}
            >
              {tr("Add Line")}
            </Button>
          )}
          {/* Empty, the sheet offers it in its own middle. */}
          {cr.costing_id && (lines || []).length > 0 && (
            <Button variant="outline" loading={busy} onClick={importFromBudget}>
              {tr("Load From Budget")}
            </Button>
          )}
          <Button onClick={save} loading={busy} disabled={!dirty}>
            {tr("Save")}
          </Button>
          {mayMove("SUBMITTED") && (
            <Button variant="outline" loading={busy} onClick={submit}>
              {tr("Submit")}
            </Button>
          )}
        </>
      )}
      {step && <WaitingStepActions step={step} busy={busy} onDecide={(action) => answer(step, action)} />}
      {cr.status === "SUBMITTED" && !step && (
        <>
          {mayMove("VALIDATED") && (
            <Button
              loading={busy}
              onClick={() =>
                act(
                  () => port.transition(id, "VALIDATED"),
                  tr("Validated"),
                )
              }
            >
              {tr("Validate")}
            </Button>
          )}
          {mayMove("REJECTED") && (
            <Button
              variant="outline"
              loading={busy}
              onClick={() => askWhy("REJECT")}
            >
              {tr("Reject")}
            </Button>
          )}
        </>
      )}
      {cr.status === "VALIDATED" && !step && (
        <>
          {mayMove("APPROVED") && cr.barred !== "APPROVE" && (
          <Button
            loading={busy}
            onClick={async () => {
              if (await overItsBudget()) return;
              // Approving is signing: the approver's fingerprint or face.
              const proof = await confirmSign({
                entityRef: `cash_request:${id}`,
                docType: "CASH_REQUEST",
              });
              if (!proof) return;
              await act(
                () => port.transition(id, "APPROVED", { proof }),
                trc("Approved", "request"),
              );
            }}
          >
            {tr("Approve")}
          </Button>
          )}
          {mayMove("REJECTED") && (
            <Button
              variant="outline"
              loading={busy}
              onClick={() => askWhy("REJECT")}
            >
              {tr("Reject")}
            </Button>
          )}
        </>
      )}
      {cr.status === "REJECTED" && mayMove("DRAFT") && (
        <Button
          variant="outline"
          loading={busy}
          onClick={() =>
            act(() => port.transition(id, "DRAFT"), trc("Reopened", "request"))
          }
        >
          {tr("Reopen and correct")}
        </Button>
      )}
      {/* The holder accounts for an overhead advance (TRX-73). An operations
          file's advance is settled on its Budget Reconciliation instead. */}
      {self && cr.status === "DISBURSED" && !cr.dossier_id && !cr.justification_submitted_at && (
        <Button loading={busy} onClick={() => setJustifying(true)}>
          {cr.justification_returned_at ? tr("Justify Again") : tr("Justify")}
        </Button>
      )}
      {cr.status === "DISBURSED" && cr.dossier_id && <ReconcileFile dossierId={cr.dossier_id} />}
      {/* Settling short is a decision: POST /:id/close-balance asks `approve`. */}
      {cr.status === "PARTIALLY_DISBURSED" && can("approve") && (
        <Button
          variant="outline"
          loading={busy}
          onClick={() => askWhy("CLOSE")}
        >
          {tr("Settle at what was paid")}
        </Button>
      )}
    </div>
  );

  const body = (
    <div className="space-y-4">
      {error && !reasonFor && <ScreenError message={error} what={tr("This action")} />}
      {kept && (
        <DraftBanner
          savedAt={kept.savedAt}
          what={tr("payment request")}
          onRestore={() => {
            const v = draft.restore();
            if (v?.lines) change(onBudget(v.lines, budgetRes.data));
          }}
          onDiscard={draft.discard}
        />
      )}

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
            can("validate") && (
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

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="space-y-4">
          <Panel title={tr("What the Money Is For")}>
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
                  {["DRAFT", "SUBMITTED", "VALIDATED"].includes(cr.status) && can("validate") && (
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
                <span className="text-sm text-foreground">
                  {methodLabel(cr.disbursement_method)}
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

      <ReasonDialog
        open={reasonFor === "REJECT"}
        title={tr("Reject this request")}
        description={tr(
          "The requester needs to know what to fix. A rejection with no reason is a status they cannot act on.",
        )}
        confirmLabel={tr("Reject")}
        destructive
        busy={busy}
        error={error}
        onClose={() => askWhy(null)}
        onConfirm={async (reason) => {
          if (
            await act(
              () => port.transition(id, "REJECTED", { reason }),
              trc("Rejected", "request"),
            )
          )
            setReasonFor(null);
        }}
      />
      <ReasonDialog
        open={reasonFor === "OVER_BUDGET"}
        title={tr("This claims more than the budget has left")}
        description={tr(
          "Say why. It can be submitted with a reason, but it cannot be approved until the costing is unlocked and amended.",
        )}
        confirmLabel={tr("Submit anyway")}
        busy={busy}
        error={error}
        onClose={() => askWhy(null)}
        onConfirm={async (reason) => {
          if (
            await act(
              () =>
                port.transition(id, "SUBMITTED", {
                  over_budget_reason: reason,
                }),
              tr("Submitted"),
            )
          )
            setReasonFor(null);
        }}
      />
      <ReasonDialog
        open={reasonFor === "CLOSE"}
        title={tr("Settle this request at what was paid")}
        description={tr(
          "The balance will not be paid, and the unspent commitment returns to the file's budget.",
        )}
        confirmLabel={tr("Settle")}
        busy={busy}
        error={error}
        onClose={() => askWhy(null)}
        onConfirm={async (reason) => {
          if (
            await act(
              () => api.closeCashRequestBalance(id, reason),
              tr("Settled"),
            )
          )
            setReasonFor(null);
        }}
      />
      {justifying && (
        <JustifyForm
          request={cr}
          port={port}
          onClose={() => setJustifying(false)}
          onSaved={refresh}
        />
      )}
      {confirmUi}
      {leaveDialog}
      {signUi}
      {decideUi}
      {askUi}
      <VaultPreviewDialog document={preview} onClose={() => setPreview(null)} />
    </div>
  );

  // A phone: the sheet's actions pinned to the bottom, within thumb reach —
  // the costing sheet's grammar, so the two worksheets behave alike.
  if (variant === "modal")
    return (
      <>
        {body}
        <div className={SHEET_ACTIONS}>
          {actions}
        </div>
      </>
    );

  return (
    <Record360Page
      basePath={CASH_REQUEST_BASE}
      backLabel={tr("Payment Requests")}
      id={id}
    >
      <Record360Header
        title={requestName(cr)}
        titleClassName="num"
        pills={
          <Pill tone={statusTone(cr.status)}>{statusLabel(cr.status)}</Pill>
        }
        meta={[
          cr.beneficiary,
          categoryLabel(cr.category || "OPS"),
          tv("{{amount}} requested", { amount: money(totals.total_payable, ccy) }),
        ]}
        actions={actions}
      />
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
