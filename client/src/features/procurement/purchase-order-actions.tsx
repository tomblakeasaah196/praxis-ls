/**
 * What can be done to a purchase order, on its own page (APP-50, APP-51): issue
 * it, approve or refuse it, receive it, ask for its payment, close it, open it
 * again.
 *
 * The server says what the order allows (`allowed_transitions`,
 * `allowed_unlock`) and whose answer it waits for (`approval`). The grants say
 * which of them this reader may make. A step is offered only when both agree.
 *
 * On an approval chain, whoever it waits for answers it, and the answer goes to
 * that step. With none, whoever may approve purchase orders decides it here, and
 * approving signs it (SIG-08). A refusal always says why, and sends the order
 * back to be corrected under the number it has.
 *
 * Receiving comes before asking for its payment: a bill asks for its own (BIL-09),
 * and money asked for on the order is an advance.
 */
import * as React from "react";
import { purchaseOrder } from "@shared";
import { useSigningProof } from "@/components/signing/use-signing-proof";
import { StepDialog } from "@/components/step-dialog";
import { WorksheetActions, type WorksheetStep } from "@/components/worksheet";
import type { DecideAction } from "@/features/governance/use-decide-approval";
import { tr, tv } from "@/lib/i18n";
import * as api from "@/lib/procurement-api";
import { useCan } from "@/lib/route-access";
import { sendSigning } from "@/lib/signing-proof";
import { GoodsReceiptForm } from "./goods-receipt-form";
import { isAwaited } from "./order-words";
import { IssueOrderDialog, RequestPaymentForm } from "./purchase-order-dialogs";
import { useOrderMoves } from "./use-order-moves";

/** The orders money can be asked for, as the server has them (purchase_order.rules PAYABLE). */
const PAYABLE = ["APPROVED_LOCKED", "PARTIAL", "RECEIVED"];

type Open = "issue" | "refuse" | "pay" | "receive" | "close" | "cancel" | "ask-unlock" | "unlock" | "keep";

export function PurchaseOrderActions({
  po,
  onEdit,
  onChanged,
}: {
  po: api.PurchaseOrder;
  onEdit: () => void;
  onChanged: () => void;
}) {
  const id = po.po_id;
  const can = useCan("MOD-60");
  const canReceive = useCan("MOD-61");
  const { may, mayAsk, direct, approval } = useOrderMoves(po);
  const [open, setOpen] = React.useState<Open | null>(null);
  const [confirmSign, signUi] = useSigningProof();
  const close = () => setOpen(null);

  const awaited = isAwaited(po) && canReceive("create");
  const payable = PAYABLE.includes(po.status) && can("edit") && Number(po.money?.to_request) > 0;

  /** No chain decides it: approving signs it at once, the other answers ask first. */
  async function answer(action: DecideAction) {
    if (po.status === "UNLOCK_REQUESTED") setOpen(action === "reject" ? "keep" : "unlock");
    else if (action === "reject") setOpen("refuse");
    else await sendSigning((proof) => api.transitionPO(id, "APPROVED_LOCKED", proof ? { proof } : {}), confirmSign);
  }

  const receive = { label: tr("Receive Goods"), onSelect: () => setOpen("receive") };
  const pay = { label: tr("Request Payment"), onSelect: () => setOpen("pay") };

  let next: WorksheetStep | null = null;
  // Goods came since somebody asked to change it: the only answer left is no.
  if (mayAsk("DENY_UNLOCK")) next = { label: tr("Keep It Locked"), onSelect: () => setOpen("keep") };
  else if (may("ISSUED_LOCKED"))
    // It cannot be issued without its supplier: naming them is the step, not a button that is refused.
    next = po.supplier_id || !can("edit") ? { label: tr("Issue the Order"), onSelect: () => setOpen("issue") } : { label: tr("Choose the Supplier"), onSelect: onEdit };
  else if (awaited) next = receive;
  else if (payable) next = pay;

  return (
    <WorksheetActions
      menuLabel={tr("Purchase order actions")}
      paper={{ docType: "PURCHASE_ORDER", id, title: po.ref || tr("Purchase Order") }}
      approval={approval}
      onDecide={direct ? answer : undefined}
      next={next}
      change={
        po.status === "DRAFT"
          ? can("edit") && { kind: "edit", onSelect: onEdit }
          : mayAsk("REQUEST_UNLOCK") && { kind: "unlock", onSelect: () => setOpen("ask-unlock") }
      }
      more={[awaited && payable && pay, isAwaited(po) && may("CLOSED") && { label: tr("Close Order"), onSelect: () => setOpen("close") }]}
      destructive={[may("CANCELLED") && { label: tr("Cancel the Order"), onSelect: () => setOpen("cancel") }]}
      onChanged={onChanged}
    >
      {signUi}
      {open === "issue" ? <IssueOrderDialog po={po} onClose={close} onDone={onChanged} /> : null}
      {open === "pay" ? <RequestPaymentForm po={po} onClose={close} onDone={onChanged} /> : null}
      {open === "receive" ? <GoodsReceiptForm from={po} onClose={close} onSaved={onChanged} /> : null}
      {open === "refuse" ? (
        <StepDialog
          title={tv("Reject {{ref}}?", { ref: po.ref ?? tr("this order") })}
          body={tr("It goes back to whoever wrote it, to be corrected and issued again under the same number.")}
          reason={{ label: tr("Reason for Rejection"), max: purchaseOrder.REASON_MAX }}
          confirmLabel={tr("Reject the Order")}
          act={(reason) => api.transitionPO(id, "DRAFT", { reason })}
          onDone={onChanged}
          onClose={close}
        />
      ) : null}
      {open === "close" ? (
        <StepDialog
          title={tv("Close {{ref}} with What Arrived?", { ref: po.ref ?? tr("this order") })}
          body={tr("Nothing more can be received or requested on it, and a payment request nobody paid is withdrawn. What arrived is paid on the supplier's invoice.")}
          reason={{ max: purchaseOrder.REASON_MAX }}
          confirmLabel={tr("Close Order")}
          act={(reason) => api.transitionPO(id, "CLOSED", { reason })}
          onDone={onChanged}
          onClose={close}
        />
      ) : null}
      {open === "cancel" ? (
        <StepDialog
          destructive
          title={tv("Cancel {{ref}}?", { ref: po.ref ?? tr("this order") })}
          body={
            po.ref
              ? tr("It can no longer be used, and a payment request nobody paid is withdrawn. Its number is kept and never used again.")
              : tr("It is withdrawn and can no longer be used.")
          }
          confirmLabel={tr("Cancel the Order")}
          cancelLabel={tr("Keep It")}
          act={() => api.transitionPO(id, "CANCELLED")}
          onDone={onChanged}
          onClose={close}
        />
      ) : null}
      {open === "ask-unlock" ? (
        <StepDialog
          title={tr("Ask to Unlock This Order?")}
          body={tr("Whoever approves purchase orders answers. Once they agree, it is a draft again: it is corrected, issued and approved again under the same number.")}
          reason={{ placeholder: tr("e.g. The quantity is wrong"), about: tr("Kept on the order, whether they agree or not.") }}
          confirmLabel={tr("Request Unlock")}
          act={(reason) => api.unlockPurchaseOrder(id, { action: "REQUEST_UNLOCK", reason })}
          onDone={onChanged}
          onClose={close}
        />
      ) : null}
      {open === "unlock" ? (
        <StepDialog
          title={tr("Unlock This Purchase Order?")}
          body={tr("It becomes a draft again. Its signature no longer counts, a payment request nobody paid is withdrawn, and it is issued and approved again under the same number.")}
          confirmLabel={tr("Unlock the Order")}
          act={() => api.unlockPurchaseOrder(id, { action: "UNLOCK" })}
          onDone={onChanged}
          onClose={close}
        />
      ) : null}
      {open === "keep" ? (
        <StepDialog
          title={tr("Keep It Locked?")}
          body={tr("The order stays approved as it is, and whoever asked is told.")}
          confirmLabel={tr("Keep It Locked")}
          act={() => api.unlockPurchaseOrder(id, { action: "DENY_UNLOCK" })}
          onDone={onChanged}
          onClose={close}
        />
      ) : null}
    </WorksheetActions>
  );
}
