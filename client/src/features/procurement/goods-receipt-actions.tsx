/**
 * What can be done to a goods receipt, on its own page (APP-50, APP-51): send the
 * goods to the warehouse, or point to the delivery note of goods that went
 * straight to a client (BIL-10); approve or refuse its paper, and send that paper
 * for approval again.
 */
import * as React from "react";
import { StepDialog } from "@/components/step-dialog";
import { useToast } from "@/components/ui/toast";
import { WorksheetActions, type WorksheetAction, type WorksheetStep } from "@/components/worksheet";
import { askPaperApproval } from "@/lib/document-api";
import { tr } from "@/lib/i18n";
import * as api from "@/lib/procurement-api";
import { ReceiptDeliveryNoteDialog } from "./receipt-delivery-note";
import { receiptTitle } from "./receipt-words";
import { useReceiptMoves } from "./use-receipt-moves";

export function GoodsReceiptActions({ grn, onChanged }: { grn: api.GrnRecord; onChanged: () => void }) {
  const id = grn.grn_id;
  const { approval, maySend, mayLink, mayAsk } = useReceiptMoves(grn);
  const [open, setOpen] = React.useState<"send" | "note" | "ask" | null>(null);
  const toast = useToast();
  const close = () => setOpen(null);

  const steps: (WorksheetStep & WorksheetAction)[] = [];
  if (maySend) steps.push({ label: tr("Send to the Warehouse"), onSelect: () => setOpen("send") });
  if (mayAsk) steps.push({ label: tr("Send for Approval"), onSelect: () => setOpen("ask") });
  // While the paper waits the main button is its answer: the goods go on moving behind the dots.
  const [next, ...others] = approval ? [null, ...steps] : steps;

  return (
    <WorksheetActions
      menuLabel={tr("Goods receipt actions")}
      paper={{ docType: "GOODS_RECEIVED", id, title: receiptTitle(grn) }}
      approval={approval}
      next={next}
      more={[...others, mayLink && { label: grn.delivery_note ? tr("Change the Delivery Note") : tr("Add Delivery Note"), onSelect: () => setOpen("note") }]}
      onChanged={onChanged}
    >
      {open === "send" ? (
        <StepDialog
          title={tr("Send These Goods to the Warehouse?")}
          body={tr("The warehouse receives them to check and put away. This is done once.")}
          confirmLabel={tr("Send to the Warehouse")}
          act={async () => {
            await api.sendGrnToWarehouse(id);
            toast.success(tr("Sent to the warehouse."));
          }}
          onDone={onChanged}
          onClose={close}
        />
      ) : null}
      {open === "ask" ? (
        <StepDialog
          title={tr("Send This Receipt for Approval?")}
          body={tr("Its approver signs the paper. The goods count already, whatever they answer.")}
          confirmLabel={tr("Send for Approval")}
          act={async () => {
            await askPaperApproval("GOODS_RECEIVED", id);
            toast.success(tr("Sent for approval"));
          }}
          onDone={onChanged}
          onClose={close}
        />
      ) : null}
      {open === "note" ? <ReceiptDeliveryNoteDialog grn={grn} onClose={close} onDone={onChanged} /> : null}
    </WorksheetActions>
  );
}
