/**
 * Procurement — purchase requests: the internal ask, before a supplier exists.
 *
 * Split out of `features/procurement/pages.tsx` in Phase 4 (audit F7).
 */

import * as React from "react";
import { tr, trc, tv } from "@/lib/i18n";
import { HubTabs, HubCrumb } from "@/components/tabbed-hub";
import { Button } from "@/components/ui/button";
import { FormButtons } from "@/components/ui/form-buttons";
import { DocButton } from "@/components/doc-button";
import { DictionaryItemSelect } from "@/components/catalogue-select";
import { Input } from "@/components/ui/input";
import { Modal, Field } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { Pill } from "@/components/ui/pill";
import { errMsg } from "@/lib/use-resource";
import { useRegister } from "@/lib/use-register";
import {
  DepartmentSelect,
  type DepartmentValue,
} from "@/components/department-select";
import { AccessLink } from "@/components/ui/access-link";
import { RowActions } from "@/components/ui/row-actions";
import { useToast } from "@/components/ui/toast";
import { num } from "@/lib/format";
import * as api from "@/lib/procurement-api";
import { recordPath } from "@/lib/record-360";
import { PURCHASE_ORDERS_PATH } from "./order-words";
import { shell, tone } from "./shared";
import { isToOrder, partlyOrdered, prStanding } from "./purchase-request-model";
import { PurchaseOrderForm } from "./purchase-order-form";
import { useCan, useCanMove } from "@/lib/route-access";
import { transitionActions } from "@praxis/shared";

/* ═══════════════════ Purchase requests ═══════════════════ */

type PrLine = {
  dictionary_item_id: string;
  label: string;
  qty: string;
  unit_price: string;
};
/** A line somebody started: anything typed on it, so nothing they wrote is
 *  dropped in silence when they save. The quantity opens at 1 and says nothing. */
const started = (l: PrLine) => !!l.dictionary_item_id || l.unit_price !== "" || (l.qty !== "1" && l.qty !== "");
const blankPrLine = (): PrLine => ({
  dictionary_item_id: "",
  label: "",
  qty: "1",
  unit_price: "",
});

export function PrForm({
  onClose,
  onSaved,
  initial,
  create = api.createPurchaseRequest,
}: {
  onClose: () => void;
  /** Receives the created request's id, so callers can link back to it. */
  onSaved: (id?: string | null) => void;
  /** Seed for the justification (mail conversion). */
  initial?: { justification?: string | null } | null;
  /** Where the request goes: Procurement's register (the default), or My
   *  Requests, which raises it in the signed-in person's own name (TRX-70). */
  create?: (body: api.PurchaseRequestInput) => Promise<api.PurchaseRequest>;
}) {
  // Department is a scope (0490) — carries both the reference and the display
  // snapshot the API stores beside it.
  const [dept, setDept] = React.useState<DepartmentValue>({
    scope_id: null,
    department: null,
  });
  // The form mounts fresh on every open, so initial state is the seed.
  const [justification, setJustification] = React.useState(initial?.justification || "");
  const [lines, setLines] = React.useState<PrLine[]>([blankPrLine()]);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // What is missing is said on the form, once the person has tried to save: a
  // request for nothing, or with no reason, leaves its approver nothing to
  // decide on.
  const [tried, setTried] = React.useState(false);
  const noReason = !justification.trim();
  const itemsProblem = !lines.some((l) => l.dictionary_item_id)
    ? tr("Choose at least one item to buy.")
    : lines.some((l) => started(l) && !l.dictionary_item_id)
      ? tr("Choose the item on every line, or remove the line.")
      : lines.some((l) => l.dictionary_item_id && !(Number(l.qty) > 0))
        ? tr("Enter a quantity above zero on every line.")
        : null;
  const setLine = (i: number, patch: Partial<PrLine>) =>
    setLines((s) => s.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setTried(true);
    if (noReason || itemsProblem) return;
    setBusy(true);
    setError(null);
    try {
      const cleaned = lines
        .filter((l) => l.dictionary_item_id)
        .map((l) => ({
          dictionary_item_id: l.dictionary_item_id,
          label: l.label,
          qty: Number(l.qty) || 1,
          unit_price: Number(l.unit_price) || 0,
        }));
      const created = await create({
        scope_id: dept.scope_id || undefined,
        department: dept.department || undefined,
        justification: justification.trim(),
        lines: cleaned,
      });
      onSaved(created?.pr_id || null);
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
      title={tr("New Purchase Request")}
      description={tr("Say what to buy and why. Your approvers decide, then Procurement orders it.")}
    >
      <form className="space-y-4" onSubmit={submit}>
        <Field
          label={tr("Department")}
          hint={tr("From your organisation chart: People & HR › Organisation.")}
          htmlFor="pr-department"
        >
          <DepartmentSelect id="pr-department" value={dept} onChange={setDept} />
        </Field>
        <Field
          label={tr("Justification")}
          required
          error={tried && noReason ? tr("Say why this is needed.") : undefined}
        >
          <Input
            value={justification}
            onChange={(e) => setJustification(e.target.value)}
            placeholder={tr("Why this is needed")}
          />
        </Field>
        <div className="space-y-2">
          <div className="micro">{trc("Items", "purchase")}</div>
          {lines.map((l, i) => (
            <div
              key={i}
              className="grid grid-cols-[1fr_70px_110px_auto] items-center gap-2"
            >
              <DictionaryItemSelect
                value={l.dictionary_item_id}
                valueLabel={l.label}
                onPick={(id, label) =>
                  setLine(i, { dictionary_item_id: id, label })
                }
              />
              <Input
                type="number"
                min="0"
                step="any"
                className="num text-right"
                value={l.qty}
                onChange={(e) => setLine(i, { qty: e.target.value })}
                placeholder={tr("Qty")}
                aria-label={tv("Quantity, line {{n}}", { n: i + 1 })}
              />
              <Input
                type="number"
                min="0"
                step="any"
                className="num text-right"
                value={l.unit_price}
                onChange={(e) => setLine(i, { unit_price: e.target.value })}
                placeholder={tr("Unit (XAF)")}
                aria-label={tv("Unit price in XAF, line {{n}}", { n: i + 1 })}
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={tv("Remove line {{n}}", { n: i + 1 })}
                onClick={() =>
                  setLines((s) =>
                    s.length > 1 ? s.filter((_, idx) => idx !== i) : s,
                  )
                }
              >
                ✕
              </Button>
            </div>
          ))}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setLines((s) => [...s, blankPrLine()])}
          >
            {tr("Add item")}
          </Button>
          {tried && itemsProblem && (
            <p role="alert" className="text-sm text-[rgb(var(--bad))]">
              {itemsProblem}
            </p>
          )}
        </div>
        {error && <ErrorState message={error} />}
        <FormButtons
          busy={busy}
          disabled={busy}
          onCancel={onClose}
          saveLabel={tr("Create request")}
        />
      </form>
    </Modal>
  );
}

export function PurchaseRequestsPage() {
  const can = useCan("MOD-62");
  // A status move asks for a different grant per target state. The map is the
  // one the route mounts, so only the moves this role may make are offered.
  const mayMove = useCanMove("MOD-62", transitionActions.purchaseRequestTransition);
  const canOrder = useCan("MOD-60");
  const toast = useToast();
  const requests = useRegister<api.PurchaseRequest>("/purchase-requests", {}, { opensBy: "-created_at" });
  const reload = requests.reload;
  const [open, setOpen] = React.useState(false);
  const [ordering, setOrdering] = React.useState<api.PurchaseRequest | null>(null);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  // try/finally with no catch swallowed every failure — the button span, then
  // nothing, and the row unchanged. That is exactly how the milestone-advance
  // bug hid a 422 for weeks (session 17). Surface it.
  const [actionError, setActionError] = React.useState<string | null>(null);
  async function move(p: api.PurchaseRequest, to: "SUBMITTED" | "ORDERED") {
    setBusyId(p.pr_id);
    setActionError(null);
    try {
      await api.transitionPR(p.pr_id, to);
      reload();
    } catch (err) {
      setActionError(errMsg(err));
    } finally {
      setBusyId(null);
    }
  }
  const columns: Column<api.PurchaseRequest>[] = [
    {
      key: "ref",
      label: tr("Ref"),
      render: (r) => (
        <span className="num font-medium text-foreground">
          {r.ref || tr("Not yet numbered")}
        </span>
      ),
    },
    { key: "department", label: tr("Department") },
    { key: "justification", label: tr("Justification") },
    {
      key: "status",
      label: tr("Status"),
      render: (r) => <Pill tone={partlyOrdered(r) ? "warn" : tone(r.status)}>{prStanding(r)}</Pill>,
    },
    {
      key: "orders",
      label: tr("Purchase Orders"),
      render: (r) =>
        r.orders?.length ? (
          <span className="flex flex-wrap gap-x-2">
            {r.orders.map((o) => (
              <AccessLink
                key={o.po_id}
                whenDenied="text"
                className="num font-medium text-primary-ink underline underline-offset-2"
                to={recordPath(PURCHASE_ORDERS_PATH, o.po_id)}
              >
                {o.ref || tr("Not yet numbered")}
              </AccessLink>
            ))}
          </span>
        ) : (
          "—"
        ),
    },
    {
      key: "_a",
      label: "",
      render: (r) => (
        <RowActions>
          <DocButton
            docType="PURCHASE_REQUEST"
            id={r.pr_id}
            title={r.ref || tr("Purchase Request")}
            label={tr("View")}
          />
          {(r.status === "DRAFT" || !r.status) && mayMove("SUBMITTED") && (
            <Button
              size="sm"
              variant="outline"
              loading={busyId === r.pr_id}
              onClick={() => move(r, "SUBMITTED")}
            >
              {tr("Submit")}
            </Button>
          )}
          {partlyOrdered(r) && mayMove("ORDERED") ? (
            <Button size="sm" variant="ghost" loading={busyId === r.pr_id} onClick={() => move(r, "ORDERED")}>
              {tr("Nothing More to Order")}
            </Button>
          ) : null}
          {isToOrder(r) && canOrder("create") ? (
            <Button size="sm" variant="outline" onClick={() => setOrdering(r)}>
              {tr("Make Order")}
            </Button>
          ) : null}
        </RowActions>
      ),
    },
  ];
  return (
    <section className={shell}>
      <PageHeader
        eyebrow={<HubCrumb area="Procurement" to="/procurement" />}
        title={tr("Purchase Requests")}
        description={tr("Requests to buy, before a PO is raised.")}
        action={can("create") && <Button onClick={() => setOpen(true)}>{tr("New request")}</Button>}
      />
      <HubTabs />
      <KpiRow>
        <KpiTile label={tr("Requests")} value={num(requests.total)} />
        <KpiTile label={trc("Approved", "requests")} value={num(requests.figure("approved"))} />
        <KpiTile label={trc("Submitted", "requests")} value={num(requests.figure("submitted"))} />
      </KpiRow>
      {actionError && (
        <div className="mb-4">
          <ErrorState message={actionError} />
        </div>
      )}
      <DataList
        {...requests.table}
        columns={columns}
        rowKey={(r) => r.pr_id}
        empty={{
          title: tr("No purchase requests"),
          hint: tr("Raise a request to start procurement."),
        }}
      />
      {open && <PrForm onClose={() => setOpen(false)} onSaved={reload} />}
      {ordering ? (
        <PurchaseOrderForm
          fromRequest={ordering.pr_id}
          onClose={() => setOrdering(null)}
          onSaved={() => {
            toast.success(tr("Purchase order made. Issue it in Purchase Orders when it is ready."));
            reload();
          }}
        />
      ) : null}
    </section>
  );
}

/* ═══════════════════ Purchase orders ═══════════════════ */
