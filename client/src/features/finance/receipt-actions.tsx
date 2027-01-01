/**
 * What can be done to a payment received, on its own page (APP-50, APP-51): post
 * it, put what is left of it on an invoice, approve or refuse its paper, and send
 * that paper for approval again.
 */
import * as React from "react";
import { StepDialog } from "@/components/step-dialog";
import { useToast } from "@/components/ui/toast";
import { WorksheetActions, type WorksheetAction, type WorksheetStep } from "@/components/worksheet";
import { askPaperApproval } from "@/lib/document-api";
import type { ReceiptRecord } from "@/lib/finance-api";
import { tr } from "@/lib/i18n";
import { AttachSlipDialog, PostReceiptForm, UseOnInvoiceForm } from "./receipt-forms";
import { receiptTitle } from "./receipt-words";
import { useReceiptMoneyMoves } from "./use-receipt-money-moves";

export function ReceiptActions({ receipt, onChanged }: { receipt: ReceiptRecord; onChanged: () => void }) {
  const id = receipt.receipt_id;
  const { approval, mayPost, mayUse, mayAsk, mayAttach } = useReceiptMoneyMoves(receipt);
  const [open, setOpen] = React.useState<"post" | "use" | "ask" | "slip" | null>(null);
  const toast = useToast();
  const close = () => setOpen(null);

  const steps: (WorksheetStep & WorksheetAction)[] = [];
  if (mayPost) steps.push({ label: tr("Post Receipt"), onSelect: () => setOpen("post") });
  if (mayUse) steps.push({ label: tr("Use on an Invoice"), onSelect: () => setOpen("use") });
  if (mayAsk) steps.push({ label: tr("Send for Approval"), onSelect: () => setOpen("ask") });
  // While the paper waits the main button is its answer: the money goes on moving behind the dots.
  const [next, ...others] = approval ? [null, ...steps] : steps;

  return (
    <WorksheetActions
      menuLabel={tr("Receipt actions")}
      paper={{ docType: "PAYMENT_RECEIPT", id, title: receiptTitle(receipt) }}
      approval={approval}
      next={next}
      more={[...others, mayAttach && { label: tr("Attach the Bank Slip"), onSelect: () => setOpen("slip") }]}
      onChanged={onChanged}
    >
      {open === "post" ? <PostReceiptForm receipt={receipt} onClose={close} onSaved={onChanged} /> : null}
      {open === "use" ? <UseOnInvoiceForm receipt={receipt} onClose={close} onSaved={onChanged} /> : null}
      {open === "slip" ? <AttachSlipDialog receiptId={id} onClose={close} /> : null}
      {open === "ask" ? (
        <StepDialog
          title={tr("Send This Receipt for Approval?")}
          body={tr("Its approver signs the paper. The money counts already, whatever they answer.")}
          confirmLabel={tr("Send for Approval")}
          act={async () => {
            await askPaperApproval("PAYMENT_RECEIPT", id);
            toast.success(tr("Sent for approval"));
          }}
          onDone={onChanged}
          onClose={close}
        />
      ) : null}
    </WorksheetActions>
  );
}
