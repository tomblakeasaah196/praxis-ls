/**
 * What a delivery brought, against the purchase order it belongs to.
 *
 * An order can come in several deliveries, before or after it is paid (BIL-13).
 * Only orders with something still to come are offered, each line starts at what
 * is still to come, and more than that is refused: what came beyond the order is
 * written in the note.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { FormButtons } from "@/components/ui/form-buttons";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { RecordSelect, type Register } from "@/components/record-select";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { Textarea } from "@/components/ui/textarea";
import { num, todayISO } from "@/lib/format";
import { tr, trc, tv } from "@/lib/i18n";
import type { Entity } from "@/lib/masterdata-api";
import * as api from "@/lib/procurement-api";
import { useList, useResource, errMsg } from "@/lib/use-resource";
import { pickedOf } from "@/lib/picked";
import { isAwaited } from "./order-words";
import { DeliveryNoteField } from "./receipt-delivery-note";
import { useOrderDeliveryNotes } from "./shared";

type Line = {
  dictionary_item_id?: string | null;
  label: string;
  /** Null on an order that lists no items: there is nothing to compare with. */
  ordered: number | null;
  arrived: number;
  to_come: number | null;
  received: string;
  condition: string;
};
const blank = (): Line => ({ label: "", ordered: null, arrived: 0, to_come: null, received: "", condition: "" });

/** The lines of a delivery on that order: each item still to come, at what is still to come. */
function linesOf(po: api.PurchaseOrder | undefined): Line[] {
  const items = po?.receipt?.items ?? [];
  if (!items.length) return [blank()];
  return items
    .filter((i) => i.to_come > 0)
    .map((i) => ({ dictionary_item_id: i.dictionary_item_id, label: i.label || "", ordered: i.ordered, arrived: i.received, to_come: i.to_come, received: String(i.to_come), condition: "" }));
}

const tooMany = (l: Line) => l.to_come !== null && Number(l.received) > l.to_come;

/** Approved orders with something still to come. */
const AWAITED: Register<api.PurchaseOrder> = {
  path: "/purchase-orders?to_receive=1",
  id: (p) => p.po_id,
  name: (p) => p.ref || p.po_id.slice(0, 8),
  under: (p) => [p.supplier_name, p.receipt?.state === "PART" ? tr("Partly Received") : null].filter(Boolean).join(" · "),
  // Everything came on some that are still open: they wait for their payment.
  keep: isAwaited,
  label: () => tr("Purchase Order"),
  placeholder: () => tr("Search by order or supplier…"),
};

export function GoodsReceiptForm({ from, onClose, onSaved }: {
  /** The order it was opened from. */
  from?: Pick<api.PurchaseOrder, "po_id" | "ref">;
  onClose: () => void;
  onSaved: (saved: api.Grn) => void;
}) {
  const { rows: entities } = useList<Entity>("/entities");
  const [order, setOrder] = React.useState(() => pickedOf(from?.po_id, from?.ref));
  const orderId = order?.id ?? "";
  // Read when it is chosen: what is still to come changes with every delivery, and a list may be older than the last one.
  const { data: po, error: unread } = useResource(() => (orderId ? api.getPurchaseOrder(orderId) : Promise.resolve(null)), [orderId], { fresh: true });
  const [f, setF] = React.useState({ entity_id: "", supplier_invoice_ref: "", date: todayISO(), note: "", delivery_note_id: "" });
  const set = (patch: Partial<typeof f>) => setF((s) => ({ ...s, ...patch }));
  const { data: notes } = useOrderDeliveryNotes(orderId);
  const [lines, setLines] = React.useState<Line[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // The order fills what is still to come, and its own company, which numbers the receipt. Filled again when
  // another delivery changed what is to come, never over what was typed.
  const toCome = po && JSON.stringify([po.po_id, po.receipt?.items]);
  React.useEffect(() => {
    if (!po) return;
    setLines(linesOf(po));
    if (po.entity_id) set({ entity_id: po.entity_id });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `toCome` is what of `po` it reads
  }, [toCome]);

  const compared = lines.some((l) => l.to_come !== null);
  const setLine = (i: number, patch: Partial<Line>) => setLines((all) => all.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const nothing = !lines.some((l) => Number(l.received) > 0);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const saved = await api.createGrn({
        po_id: orderId,
        entity_id: f.entity_id || undefined,
        supplier_invoice_ref: f.supplier_invoice_ref || undefined,
        date: f.date || undefined,
        note: f.note || undefined,
        delivery_note_id: f.delivery_note_id || undefined,
        lines: lines
          .filter((l) => l.label || l.dictionary_item_id)
          .map((l) => ({
            dictionary_item_id: l.dictionary_item_id || undefined,
            label: l.label,
            received: Number(l.received) || 0,
            condition: l.condition || undefined,
          })),
      });
      onSaved(saved);
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={tr("Record Goods Received")}
      description={tr("Say what arrived on a purchase order. It can come in several deliveries, before or after it is paid, and the order stays open until the last one.")}
    >
      <form className="space-y-4" onSubmit={submit}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Purchase Order")} about={tr("Only approved orders with something still to come are listed.")} required>
            <RecordSelect
              of={AWAITED}
              value={order}
              onChange={(picked) => {
                setOrder(picked);
                // A note is of one order's file: another order, another note.
                set({ entity_id: "", delivery_note_id: "" });
              }}
            />
          </Field>
          <Field label={tr("Entity")}>
            <Select value={f.entity_id} onChange={(e) => set({ entity_id: e.target.value })}>
              <option value="">—</option>
              {(entities || []).map((en) => (
                <option key={en.entity_id} value={en.entity_id}>
                  {en.legal_name || en.code}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={tr("Supplier Invoice Reference")}>
            <Input value={f.supplier_invoice_ref} onChange={(e) => set({ supplier_invoice_ref: e.target.value })} />
          </Field>
          <Field label={tr("Date")}>
            <DateField value={f.date} onChange={(iso) => set({ date: iso })} />
          </Field>
          {notes?.length ? <DeliveryNoteField notes={notes} value={f.delivery_note_id} onChange={(id) => set({ delivery_note_id: id })} /> : null}
        </div>
        {unread ? <ErrorState message={unread} /> : orderId && !po ? <LoadingRow /> : null}
        {po ? (
          <fieldset className="space-y-3">
            <legend className="micro mb-2">{tr("What Arrived")}</legend>
            {lines.map((l, i) => (
              <div key={l.dictionary_item_id || (compared ? l.label : i)} className="grid grid-cols-2 items-start gap-2 rounded-lg border border-border p-3 sm:grid-cols-[1fr_9rem_1fr_auto]">
                {l.to_come === null ? (
                  <Field label={tr("Item")} className="col-span-2 sm:col-span-1">
                    <Input value={l.label} onChange={(e) => setLine(i, { label: e.target.value })} />
                  </Field>
                ) : (
                  <div className="col-span-2 sm:col-span-1">
                    <div className="text-sm font-medium text-foreground">{l.label}</div>
                    <div className="micro">
                      {l.arrived > 0
                        ? tv("{{arrived}} of {{ordered}} already here, {{left}} still to come", { arrived: num(l.arrived), ordered: num(l.ordered), left: num(l.to_come) })
                        : tv("{{ordered}} ordered", { ordered: num(l.ordered) })}
                    </div>
                  </div>
                )}
                <Field
                  label={tr("Received Now")}
                  error={tooMany(l) ? tv("At most {{n}}", { n: num(l.to_come) }) : undefined}
                >
                  <Input
                    type="number"
                    min={0}
                    step="any"
                    className="num text-right"
                    value={l.received}
                    onChange={(e) => setLine(i, { received: e.target.value })}
                  />
                </Field>
                {/* The state they arrived in, not a term of sale. */}
                <Field label={trc("Condition", "goods")}>
                  <Input value={l.condition} onChange={(e) => setLine(i, { condition: e.target.value })} placeholder={tr("Good, damaged…")} />
                </Field>
                {l.to_come === null && lines.length > 1 ? (
                  <Button type="button" size="sm" variant="outline" className="self-end" aria-label={tv("Remove line {{n}}", { n: i + 1 })} onClick={() => setLines((all) => all.filter((_, j) => j !== i))}>
                    ✕
                  </Button>
                ) : null}
              </div>
            ))}
            {!compared ? (
              <Button type="button" size="sm" variant="ghost" onClick={() => setLines((all) => [...all, blank()])}>
                {tr("Add Line")}
              </Button>
            ) : null}
          </fieldset>
        ) : null}
        <Field label={tr("Note")}>
          <Textarea value={f.note} onChange={(e) => set({ note: e.target.value })} rows={2} placeholder={tr("Something missing, damaged or beyond the order?")} />
        </Field>
        {error ? <ErrorState message={error} /> : null}
        <FormButtons
          busy={busy}
          disabled={!po || busy || nothing || lines.some(tooMany)}
          onCancel={onClose}
          saveLabel={tr("Record Receipt")}
        />
      </form>
    </Modal>
  );
}
