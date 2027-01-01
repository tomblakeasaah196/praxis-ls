/**
 * How we know the client has the goods (BIL-10): the two windows that say so.
 *
 * Confirm Delivery asks how it was confirmed: the copy they signed, a message
 * from them, or nothing yet. Without the signed copy the note reads "Delivered,
 * Not Signed", and Client Signed on Paper finishes it when the copy comes back,
 * in the words of the transit order (APP-50).
 *
 * The file is uploaded first and the note moves after, so a file that will not
 * send never leaves a note delivered without its proof.
 */
import { deliveryProof } from "@praxis/shared";
import * as React from "react";
import { Callout } from "@/components/ui/callout";
import { DateTimeField } from "@/components/ui/datetime-field";
import { Dialog } from "@/components/ui/dialog";
import { FormButtons } from "@/components/ui/form-buttons";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/modal";
import { Segmented } from "@/components/ui/segmented";
import { ErrorState } from "@/components/ui/states";
import { Textarea } from "@/components/ui/textarea";
import { toDateInput } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import * as api from "@/lib/operations-api";
import { errMsg } from "@/lib/use-resource";
import { SignedCopyField } from "./signed-copy-field";
import { useSignedCopy } from "./use-signed-copy";

/** This moment, as the day-and-time field holds it: local, to the minute. */
function nowLocal(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** The scan of the note they signed, filed as the proof of delivery: the file's Documents tab lists it by that name. */
const useProof = (note: api.DeliveryNote, docType: string) =>
  useSignedCopy({ docType, entityRef: `delivery_note:${note.delivery_note_id}`, dossierId: note.dossier_id });

/** One window's act: what it sends, whether it is on its way, and what went wrong. */
function useAct(onDone: () => void, onClose: () => void) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  return {
    busy,
    error,
    /** Null from `act` is a file that did not get through: its own card says why. */
    async run(act: () => Promise<unknown>) {
      setBusy(true);
      setError(null);
      try {
        if ((await act()) === null) return;
        onDone();
        onClose();
      } catch (err) {
        setError(errMsg(err));
      } finally {
        setBusy(false);
      }
    },
  };
}

function Reservations({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <Field label={tr("Reservations")} about={tr("What the client noted when the goods arrived: damage, a short count, refused items. In their own words.")}>
      <Textarea rows={3} value={value} onChange={(e) => onChange(e.target.value)} placeholder={tr("e.g. Carton 3 crushed, contents intact")} />
    </Field>
  );
}

/**
 * Who received the goods, when, how we know, and anything they noted. It is often
 * recorded back at the office, so the day and the time can be put right.
 */
export function ConfirmDeliveryDialog({ note, onClose, onDone }: { note: api.DeliveryNote; onClose: () => void; onDone: () => void }) {
  // Empty on purpose, never the contact on the note: it is evidence, and a name
  // nobody typed is a name nobody checked.
  const [name, setName] = React.useState("");
  const [at, setAt] = React.useState(nowLocal);
  const [latest] = React.useState(nowLocal);
  const [proof, setProof] = React.useState<deliveryProof.Proof>("SIGNED_COPY");
  const [reason, setReason] = React.useState("");
  const [reservations, setReservations] = React.useState("");
  const copy = useProof(note, "POD");
  const message = useProof(note, "DELIVERY_CONFIRMATION");
  const act = useAct(onDone, onClose);
  const issued = toDateInput(note.issued_at);
  const wrongDay =
    at && at > latest
      ? tr("The goods cannot have been received in the future. Check the date and the time.")
      : at && issued && at.slice(0, 10) < issued
        ? tr("The goods cannot have been received before the day this note was issued.")
        : undefined;
  const signed = proof === "SIGNED_COPY";
  const file = signed ? copy : proof === "CLIENT_MESSAGE" ? message : null;
  // The server's own rule, on what is picked so far.
  const missing = deliveryProof.missing({
    proof,
    signature_vault_id: copy.ready ? "picked" : null,
    message_vault_id: message.ready ? "picked" : null,
    reason,
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void act.run(async () => {
      const filed = file ? await file.send() : undefined;
      if (filed === null) return null;
      return api.confirmDelivery(note.delivery_note_id, {
        received_by_name: name.trim(),
        received_at: new Date(at).toISOString(),
        reservations: reservations.trim() || undefined,
        proof,
        ...(signed ? { signature_vault_id: filed } : { message_vault_id: filed, reason: reason.trim() }),
      });
    });
  };

  return (
    <Dialog open onClose={onClose} title={tr("Confirm Delivery")} description={note.ref || undefined}>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={tr("Received By")} required about={tr("The person who received the goods.")}>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={tr("e.g. Jean Mballa")} />
          </Field>
          <Field label={tr("Received On")} about={tr("The day and the time the goods were received. The note prints them.")} error={wrongDay} required>
            <DateTimeField value={at} max={latest} required onChange={setAt} />
          </Field>
        </div>
        <Field
          label={tr("How Was It Confirmed?")}
          required
          about={tr("The signed copy is the best proof. Without it, say why: the note reads Delivered, Not Signed until the copy is added or the client signs online. A goods receipt accepts the signed copy or the client's message, never a reason alone.")}
        >
          <Segmented<deliveryProof.Proof>
            label={tr("How Was It Confirmed?")}
            value={proof}
            onChange={setProof}
            options={[
              { value: "SIGNED_COPY", label: tr("Signed Copy") },
              { value: "CLIENT_MESSAGE", label: tr("Client's Message") },
              { value: "NONE", label: tr("No Proof Yet") },
            ]}
          />
        </Field>
        {signed ? (
          <SignedCopyField
            copy={copy}
            required
            about={tr("The note the client signed, as a scan or a photo. It is kept with this note and on the operations file as the proof of delivery.")}
          />
        ) : null}
        {proof === "CLIENT_MESSAGE" ? (
          <SignedCopyField
            copy={message}
            required
            label={tr("Client's Message")}
            about={tr("Their email, WhatsApp or letter that says they have the goods, as a PDF or a picture. It is kept with this note and on the operations file.")}
          />
        ) : null}
        {signed ? null : (
          <Field label={tr("Why There Is No Signed Copy")} required>
            <Textarea
              rows={2}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={proof === "NONE" ? tr("e.g. The driver brings the signed copy tomorrow") : tr("e.g. Their warehouse was closed, they confirmed by email")}
            />
          </Field>
        )}
        <Reservations value={reservations} onChange={setReservations} />
        <Callout tone="warn" title={signed ? tr("It will be locked.") : tr("It will read Delivered, Not Signed.")}>
          {signed
            ? tr("It records what the client accepted. A mistake on it is then corrected as a new version, which both sides sign again.")
            : tr("The delivery itself can no longer be changed. Add the signed copy when it comes back, or send the note for the client to sign online.")}
        </Callout>
        {act.error ? <ErrorState message={act.error} /> : null}
        <FormButtons
          busy={act.busy}
          disabled={!name.trim() || !at || Boolean(wrongDay) || Object.keys(missing).length > 0 || act.busy}
          onCancel={onClose}
          saveLabel={tr("Confirm Delivery")}
        />
      </form>
    </Dialog>
  );
}

/** The copy the client signed, for a note already delivered without it. The day it was delivered stays. */
export function AddSignedCopyDialog({ note, onClose, onDone }: { note: api.DeliveryNote; onClose: () => void; onDone: () => void }) {
  const [name, setName] = React.useState("");
  const [reservations, setReservations] = React.useState("");
  const copy = useProof(note, "POD");
  const act = useAct(onDone, onClose);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void act.run(async () => {
      const filed = await copy.send();
      if (!filed) return null;
      return api.addSignedDeliveryNote(note.delivery_note_id, {
        signature_vault_id: filed,
        received_by_name: name.trim() || undefined,
        reservations: reservations.trim() || undefined,
      });
    });
  };

  return (
    <Dialog open onClose={onClose} title={tr("Record the Client's Signature")} description={note.ref || undefined}>
      <form onSubmit={submit} className="space-y-4">
        <SignedCopyField
          copy={copy}
          required
          about={tr("The note the client signed, as a scan or a photo. It is kept with this note and on the operations file as the proof of delivery.")}
        />
        <Field
          label={tr("Signed By")}
          about={note.received_by_name ? tv("Leave it empty when {{name}} signed it.", { name: note.received_by_name }) : tr("The person who signed for the goods.")}
        >
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={note.received_by_name || tr("e.g. Jean Mballa")} />
        </Field>
        <Reservations value={reservations} onChange={setReservations} />
        {act.error ? <ErrorState message={act.error} /> : null}
        <FormButtons busy={act.busy} disabled={!copy.ready || act.busy} onCancel={onClose} saveLabel={tr("Record Signature")} />
      </form>
    </Dialog>
  );
}
