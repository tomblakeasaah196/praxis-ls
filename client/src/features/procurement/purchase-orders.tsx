/**
 * Procurement — purchase orders: the committed order to a supplier.
 *
 * Split out of `features/procurement/pages.tsx` in Phase 4 (audit F7).
 * 10720/10721: drafts are editable (purchase-order-form.tsx), and POs unlock back
 * to DRAFT (mirroring the costing unlock loop). One is paid by a payment request
 * (BIL-08): each row says what was requested, paid and is left. It is received by
 * its goods receipts, before or after it is paid, and closes when both are done
 * (BIL-13). Each row says which purchase request it comes from.
 */

import * as React from "react";
import { purchaseOrder } from "@shared";
import { tr, tv } from "@/lib/i18n";
import { HubTabs, HubCrumb } from "@/components/tabbed-hub";
import { Button } from "@/components/ui/button";
import { FormButtons } from "@/components/ui/form-buttons";
import { DocButton } from "@/components/doc-button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Modal, Field } from "@/components/ui/modal";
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
import { usePrompt } from "@/components/ui/use-prompt";
import { GoodsReceiptForm } from "./goods-receipt-form";
import { isAwaited, noRequestReason, orderStanding } from "./order-words";
import { PurchaseOrderForm } from "./purchase-order-form";
import { map, shell } from "./shared";
import { useCan } from "@/lib/route-access";
import { transitionActions } from "@praxis/shared";

/** The orders money can be asked for, as the server has them (purchase_order.rules PAYABLE). */
const PAYABLE = ["APPROVED_LOCKED", "PARTIAL", "RECEIVED"];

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
  const canReceive = useCan("MOD-61");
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
  const [receiving, setReceiving] = React.useState<api.PurchaseOrder | null>(null);
  const [askWhy, whyUi] = usePrompt();
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [actionError, setActionError] = React.useState<string | null>(null);
  // Approving an order signs it for the company (SIG-08).
  const [confirmSign, signUi] = useSigningProof();
  const sname = map(suppliers, "supplier_id", "name");
  const list = rows || [];
  const unpriced = list.filter((r) => r.total_ttc_xaf === null);
  // `?focus=<po_id>` from the supplier 360's "Open POs" drill-in.
  const { focusId } = useFocusRow(rows);

  /** Nothing more will come on it: it ends with what arrived, and says why. */
  async function close(p: api.PurchaseOrder) {
    const reason = await askWhy({
      title: tv("Close {{ref}} with What Arrived?", { ref: p.ref ?? tr("this order") }),
      description: tr("Nothing more can be received or requested on it, and a payment request nobody paid is withdrawn. What arrived is paid on the supplier's invoice."),
      label: tr("Reason"),
      multiline: true,
      validate: (v) =>
        !v.trim()
          ? tr("Say why it is closed now.")
          : v.trim().length > purchaseOrder.REASON_MAX
            ? tv("At most {{n}} characters.", { n: purchaseOrder.REASON_MAX })
            : null,
      confirmLabel: tr("Close Order"),
    });
    if (reason) await move(p, "CLOSED", reason);
  }

  async function move(
    p: api.PurchaseOrder,
    to: "ISSUED_LOCKED" | "APPROVED_LOCKED" | "CLOSED",
    reason?: string,
  ) {
    setBusyId(p.po_id);
    setActionError(null);
    try {
      const extra =
        to === "ISSUED_LOCKED"
          ? { entity_id: (entities || [])[0]?.entity_id, date: todayISO() }
          : reason ? { reason } : {};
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
        <span className="block">
          <span className="num font-medium text-foreground">{r.ref || r.po_id.slice(0, 8)}</span>
          {r.request_ref || r.no_request_reason ? (
            <span className="micro block">
              {r.request_ref ?? tv("No request: {{reason}}", { reason: noRequestReason(r.no_request_reason, r.no_request_note) })}
            </span>
          ) : null}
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
      render: (r) => (
        <span className="flex flex-wrap items-center gap-1">
          {orderStanding(r).map((p) => (
            <Pill key={p.label} tone={p.tone}>{p.label}</Pill>
          ))}
          {r.closed_reason ? <span className="micro block">{r.closed_reason}</span> : null}
        </span>
      ),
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
          {isAwaited(r) && canReceive("create") ? (
            <Button size="sm" variant="outline" onClick={() => setReceiving(r)}>
              {tr("Receive Goods")}
            </Button>
          ) : null}
          {/* One that all arrived on closes by itself, once it is paid. */}
          {isAwaited(r) && mayMove("CLOSED") ? (
            <Button size="sm" variant="ghost" loading={busyId === r.po_id} onClick={() => close(r)}>
              {tr("Close Order")}
            </Button>
          ) : null}
          {/* What is here cannot be ordered again otherwise: the server refuses it too. */}
          {r.status === "APPROVED_LOCKED" && (r.receipt?.state ?? "NONE") === "NONE" && mayUnlock("REQUEST_UNLOCK") && (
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
      {whyUi}
      {receiving ? <GoodsReceiptForm poId={receiving.po_id} onClose={() => setReceiving(null)} onSaved={reload} /> : null}
      {open && <PurchaseOrderForm onClose={() => setOpen(false)} onSaved={reload} />}
      {editing && (
        <PurchaseOrderForm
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
