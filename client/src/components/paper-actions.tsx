/**
 * The buttons of a paper's page, the same as on every worksheet (APP-50): one
 * main button, the next step for this reader, and the rest behind the dots.
 *
 * The steps, in the order they come:
 *
 *   Approve and Reject   it waits for the reader (SIG-08)
 *   Send for Approval    it was refused, and what it records counts already
 *   Sign                 approved and nobody signed it for the company, or it is
 *                        the reader's turn on a signing request
 *   Send for Signature   an employment contract goes to its person to sign
 *   Send                 it was never emailed to its party
 *   its own              what this kind of paper adds (`PaperSteps`)
 *
 * View and Print are not here: the page is the paper, and has both beside it.
 */
import * as React from "react";
import { StepDialog } from "@/components/step-dialog";
import type { PaperSteps } from "@/components/paper-steps";
import { useToast } from "@/components/ui/toast";
import { WorksheetActions, type WorksheetAction, type WorksheetStep } from "@/components/worksheet";
import type { PendingApproval } from "@/lib/approval-state";
import { withChunkReload } from "@/lib/chunk-reload";
import * as api from "@/lib/document-api";
import { tr } from "@/lib/i18n";
import { useCan } from "@/lib/route-access";

const SignDocument = React.lazy(withChunkReload(() => import("@/features/vault/sign-document").then((m) => ({ default: m.SignDocumentModal }))));

type Step = WorksheetStep & WorksheetAction;

/** It waits, and there is an answer to give: what `<WorksheetActions>` reads. */
const waitingFor = (a: api.DocView["approval"]): PendingApproval | null =>
  a?.state === "WAITING" && a.approval_task_id
    ? { approval_task_id: a.approval_task_id, decision: a.decision, on_record: a.on_record, waits_for: a.waits_for ?? null, may_decide: a.may_decide === true, can_override: a.can_override === true }
    : null;

/** An email that left, whether TEST held it back or not. One that failed is still to be sent. */
const wasSent = (info: api.DocView) => info.history.some((h) => h.kind === "emailed" && h.status !== "FAILED");

export function PaperActions({
  info,
  own,
  send,
  sendForSignature,
  signedCopy,
  onChanged,
}: {
  info: api.DocView;
  own: PaperSteps;
  /** Opens the mail with the paper attached, for whoever may send it. */
  send: { onSelect: () => void; loading: boolean } | null;
  sendForSignature: (() => void) | null;
  /** The copy with its signatures on it. */
  signedCopy: WorksheetAction | null;
  onChanged: () => void;
}) {
  const edit = useCan(info.module_key)("edit");
  const sign = useCan("MOD-64")("approve");
  const toast = useToast();
  const [open, setOpen] = React.useState<"ask" | "sign" | null>(null);
  const close = () => setOpen(null);

  const state = info.approval?.state;
  const counts = info.approval?.counts !== false;
  const askLabel = tr("Send for Approval");
  const ask: Step = { label: askLabel, onSelect: () => setOpen("ask") };
  const sent = wasSent(info);

  const steps: Step[] = [];
  if (state === "REFUSED" && counts && edit) steps.push(ask);
  if ((info.to_sign || info.your_turn_to_sign) && sign) steps.push({ label: tr("Sign"), onSelect: () => setOpen("sign") });
  if (sendForSignature) steps.push({ label: tr("Send for Signature"), onSelect: sendForSignature });
  if (own.next && own.beforeSending) steps.push(own.next);
  if (send && !sent) steps.push({ label: tr("Send"), onSelect: send.onSelect, loading: send.loading });
  if (own.next && !own.beforeSending) steps.push(own.next);

  const approval = waitingFor(info.approval);
  // While the paper waits, the main button is its answer: what it records goes on behind the dots.
  const [next, ...others] = approval ? [null, ...steps] : steps;

  return (
    <WorksheetActions
      beside
      menuLabel={tr("Document actions")}
      approval={approval}
      next={next}
      more={[
        ...others,
        ...(own.more || []),
        send && sent && { label: tr("Send Again"), onSelect: send.onSelect },
        // Made before papers of its kind were approved: it may still be, and nothing waits for it.
        state === "UNSENT" && edit && ask,
        signedCopy,
      ]}
      destructive={own.destructive}
      busy={Boolean(send?.loading)}
      onChanged={onChanged}
    >
      {own.windows}
      {open === "ask" ? (
        <StepDialog
          title={tr("Send This Paper for Approval?")}
          body={tr("Its approver signs it. What it records counts already, whatever they answer.")}
          confirmLabel={askLabel}
          act={async () => {
            await api.askPaperApproval(info.doc_type, info.record_id);
            toast.success(tr("Sent for approval"));
          }}
          onDone={onChanged}
          onClose={close}
        />
      ) : null}
      {open === "sign" ? (
        <React.Suspense fallback={null}>
          <SignDocument open entityRef={info.ref} docType={info.doc_type} reasonCode="REVIEWED_ACCEPTED" onClose={close} onSaved={onChanged} />
        </React.Suspense>
      ) : null}
    </WorksheetActions>
  );
}
