/**
 * The buttons of a payment request, on its own page and in its phone sheet: one
 * main button, View, and three dots (owner, 31/12/2026).
 *
 * What the reader may do is worked out in `use-request-may.ts`. The main button
 * is the next of these, in the order things happen: save what was typed, submit,
 * answer the approval, pay, account for the money. Everything that was on the row
 * of the list is here, and the row has no button any more.
 *
 * On an approval chain the answer goes to the step that waits, as in Approvals.
 * With none it is validated and approved here, and approving signs it.
 */
import * as React from "react";
import { useNavigate } from "react-router-dom";
import { StepDialog } from "@/components/step-dialog";
import { useSigningProof } from "@/components/signing/use-signing-proof";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { useToast } from "@/components/ui/toast";
import { useConfirm } from "@/components/ui/use-confirm";
import { WorksheetActions, type WorksheetAction, type WorksheetStep } from "@/components/worksheet";
import { useDecideApproval, type DecideAction } from "@/features/governance/use-decide-approval";
import { ApiError } from "@/lib/api-client";
import * as api from "@/lib/costing-api";
import { money } from "@/lib/format";
import { tr, trc, tv } from "@/lib/i18n";
import { useCanOpenRoute } from "@/lib/route-access";
import { errMsg } from "@/lib/use-resource";
import { DisburseForm, JustifyForm } from "./cash-request-actions";
import { BILL_BASE, requestName } from "./cash-request-model";
import { needsMethod } from "./payment-method";
import type { RequestMoves } from "./use-request-moves";

/** The lines on the page, which the buttons save and send. */
export type LinesOnPage = {
  count: number;
  unsaved: boolean;
  /** A line takes more than its budget has left. */
  overBudget: boolean;
  total: number;
  /** False when it was refused, and the page says why. */
  save: () => Promise<boolean>;
  saving: boolean;
  /** How it is paid: true once it is chosen and saved. */
  askMethod: () => Promise<boolean>;
  load: () => void;
};

type Open = "submit" | "over" | "reject" | "pay" | "settle" | "justify";

export function CashRequestButtons({
  request: cr,
  may,
  lines,
  port,
  onChanged,
}: {
  request: api.CashRequestDetail;
  may: RequestMoves;
  lines: LinesOnPage;
  port: api.CashRequestPort;
  onChanged: () => void;
}) {
  const id = cr.cash_request_id;
  const currency = cr.currency || "XAF";
  const navigate = useNavigate();
  const toast = useToast();
  const [open, setOpen] = React.useState<Open | null>(null);
  const [confirm, confirmUi] = useConfirm();
  const [confirmSign, signUi] = useSigningProof();
  const [decide, decideUi] = useDecideApproval();
  const canOpen = useCanOpenRoute();
  /** Refused, because its supplier already invoiced a line of it: what was said, and that invoice. */
  const [billed, setBilled] = React.useState<{ said: string; bill: string } | null>(null);
  const close = () => {
    setOpen(null);
    setBilled(null);
  };
  /** It went through: said, and the page is read again. */
  const done = (said: string) => () => {
    toast.success(said);
    onChanged();
  };

  /** True when it is over its budget: it is then said why it cannot be approved. */
  async function overItsBudget() {
    if (!cr.budget_control?.is_over_budget) return false;
    await confirm({
      title: tr("This request is over budget"),
      body: tr("It cannot be approved until the costing is unlocked and amended. Open the costing to request an unlock."),
      confirmLabel: tr("I understand"),
    });
    return true;
  }

  const { approval } = may;
  async function answer(action: DecideAction) {
    if (action !== "reject" && cr.status === "VALIDATED" && (await overItsBudget())) return;
    if (approval && !approval.on_record) return void (await decide(approval, action));
    if (action === "reject") return setOpen("reject");
    if (action === "validate") {
      await port.transition(id, "VALIDATED");
      return toast.success(tr("Validated"));
    }
    // Approving is signing: the approver's fingerprint or face.
    const proof = await confirmSign({ entityRef: `cash_request:${id}`, docType: "CASH_REQUEST" });
    if (!proof) return;
    await port.transition(id, "APPROVED", { proof });
    toast.success(trc("Approved", "request"));
  }
  /** An act of one press, outside the pair the worksheet answers itself. */
  const [acting, setActing] = React.useState(false);
  async function run(act: () => Promise<unknown>) {
    setActing(true);
    try {
      await act();
      onChanged();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setActing(false);
    }
  }
  const reopen = async () => {
    await port.transition(id, "DRAFT");
    toast.success(trc("Reopened", "request"));
  };

  async function submit() {
    if (lines.unsaved && !(await lines.save())) return;
    if (needsMethod(cr) && !(await lines.askMethod())) return;
    setOpen(lines.overBudget ? "over" : "submit");
  }

  /** Sends it. A line already invoiced keeps the window open, with the way to that invoice. */
  async function send(reason?: string) {
    setBilled(null);
    try {
      await port.transition(id, "SUBMITTED", reason ? { over_budget_reason: reason } : undefined);
    } catch (e) {
      const bill = e instanceof ApiError && e.code === "LINE_ALREADY_BILLED" && (e.details as { supplier_invoice_id?: string } | undefined)?.supplier_invoice_id;
      if (!bill) throw e;
      setBilled({ said: errMsg(e), bill });
      return false;
    }
  }
  const billPage = billed ? `${BILL_BASE}/${billed.bill}` : "";
  const invoiced = billed ? (
    <Callout tone="warn" title={tr("Its Supplier Already Invoiced This")}>
      <p>{billed.said}</p>
      {canOpen(billPage) && (
        <Button type="button" size="sm" className="mt-2" onClick={() => navigate(billPage)}>
          {tr("Open the Invoice")}
        </Button>
      )}
    </Callout>
  ) : null;

  // Nothing on it yet: the empty sheet offers the budget in its own middle.
  const empty = Boolean(cr.costing_id) && lines.count === 0;
  const toSend: WorksheetAction | null = may.submit && !empty ? { label: tr("Submit"), onSelect: () => void submit() } : null;

  let next: WorksheetStep | null = null;
  if (may.edit && lines.unsaved) next = { label: tr("Save"), onSelect: () => void lines.save(), loading: lines.saving };
  else if (toSend) next = { ...toSend, loading: lines.saving };
  else if (may.validate) next = { label: tr("Validate"), onSelect: () => void run(() => answer("validate")), loading: acting };
  else if (may.approve) next = { label: tr("Approve"), onSelect: () => void run(() => answer("approve")), loading: acting };
  else if (may.reopen) next = { label: tr("Reopen and Correct"), onSelect: () => void run(reopen), loading: acting };
  else if (may.pay) next = { label: cr.status === "APPROVED" ? tr("Disburse") : tr("Pay Instalment"), onSelect: () => setOpen("pay") };
  else if (may.reconcile) next = { label: tr("Reconcile the File"), onSelect: () => navigate(may.reconcile as string) };
  else if (may.justify) next = { label: cr.justification_returned_at ? tr("Justify Again") : tr("Justify"), onSelect: () => setOpen("justify") };

  const both = Boolean(approval?.may_decide);
  return (
    <WorksheetActions
      menuLabel={tr("Payment request actions")}
      // The printed paper is Finance's: My Requests has no route to it.
      paper={port.self ? null : { docType: "CASH_REQUEST", id, title: requestName(cr), beforeOpen: async () => !lines.unsaved || lines.save() }}
      approval={approval}
      onDecide={both ? answer : undefined}
      next={next}
      more={[
        next?.label === tr("Save") && toSend,
        may.edit && Boolean(cr.costing_id) && !empty && { label: tr("Load From Budget"), onSelect: lines.load },
        may.reject && !both && { label: tr("Reject"), onSelect: () => setOpen("reject") },
        may.settle && { label: tr("Settle at What Was Paid"), onSelect: () => setOpen("settle") },
      ]}
      busy={acting || lines.saving}
      onChanged={onChanged}
    >
      {confirmUi}
      {signUi}
      {decideUi}
      {open === "submit" ? (
        <StepDialog
          title={tr("Submit This Payment Request?")}
          body={tv("{{amount}} is asked for. It is checked, then approved, and its lines are locked meanwhile.", { amount: money(lines.total, currency) })}
          confirmLabel={tr("Submit")}
          act={() => send()}
          onDone={done(tr("Submitted"))}
          onClose={close}
        >
          {invoiced}
        </StepDialog>
      ) : null}
      {open === "over" ? (
        <StepDialog
          title={tr("This claims more than the budget has left")}
          body={tr("Say why. It can be submitted with a reason, but it cannot be approved until the costing is unlocked and amended.")}
          reason={{ placeholder: tr("What should the next person know?") }}
          confirmLabel={tr("Submit Anyway")}
          act={send}
          onDone={done(tr("Submitted"))}
          onClose={close}
        >
          {invoiced}
        </StepDialog>
      ) : null}
      {open === "reject" ? (
        <StepDialog
          destructive
          title={tr("Reject This Request?")}
          body={tr("Whoever asked for it reads your reason, corrects the request and sends it again.")}
          reason={{ placeholder: tr("What should the next person know?") }}
          confirmLabel={tr("Reject")}
          act={(reason) => port.transition(id, "REJECTED", { reason })}
          onDone={done(trc("Rejected", "request"))}
          onClose={close}
        />
      ) : null}
      {open === "settle" ? (
        <StepDialog
          title={tr("Settle This Request at What Was Paid?")}
          body={tr("The balance will not be paid, and the unspent commitment returns to the file's budget.")}
          reason={{ placeholder: tr("What should the next person know?") }}
          confirmLabel={tr("Settle")}
          act={(reason) => api.closeCashRequestBalance(id, reason)}
          onDone={done(tr("Settled"))}
          onClose={close}
        />
      ) : null}
      {/* Mounted only for whoever may pay: it reads the paying accounts, and the server refuses them to anybody else. */}
      {open === "pay" ? <DisburseForm request={cr} onClose={close} onSaved={onChanged} /> : null}
      {open === "justify" ? <JustifyForm request={cr} port={port} onClose={close} onSaved={onChanged} /> : null}
    </WorksheetActions>
  );
}
