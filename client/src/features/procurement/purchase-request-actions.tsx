/**
 * What can be done to a purchase request, on its own page (APP-50, APP-51): send
 * it for approval, correct it while it is a draft, approve or refuse it, make the
 * order, or say that nothing more of it will be ordered.
 *
 * On an approval chain, whoever it waits for answers it, and the answer goes to
 * that step. With none, whoever may approve purchase requests decides it here,
 * and approving signs it (SIG-08). A refusal always says why, and the request goes
 * back to whoever asked, who corrects it and sends it again.
 */
import * as React from "react";
import { useNavigate } from "react-router-dom";
import { useSigningProof } from "@/components/signing/use-signing-proof";
import { StepDialog } from "@/components/step-dialog";
import { useToast } from "@/components/ui/toast";
import { WorksheetActions, type WorksheetStep } from "@/components/worksheet";
import type { DecideAction } from "@/features/governance/use-decide-approval";
import { tr } from "@/lib/i18n";
import * as api from "@/lib/procurement-api";
import { recordPath } from "@/lib/record-360";
import { sendSigning } from "@/lib/signing-proof";
import { PURCHASE_ORDERS_PATH } from "./order-words";
import { PurchaseOrderForm } from "./purchase-order-form";
import { PrForm } from "./purchase-request-form";
import { requestTitle } from "./purchase-request-model";
import { useRequestMoves } from "./use-request-moves";

type Open = "edit" | "submit" | "refuse" | "order" | "finish";

export function PurchaseRequestActions({ pr, onChanged }: { pr: api.PurchaseRequestRecord; onChanged: () => void }) {
  const id = pr.pr_id;
  const { approval, direct, maySubmit, mayEdit, mayOrder, mayFinish } = useRequestMoves(pr);
  const [open, setOpen] = React.useState<Open | null>(null);
  const [confirmSign, signUi] = useSigningProof();
  const navigate = useNavigate();
  const toast = useToast();
  const close = () => setOpen(null);

  async function answer(action: DecideAction) {
    if (action === "reject") setOpen("refuse");
    else await sendSigning((proof) => api.transitionPR(id, "APPROVED", proof ? { proof } : {}), confirmSign);
  }

  let next: WorksheetStep | null = null;
  if (maySubmit) next = { label: tr("Submit for Approval"), onSelect: () => setOpen("submit") };
  else if (mayOrder) next = { label: tr("Make Order"), onSelect: () => setOpen("order") };

  return (
    <WorksheetActions
      menuLabel={tr("Purchase request actions")}
      paper={{ docType: "PURCHASE_REQUEST", id, title: requestTitle(pr) }}
      approval={approval}
      onDecide={direct ? answer : undefined}
      next={next}
      change={mayEdit ? { kind: "edit", onSelect: () => setOpen("edit") } : null}
      more={[mayFinish && { label: tr("Nothing More to Order"), onSelect: () => setOpen("finish") }]}
      onChanged={onChanged}
    >
      {signUi}
      {open === "edit" ? <PrForm request={pr} onClose={close} onSaved={onChanged} /> : null}
      {open === "submit" ? (
        <StepDialog
          title={tr("Send this request for approval?")}
          body={tr("You cannot change it once it is sent.")}
          confirmLabel={tr("Submit for Approval")}
          act={async () => {
            await api.transitionPR(id, "SUBMITTED");
            toast.success(tr("Sent for approval"));
          }}
          onDone={onChanged}
          onClose={close}
        />
      ) : null}
      {open === "refuse" ? (
        <StepDialog
          title={tr("Reject This Purchase Request?")}
          body={tr("It goes back to whoever asked for it, with your reason. They can correct it and send it again.")}
          reason={{ label: tr("Reason for Rejection"), max: api.REQUEST_REASON_MAX }}
          confirmLabel={tr("Reject the Request")}
          act={(reason) => api.transitionPR(id, "DRAFT", { reason })}
          onDone={onChanged}
          onClose={close}
        />
      ) : null}
      {open === "finish" ? (
        <StepDialog
          title={tr("Nothing More to Order on This Request?")}
          body={tr("The request is finished with what is already ordered. No other order can be made from it.")}
          confirmLabel={tr("Nothing More to Order")}
          act={() => api.transitionPR(id, "ORDERED")}
          onDone={onChanged}
          onClose={close}
        />
      ) : null}
      {open === "order" ? (
        <PurchaseOrderForm
          fromRequest={id}
          onClose={close}
          onSaved={(order) => {
            onChanged();
            // Its next step is on its own page.
            navigate(recordPath(PURCHASE_ORDERS_PATH, order.po_id));
          }}
        />
      ) : null}
    </WorksheetActions>
  );
}
