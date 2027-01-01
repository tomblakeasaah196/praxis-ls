/**
 * A transit order, beside its document: the same buttons as on its own page and
 * the two signatures (TRO-03, TRO-04, TRO-05).
 *
 * The document page had a Send of its own, the ordinary mail window. It never
 * marked the order as sent, asked nobody to sign, and left the person to find
 * the other Send. There is one now, wherever it is pressed.
 */
import * as React from "react";
import { ErrorState } from "@/components/ui/states";
import { currentLocale } from "@/lib/i18n";
import * as api from "@/lib/operations-api";
import { useResource } from "@/lib/use-resource";
import { OrderActions } from "./transit-order-actions";
import { TransitForm } from "./transit-order-form";
import { OrderStanding } from "./transit-order-standing";

export default function TransitOrderOnDocument({ id, onChanged }: { id: string; onChanged: () => void }) {
  const { data: order, error, reload } = useResource(() => api.getTransitOrder(id), [id, currentLocale()]);
  const [editing, setEditing] = React.useState<{ unlock?: string } | null>(null);
  // The document is drawn from the order: whatever changes one redraws the other.
  const refresh = React.useCallback(() => {
    reload();
    onChanged();
  }, [reload, onChanged]);

  if (error) return <ErrorState message={error} />;
  if (!order) return null;
  return (
    <div className="flex flex-col gap-4">
      <OrderActions order={order} beside onEdit={(unlock) => setEditing({ unlock })} onChanged={refresh} />
      <OrderStanding order={order} onChanged={refresh} />
      {editing ? <TransitForm row={order} unlock={editing.unlock} onClose={() => setEditing(null)} onSaved={refresh} /> : null}
    </div>
  );
}
