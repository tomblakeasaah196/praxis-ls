/**
 * What this reader may do to a payment request now, and whose turn it is when it
 * is not theirs. The buttons and the sentence under them read the same answer, so
 * they never disagree.
 *
 * ── FOUR PEOPLE, ONE REQUEST ────────────────────────────────────────────────
 *
 * Whoever asks for the money sends the request and says what was spent (`edit`).
 * Step 1 checks it (`validate`), step 2 approves it (`approve`), and somebody
 * else pays it (`disburse`), D4. Approving and paying also ask for the Signing
 * Authority, and the server says whether the reader has it (`may_sign`,
 * `may_pay`): neither right is guessed from the other.
 *
 * A draft is its requester's. Whoever checks or approves requests may finish it
 * for them; whoever only pays is not offered somebody else's draft.
 */
import { transitionActions } from "@praxis/shared";
import { useAuth } from "@/app/auth/auth-context";
import { approvalTurn, type PendingApproval } from "@/lib/approval-state";
import type * as api from "@/lib/costing-api";
import { tr } from "@/lib/i18n";
import { useCan, useCanMove, useCanOpenRoute } from "@/lib/route-access";
import { isEditable } from "./cash-request-model";

export type RequestMoves = {
  /** Change its lines. */
  edit: boolean;
  submit: boolean;
  reopen: boolean;
  /** Answer the step that waits, on the request itself. */
  validate: boolean;
  approve: boolean;
  reject: boolean;
  pay: boolean;
  /** Settle a part-paid one at what was paid. */
  settle: boolean;
  justify: boolean;
  /** Where its file's cash is accounted for, for whoever can write and open it there. */
  reconcile: string | null;
  /** Check what was spent: confirm it, or send it back. */
  check: boolean;
  /** Say whether it is a cash advance. */
  advance: boolean;
  /** The answer it waits for, as `<WorksheetActions>` takes it. */
  approval: PendingApproval | null;
  /** Whose turn it is, when that is worth a sentence. */
  turn: string | null;
};

const TO_PAY = ["APPROVED", "PARTIALLY_DISBURSED"];

/** My Requests (`self`) needs no grant of Finance's, and offers what its own routes accept. */
export function useRequestMoves(cr: api.CashRequestDetail | null, self: boolean): RequestMoves {
  const { user } = useAuth();
  const can = useCan("MOD-49");
  const mayMove = useCanMove("MOD-49", transitionActions.cashRequestTransition);
  const canReconcile = useCan("MOD-76")("edit");
  const opensReconciliation = useCanOpenRoute()("/costing/reconciliation");

  const status = cr?.status || "";
  const decides = !self && (can("validate") || can("approve"));
  const mine = self || decides || !cr?.requested_by || cr.requested_by === user?.user_id;
  const writes = self || (mine && can("edit"));
  const signs = !self && cr?.may_sign !== false;

  const waits = ["SUBMITTED", "VALIDATED"].includes(status);
  const chain = waits && !self && cr?.approval && !cr.approval.on_record ? cr.approval : null;
  const onRecord = waits && !self && !chain;
  const validate = onRecord && status === "SUBMITTED" && mayMove("VALIDATED");
  const approve = onRecord && status === "VALIDATED" && mayMove("APPROVED") && signs && cr?.barred !== "APPROVE";
  const reject = onRecord && mayMove("REJECTED") && signs;

  const toPay = TO_PAY.includes(status);
  const pays = !self && toPay && can("disburse");
  const pay = pays && cr?.may_pay !== false && cr?.barred !== "PAY";

  const paid = status === "DISBURSED";
  const counted = Boolean(cr?.justification_submitted_at);
  const reconcile = paid && cr?.dossier_id && canReconcile && opensReconciliation ? `/costing/reconciliation?dossier=${cr.dossier_id}` : null;
  const justify = paid && !cr?.dossier_id && !counted && writes;

  // With no chain, both answers or none: one alone is an ordinary button.
  const yes = validate || approve;
  const approval: PendingApproval | null =
    chain ??
    (onRecord
      ? {
          approval_task_id: cr?.approval?.approval_task_id ?? "",
          decision: status === "SUBMITTED" ? "validate" : "approve",
          on_record: true,
          waits_for: cr?.approval?.waits_for ?? null,
          may_decide: yes && reject,
          can_override: false,
        }
      : null);

  let turn: string | null = null;
  if (waits) {
    if (self) turn = tr("It is being checked and approved. You are told when it is answered.");
    else if (approval?.may_decide) turn = approvalTurn(approval);
    else if (yes) turn = status === "SUBMITTED" ? tr("It waits for you to validate it.") : tr("It waits for you to approve it.");
    else if (status === "VALIDATED" && onRecord && cr?.barred === "APPROVE") turn = tr("You asked for this money, so someone else approves it.");
    else if (onRecord && !signs && mayMove("APPROVED")) turn = tr("You need the Signing Authority to approve it. An administrator gives it on your page in Users, under Signing Authorities.");
    else if (approval) turn = approvalTurn(approval);
  } else if (toPay && !pay) {
    if (pays && cr?.barred === "PAY") turn = tr("You approved it, so someone else pays it.");
    else if (pays) turn = tr("You need the Signing Authority to pay it. An administrator gives it on your page in Users, under Signing Authorities.");
    else turn = status === "APPROVED" ? tr("It is approved, and waits to be paid.") : tr("A part of it is paid. The rest waits to be paid.");
  } else if (status === "DRAFT" && !writes) {
    turn = tr("It is still a draft. Whoever asked for the money sends it.");
  } else if (paid && !counted && !reconcile && !justify) {
    turn = cr?.dossier_id
      ? tr("It is paid. What was spent is recorded on the file's reconciliation.")
      : tr("It is paid. Whoever received the money says what was spent.");
  }

  return {
    edit: isEditable(status) && writes,
    submit: status === "DRAFT" && writes && (self || mayMove("SUBMITTED")),
    reopen: status === "REJECTED" && writes && (self || mayMove("DRAFT")),
    validate, approve, reject, pay,
    settle: status === "PARTIALLY_DISBURSED" && !self && can("approve") && signs,
    justify, reconcile,
    check: !self && can("validate"),
    advance: !self && can("validate") && ["DRAFT", "SUBMITTED", "VALIDATED"].includes(status),
    approval,
    turn,
  };
}
