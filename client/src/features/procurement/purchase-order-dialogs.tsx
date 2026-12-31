/** The windows a purchase order's page opens: issue it, ask for its payment. */
import * as React from "react";
import { FormButtons } from "@/components/ui/form-buttons";
import { Input } from "@/components/ui/input";
import { Field, Modal, Select } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { StepDialog } from "@/components/step-dialog";
import { requestPayment } from "@/lib/costing-api";
import { money, todayISO } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import type { Entity } from "@/lib/masterdata-api";
import * as api from "@/lib/procurement-api";
import { errMsg, useList } from "@/lib/use-resource";
import { supplierOf } from "./order-words";

type DialogProps = { po: api.PurchaseOrder; onClose: () => void; onDone: () => void };

/**
 * Issuing locks it, for whoever approves: it takes its number then (D1). The
 * company it is issued for is the one of its file or of its request, and is asked
 * only where there are several. One that has its number keeps it, and its company.
 */
export function IssueOrderDialog({ po, onClose, onDone }: DialogProps) {
  const { rows: entities } = useList<Entity>(po.ref ? null : "/entities");
  const [chosen, setChosen] = React.useState<string | null>(null);
  const company = chosen ?? po.issues_for?.entity_id ?? "";
  const several = !po.ref && (entities?.length ?? 0) > 1;
  return (
    <StepDialog
      title={po.ref ? tv("Issue {{ref}} Again?", { ref: po.ref }) : tr("Issue This Purchase Order?")}
      body={
        po.ref
          ? tr("It keeps its number, is locked again, and waits for approval. Nothing is sent to the supplier.")
          : tr("It is locked and waits for approval. It takes its number once it is approved. Nothing is sent to the supplier.")
      }
      confirmLabel={tr("Issue the Order")}
      ready={!several || Boolean(company)}
      act={() => api.transitionPO(po.po_id, "ISSUED_LOCKED", { ...(company && !po.ref ? { entity_id: company } : {}), date: todayISO() })}
      onDone={onDone}
      onClose={onClose}
    >
      {several ? (
        <Field label={tr("Company")} about={tr("The order is numbered and printed in the name of this company.")} required>
          <Select value={company} onChange={(e) => setChosen(e.target.value)}>
            <option value="" disabled>
              {tr("Choose the company")}
            </option>
            {(entities ?? []).map((en) => (
              <option key={en.entity_id} value={en.entity_id}>
                {en.legal_name || en.code}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
    </StepDialog>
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
export function RequestPaymentForm({ po, onClose, onDone }: DialogProps) {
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
      onDone();
      onClose();
    } catch (err) {
      setError(errMsg(err));
      setBusy(false);
    }
  }
  return (
    <Modal open onClose={onClose} title={tr("Request Payment")} description={[po.ref, supplierOf(po)].filter(Boolean).join(" · ")}>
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
          <Input type="number" min={0} step="any" className="num" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        {error && <ErrorState message={error} />}
        <FormButtons busy={busy} disabled={busy || over || !(asked > 0)} onCancel={onClose} saveLabel={tr("Request Payment")} />
      </form>
    </Modal>
  );
}
