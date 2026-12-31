/**
 * A line item must reference a real dictionary row, so records reconcile and
 * nobody can free-type arbitrary text. `onPick` returns both the id (stored as
 * the FK) and the label (kept as a denormalised display snapshot, like
 * `po_item.label`). A line that takes goods from the warehouse uses
 * `StockItemSelect` (`components/record-select`).
 */
import { tr } from "@/lib/i18n";
import { DictionaryFinder } from "@/components/dictionary-finder";
import type { Fulfilment } from "@/lib/masterdata-api";

/**
 * Financial-dictionary item (purchase requests, purchase orders, invoices).
 *
 * Delegates to the shared <DictionaryFinder> rather than listing the catalogue
 * in a plain select: 176 lines in a dropdown is not something a buyer can read,
 * and the names they know are rarely the names the catalogue uses. `valueLabel`
 * is the denormalised label every caller already stores on the line, so the
 * control reads correctly before any search runs.
 */
export function DictionaryItemSelect({
  value,
  valueLabel,
  onPick,
  fulfilment = "own",
}: {
  value?: string | null;
  valueLabel?: string | null;
  onPick: (id: string, label: string) => void;
  /** Purchase requests and orders buy on our own account, so a service held
   *  in several modes presets "our own cost" and a débours is flagged
   *  (meeting 6, F2). */
  fulfilment?: Fulfilment | null;
}) {
  return (
    <DictionaryFinder
      value={value}
      valueLabel={valueLabel}
      onPick={(id, label) => onPick(id, label)}
      fulfilment={fulfilment}
      label={tr("Item")}
      placeholder={tr("Choose an item")}
    />
  );
}
