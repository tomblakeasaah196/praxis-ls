/**
 * The delivery note of goods delivered straight to a client (BIL-10): the
 * receipt points to the note they signed, and opens it.
 *
 * The notes offered are those of the order's own operations file. One the client
 * has neither signed nor answered for is listed and cannot be chosen, so nobody
 * looks for it and wonders why it is missing.
 */
import * as React from "react";
import { paperStatus } from "@/features/operations/paper-words";
import { Dialog } from "@/components/ui/dialog";
import { FormButtons } from "@/components/ui/form-buttons";
import { Field, Select } from "@/components/ui/modal";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { SkeletonTable } from "@/components/ui/skeleton";
import { dateFmt } from "@/lib/format";
import { tr } from "@/lib/i18n";
import * as api from "@/lib/procurement-api";
import { errMsg } from "@/lib/use-resource";
import { useOrderDeliveryNotes } from "./shared";

/** "DN-2026-0007, 28/12/2026", and what it still lacks when it cannot be chosen. */
const named = (n: api.ReceiptDeliveryNote) =>
  [n.ref, n.accepted ? dateFmt(n.received_at) : n.proof === null && n.status === "DELIVERED" ? tr("no signed copy") : paperStatus("DELIVERY_NOTE", n.status, n.proof)]
    .filter(Boolean)
    .join(", ");

export function DeliveryNoteField({ notes, value, onChange }: { notes: api.ReceiptDeliveryNote[]; value: string; onChange: (id: string) => void }) {
  return (
    <Field
      label={tr("Delivery Note")}
      about={tr("For goods delivered straight to the client: the delivery note they signed. The receipt then opens it. A note with neither their signature nor their message cannot be chosen: add the signed copy to it first.")}
    >
      <Select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{tr("None: we received the goods ourselves")}</option>
        {notes.map((n) => (
          <option key={n.delivery_note_id} value={n.delivery_note_id} disabled={!n.accepted}>
            {named(n)}
          </option>
        ))}
      </Select>
    </Field>
  );
}

/** Given, changed or taken off once the receipt is recorded: the signed copy often comes back later. */
export function ReceiptDeliveryNoteDialog({ grn, onClose, onDone }: { grn: api.Grn; onClose: () => void; onDone: () => void }) {
  const { data: notes, error, loading } = useOrderDeliveryNotes(grn.po_id);
  const [value, setValue] = React.useState(grn.delivery_note?.delivery_note_id || "");
  const [busy, setBusy] = React.useState(false);
  const [refused, setRefused] = React.useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setRefused(null);
    try {
      await api.linkReceiptDeliveryNote(grn.grn_id, value || null);
      onDone();
      onClose();
    } catch (err) {
      setRefused(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onClose={onClose} title={tr("Delivery Note of This Receipt")} description={grn.ref || undefined}>
      {loading ? <SkeletonTable rows={1} cols={1} /> : null}
      {error ? <ErrorState message={error} /> : null}
      {notes && !notes.length ? (
        <EmptyState title={tr("No delivery note yet")} hint={tr("Prepare the delivery note on the operations file of this order first.")} />
      ) : null}
      {notes?.length ? (
        <form className="space-y-4" onSubmit={submit}>
          <DeliveryNoteField notes={notes} value={value} onChange={setValue} />
          {refused ? <ErrorState message={refused} /> : null}
          <FormButtons busy={busy} disabled={busy || value === (grn.delivery_note?.delivery_note_id || "")} onCancel={onClose} saveLabel={tr("Save")} />
        </form>
      ) : null}
    </Dialog>
  );
}
