/**
 * A delivery note, beside its document: the same buttons as on its own page and
 * the two signatures, as the transit order has them (DEL-01).
 */
import * as React from "react";
import { ErrorState } from "@/components/ui/states";
import { currentLocale } from "@/lib/i18n";
import * as api from "@/lib/operations-api";
import { useResource } from "@/lib/use-resource";
import { NoteActions } from "./delivery-note-actions";
import { DeliveryForm } from "./delivery-note-form";
import { NoteStanding } from "./delivery-note-standing";

export default function DeliveryNoteOnDocument({ id, onChanged }: { id: string; onChanged: () => void }) {
  const { data: note, error, reload } = useResource(() => api.getDeliveryNote(id), [id, currentLocale()]);
  const [editing, setEditing] = React.useState<{ unlock?: string } | null>(null);
  // The document is drawn from the note: whatever changes one redraws the other.
  const refresh = React.useCallback(() => {
    reload();
    onChanged();
  }, [reload, onChanged]);

  if (error) return <ErrorState message={error} />;
  if (!note) return null;
  return (
    <div className="flex flex-col gap-4">
      <NoteActions note={note} beside onEdit={(unlock) => setEditing({ unlock })} onChanged={refresh} />
      <NoteStanding note={note} onChanged={refresh} />
      {editing ? <DeliveryForm note={note} unlock={editing.unlock} onClose={() => setEditing(null)} onSaved={refresh} /> : null}
    </div>
  );
}
