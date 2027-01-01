/**
 * What can be done to a delivery note, in the order it happens: approve, sign,
 * send to the client, record who received the goods.
 *
 * ── THE TRANSIT ORDER'S OWN SCREEN ──────────────────────────────────────────
 *
 * Same buttons, in the same places (owner, 26/12/2026, DEL-01, DN-1): one next
 * step for THIS reader, View and one icon beside it (the pencil, or the open
 * padlock once it is approved), and everything else behind the three dots. The
 * reasons are in `transit-order-actions.tsx`. What is its own:
 *
 *   · The client signs when the goods arrive, so their signature IS the
 *     delivery. Online it comes back by itself; on the driver's copy somebody
 *     records it with Confirm Delivery: who, when, how we know, and what they
 *     noted. Delivered without a signature, the next step is Client Signed on
 *     Paper, as on the transit order.
 *   · Print stays one press away: the driver leaves with a copy.
 *   · Our signature reads "Approved for dispatch".
 *   · Once delivered the padlock makes its next version, which both sides sign
 *     again: the window says so, and nothing changes until the form is saved.
 */
import * as React from "react";
import { useNavigate } from "react-router-dom";
import { deliveryProof, transitionActions } from "@praxis/shared";
import { WorksheetActions, type WorksheetStep } from "@/components/worksheet";
import { SendForSignatureModal, SignatureChainOnRecord, SignaturesOnRecord, SignDocumentModal } from "@/features/vault/sign-document";
import { useConfirm } from "@/components/ui/use-confirm";
import { tr } from "@/lib/i18n";
import * as api from "@/lib/operations-api";
import { useCan, useCanMove, useCanOpenRoute } from "@/lib/route-access";
import { AskDialog } from "./ask-dialog";
import { AddSignedCopyDialog, ConfirmDeliveryDialog } from "./delivery-proof";
import { PaperHistoryDialog } from "./paper-history";
import { PaperSendDialog } from "./paper-send-dialog";
import { noteCorrectionEffect, paperWord } from "./paper-words";
import { becomesNextVersion, milestonesAreNext, milestonesPath } from "./delivery-note-model";
import { usePaperApproval } from "./use-paper-approval";

type Open = "send" | "deliver" | "copy" | "cancel" | "countersign" | "request" | "unlock" | "history";

export function NoteActions({
  note,
  beside = false,
  onEdit,
  onChanged,
}: {
  note: api.DeliveryNote;
  /** Drawn beside the document itself, which needs no button to open or print it. */
  beside?: boolean;
  /** Opens its form. `unlock` is why an approved or signed note is corrected: saving the form opens it again. */
  onEdit: (unlock?: string) => void;
  onChanged: () => void;
}) {
  const id = note.delivery_note_id;
  const can = useCan("MOD-32");
  // A status move asks for a different grant per target state: the map is the
  // one the route mounts.
  const mayMove = useCanMove("MOD-32", transitionActions.deliveryNoteTransition);
  // The signatures engine is the vault's (MOD-64): countersigning is `approve`,
  // sending a chain is `create`.
  const canSign = useCan("MOD-64");
  const canOpen = useCanOpenRoute();
  const navigate = useNavigate();
  const [open, setOpen] = React.useState<Open | null>(null);
  const close = () => setOpen(null);
  const [confirm, confirmDialog] = useConfirm();
  const approval = usePaperApproval({
    kind: "DELIVERY_NOTE",
    id,
    submit: api.submitDeliveryNote,
    withdraw: api.withdrawDeliveryNote,
    issue: api.issueDeliveryNote,
    asks: note.approval_chain,
    caution: note.delivery_date ? "" : tr("This note has no planned date: the client will not know when the goods should arrive. To add it, use the pencil first."),
    onDone: onChanged,
  });

  const { status } = note;
  const may = (s: api.DeliveryStatus) => (note.allowed_transitions || []).includes(s) && mayMove(s);
  const draft = status === "DRAFT";
  // Its file is closed: nothing on it changes, and a draft goes nowhere. What
  // went out before can still be signed, or sent again.
  const over = Boolean(note.file_closed);
  const pending = draft && note.approval_state === "PENDING";
  // Approved before approving gave the number (27/12/2026): it still asks for it.
  const approved = draft && !over && note.approval_state === "APPROVED";
  const unsigned = Boolean(note.awaits_our_signature);
  // Somebody of ours may have signed already: a request can ask for a second one (SIG-10).
  const myTurn = Boolean(note.your_turn_to_sign) && canSign("approve");
  // Its file has steps to finish before the goods leave: until then nobody approves it.
  const held = Boolean(note.steps_left?.length);
  const milestones = milestonesPath(note);
  const numbered = !draft && status !== "CANCELLED";
  // The client has it, by our email or by a request to sign of its own.
  const out = Boolean(note.sent_at) || Boolean(note.out_for_signature);
  const delivered = status === "DELIVERED";
  // Delivered, and the client has not signed: they still can, on paper or online.
  const toSign = deliveryProof.notSigned(note.proof);
  // One confirmed before that was asked may lack its copy too: it is offered, not pressed.
  const mayAddCopy = delivered && note.proof !== "SIGNED" && can("edit");
  const entityRef = `delivery_note:${id}`;
  const refusal = note.client_refusal;
  // Locked once approved, until the client has signed: then it stays as it is.
  const mayUnlock = can("edit") && !over && ((status === "ISSUED" && !note.client_signature) || approved);
  // Once they have, it opens as its next version, for whoever may take a signature out of force (SIG-01).
  const signedDraft = draft && Boolean(note.paper?.signed);
  const mayCorrect = can("approve") && !over && becomesNextVersion(note);
  const maySend = can("create") && numbered && !unsigned;

  /** A note that does not say when the goods come leaves only once somebody says so (DEL-18). */
  const toClient = async (how: Open) => {
    const ok = note.delivery_date || out || (await confirm({
      title: tr("Send it without a planned date?"),
      body: tr("The client will not know when the goods should arrive. To add the date, use the open padlock: the note is then approved again."),
      confirmLabel: tr("Send Without a Date"),
      cancelLabel: tr("Go Back"),
    }));
    if (ok) setOpen(how);
  };

  /** The client said why: nobody types it again. */
  const correct = () => onEdit((refusal?.reason || tr("The client refused to sign.")).slice(0, 500));

  const onPaper = may("DELIVERED");
  const toCorrect = Boolean(refusal) && mayUnlock;
  /** The step after an approval that waits, which `<WorksheetActions>` draws itself. */
  let next: WorksheetStep | null = null;
  if (approved) {
    if (may("ISSUED") && !held) next = { label: paperWord("DELIVERY_NOTE", "issueLabel"), onSelect: () => void approval.onIssue(), loading: approval.busy };
  } else if (unsigned || myTurn) {
    if (canSign("approve")) next = { label: tr("Sign"), onSelect: () => setOpen("countersign") };
  } else if (draft && !over) {
    // Something is missing on it: filling that in is the step, not a dead button.
    if (note.issue_blockers?.length) next = can("edit") ? { label: tr("Complete the Note"), onSelect: () => onEdit() } : null;
    else if (milestonesAreNext(note)) next = canOpen(milestones) ? { label: tr("Open the Milestones"), onSelect: () => navigate(milestones) } : null;
    else if (can("create")) next = { label: tr("Send for Approval"), onSelect: () => void approval.onSubmit(), loading: approval.busy };
  } else if (toCorrect) {
    next = { label: tr("Correct the Note"), onSelect: correct };
  } else if (status === "ISSUED" && maySend && !out) {
    next = { label: tr("Send to Client"), onSelect: () => void toClient("send") };
  } else if (status === "ISSUED" && onPaper) {
    // The goods are on their way. Signed online it comes back by itself; on the
    // driver's copy somebody records it.
    next = { label: tr("Confirm Delivery"), onSelect: () => setOpen("deliver"), quiet: true };
  } else if (toSign && mayAddCopy) {
    next = { label: tr("Client Signed on Paper"), onSelect: () => setOpen("copy") };
  }
  const paperIsNext = status === "ISSUED" && !unsigned && !myTurn && !toCorrect && !(maySend && !out);
  const mayEdit = draft && !pending && !approved && !signedDraft && !over && can("edit");

  return (
    <WorksheetActions
      menuLabel={paperWord("DELIVERY_NOTE", "actions")}
      paper={{ docType: "DELIVERY_NOTE", id, title: note.ref || tr("Delivery Note") }}
      beside={beside}
      approval={pending ? note.approval : null}
      waiting={pending}
      withdraw={can("create") ? { onSelect: () => void approval.onWithdraw(), loading: approval.busy } : null}
      next={next}
      change={
        mayEdit
          ? { kind: "edit", onSelect: () => onEdit() }
          : (mayUnlock && !refusal) || mayCorrect
            ? { kind: "unlock", onSelect: () => setOpen("unlock") }
            : null
      }
      more={[
        maySend && (out || refusal || myTurn || status !== "ISSUED") && { label: delivered && !toSign ? tr("Send the Signed Copy") : out ? tr("Send Again") : tr("Send to Client"), onSelect: () => setOpen("send") },
        onPaper && !paperIsNext && { label: tr("Confirm Delivery"), onSelect: () => setOpen("deliver") },
        mayAddCopy && (!toSign || myTurn) && { label: tr("Client Signed on Paper"), onSelect: () => setOpen("copy") },
        ((status === "ISSUED" && !unsigned) || toSign) && canSign("create") && { label: tr("Send for Signature"), onSelect: () => (status === "ISSUED" ? void toClient("request") : setOpen("request")) },
      ]}
      onHistory={() => setOpen("history")}
      destructive={[may("CANCELLED") && !pending && { label: paperWord("DELIVERY_NOTE", "cancelLabel"), onSelect: () => setOpen("cancel") }]}
      busy={approval.busy}
      onChanged={onChanged}
    >
      {approval.dialog}
      {confirmDialog}
      {open === "history" ? (
        <PaperHistoryDialog title={tr("Delivery Note History")} load={() => api.deliveryNoteHistory(id)} onClose={close}>
          <SignatureChainOnRecord entityRef={entityRef} title={tr("Out for Signature")} />
          <SignaturesOnRecord entityRef={entityRef} title={tr("Signatures on This Note")} />
        </PaperHistoryDialog>
      ) : null}
      {open === "send" ? (
        <PaperSendDialog
          kind="DELIVERY_NOTE"
          id={id}
          again={out}
          load={api.deliveryNoteSendDefaults}
          send={api.sendDeliveryNote}
          onClose={close}
          onChanged={onChanged}
        />
      ) : null}
      {open === "deliver" ? <ConfirmDeliveryDialog note={note} onClose={close} onDone={onChanged} /> : null}
      {open === "copy" ? <AddSignedCopyDialog note={note} onClose={close} onDone={onChanged} /> : null}
      {open === "unlock" ? (
        <AskDialog
          title={tr("Unlock This Delivery Note")}
          body={`${tr("Nothing changes until you save your correction.")} ${noteCorrectionEffect(note)}`}
          label={tr("Reason")}
          placeholder={tr("e.g. The delivery address changed")}
          confirmLabel={tr("Unlock and Edit")}
          act={async (reason) => onEdit(reason)}
          onDone={() => {}}
          onClose={close}
        />
      ) : null}
      {open === "cancel" ? (
        <AskDialog
          destructive
          title={paperWord("DELIVERY_NOTE", "cancelTitle")}
          body={draft && !note.ref ? tr("It is withdrawn and can no longer be used.") : tr("Its number is kept and never used again. The reason explains the gap in the numbering.")}
          label={tr("Reason")}
          placeholder={paperWord("DELIVERY_NOTE", "cancelExample")}
          confirmLabel={paperWord("DELIVERY_NOTE", "cancelLabel")}
          cancelLabel={tr("Keep It")}
          act={(reason) => api.cancelDeliveryNote(id, reason)}
          onDone={onChanged}
          onClose={close}
        />
      ) : null}
      <SignDocumentModal open={open === "countersign"} entityRef={entityRef} docType="DELIVERY_NOTE" reasonCode="APPROVED_DISPATCH" onClose={close} onSaved={onChanged} />
      <SendForSignatureModal open={open === "request"} entityRef={entityRef} docType="DELIVERY_NOTE" onClose={close} onSent={onChanged} />
    </WorksheetActions>
  );
}
