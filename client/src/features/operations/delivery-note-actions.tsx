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
 *     records it with Confirm Delivery: who, when, and what they noted.
 *   · Print stays one press away: the driver leaves with a copy.
 *   · Our signature reads "Approved for dispatch".
 *   · Once delivered it is corrected as its next version, which both sides sign
 *     again (`correct-paper.tsx`), and no longer unlocked.
 */
import * as React from "react";
import { transitionActions } from "@praxis/shared";
import { DocButton } from "@/components/doc-button";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { DateTimeField } from "@/components/ui/datetime-field";
import { Dialog } from "@/components/ui/dialog";
import { DropdownItem, DropdownSeparator } from "@/components/ui/dropdown-menu";
import { FormButtons } from "@/components/ui/form-buttons";
import { PencilIcon, UnlockIcon } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/modal";
import { MoreMenu } from "@/components/ui/more-menu";
import { ErrorState } from "@/components/ui/states";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toast";
import { Tooltip } from "@/components/ui/tooltip";
import { useDecideApproval, type DecideAction } from "@/features/governance/use-decide-approval";
import { SendForSignatureModal, SignatureChainOnRecord, SignaturesOnRecord, SignDocumentModal } from "@/features/vault/sign-document";
import { fetchDocumentPdf } from "@/lib/document-api";
import { toDateInput } from "@/lib/format";
import { tr } from "@/lib/i18n";
import * as api from "@/lib/operations-api";
import { printPdf } from "@/lib/pdf-print";
import { useCan, useCanMove } from "@/lib/route-access";
import { errMsg } from "@/lib/use-resource";
import { AskDialog } from "./ask-dialog";
import { CorrectPaperDialog } from "./correct-paper";
import { PaperHistoryDialog } from "./paper-history";
import { PaperSendDialog } from "./paper-send-dialog";
import { noteCorrectionEffect, paperWord } from "./paper-words";
import { SignedCopyField } from "./signed-copy-field";
import { usePaperApproval } from "./use-paper-approval";
import { useSignedCopy } from "./use-signed-copy";

type Open = "send" | "deliver" | "cancel" | "countersign" | "request" | "unlock" | "correct" | "history";

export function NoteActions({
  note,
  beside = false,
  onEdit,
  onChanged,
}: {
  note: api.DeliveryNote;
  /** Drawn beside the document itself, which needs no button to open or print it. */
  beside?: boolean;
  /** Opens its form. `unlock` is why an approved note is corrected: saving the form opens it again. */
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
  const [open, setOpen] = React.useState<Open | null>(null);
  const close = () => setOpen(null);
  const toast = useToast();
  const [busy, setBusy] = React.useState<DecideAction | "print" | null>(null);
  const [decide, decideDialogs] = useDecideApproval();
  const approval = usePaperApproval({
    kind: "DELIVERY_NOTE",
    id,
    submit: api.submitDeliveryNote,
    withdraw: api.withdrawDeliveryNote,
    issue: api.issueDeliveryNote,
    asks: note.approval_chain,
    onDone: onChanged,
  });

  const { status } = note;
  const may = (s: api.DeliveryStatus) => (note.allowed_transitions || []).includes(s) && mayMove(s);
  const draft = status === "DRAFT";
  // Its file is closed: nothing on it changes, and a draft goes nowhere. What
  // went out before can still be signed, or sent again.
  const over = Boolean(note.file_closed);
  const pending = draft && note.approval_state === "PENDING";
  const myTurn = pending && Boolean(note.approval?.may_decide);
  // Approved before approving gave the number (27/12/2026): it still asks for it.
  const approved = draft && !over && note.approval_state === "APPROVED";
  const unsigned = Boolean(note.awaits_our_signature);
  const numbered = !draft && status !== "CANCELLED";
  // The client has it, by our email or by a request to sign of its own.
  const out = Boolean(note.sent_at) || Boolean(note.out_for_signature);
  const delivered = status === "DELIVERED";
  const entityRef = `delivery_note:${id}`;
  const refusal = note.client_refusal;
  // Locked once approved, until the client has signed: then it stays as it is.
  const mayUnlock = can("edit") && !over && ((status === "ISSUED" && !note.client_signature) || approved);
  // Once they have, a mistake on it is corrected as the next version (SIG-01). So
  // is a draft somebody signed all the same, which nothing else can change.
  const signedDraft = draft && Boolean(note.paper?.signed);
  const mayCorrect = can("approve") && !over && (delivered || signedDraft || Boolean(status === "ISSUED" && note.client_signature));
  const maySend = can("create") && numbered && !unsigned;

  /** One act of the reader's; whatever comes of it, the page is read again. */
  async function run(what: NonNullable<typeof busy>, act: () => Promise<unknown>) {
    setBusy(what);
    try {
      await act();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
      onChanged();
    }
  }
  const answer = (action: DecideAction) => void run(action, () => decide(note.approval || {}, action));
  /** The client said why: nobody types it again. */
  const correct = () => onEdit((refusal?.reason || tr("The client refused to sign.")).slice(0, 500));
  const print = () =>
    void run("print", async () => {
      await printPdf(await fetchDocumentPdf("DELIVERY_NOTE", id, null), note.ref || tr("Delivery Note"));
    });

  const step = (label: string, onClick: () => void, more: { quiet?: boolean; loading?: boolean } = {}) => (
    <Button size="sm" variant={more.quiet ? "outline" : "default"} disabled={Boolean(busy) || approval.busy} loading={more.loading} onClick={onClick}>
      {label}
    </Button>
  );
  const onPaper = may("DELIVERED");
  const toCorrect = Boolean(refusal) && mayUnlock;
  const toSend = maySend && !out;
  let next: React.ReactNode = null;
  if (myTurn) {
    next = (
      <>
        {step(tr("Approve"), () => answer("approve"), { loading: busy === "approve" })}
        {step(tr("Reject"), () => answer("reject"), { quiet: true, loading: busy === "reject" })}
      </>
    );
  } else if (pending) {
    next = can("create") ? step(tr("Withdraw"), () => void approval.onWithdraw(), { quiet: true, loading: approval.busy }) : null;
  } else if (approved) {
    next = may("ISSUED") ? step(paperWord("DELIVERY_NOTE", "issueLabel"), () => void approval.onIssue(), { loading: approval.busy }) : null;
  } else if (unsigned) {
    next = canSign("approve") ? step(tr("Sign"), () => setOpen("countersign")) : null;
  } else if (draft && !over) {
    // Something is missing on it: filling that in is the step, not a dead button.
    if (note.issue_blockers?.length) next = can("edit") ? step(tr("Complete the Note"), () => onEdit()) : null;
    else next = can("create") ? step(tr("Send for Approval"), () => void approval.onSubmit(), { loading: approval.busy }) : null;
  } else if (toCorrect) {
    next = step(tr("Correct the Note"), correct);
  } else if (status === "ISSUED" && toSend) {
    next = step(tr("Send to Client"), () => setOpen("send"));
  } else if (status === "ISSUED" && onPaper) {
    // The goods are on their way. Signed online it comes back by itself; on the
    // driver's copy somebody records it.
    next = step(tr("Confirm Delivery"), () => setOpen("deliver"), { quiet: true });
  }
  const paperIsNext = status === "ISSUED" && !unsigned && !toCorrect && !toSend;

  const item = (label: string, onSelect: () => void) => (
    <DropdownItem key={label} onSelect={onSelect}>
      {label}
    </DropdownItem>
  );
  const items = [
    maySend && (out || refusal || status !== "ISSUED") ? item(delivered ? tr("Send the Signed Copy") : out ? tr("Send Again") : tr("Send to Client"), () => setOpen("send")) : null,
    onPaper && !paperIsNext ? item(tr("Confirm Delivery"), () => setOpen("deliver")) : null,
    status === "ISSUED" && !unsigned && canSign("create") ? item(tr("Send for Signature"), () => setOpen("request")) : null,
    mayCorrect ? item(tr("Correct This Paper"), () => setOpen("correct")) : null,
    myTurn && can("create") ? item(tr("Withdraw"), () => void approval.onWithdraw()) : null,
  ].filter(Boolean);

  return (
    <div className="flex flex-wrap items-center gap-2 sm:justify-end">
      {next}
      {beside ? null : <DocButton docType="DELIVERY_NOTE" id={id} title={note.ref || tr("Delivery Note")} label={tr("View")} />}
      {draft && !pending && !approved && !signedDraft && !over && can("edit") ? (
        <Tooltip content={tr("Edit")}>
          <Button size="icon" variant="outline" className="h-9 w-9" aria-label={tr("Edit")} onClick={() => onEdit()}>
            <PencilIcon />
          </Button>
        </Tooltip>
      ) : null}
      {mayUnlock && !refusal ? (
        <Tooltip content={tr("Request Unlock")}>
          <Button size="icon" variant="outline" className="h-9 w-9" aria-label={tr("Request Unlock")} onClick={() => setOpen("unlock")}>
            <UnlockIcon />
          </Button>
        </Tooltip>
      ) : null}
      <MoreMenu label={paperWord("DELIVERY_NOTE", "actions")} disabled={approval.busy || Boolean(busy)}>
        {items}
        {items.length ? <DropdownSeparator /> : null}
        {beside ? null : item(tr("Print"), print)}
        {item(tr("History"), () => setOpen("history"))}
        {may("CANCELLED") && !pending ? (
          <>
            <DropdownSeparator />
            <DropdownItem destructive onSelect={() => setOpen("cancel")}>
              {paperWord("DELIVERY_NOTE", "cancelLabel")}
            </DropdownItem>
          </>
        ) : null}
      </MoreMenu>

      {approval.dialog}
      {decideDialogs}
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
      {open === "unlock" ? (
        <AskDialog
          title={tr("Unlock This Delivery Note")}
          body={`${tr("Nothing changes until you save your correction.")} ${noteCorrectionEffect(out)}`}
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
      {open === "correct" ? (
        <CorrectPaperDialog paper={note.paper} act={(reason) => api.correctDeliveryNote(id, reason)} onDone={onChanged} onClose={close} />
      ) : null}
      <SignDocumentModal open={open === "countersign"} entityRef={entityRef} docType="DELIVERY_NOTE" reasonCode="APPROVED_DISPATCH" onClose={close} onSaved={onChanged} />
      <SendForSignatureModal open={open === "request"} entityRef={entityRef} docType="DELIVERY_NOTE" onClose={close} onSent={onChanged} />
    </div>
  );
}

/** This moment, as the day-and-time field holds it: local, to the minute. */
function nowLocal(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/**
 * What the client wrote and said when the goods arrived: who signed, when, and
 * anything they noted. It is often recorded back at the office, so the day and
 * the time can be put right, and the signed copy can be filed with it. The copy
 * is uploaded first and the note moves after.
 */
function ConfirmDeliveryDialog({ note, onClose, onDone }: { note: api.DeliveryNote; onClose: () => void; onDone: () => void }) {
  // Empty on purpose, never the contact on the note: it is evidence, and a name
  // nobody typed is a name nobody checked.
  const [name, setName] = React.useState("");
  const [at, setAt] = React.useState(nowLocal);
  const [latest] = React.useState(nowLocal);
  const issued = toDateInput(note.issued_at);
  const wrongDay =
    at && at > latest
      ? tr("The goods cannot have been received in the future. Check the date and the time.")
      : at && issued && at.slice(0, 10) < issued
        ? tr("The goods cannot have been received before the day this note was issued.")
        : undefined;
  const [reservations, setReservations] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // Filed as the proof of delivery: the file's Documents tab lists it by that name.
  const copy = useSignedCopy({
    docType: "POD",
    entityRef: `delivery_note:${note.delivery_note_id}`,
    dossierId: note.dossier_id,
  });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const scan = copy.picked ? await copy.send() : null;
      if (copy.picked && !scan) return;
      await api.confirmDelivery(note.delivery_note_id, {
        received_by_name: name.trim(),
        received_at: new Date(at).toISOString(),
        reservations: reservations.trim() || undefined,
        signature_vault_id: scan || undefined,
      });
      onDone();
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onClose={onClose} title={tr("Confirm Delivery")} description={note.ref || undefined}>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={tr("Received By")} required about={tr("The person who signed for the goods.")}>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={tr("e.g. Jean Mballa")} />
          </Field>
          <Field label={tr("Received On")} about={tr("The day and the time on the client's signature. The note prints them beside their name.")} error={wrongDay} required>
            <DateTimeField value={at} max={latest} required onChange={setAt} />
          </Field>
        </div>
        <Field
          label={tr("Reservations")}
          about={tr("What the client noted when the goods arrived: damage, a short count, refused items. In their own words.")}
        >
          <Textarea
            rows={3}
            value={reservations}
            onChange={(e) => setReservations(e.target.value)}
            placeholder={tr("e.g. Carton 3 crushed, contents intact")}
          />
        </Field>
        <SignedCopyField
          copy={copy}
          about={tr("The note the client signed, as a scan or a photo. It is kept with this note and on the operations file as the proof of delivery.")}
        />
        <Callout tone="warn" title={tr("This is final.")}>
          {tr("A confirmed delivery can no longer be changed: it records what the client accepted.")}
        </Callout>
        {error ? <ErrorState message={error} /> : null}
        <FormButtons
          busy={busy}
          disabled={!name.trim() || !at || Boolean(wrongDay) || (copy.picked && !copy.ready) || busy}
          onCancel={onClose}
          saveLabel={tr("Confirm Delivery")}
        />
      </form>
    </Dialog>
  );
}
