/**
 * Catalogue selects — line items must reference a real DB row (financial
 * dictionary or inventory) so records reconcile and nobody can free-type
 * arbitrary text. `onPick` returns both the id (stored as the FK) and the label
 * (kept as a denormalised display snapshot, like `po_item.label`).
 */
import { Select } from "@/components/ui/modal";
import { useResource } from "@/lib/use-resource";
import { tr } from "@/lib/i18n";
import { listInventory } from "@/lib/wms-api";
import { DictionaryFinder } from "@/components/dictionary-finder";
import type { Fulfilment } from "@/lib/masterdata-api";

type Opt = { id: string; label: string };

function OptSelect({
  value,
  onPick,
  options,
  loading,
  placeholder,
  ...field
}: {
  value?: string | null;
  onPick: (id: string, label: string) => void;
  options: Opt[];
  loading?: boolean;
  placeholder?: string;
  id?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
}) {
  return (
    <Select
      {...field}
      value={value ?? ""}
      onChange={(e) => {
        const id = e.target.value;
        const opt = options.find((o) => o.id === id);
        onPick(id, opt ? opt.label : "");
      }}
    >
      <option value="">
        {loading ? tr("Loading…") : placeholder || tr("Choose one")}
      </option>
      {options.map((o) => (
        <option key={o.id} value={o.id}>
          {o.label}
        </option>
      ))}
    </Select>
  );
}

/**
 * Financial-dictionary item (purchase requests, purchase orders, invoices).
 *
 * Delegates to the shared <DictionaryFinder> rather than listing the catalogue
 * in a native select: 176 lines in a dropdown is not something a buyer can read,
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

/** Warehouse inventory item (GRN, delivery note). */
export function InventoryItemSelect({
  value,
  onPick,
  placeholder = tr("Choose an item"),
  ...field
}: {
  value?: string | null;
  onPick: (id: string, label: string) => void;
  /** What an empty choice means here, e.g. "Not from stock". */
  placeholder?: string;
  /** Handed over by the `<Field>` around it, so its label names the list. */
  id?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
}) {
  const r = useResource(() => listInventory(), []);
  const options: Opt[] = (r.data || []).map((i) => ({
    id: i.inventory_item_id,
    label: i.description || i.sku || i.inventory_item_id.slice(0, 8),
  }));
  return (
    <OptSelect
      value={value}
      onPick={onPick}
      options={options}
      loading={r.loading}
      placeholder={placeholder}
      {...field}
    />
  );
}
