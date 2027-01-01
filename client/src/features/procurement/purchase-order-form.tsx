/**
 * A purchase order as it is written: what it comes from, the supplier, the terms
 * and the items.
 *
 * It starts from its approved purchase request, which fills the items with what
 * is still to order, or says why it has none (BIL-13). 10720/10721: the header
 * is the legacy Finance & Treasury one (currency, delivery, payment terms,
 * bank/MoMo, WHT, advance).
 */

import * as React from "react";
import { DoorPicker } from "@/components/operations/door-picker";
import { tr, trc, tv } from "@/lib/i18n";
import { OperationsFilePicker } from "@/components/operations/file-picker";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { FormButtons } from "@/components/ui/form-buttons";
import { DictionaryItemSelect } from "@/components/catalogue-select";
import { CurrencySelect } from "@/components/currency-select";
import { SupplierSelect } from "@/components/record-select";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { errMsg } from "@/lib/use-resource";
import * as api from "@/lib/procurement-api";
import { pickedOf } from "@/lib/picked";
import { OrderRequest } from "./order-request";
import { reasonSaid } from "./order-words";
import { purchaseOrderPatch } from "./purchase-order-model";

const EMPTY_FORM = {
  dossier_id: "",
  expense_category: "OPERATIONS",
  currency: "XAF",
  delivery_on: "",
  delivery_location: "",
  payment_means: "BANK" as api.PurchaseOrderInput["payment_means"],
  pay_days: "",
  bank: "",
  account_number: "",
  account_name: "",
  momo_network: "",
  momo_number: "",
  air_rate: "",
  adv_paid: "",
  terms: "",
  remarks: "",
};

export function PurchaseOrderForm({
  initial,
  fromRequest,
  onClose,
  onSaved,
}: {
  initial?: api.PurchaseOrder | null;
  /** Make Order was pressed on this purchase request. */
  fromRequest?: string;
  onClose: () => void;
  /** Given what was saved: a new order opens on its own page. */
  onSaved: (saved: api.PurchaseOrder) => void;
}) {
  const [supplier, setSupplier] = React.useState(() => pickedOf(initial?.supplier_id, initial?.supplier_name));
  const [f, setF] = React.useState(() => ({
    ...EMPTY_FORM,
    dossier_id: initial?.dossier_id || "",
    expense_category: initial?.expense_category || "OPERATIONS",
    currency: initial?.currency || "XAF",
    delivery_on: initial?.delivery_on || "",
    delivery_location: initial?.delivery_location || "",
    payment_means: (initial?.payment_means as api.PurchaseOrderInput["payment_means"]) || "BANK",
    pay_days: initial?.pay_days != null ? String(initial.pay_days) : "",
    bank: initial?.bank_block?.bank || "",
    account_number: initial?.bank_block?.account_number || "",
    account_name: initial?.bank_block?.account_name || "",
    momo_network: initial?.bank_block?.momo_network || "",
    momo_number: initial?.bank_block?.momo_number || "",
    air_rate: initial?.air_rate != null ? String(initial.air_rate) : "",
    adv_paid: initial?.adv_paid != null ? String(initial.adv_paid) : "",
    terms: initial?.terms || "",
    remarks: initial?.remarks || "",
  }));
  const set = (k: string, v: string) => setF((s) => ({ ...s, [k]: v }));
  const [items, setItems] = React.useState<api.PoItem[]>(
    initial?.items?.length
      ? initial.items.map((it) => ({ ...it }))
      : [{ label: "", qty: 1, unit_price: 0 }],
  );
  const setItem = (i: number, p: Partial<api.PoItem>) =>
    setItems((its) => its.map((it, j) => (j === i ? { ...it, ...p } : it)));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // What is missing is said on the form once they tried to save.
  const [tried, setTried] = React.useState(false);

  /* What it comes from: its request, or why it has none. */
  const [request, setRequest] = React.useState<Pick<api.RequestToOrder, "pr_id" | "ref" | "justification"> | null>(
    initial?.pr_id ? { pr_id: initial.pr_id, ref: initial.request_ref ?? null, justification: null } : null,
  );
  const [without, setWithout] = React.useState(!!initial?.no_request_reason);
  const [noRequest, setNoRequest] = React.useState({ reason: initial?.no_request_reason ?? "", note: initial?.no_request_note ?? "" });
  const originProblem = without
    ? reasonSaid(noRequest) ? undefined : tr("Say why there is no request.")
    : request ? undefined : tr("Choose the request, or say this order has none.");
  const itemsProblem = items.some((it) => it.label && !it.dictionary_item_id) ? tr("Choose the item on every line, or remove the line.") : undefined;

  // Lines written by hand stay when a request is named after them; a request's own give way to the next one's.
  const byHand = React.useRef(!!initial && !initial.pr_id);
  const chooseRequest = React.useCallback(async (id: string) => {
    setError(null);
    try {
      const { lines, ...picked } = await api.requestToOrder(id);
      setRequest(picked);
      const left = lines.filter((l) => l.to_order > 0);
      if (left.length && !byHand.current) {
        setItems(left.map((l) => ({ dictionary_item_id: l.dictionary_item_id ?? undefined, label: l.label ?? "", qty: l.to_order, unit_price: l.unit_price })));
      }
    } catch (e) {
      setError(errMsg(e));
    }
  }, []);
  React.useEffect(() => {
    if (fromRequest) void chooseRequest(fromRequest);
  }, [fromRequest, chooseRequest]);

  /*
   * The list row an edit opens from carries no items. Saving it as it was
   * replaced the order's lines with the one blank line the form starts with,
   * that is, with none. So the edit loads them, and until they are here the
   * save leaves the lines alone rather than restating them.
   */
  const [itemsReady, setItemsReady] = React.useState(!initial || !!initial.items);
  React.useEffect(() => {
    if (!initial || initial.items) return;
    let live = true;
    api
      .getPurchaseOrder(initial.po_id)
      .then((po) => {
        if (!live) return;
        if (po.items?.length) setItems(po.items.map((it) => ({ ...it })));
        setItemsReady(true);
      })
      .catch((e) => live && setError(errMsg(e)));
    return () => {
      live = false;
    };
  }, [initial]);

  const payload = (): api.PurchaseOrderInput => {
    const bankBlock: api.BankBlock | undefined =
      f.payment_means === "BANK" && (f.bank || f.account_number || f.account_name)
        ? { bank: f.bank, account_number: f.account_number, account_name: f.account_name }
        : f.payment_means === "MOBILE_MONEY" && (f.momo_network || f.momo_number)
          ? { momo_network: f.momo_network, momo_number: f.momo_number }
          : undefined;
    return {
      pr_id: without ? null : (request?.pr_id ?? null),
      no_request_reason: without ? noRequest.reason : null,
      no_request_note: without ? noRequest.note.trim() || null : null,
      supplier_id: supplier?.id,
      dossier_id: f.dossier_id || undefined,
      expense_category: f.expense_category as api.PurchaseOrderInput["expense_category"],
      currency: f.currency || undefined,
      delivery_on: f.delivery_on || undefined,
      delivery_location: f.delivery_location || undefined,
      payment_means: f.payment_means || undefined,
      pay_days: f.pay_days === "" ? undefined : Number(f.pay_days),
      bank_block: bankBlock,
      air_rate: f.air_rate === "" ? undefined : Number(f.air_rate),
      adv_paid: f.adv_paid === "" ? undefined : Number(f.adv_paid),
      terms: f.terms || undefined,
      remarks: f.remarks || undefined,
      items: items
        .filter((it) => it.dictionary_item_id)
        .map((it) => ({
          dictionary_item_id: it.dictionary_item_id,
          label: it.label,
          qty: Number(it.qty) || 1,
          unit_price: Number(it.unit_price) || 0,
        })),
    };
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setTried(true);
    if (originProblem || itemsProblem) return;
    setBusy(true);
    setError(null);
    try {
      let saved: api.PurchaseOrder;
      if (initial) {
        const body = payload();
        if (!itemsReady) delete body.items;
        // An emptied field is sent as its clear value (see purchaseOrderPatch).
        saved = await api.updatePurchaseOrder(initial.po_id, purchaseOrderPatch(initial, body));
      } else {
        saved = await api.createPurchaseOrder(payload());
      }
      onClose();
      onSaved(saved);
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
      title={initial ? tr("Edit Purchase Order") : tr("New Purchase Order")}
      description={tr("Order goods or services from a supplier.")}
    >
      <form className="space-y-4" onSubmit={submit}>
        <OrderRequest
          request={request}
          without={without}
          noRequest={noRequest}
          problem={tried ? originProblem : undefined}
          onRequest={chooseRequest}
          onClear={() => setRequest(null)}
          onWithout={(next) => {
            setWithout(next);
            if (next) setRequest(null);
          }}
          onNoRequest={setNoRequest}
        />
        <div className="grid gap-4 sm:grid-cols-3">
          <Field
            label={tr("Supplier")}
            about={tr("Only suppliers who are active, verified and approved are listed.")}
          >
            <SupplierSelect value={supplier} onChange={setSupplier} clearable />
          </Field>
          <OperationsFilePicker
            label={tr("Operations file")}
            value={f.dossier_id || null}
            onSelect={(picked) => set("dossier_id", picked.dossier_id)}
            onClear={() => set("dossier_id", "")}
          />
          <Field label={tr("Category")}>
            <Select
              value={f.expense_category}
              onChange={(e) => set("expense_category", e.target.value)}
            >
              <option value="OPERATIONS">{tr("Operations")}</option>
              <option value="OVERHEAD">{tr("Overhead")}</option>
            </Select>
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={tr("Currency")}>
            <CurrencySelect value={f.currency} allowEmpty={false} onChange={(code) => set("currency", code)} />
          </Field>
          <Field label={tr("Delivery Date")}>
            <DateField value={f.delivery_on} onChange={(iso) => set("delivery_on", iso)} />
          </Field>
          <Field label={tr("Delivery Location")}>
            <DoorPicker value={f.delivery_location || null} label={tr("Delivery Location")} onSelect={({ name }) => set("delivery_location", name)} onClear={() => set("delivery_location", "")} />
          </Field>
          <Field label={tr("Payment Means")}>
            <Select
              value={f.payment_means ?? ""}
              onChange={(e) => set("payment_means", e.target.value)}
            >
              <option value="BANK">{tr("Bank")}</option>
              <option value="CASH">{tr("Cash")}</option>
              <option value="MOBILE_MONEY">{tr("Mobile money")}</option>
              <option value="CHEQUE">{tr("Cheque")}</option>
            </Select>
          </Field>
          <Field label={tr("Payment Days")}>
            <Input type="number" min={0} className="num" value={f.pay_days} onChange={(e) => set("pay_days", e.target.value)} placeholder="0" />
          </Field>
          <Field label={tr("WHT % (Air)")}>
            <Input type="number" min={0} step="0.01" className="num" value={f.air_rate} onChange={(e) => set("air_rate", e.target.value)} placeholder="5" />
          </Field>
        </div>
        {(f.payment_means === "BANK" || f.payment_means === "MOBILE_MONEY") && (
          <div className="grid gap-4 sm:grid-cols-3">
            {f.payment_means === "BANK" ? (
              <>
                <Field label={tr("Bank")}>
                  <Input value={f.bank} onChange={(e) => set("bank", e.target.value)} />
                </Field>
                <Field label={tr("Account Number")}>
                  <Input className="num" value={f.account_number} onChange={(e) => set("account_number", e.target.value)} />
                </Field>
                <Field label={tr("Account Name")}>
                  <Input value={f.account_name} onChange={(e) => set("account_name", e.target.value)} />
                </Field>
              </>
            ) : (
              <>
                <Field label={tr("Network")}>
                  <Select value={f.momo_network} onChange={(e) => set("momo_network", e.target.value)}>
                    <option value="">—</option>
                    <option value="MTN">MTN</option>
                    <option value="ORANGE">Orange</option>
                  </Select>
                </Field>
                <Field label={tr("MoMo Number")}>
                  <Input className="num" value={f.momo_number} onChange={(e) => set("momo_number", e.target.value)} />
                </Field>
              </>
            )}
            <Field label={tr("Advance Paid")}>
              <Input type="number" min={0} className="num" value={f.adv_paid} onChange={(e) => set("adv_paid", e.target.value)} placeholder="0" />
            </Field>
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Terms")}>
            <Input value={f.terms} onChange={(e) => set("terms", e.target.value)} />
          </Field>
          <Field label={tr("Remarks")}>
            <Input value={f.remarks} onChange={(e) => set("remarks", e.target.value)} />
          </Field>
        </div>
        <div>
          <div className="mb-2 flex items-center justify-between">
            <span className="micro">{trc("Items", "purchase")}</span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() =>
                setItems((i) => [...i, { label: "", qty: 1, unit_price: 0 }])
              }
            >
              {tr("Add Item")}
            </Button>
          </div>
          <div className="space-y-2">
            {items.map((it, i) => (
              <div
                key={i}
                className="grid grid-cols-[1fr_1fr_auto] items-end gap-2 sm:grid-cols-[1fr_80px_120px_auto]"
              >
                {/* On a phone the item has a row of its own, over its figures. */}
                <Field label={tr("Item")} className="col-span-full sm:col-span-1">
                  <DictionaryItemSelect
                    value={it.dictionary_item_id}
                    valueLabel={it.label}
                    onPick={(id, label) => {
                      if (!request) byHand.current = true;
                      setItem(i, { dictionary_item_id: id, label });
                    }}
                  />
                </Field>
                <Field label={tr("Qty")}>
                  <Input
                    type="number"
                    className="num text-right"
                    value={String(it.qty ?? "")}
                    onChange={(e) =>
                      setItem(i, { qty: Number(e.target.value) })
                    }
                  />
                </Field>
                <Field label={tr("Unit Price")}>
                  <Input
                    type="number"
                    className="num text-right"
                    value={String(it.unit_price ?? "")}
                    onChange={(e) =>
                      setItem(i, { unit_price: Number(e.target.value) })
                    }
                  />
                </Field>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={items.length === 1}
                  aria-label={tv("Remove line {{n}}", { n: i + 1 })}
                  onClick={() =>
                    setItems((its) => its.filter((_, j) => j !== i))
                  }
                >
                  ✕
                </Button>
              </div>
            ))}
          </div>
        </div>
        {tried && itemsProblem ? (
          <p role="alert" className="text-sm text-[rgb(var(--bad))]">
            {itemsProblem}
          </p>
        ) : null}
        {error && <ErrorState message={error} />}
        <FormButtons
          busy={busy}
          disabled={busy}
          onCancel={onClose}
          saveLabel={initial ? tr("Save Changes") : tr("Create Order")}
        />
      </form>
    </Modal>
  );
}
