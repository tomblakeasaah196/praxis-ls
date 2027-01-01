/**
 * What can be done to a costing, on its own page: save and submit it, approve or
 * reject it, open it again, quote from it.
 *
 * ── ONE NEXT STEP ───────────────────────────────────────────────────────────
 *
 * The page shows one main button, the next step for THIS reader (owner,
 * 31/12/2026, D8): Save while something typed is not saved, then Submit for
 * Approval, Approve and Reject for whoever it waits for, Create Quotation once it
 * is approved. While it is somebody else's turn there is none. Beside it stand
 * View and, once it is approved, the open padlock; the rest is behind the dots.
 *
 * ── AN ANSWER IS GIVEN HERE ─────────────────────────────────────────────────
 *
 * On an approval chain, whoever it waits for approves or rejects it on this page.
 * It used to send them to the Approvals list. With no chain, whoever may approve
 * costings decides it here, and approving signs it. A request to open it again is
 * answered with the same two buttons, each asking first.
 *
 * What is typed on the sheet, and saving it, are the sheet's own
 * (`costing-sheet-360.tsx`): this component is told what they are.
 */
import * as React from "react";
import { useNavigate } from "react-router-dom";
import { transitionActions } from "@praxis/shared";
import { quotation as shared } from "@shared";
import { StepDialog } from "@/components/step-dialog";
import { useToast } from "@/components/ui/toast";
import { WorksheetActions, type WorksheetStep } from "@/components/worksheet";
import type { DecideAction } from "@/features/governance/use-decide-approval";
import * as api from "@/lib/costing-api";
import { tr } from "@/lib/i18n";
import { useCanMove, useCanOpenRoute, useCanUseModule } from "@/lib/route-access";
import { CreateQuotationDialog } from "./create-quotation";
import { useCostingApproval } from "./use-costing-approval";

type Open = "quote" | "ask-unlock" | "unlock" | "keep";

export function CostingActions({
  costing: c,
  title,
  editable,
  unsaved,
  empty,
  running,
  onSave,
  onSubmit,
  onDecide,
  beforeOpen,
  onChanged,
}: {
  costing: api.Costing;
  /** Its number, or whom it is for. */
  title: string;
  /** Its lines can be changed, by this reader. */
  editable: boolean;
  unsaved: boolean;
  /** It has no charge yet: there is nothing to submit. */
  empty: boolean;
  /** Which of the sheet's own acts is running. */
  running: string | null;
  onSave: () => void;
  onSubmit: () => void;
  /** Approve or reject it with no chain: the sheet says what was refused, charge by charge. */
  onDecide: (action: DecideAction) => Promise<void>;
  /** The paper is drawn from the saved costing: save what was typed first. */
  beforeOpen: () => Promise<boolean>;
  onChanged: () => void;
}) {
  const id = c.costing_id;
  const navigate = useNavigate();
  const toast = useToast();
  const mayMove = useCanMove("MOD-46", transitionActions.costingTransition);
  const mayUnlock = useCanMove("MOD-46", transitionActions.costingUnlock);
  // MOD-27 is the quotation's module: whoever prices without it would be refused.
  const mayQuote = useCanUseModule("MOD-27") && shared.COSTING_QUOTABLE.includes(c.status);
  const canOpen = useCanOpenRoute();
  const approval = useCostingApproval(c);
  const [open, setOpen] = React.useState<Open | null>(null);
  const close = () => setOpen(null);

  /** The old flow left some waiting for a validator: they are submitted on the same way (E2E-02). */
  const stranded = c.status === "SUBMITTED_FOR_VALIDATION";
  const maySubmit = mayMove("SUBMIT_APPROVAL") && ((editable && !empty) || stranded);
  const submit = maySubmit && { label: tr("Submit for Approval"), onSelect: onSubmit, loading: running === "SUBMIT_APPROVAL" };
  const quote = mayQuote && { label: tr("Create Quotation"), onSelect: () => setOpen("quote") };

  let next: WorksheetStep | null = null;
  if (editable && unsaved) next = { label: tr("Save"), onSelect: onSave, loading: running === "save" };
  else next = submit || quote || null;

  /** The people who approve costings answer a request to open one again, too. */
  async function answer(action: DecideAction) {
    if (c.status === "UNLOCK_REQUESTED") setOpen(action === "reject" ? "keep" : "unlock");
    else await onDecide(action);
  }
  const asked = c.costing_request;

  return (
    <WorksheetActions
      menuLabel={tr("Costing actions")}
      paper={{ docType: "COSTING", id, title, beforeOpen }}
      approval={approval}
      onDecide={approval?.on_record ? answer : undefined}
      next={next}
      change={c.status === "APPROVED_LOCKED" && !c.next_version && mayUnlock("REQUEST_UNLOCK") && { kind: "unlock", onSelect: () => setOpen("ask-unlock") }}
      more={[
        next !== submit && submit,
        approval && quote,
        asked && canOpen("/costing/requests") && { label: tr("Open the Costing Request"), onSelect: () => navigate(`/costing/requests?focus=${asked.costing_request_id}`) },
        stranded && mayMove("REJECT") && { label: tr("Reject"), onSelect: () => void onDecide("reject").then(onChanged) },
      ]}
      busy={running !== null}
      onChanged={onChanged}
    >
      {open === "quote" ? <CreateQuotationDialog costingId={id} onClose={close} /> : null}
      {open === "ask-unlock" ? (
        <StepDialog
          title={tr("Reopen this costing?")}
          body={tr("An approver decides. Say what changed (a carrier bill that arrived late, a rate that was wrong) so they can judge it.")}
          reason={{ label: tr("Why Does It Need Reopening?"), placeholder: tr("Maersk detention: container held 3 days past free time"), max: 2000 }}
          confirmLabel={tr("Request Unlock")}
          act={async (reason) => {
            await api.unlockCosting(id, "REQUEST_UNLOCK", reason);
            toast.success(tr("Unlock requested"));
          }}
          onDone={onChanged}
          onClose={close}
        />
      ) : null}
      {open === "unlock" ? (
        <StepDialog
          title={tr("Unlock This Costing?")}
          body={tr("It becomes a draft again. Its signatures no longer count, and it is corrected and approved again under the same number.")}
          confirmLabel={tr("Unlock the Costing")}
          act={async () => {
            await api.unlockCosting(id, "UNLOCK");
            toast.success(tr("Reopened for editing"));
          }}
          onDone={onChanged}
          onClose={close}
        />
      ) : null}
      {open === "keep" ? (
        <StepDialog
          title={tr("Keep It Locked?")}
          body={tr("The costing stays approved as it is, and whoever asked is told.")}
          confirmLabel={tr("Keep It Locked")}
          act={async () => {
            await api.unlockCosting(id, "DENY_UNLOCK");
            toast.info(tr("Unlock refused. The costing stays approved."));
          }}
          onDone={onChanged}
          onClose={close}
        />
      ) : null}
    </WorksheetActions>
  );
}
