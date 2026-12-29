/**
 * Procurement — purchase orders: the committed order to a supplier.
 *
 * Split out of `features/procurement/pages.tsx` in Phase 4 (audit F7).
 * 10720/10721: the form carries the legacy Finance & Treasury header (currency,
 * delivery, payment terms, bank/MoMo, WHT, advance), drafts are editable, and
 * POs unlock back to DRAFT (mirroring the costing unlock loop). One is paid by a
 * payment request (BIL-08): each row says what was requested, paid and is left.
 */

import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { OperationsFilePicker } from "@/components/operations/file-picker";
import { HubTabs, HubCrumb } from "@/components/tabbed-hub";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { FormButtons } from "@/components/ui/form-buttons";
import { DocButton } from "@/components/doc-button";
import { DictionaryItemSelect } from "@/components/catalogue-select";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Modal, Field, Select } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { Pill } from "@/components/ui/pill";
import { useList, errMsg } from "@/lib/use-resource";
import { useFocusRow } from "@/lib/use-focus-row";
import { RowActions } from "@/components/ui/row-actions";
import { money, num, dateFmt, todayISO } from "@/lib/format";
import type { Entity, Supplier } from "@/lib/masterdata-api";
import * as api from "@/lib/procurement-api";
import { requestPayment } from "@/lib/costing-api";
import { sendSigning } from "@/lib/signing-proof";
import { useSigningProof } from "@/components/signing/use-signing-proof";
import { useToast } from "@/components/ui/toast";
import { map, shell, tone } from "./shared";
import { purchaseOrderPatch } from "./purchase-order-model";
import { useCan } from "@/lib/route-access";
import { transitionActions } from "@praxis/shared";

/** The orders money can be asked for, as the server has them (purchase_order.rules PAYABLE). */
const PAYABLE = ["APPROVED_LOCKED", "PARTIAL", "RECEIVED"];

const EMPTY_FORM = {
  supplier_id: "",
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

function PoForm({
  initial,
  onClose,
  onSaved,
}: {
  initial?: api.PurchaseOrder | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { rows: suppliers } = useList<Supplier>("/suppliers");
  const usableSuppliers = (suppliers || []).filter(
    (s) => s.registration_status === "ACTIVE"
      && s.verification_status === "VERIFIED"
      && s.avl_status === "APPROVED",
  );
  const [f, setF] = React.useState(() => ({
    ...EMPTY_FORM,
    supplier_id: initial?.supplier_id || "",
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
      supplier_id: f.supplier_id || undefined,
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
    setBusy(true);
    setError(null);
    try {
      if (initial) {
        const body = payload();
        if (!itemsReady) delete body.items;
        // An emptied field is sent as its clear value (see purchaseOrderPatch).
        await api.updatePurchaseOrder(initial.po_id, purchaseOrderPatch(initial, body));
      } else {
        await api.createPurchaseOrder(payload());
      }
      onSaved();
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
      title={initial ? "Edit Purchase Order" : "New Purchase Order"}
      description="Order goods/services from a supplier."
    >
      <form className="space-y-4" onSubmit={submit}>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={tr("Supplier")}>
            <Select
              value={f.supplier_id}
              onChange={(e) => set("supplier_id", e.target.value)}
            >
              <option value="">—</option>
              {usableSuppliers.map((s) => (
                <option key={s.supplier_id} value={s.supplier_id}>
                  {s.name}
                </option>
              ))}
            </Select>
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
            <Select value={f.currency} onChange={(e) => set("currency", e.target.value)}>
              <option value="XAF">XAF</option>
              <option value="USD">USD</option>
              <option value="EUR">EUR</option>
            </Select>
          </Field>
          <Field label={tr("Delivery Date")}>
            <DateField value={f.delivery_on} onChange={(iso) => set("delivery_on", iso)} />
          </Field>
          <Field label={tr("Delivery Location")}>
            <Input value={f.delivery_location} onChange={(e) => set("delivery_location", e.target.value)} placeholder="Douala HQ" />
          </Field>
          <Field label={tr("Payment Means")}>
            <Select
              value={f.payment_means ?? ""}
              onChange={(e) => set("payment_means", e.target.value)}
            >
              <option value="BANK">Bank</option>
              <option value="CASH">Cash</option>
              <option value="MOBILE_MONEY">Mobile money</option>
              <option value="CHEQUE">Cheque</option>
            </Select>
          </Field>
          <Field label={tr("Payment Days")}>
            <Input type="number" min={0} className="num" value={f.pay_days} onChange={(e) => set("pay_days", e.target.value)} placeholder="0" />
          </Field>
          <Field label="WHT % (Air)">
            <Input type="number" min={0} step="0.01" className="num" value={f.air_rate} onChange={(e) => set("air_rate", e.target.value)} placeholder="5" />
          </Field>
        </div>
        {(f.payment_means === "BANK" || f.payment_means === "MOBILE_MONEY") && (
          <div className="grid gap-4 sm:grid-cols-3">
            {f.payment_means === "BANK" ? (
              <>
                <Field label="Bank">
                  <Input value={f.bank} onChange={(e) => set("bank", e.target.value)} />
                </Field>
                <Field label="Account Number">
                  <Input className="num" value={f.account_number} onChange={(e) => set("account_number", e.target.value)} />
                </Field>
                <Field label="Account Name">
                  <Input value={f.account_name} onChange={(e) => set("account_name", e.target.value)} />
                </Field>
              </>
            ) : (
              <>
                <Field label="Network">
                  <Select value={f.momo_network} onChange={(e) => set("momo_network", e.target.value)}>
                    <option value="">—</option>
                    <option value="MTN">MTN</option>
                    <option value="ORANGE">Orange</option>
                  </Select>
                </Field>
                <Field label="MoMo Number">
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
            <span className="micro">Items</span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() =>
                setItems((i) => [...i, { label: "", qty: 1, unit_price: 0 }])
              }
            >
              + Add item
            </Button>
          </div>
          <div className="space-y-2">
            {items.map((it, i) => (
              <div
                key={i}
                className="grid grid-cols-[1fr_80px_120px_auto] items-end gap-2"
              >
                <Field label={tr("Item")}>
                  <DictionaryItemSelect
                    value={it.dictionary_item_id}
                    valueLabel={it.label}
                    onPick={(id, label) =>
                      setItem(i, { dictionary_item_id: id, label })
                    }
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
        {error && <ErrorState message={error} />}
        <FormButtons
          busy={busy}
          disabled={busy}
          onCancel={onClose}
          saveLabel={initial ? "Save changes" : "Create PO"}
        />
      </form>
    </Modal>
  );
}

const Figure = ({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) => (
  <div className="flex items-baseline justify-between gap-3">
    <dt className="micro">{label}</dt>
    <dd className={strong ? "num font-semibold" : "num"}>{value}</dd>
  </div>
);

/**
 * Ask for an order's payment before its bill (BIL-08). It arrives filled with
 * what is left to ask, and pays nothing: Finance approve the request and pay it,
 * as they do a supplier's bill, and only then is the order paid.
 */
function RequestPaymentForm({
  po,
  supplier,
  onClose,
  onSaved,
}: {
  po: api.PurchaseOrder;
  supplier: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const ccy = po.currency || "XAF";
  const { requested = 0, paid = 0, left = 0, to_request: most = 0 } = po.money ?? {};
  const [amount, setAmount] = React.useState(String(most));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const asked = Number(amount);
  const over = asked > most;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const cr = await requestPayment({ source_kind: "PURCHASE_ORDER", source_id: po.po_id, amount: asked });
      toast.success(tv("Payment request {{ref}} sent to Finance", { ref: cr.doc_number || cr.ref || "" }));
      onSaved();
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open onClose={onClose} title={tr("Request Payment")} description={[po.ref, supplier].filter(Boolean).join(" · ")}>
      <form className="space-y-4" onSubmit={submit}>
        <dl className="space-y-1.5 rounded-lg border bg-muted/30 px-3 py-2 text-sm">
          <Figure label={tr("Order Total")} value={money(po.net_payable ?? po.total_ttc, ccy)} />
          <Figure label={tr("Requested")} value={money(requested, ccy)} />
          <Figure label={tr("Paid")} value={money(paid, ccy)} />
          <Figure label={tr("Left to Pay")} value={money(left, ccy)} strong />
        </dl>
        <Field
          label={tr("Amount")}
          required
          about={tr("Paid before its invoice, this is an advance to the supplier. The invoice takes it off what it owes, so nothing is paid twice.")}
          error={over ? tv("At most {{amount}} can still be requested on this order.", { amount: money(most, ccy) }) : undefined}
        >
          <Input
            type="number"
            min={0}
            step="any"
            className="num"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </Field>
        {error && <ErrorState message={error} />}
        <FormButtons
          busy={busy}
          disabled={busy || over || !(asked > 0)}
          onCancel={onClose}
          saveLabel={tr("Request Payment")}
        />
      </form>
    </Modal>
  );
}

/** REQUEST_UNLOCK with the reason — the audit trail for reopening (10721). */
function UnlockRequestForm({
  po,
  onClose,
  onSaved,
}: {
  po: api.PurchaseOrder;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.unlockPurchaseOrder(po.po_id, { action: "REQUEST_UNLOCK", reason });
      onSaved();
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
      title={tr("Request unlock")}
      description="Asks an approver to reopen this PO for correction. It returns to DRAFT only once the request is granted."
    >
      <form className="space-y-4" onSubmit={submit}>
        <Field
          label={tr("Reason")}
          required
          hint="Kept on the PO as the audit trail, whether or not the request is granted."
        >
          <Textarea
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
        {error && <ErrorState message={error} />}
        <FormButtons
          busy={busy}
          disabled={busy || reason.trim() === ""}
          onCancel={onClose}
          saveLabel={tr("Request unlock")}
        />
      </form>
    </Modal>
  );
}

export function PurchaseOrdersPage() {
  const can = useCan("MOD-60");
  // A status change asks for a different grant per target state. The map is
  // the one the route mounts (@praxis/shared), so a row offers only the moves
  // the server will accept from this role.
  const mayMove = (to: string) =>
    can(transitionActions.actionFor(transitionActions.purchaseOrderTransition, to));
  const mayUnlock = (action: string) =>
    can(transitionActions.actionFor(transitionActions.purchaseOrderUnlock, action));
  const { rows, error, loading, reload } =
    useList<api.PurchaseOrder>("/purchase-orders");
  const { rows: suppliers } = useList<Supplier>("/suppliers");
  const { rows: entities } = useList<Entity>("/entities");
  const [open, setOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<api.PurchaseOrder | null>(null);
  const [paying, setPaying] = React.useState<api.PurchaseOrder | null>(null);
  const [unlocking, setUnlocking] = React.useState<api.PurchaseOrder | null>(null);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [actionError, setActionError] = React.useState<string | null>(null);
  // Approving an order signs it for the company (SIG-08).
  const [confirmSign, signUi] = useSigningProof();
  const sname = map(suppliers, "supplier_id", "name");
  const list = rows || [];
  const unpriced = list.filter((r) => r.total_ttc_xaf === null);
  // `?focus=<po_id>` from the supplier 360's "Open POs" drill-in.
  const { focusId } = useFocusRow(rows);

  async function move(
    p: api.PurchaseOrder,
    to: "ISSUED_LOCKED" | "APPROVED_LOCKED",
  ) {
    setBusyId(p.po_id);
    setActionError(null);
    try {
      const extra =
        to === "ISSUED_LOCKED"
          ? { entity_id: (entities || [])[0]?.entity_id, date: todayISO() }
          : {};
      const sent = await sendSigning((proof) => api.transitionPO(p.po_id, to, { ...extra, ...(proof ? { proof } : {}) }), confirmSign);
      if (sent) reload();
    } catch (err) {
      setActionError(errMsg(err));
    } finally {
      setBusyId(null);
    }
  }

  async function unlock(p: api.PurchaseOrder, action: "UNLOCK" | "DENY_UNLOCK") {
    setBusyId(p.po_id);
    setActionError(null);
    try {
      await api.unlockPurchaseOrder(p.po_id, { action });
      reload();
    } catch (err) {
      setActionError(errMsg(err));
    } finally {
      setBusyId(null);
    }
  }

  const columns: Column<api.PurchaseOrder>[] = [
    {
      key: "ref",
      label: "Ref",
      render: (r) => (
        <span className="num font-medium text-foreground">
          {r.ref || r.po_id.slice(0, 8)}
        </span>
      ),
    },
    {
      key: "supplier_id",
      label: "Supplier",
      render: (r) => (r.supplier_id ? sname[r.supplier_id] || "—" : "—"),
    },
    {
      key: "expense_category",
      label: "Category",
      render: (r) =>
        r.expense_category ? (
          <Pill tone="mute">{r.expense_category}</Pill>
        ) : (
          "—"
        ),
    },
    {
      key: "total_ttc",
      label: "Total",
      className: "num text-right",
      render: (r) => money(r.total_ttc, r.currency || "XAF"),
    },
    {
      key: "net_payable",
      label: "Net Payable",
      className: "num text-right",
      render: (r) => (r.net_payable !== null && r.net_payable !== undefined ? money(r.net_payable, r.currency || "XAF") : "—"),
    },
    ...([["requested", "Requested"], ["paid", "Paid"], ["left", "Left to Pay"]] as const).map(([key, label]): Column<api.PurchaseOrder> => ({
      key,
      label,
      className: "num text-right",
      render: (r) => (r.money && r.money[key] > 0 ? money(r.money[key], r.currency || "XAF") : "—"),
    })),
    { key: "due_on", label: "Due", render: (r) => (r.due_on ? dateFmt(r.due_on) : "—") },
    {
      key: "status",
      label: "Status",
      render: (r) => <Pill tone={tone(r.status)}>{r.status}</Pill>,
    },
    {
      key: "_a",
      label: "",
      render: (r) => (
        <RowActions>
          <DocButton
            docType="PURCHASE_ORDER"
            id={r.po_id}
            title={r.ref || `PO ${r.po_id.slice(0, 8)}`}
            label={tr("View")}
          />
          {r.status === "DRAFT" && can("edit") && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setEditing(r)}
            >
              {tr("Edit")}
            </Button>
          )}
          {(r.status === "DRAFT" || !r.status) && mayMove("ISSUED_LOCKED") && (
            <Button
              size="sm"
              variant="outline"
              loading={busyId === r.po_id}
              onClick={() => move(r, "ISSUED_LOCKED")}
            >
              Issue
            </Button>
          )}
          {r.status === "ISSUED_LOCKED" && mayMove("APPROVED_LOCKED") && (
            <Button
              size="sm"
              variant="outline"
              loading={busyId === r.po_id}
              onClick={() => move(r, "APPROVED_LOCKED")}
            >
              Approve
            </Button>
          )}
          {/* Asking pays nothing, so it takes the grant the server asks of any request. */}
          {PAYABLE.includes(r.status) && can("edit") && Number(r.money?.to_request) > 0 && (
            <Button size="sm" variant="outline" onClick={() => setPaying(r)}>
              {tr("Request Payment")}
            </Button>
          )}
          {r.status === "APPROVED_LOCKED" && mayUnlock("REQUEST_UNLOCK") && (
            <Button size="sm" variant="ghost" onClick={() => setUnlocking(r)}>
              Request unlock
            </Button>
          )}
          {r.status === "UNLOCK_REQUESTED" && mayUnlock("UNLOCK") && (
            <>
              <Button
                size="sm"
                variant="outline"
                loading={busyId === r.po_id}
                onClick={() => unlock(r, "UNLOCK")}
                title={r.unlock_reason || undefined}
              >
                Unlock
              </Button>
              <Button
                size="sm"
                variant="outline"
                loading={busyId === r.po_id}
                onClick={() => unlock(r, "DENY_UNLOCK")}
              >
                Deny
              </Button>
            </>
          )}
        </RowActions>
      ),
    },
  ];
  return (
    <section className={shell}>
      <PageHeader
        eyebrow={<HubCrumb area="Procurement" to="/procurement" />}
        title={tr("Purchase Orders")}
        description="Orders raised to suppliers."
        action={can("create") && <Button onClick={() => setOpen(true)}>New PO</Button>}
      />
      <HubTabs />
      <KpiRow>
        <KpiTile label="POs" value={num(list.length)} />
        <KpiTile
          label={tr("Approved")}
          value={num(
            list.filter((p) => String(p.status).includes("APPROVED")).length,
          )}
        />
        <KpiTile
          label="Spend"
          value={money(
            list.reduce((s, r) => s + (Number(r.total_ttc_xaf) || 0), 0),
          )}
          hint={unpriced.length ? tv("{{n}} document(s) in {{currencies}} have no exchange rate to {{base}} for their date.", {
            n: unpriced.length,
            currencies: [...new Set(unpriced.map((r) => r.currency))].join(", "),
            base: "XAF",
          }) : undefined}
        />
        <KpiTile
          label="Unlock requests"
          value={num(list.filter((p) => p.status === "UNLOCK_REQUESTED").length)}
        />
      </KpiRow>
      {actionError && (
        <div className="mb-4">
          <ErrorState message={actionError} />
        </div>
      )}
      <DataList
        columns={columns}
        rows={rows}
        error={error}
        loading={loading}
        rowKey={(r) => r.po_id}
        highlightRowKey={focusId}
        empty={{
          title: "No purchase orders",
          hint: "Raise a PO to a supplier.",
        }}
      />
      {signUi}
      {open && <PoForm onClose={() => setOpen(false)} onSaved={reload} />}
      {editing && (
        <PoForm
          initial={editing}
          onClose={() => setEditing(null)}
          onSaved={reload}
        />
      )}
      {paying && (
        <RequestPaymentForm
          po={paying}
          supplier={(paying.supplier_id && sname[paying.supplier_id]) || ""}
          onClose={() => setPaying(null)}
          onSaved={reload}
        />
      )}
      {unlocking && (
        <UnlockRequestForm
          po={unlocking}
          onClose={() => setUnlocking(null)}
          onSaved={reload}
        />
      )}
    </section>
  );
}
