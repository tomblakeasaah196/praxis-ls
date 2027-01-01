/**
 * Deciding one approval, the same way from every surface that offers it: the
 * Approvals queue and the Awaiting Me panel on Today.
 *
 * Three rules live here so that no surface can forget them:
 *
 *  - A rejection always says why (owner, 10/12/2026). The requester reads the
 *    reason to know what to change, so the prompt will not submit without one,
 *    and the server refuses a rejection without one too.
 *  - The CEO may decide an item they raised (APR-01), but is asked once first:
 *    "You raised this. Approve it as CEO?". The decision is then written to the
 *    audit log as a CEO override. When the row already says so (`can_override`)
 *    the question comes before the request; otherwise the server's
 *    CEO_OVERRIDE_CONFIRM answer asks it, and the decision is sent again.
 *  - Approving some papers signs them (a transit order, 26/12/2026): the last
 *    approver's signature goes on the paper. Only the server knows which step
 *    is the last, so it answers SIGNING_PROOF_REQUIRED with the paper to sign,
 *    the approver confirms it is them, and the decision is sent again.
 *
 *  - Somebody with no signature image is told that the paper carries their name
 *    alone, and where to add it (SIG-26). Review says it before they answer.
 *
 * It says what was done and whose turn it is now. The same person may hold the
 * next step too: without a word, the page offered them Approve again as if
 * nothing had happened (click tests, 01/01/2027).
 *
 * And what was decided is read again wherever it is on screen: its page showed
 * the copy from before the decision for half a minute (DEL-04).
 */
import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { tr, tv } from "@/lib/i18n";
import { ApiError, tenant } from "@/lib/api-client";
import { getApplyOptions } from "@/lib/my-signature-api";
import { invalidateMatching, useOpenInApp } from "@/lib/open-in-app";
import { useSigningProof } from "@/components/signing/use-signing-proof";
import { paperToSign, type SigningProof, type SigningTarget } from "@/lib/signing-proof";
import { useToast } from "@/components/ui/toast";
import { useConfirm } from "@/components/ui/use-confirm";
import { usePrompt } from "@/components/ui/use-prompt";

export type DecideAction = "validate" | "approve" | "reject";

export type DecidableTask = {
  approval_task_id?: string;
  id?: string;
  can_override?: boolean | null;
};

/** Written out whole, so each one is a dictionary key and reads in French. */
const OVERRIDE_TITLE: Record<DecideAction, string> = {
  validate: "You raised this. Validate it as CEO?",
  approve: "You raised this. Approve it as CEO?",
  reject: "You raised this. Reject it as CEO?",
};
const OVERRIDE_BUTTON: Record<DecideAction, string> = {
  validate: "Validate as CEO",
  approve: "Approve as CEO",
  reject: "Reject as CEO",
};

/** What came back: more steps to come, or cleared and, for some papers, signed. */
type Decided = {
  advanced?: boolean;
  /** Which step this was, of the ones it goes through. Absent when it was the last. */
  step?: { n: number; of: number; next: number };
  /** What the record waits for now: null when nothing does. */
  next?: { yours: boolean; waits_for: string | null } | null;
  entityRef?: string | null;
  dispatch?: { result?: { signed?: boolean } | null };
} | null;

/** What was done, and whose turn it is. Null when that was the last answer, which the record says itself. */
function whatNow(done: Decided, action: DecideAction): string | null {
  if (!done?.advanced && !done?.next) return null;
  const { step, next } = done;
  const who = next?.waits_for;
  const checked = action === "validate";
  if (next?.yours) {
    if (!step) return tr("Your answer is recorded. The next step is yours too.");
    return checked
      ? tv("Step {{n}} of {{of}} validated. Step {{next}} is yours too.", step)
      : tv("Step {{n}} of {{of}} approved. Step {{next}} is yours too.", step);
  }
  if (!who && !done.advanced) return tr("Your answer is recorded. The next step is somebody else's.");
  if (!who) return tr("Your answer is recorded. The next person in the chain decides now.");
  if (!step) return tv("Your answer is recorded. It now waits for: {{who}}.", { who });
  return checked
    ? tv("Step {{n}} of {{of}} validated. It now waits for: {{who}}.", { ...step, who })
    : tv("Step {{n}} of {{of}} approved. It now waits for: {{who}}.", { ...step, who });
}

export function useDecideApproval(): [
  (task: DecidableTask, action: DecideAction) => Promise<boolean>,
  React.ReactNode,
] {
  const [prompt, promptDialog] = usePrompt();
  const [confirm, confirmDialog] = useConfirm();
  const [confirmSign, signDialog] = useSigningProof();
  const toast = useToast();
  const queries = useQueryClient();
  const openInApp = useOpenInApp();

  const askOverride = React.useCallback(
    (action: DecideAction) =>
      confirm({
        title: tr(OVERRIDE_TITLE[action]),
        body: tr("Someone else would normally decide it. Your decision is recorded in the audit ledger as a CEO decision on your own item."),
        confirmLabel: tr(OVERRIDE_BUTTON[action]),
        cancelLabel: tr("Leave It"),
      }),
    [confirm],
  );

  /** A help, never a condition: the paper is signed already, so not knowing says nothing. */
  const sayNameAlone = React.useCallback(
    async (paper: SigningTarget) => {
      const mine = await getApplyOptions(paper.docType).catch((e: unknown) => {
        console.warn("[approval] whether they have a signature image could not be read", e);
        return null;
      });
      if (!mine || mine.has_signature !== false) return;
      toast.info(tr("You have no signature image: only your name is printed on this paper."), {
        duration: 12000,
        open: { label: tr("Add My Signature"), onOpen: () => openInApp("/workspace/my-signature") },
      });
    },
    [toast, openInApp],
  );

  const decide = React.useCallback(
    async (task: DecidableTask, action: DecideAction) => {
      const id = String(task.approval_task_id || task.id || "");
      if (!id) return false;
      let note: string | undefined;
      if (action === "reject") {
        const typed = await prompt({
          title: tr("Reject this request?"),
          description: tr("The requester reads this reason to know what to change."),
          label: tr("Reason for Rejection"),
          multiline: true,
          validate: (v) => (v.trim().length < 3 ? tr("Say why this is rejected.") : null),
          confirmLabel: tr("Reject Request"),
        });
        if (typed === null) return false;
        note = typed;
      }
      let override = false;
      if (task.can_override) {
        if (!(await askOverride(action))) return false;
        override = true;
      }
      let proof: SigningProof | null = null;
      let done: Decided;
      let signs: SigningTarget | null = null;
      // Each question is asked once, and only when the server needs its answer.
      for (;;) {
        try {
          done = await tenant<Decided>(`/approvals/${id}/act`, {
            method: "POST",
            body: { action, note, ...(override ? { ceo_override: true } : {}), ...(proof ? { proof } : {}) },
          });
          break;
        } catch (e) {
          const paper = paperToSign(e);
          if (!override && e instanceof ApiError && e.code === "CEO_OVERRIDE_CONFIRM") {
            if (!(await askOverride(action))) return false;
            override = true;
          } else if (paper && (!proof || "window" in proof)) {
            signs = paper;
            // The five minutes ran out between the two: ask afresh.
            proof = await confirmSign(paper, { fresh: Boolean(proof) });
            if (!proof) return false;
          } else {
            throw e;
          }
        }
      }
      const record = done?.entityRef?.split(":")[1];
      if (record) invalidateMatching(queries, [record]);
      const now = whatNow(done, action);
      if (now) toast.success(now);
      const signed = done?.dispatch?.result?.signed;
      if (proof && signed) toast.success(tr("Approved and signed."));
      if (signs && signed) void sayNameAlone(signs);
      if (proof && signed === false) toast.error(tr("Approved, but your signature could not be put on it. Open it to sign it."));
      return true;
    },
    [prompt, askOverride, confirmSign, sayNameAlone, toast, queries],
  );

  return [
    decide,
    <>
      {promptDialog}
      {confirmDialog}
      {signDialog}
    </>,
  ];
}
