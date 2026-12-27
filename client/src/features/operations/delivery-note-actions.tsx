/**
 * What can be done to a delivery note, in the order it happens: approve, send
 * to the client, record who received the goods.
 *
 * One button at a time is the next step; everything else is in the menu. The
 * server says which moves the note's state allows (`allowed_transitions`), the
 * grants say which of them this reader may make, and a step is offered only
 * when both agree.
 *
 * Two different acts carry a signature, and their names keep them apart:
 *   Confirm Delivery     records what the client wrote when the goods arrived
 *   Sign Electronically  puts OUR signature and seal on the document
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
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/modal";
import { MoreMenu } from "@/components/ui/more-menu";
import { ErrorState } from "@/components/ui/states";
import { Textarea } from "@/components/ui/textarea";
import { SendForSignatureModal, SignDocumentModal } from "@/features/vault/sign-document";
import { tr } from "@/lib/i18n";
import * as api from "@/lib/operations-api";
import { useCan, useCanMove } from "@/lib/route-access";
import { errMsg } from "@/lib/use-resource";
import { AskDialog } from "./ask-dialog";
import { CorrectPaperDialog } from "./correct-paper";
import { isLocked } from "./paper-version";
import { PaperSendDialog } from "./paper-send-dialog";
import { paperWord } from "./paper-words";
import { SignedCopyField } from "./signed-copy-field";
import { usePaperApproval } from "./use-paper-approval";
import { useSignedCopy } from "./use-signed-copy";

type Open = "send" | "deliver" | "cancel" | "countersign" | "request" | "correct";

export function NoteActions({
  note,
  onEdit,
  onChanged,
}: {
  note: api.DeliveryNote;
  onEdit: () => void;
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
  const approval = usePaperApproval({
    kind: "DELIVERY_NOTE",
    id,
    submit: api.submitDeliveryNote,
    withdraw: api.withdrawDeliveryNote,
    issue: api.issueDeliveryNote,
    onDone: onChanged,
  });

  const { status } = note;
  const may = (s: api.DeliveryStatus) => (note.allowed_transitions || []).includes(s) && mayMove(s);
  const draft = status === "DRAFT";
  // Its file is closed: nothing on it changes, and a draft goes nowhere. What
  // went out before can still be signed, or sent again.
  const over = Boolean(note.file_closed);
  const pending = draft && note.approval_state === "PENDING";
  const approved = draft && !over && note.approval_state === "APPROVED";
  const numbered = !draft && status !== "CANCELLED";
  const sent = Boolean(note.sent_at);
  const entityRef = `delivery_note:${id}`;
  // Signed or out for signature: it is not edited, it is corrected (SIG-01).
  const locked = isLocked(note.paper);
  // A draft somebody signed all the same is not edited either: correcting it is the way out.
  const mayCorrect = (numbered || (draft && Boolean(note.paper?.signed))) && !over && can("approve");

  const sendButton = can("create") && (approved || numbered) ? (
    <Button size="sm" disabled={approval.busy} onClick={() => setOpen("send")}>
      {tr("Send to Client")}
    </Button>
  ) : null;
  const maySend = Boolean(sendButton);
  let next: React.ReactNode = null;
  if (pending) {
    next = can("create") ? (
      <Button size="sm" variant="outline" loading={approval.busy} onClick={() => void approval.onWithdraw()}>
        {tr("Withdraw")}
      </Button>
    ) : null;
  } else if (approved) {
    next = sendButton;
  } else if (draft) {
    next = can("create") && !over ? (
      <Button size="sm" loading={approval.busy} disabled={Boolean(note.issue_blockers?.length)} onClick={() => void approval.onSubmit()}>
        {tr("Send for Approval")}
      </Button>
    ) : null;
  } else if (status === "ISSUED") {
    next = (
      <>
        {may("DELIVERED") ? (
          <Button size="sm" variant={sent || !maySend ? "default" : "outline"} onClick={() => setOpen("deliver")}>
            {tr("Confirm Delivery")}
          </Button>
        ) : null}
        {!sent && sendButton}
      </>
    );
  }

  const items = [
    approved && may("ISSUED") ? (
      <DropdownItem key="issue" onSelect={() => void approval.onIssue()}>
        {tr("Issue Without Sending")}
      </DropdownItem>
    ) : null,
    numbered && maySend && (sent || status !== "ISSUED") ? (
      <DropdownItem key="send" onSelect={() => setOpen("send")}>
        {sent ? tr("Send Again") : tr("Send to Client")}
      </DropdownItem>
    ) : null,
    numbered && canSign("approve") ? (
      <DropdownItem key="countersign" onSelect={() => setOpen("countersign")}>
        {tr("Sign Electronically")}
      </DropdownItem>
    ) : null,
    status === "ISSUED" && canSign("create") ? (
      <DropdownItem key="request" onSelect={() => setOpen("request")}>
        {tr("Ask Several People to Sign")}
      </DropdownItem>
    ) : null,
    mayCorrect && !locked ? (
      <DropdownItem key="correct" onSelect={() => setOpen("correct")}>
        {tr("Correct This Paper")}
      </DropdownItem>
    ) : null,
  ].filter(Boolean);
  const cancel = may("CANCELLED") && !pending;

  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <DocButton docType="DELIVERY_NOTE" id={id} title={note.ref || tr("Delivery Note")} label={tr("View")} />
      {!pending && !over && !locked && (draft || status === "ISSUED") && can("edit") ? (
        <Button size="sm" variant="outline" onClick={onEdit}>
          {tr("Edit")}
        </Button>
      ) : null}
      {mayCorrect && locked ? (
        <Button size="sm" variant="outline" onClick={() => setOpen("correct")}>
          {tr("Correct This Paper")}
        </Button>
      ) : null}
      {next}
      {items.length || cancel ? (
        <MoreMenu label={paperWord("DELIVERY_NOTE", "actions")} disabled={approval.busy}>
          {items}
          {cancel ? (
            <>
              {items.length ? <DropdownSeparator /> : null}
              <DropdownItem destructive onSelect={() => setOpen("cancel")}>
                {paperWord("DELIVERY_NOTE", "cancelLabel")}
              </DropdownItem>
            </>
          ) : null}
        </MoreMenu>
      ) : null}

      {approval.dialog}
      {open === "send" ? (
        <PaperSendDialog
          kind="DELIVERY_NOTE"
          id={id}
          again={sent}
          load={api.deliveryNoteSendDefaults}
          send={api.sendDeliveryNote}
          onClose={close}
          onChanged={onChanged}
        />
      ) : null}
      {open === "deliver" ? <ConfirmDeliveryDialog note={note} onClose={close} onDone={onChanged} /> : null}
      {open === "cancel" ? (
        <AskDialog
          destructive
          title={paperWord("DELIVERY_NOTE", "cancelTitle")}
          body={draft ? tr("It is withdrawn and can no longer be used.") : tr("Its number is kept and never used again. The reason explains the gap in the numbering.")}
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
      <SignDocumentModal open={open === "countersign"} entityRef={entityRef} docType="DELIVERY_NOTE" onClose={close} onSaved={onChanged} />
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
          <Field label={tr("Received On")} required>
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
          disabled={!name.trim() || !at || (copy.picked && !copy.ready) || busy}
          onCancel={onClose}
          saveLabel={tr("Confirm Delivery")}
        />
      </form>
    </Dialog>
  );
}
