/**
 * One purchase order, on its own page (APP-51): where it stands and whose turn
 * it is, then what was ordered, its terms, its payments, what arrived, and what
 * it is linked to. A page on a desktop (`/procurement/purchase-orders/:poId`), a
 * sheet over the list on a phone (components/record-360.tsx).
 *
 * No tabs: the whole order fits one page, and a reader who came for its lines
 * should not have to look for them. What can be DONE is `purchase-order-actions.tsx`.
 */
import * as React from "react";
import { useParams } from "react-router-dom";
import { entityRoute } from "@shared";
import { useTrailTitle } from "@/app/layout/nav-trail-context";
import { Record360Card, Record360Page, Record360Rail } from "@/components/record-360";
import { RecordDetails } from "@/components/record-details";
import { RefusalCallout } from "@/components/refusal-callout";
import { WorksheetHeader } from "@/components/worksheet";
import { Callout } from "@/components/ui/callout";
import { Dialog } from "@/components/ui/dialog";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { SkeletonTable } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { StepBar } from "@/components/ui/workflow";
import { Fact } from "@/features/operations/components";
import { approvalTurn } from "@/lib/approval-state";
import { dateFmt, money, num, percentFmt } from "@/lib/format";
import { tr, trc, tv } from "@/lib/i18n";
import * as api from "@/lib/procurement-api";
import { useCanOpenRoute, useCanUseModule } from "@/lib/route-access";
import { useRecordRefresh } from "@/lib/use-record-refresh";
import { useList, useResource } from "@/lib/use-resource";
import { categoryName, meansName, noRequestReason, orderStanding, orderTitle, PURCHASE_ORDERS_PATH, supplierOf } from "./order-words";
import { PurchaseOrderActions } from "./purchase-order-actions";
import { PurchaseOrderForm } from "./purchase-order-form";
import { useOrderMoves } from "./use-order-moves";

export function OrderPills({ po }: { po: api.PurchaseOrder }) {
  return (
    <>
      {orderStanding(po).map((p) => (
        <Pill key={p.label} tone={p.tone}>
          {p.label}
        </Pill>
      ))}
    </>
  );
}

/* ── Where it stands ───────────────────────────────────────────────────────── */

type Step = "PREPARE" | "APPROVE" | "RECEIVE" | "CLOSED";
/** Null for one that was cancelled: it is on no road any more. */
function stepOf(po: api.PurchaseOrder): Step | null {
  if (po.status === "CANCELLED") return null;
  if (po.status === "DRAFT") return "PREPARE";
  if (po.status === "ISSUED_LOCKED") return "APPROVE";
  return po.status === "CLOSED" ? "CLOSED" : "RECEIVE";
}

/** One sentence, for somebody who has never seen a purchase order. */
function hint(po: api.PurchaseOrder, { approval, myTurn }: ReturnType<typeof useOrderMoves>): string {
  const who = approval?.waits_for;
  switch (po.status) {
    case "DRAFT":
      return tr("A draft: it can still be changed. Issue it to send it for approval. It takes its number once it is approved.");
    case "ISSUED_LOCKED":
      return approval ? approvalTurn(approval) : tr("Waiting for approval.");
    case "UNLOCK_REQUESTED":
      if (myTurn) return tr("Somebody asks to change it. Your answer is awaited.");
      return who ? tv("Somebody asks to change it. The answer is awaited from: {{who}}.", { who }) : tr("Somebody asks to change it. The answer is awaited.");
    case "CLOSED":
      return tr("Finished: nothing more is received or requested on it.");
    case "CANCELLED":
      return tr("Cancelled: it can no longer be used.");
  }
  const all = po.receipt?.state === "ALL";
  const paid = !(Number(po.money?.left) > 0);
  if (all) return paid ? tr("Everything arrived and is paid.") : tr("Everything arrived. It closes by itself once it is paid.");
  if (paid) return tr("It is paid. Record the goods when they arrive.");
  return tr("Approved. Record the goods when they arrive. The supplier's invoice asks for its payment.");
}

function Standing({ po }: { po: api.PurchaseOrder }) {
  const step = stepOf(po);
  const moves = useOrderMoves(po);
  return (
    <div className="space-y-4">
      <div className="space-y-2 rounded-xl border bg-card p-4">
        {step ? (
          <StepBar
            current={step}
            steps={[
              { key: "PREPARE", label: tr("Prepare") },
              { key: "APPROVE", label: tr("Approve") },
              { key: "RECEIVE", label: tr("Receive and Pay") },
              { key: "CLOSED", label: tr("Closed") },
            ]}
          />
        ) : null}
        <p className="text-sm text-foreground">{hint(po, moves)}</p>
      </div>
      <RefusalCallout refusal={po.refusal} />
      {po.status === "UNLOCK_REQUESTED" && po.unlock_reason ? (
        <Callout tone="warn" title={tr("Why it should be unlocked")}>
          {po.unlock_reason}
        </Callout>
      ) : null}
      {po.status === "CLOSED" && po.closed_reason ? (
        <Callout tone="info" title={tr("Closed with what had arrived.")}>
          {po.closed_reason}
        </Callout>
      ) : null}
    </div>
  );
}

/* ── What it says ──────────────────────────────────────────────────────────── */

function Lines({ po }: { po: api.PurchaseOrder }) {
  const ccy = po.currency || "XAF";
  const items = po.items ?? [];
  if (!items.length) return <EmptyState title={tr("Nothing is ordered on it yet")} hint={tr("Edit the order to add what you are buying.")} />;
  const came = po.receipt && po.receipt.state !== "NONE" ? po.receipt.items : [];
  return (
    <Panel title={tr("What Was Ordered")}>
      <Table>
        <THead>
          <TR>
            <TH>{tr("Item")}</TH>
            <TH className="hidden text-right sm:table-cell">{tr("Quantity")}</TH>
            <TH className="hidden text-right sm:table-cell">{tr("Unit Price")}</TH>
            <TH className="text-right">{tr("Amount")}</TH>
          </TR>
        </THead>
        <TBody>
          {items.map((it, i) => {
            const got = came.find((c) => c.dictionary_item_id && c.dictionary_item_id === it.dictionary_item_id);
            return (
              <TR key={i}>
                {/* On a phone the quantity and the price go under the item, so that the amount stays in view. */}
                <TD className="sm:min-w-[12rem]">
                  {it.label}
                  <span className="micro block sm:hidden">{tv("{{qty}} at {{price}}", { qty: num(Number(it.qty)), price: money(it.unit_price, ccy) })}</span>
                  {got ? (
                    <span className="micro block">
                      {got.to_come > 0
                        ? tv("{{received}} of {{ordered}} arrived, {{left}} still to come", { received: num(got.received), ordered: num(got.ordered), left: num(got.to_come) })
                        : tr("All of it arrived")}
                    </span>
                  ) : null}
                </TD>
                <TD className="num hidden text-right sm:table-cell">{num(Number(it.qty))}</TD>
                <TD className="num hidden text-right sm:table-cell">{money(it.unit_price, ccy)}</TD>
                <TD className="num whitespace-nowrap text-right">{money(Number(it.qty) * Number(it.unit_price), ccy)}</TD>
              </TR>
            );
          })}
        </TBody>
      </Table>
      <dl className="ml-auto mt-3 w-full max-w-xs space-y-1.5 text-sm">
        {(
          [
            [tr("Total Before Tax"), po.total_ht],
            [tr("VAT"), po.total_vat],
            [tr("Total With Tax"), po.total_ttc],
          ] as const
        ).map(([label, value]) =>
          value == null ? null : (
            <div key={label} className="flex items-baseline justify-between gap-3">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="num font-medium">{money(value, ccy)}</dd>
            </div>
          ),
        )}
      </dl>
    </Panel>
  );
}

function Terms({ po }: { po: api.PurchaseOrder }) {
  const ccy = po.currency || "XAF";
  const b = po.bank_block;
  const account = b ? [b.bank, b.account_number, b.account_name, b.momo_network, b.momo_number].filter(Boolean).join(" · ") : "";
  const said: { label: string; value: React.ReactNode; wide?: boolean }[] = [
    { label: tr("Company"), value: po.issues_for?.name },
    { label: tr("Category"), value: po.expense_category ? categoryName(po.expense_category) : null },
    { label: tr("Delivery Date"), value: po.delivery_on ? dateFmt(po.delivery_on) : null },
    { label: tr("Delivery Location"), value: po.delivery_location },
    { label: tr("Payment Means"), value: po.payment_means ? meansName(po.payment_means) : null },
    { label: tr("Payment Days"), value: po.pay_days != null ? num(po.pay_days) : null },
    { label: tr("Due"), value: po.due_on ? dateFmt(po.due_on) : null },
    { label: tr("WHT % (Air)"), value: Number(po.air_rate) > 0 ? percentFmt(Number(po.air_rate), { decimals: 2 }) : null },
    { label: tr("Advance Paid"), value: Number(po.adv_paid) > 0 ? money(po.adv_paid, ccy) : null },
    { label: tr("Supplier's Account"), value: account, wide: true },
    { label: tr("No Purchase Request"), value: po.no_request_reason ? noRequestReason(po.no_request_reason, po.no_request_note) : null, wide: true },
    { label: tr("Terms"), value: po.terms, wide: true },
    { label: tr("Remarks"), value: po.remarks, wide: true },
  ].filter((f) => f.value);
  if (!said.length) return null;
  return (
    <Panel title={tr("Order Terms")}>
      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        {said.map((f) => (
          <Fact key={f.label} {...f} />
        ))}
      </dl>
    </Panel>
  );
}

function Payments({ po }: { po: api.PurchaseOrder }) {
  if (!po.payments?.length) return null;
  return (
    <Panel title={tr("Paid on This Order")} about={tr("Paid before the supplier's invoice, as an advance. What an invoice paid is on the invoice.")}>
      <Table>
        <THead>
          <TR>
            <TH>{tr("Date")}</TH>
            <TH>{tr("Note")}</TH>
            <TH className="text-right">{tr("Amount")}</TH>
          </TR>
        </THead>
        <TBody>
          {po.payments.map((p) => (
            <TR key={p.payment_id}>
              <TD className="whitespace-nowrap">{dateFmt(p.paid_on)}</TD>
              <TD className="text-muted-foreground">{p.note}</TD>
              <TD className="num text-right">{money(p.amount, po.currency || "XAF")}</TD>
            </TR>
          ))}
        </TBody>
      </Table>
    </Panel>
  );
}

function Related({ po }: { po: api.PurchaseOrder }) {
  const seesReceipts = useCanUseModule("MOD-61");
  const canOpen = useCanOpenRoute();
  /** Where a card goes, for a reader who may open it. For anybody else it still says the name. */
  const at = (ref: string) => {
    const url = entityRoute.urlFor(ref);
    return url && canOpen(url) ? url : undefined;
  };
  const { rows: receipts } = useList<api.Grn>(seesReceipts && po.receipt && po.receipt.state !== "NONE" ? `/goods-received?limit=200&po_id=${encodeURIComponent(po.po_id)}` : null);
  return (
    <Record360Rail>
      {po.supplier ? <Record360Card label={tr("Supplier")} value={po.supplier.name} to={at(`supplier:${po.supplier.supplier_id}`)} /> : null}
      {po.dossier_id ? <Record360Card label={tr("Operations File")} value={po.dossier_ref || trc("Open the File", "operations")} to={at(`dossier:${po.dossier_id}`)} /> : null}
      {po.pr_id ? (
        <Record360Card label={tr("Purchase Request")} value={po.request_ref || tr("Open the Request")} to={at(`purchase_request:${po.pr_id}`)} />
      ) : null}
      {(receipts ?? []).map((g) => (
        <Record360Card
          key={g.grn_id}
          label={tr("Goods Received")}
          value={g.ref || tr("Receipt")}
          hint={g.received_on ? dateFmt(g.received_on) : undefined}
          to={at(`goods_received_note:${g.grn_id}`)}
        />
      ))}
    </Record360Rail>
  );
}

/* ── The page ──────────────────────────────────────────────────────────────── */

export function PurchaseOrder360({
  id,
  variant = "page",
  onChanged,
  onRead,
}: {
  id: string;
  /** The sheet puts the number in its title bar, so it draws only the actions. */
  variant?: "page" | "modal";
  /** The list behind reads itself again when the order changes. */
  onChanged?: () => void;
  onRead?: (po: api.PurchaseOrder) => void;
}) {
  const { data: po, loading, error, reload } = useResource(() => api.getPurchaseOrder(id), [id]);
  const [editing, setEditing] = React.useState(false);
  const refresh = useRecordRefresh([reload], onChanged);
  useTrailTitle(variant === "page" && po ? orderTitle(po) : null);
  React.useEffect(() => {
    if (po) onRead?.(po);
  }, [po, onRead]);

  if (loading) return <SkeletonTable rows={5} cols={4} />;
  if (error) return <ErrorState message={error} />;
  if (!po) return <EmptyState title={tr("Not found")} hint={tr("This purchase order could not be loaded.")} />;

  const ccy = po.currency || "XAF";
  const m = po.money;
  return (
    <div className="space-y-5">
      <WorksheetHeader
        variant={variant}
        title={orderTitle(po)}
        titleClassName={po.ref ? "num" : undefined}
        pills={<OrderPills po={po} />}
        meta={[
          supplierOf(po) || tr("No supplier yet"),
          money(po.total_ttc, ccy),
          po.dossier_ref && tv("File {{ref}}", { ref: po.dossier_ref }),
          po.due_on && tv("Due {{date}}", { date: dateFmt(po.due_on) }),
        ]}
        actions={<PurchaseOrderActions po={po} onEdit={() => setEditing(true)} onChanged={refresh} />}
      />

      <Standing po={po} />

      {m && !["DRAFT", "CANCELLED"].includes(po.status) ? (
        <KpiRow stack>
          <KpiTile label={tr("Order Total")} value={money(po.net_payable ?? po.total_ttc, ccy)} />
          <KpiTile label={tr("Requested")} value={money(m.requested, ccy)} />
          <KpiTile label={tr("Paid")} value={money(m.paid, ccy)} tone={m.paid > 0 ? "ok" : undefined} />
          <KpiTile label={tr("Left to Pay")} value={money(m.left, ccy)} tone={m.left > 0 ? "warn" : "ok"} />
        </KpiRow>
      ) : null}

      <Lines po={po} />
      <Terms po={po} />
      <Payments po={po} />
      <Related po={po} />
      <RecordDetails kind="purchase_order" id={po.po_id} readWith={po} />

      {editing ? (
        <PurchaseOrderForm initial={{ ...po, supplier_name: supplierOf(po) }} onClose={() => setEditing(false)} onSaved={refresh} />
      ) : null}
    </div>
  );
}

/** The phone shell, opened over the list from `?focus=<id>`. */
export function PurchaseOrder360Modal({
  id,
  row,
  onClose,
  onChanged,
}: {
  id: string;
  /** The list's row when it holds it, so the sheet has its name at once. */
  row?: api.PurchaseOrder | null;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const [read, setRead] = React.useState<api.PurchaseOrder>();
  const po = read ?? row;
  return (
    <Dialog open onClose={onClose} size="xl" title={po ? orderTitle(po) : tr("Purchase Order")} description={(po && supplierOf(po)) || undefined}>
      <PurchaseOrder360 id={id} variant="modal" onChanged={onChanged} onRead={setRead} />
    </Dialog>
  );
}

/** `/procurement/purchase-orders/:poId`: the desktop shell. */
export function PurchaseOrder360Page() {
  const { poId = "" } = useParams();
  return (
    <Record360Page basePath={PURCHASE_ORDERS_PATH} backLabel={tr("Purchase Orders")} id={poId}>
      <PurchaseOrder360 id={poId} />
    </Record360Page>
  );
}
