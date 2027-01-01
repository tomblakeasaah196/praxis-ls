/**
 * One supplier invoice, on its own page (APP-51): where it stands and whose turn
 * it is, then what was billed, what it says, its payments, and what it is linked
 * to. A page on a desktop (`/payments/payables/:billId`), a sheet over the list
 * on a phone (components/record-360.tsx).
 *
 * What can be DONE is `supplier-invoice-actions.tsx`.
 */
import * as React from "react";
import { useParams } from "react-router-dom";
import { entityRoute } from "@shared";
import { useTrailTitle } from "@/app/layout/nav-trail-context";
import { Record360Card, Record360Page, Record360Rail } from "@/components/record-360";
import { RecordDetails } from "@/components/record-details";
import { RefusalCallout } from "@/components/refusal-callout";
import { Callout } from "@/components/ui/callout";
import { Dialog } from "@/components/ui/dialog";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { SkeletonTable } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { StepBar } from "@/components/ui/workflow";
import { WorksheetHeader } from "@/components/worksheet";
import { Fact } from "@/features/operations/components";
import { approvalTurn } from "@/lib/approval-state";
import { ASKED_BILLS_PATH, type AskedBill } from "@/lib/costing-api";
import { dateFmt, money, num, todayISO } from "@/lib/format";
import { localName, tr, trc, tv } from "@/lib/i18n";
import * as api from "@/lib/procurement-api";
import { useCanOpenRoute } from "@/lib/route-access";
import { statusWords } from "@/lib/status-words";
import { useList, useResource } from "@/lib/use-resource";
import { noOrderReason } from "./bill-order-reason";
import { billStatus, billTitle, PAYABLES_PATH } from "./bill-words";
import { tone } from "./shared";
import { SupplierInvoiceActions } from "./supplier-invoice-actions";
import { EditSupplierInvoice } from "./supplier-invoice-form";
import { useBillMoves } from "./use-bill-moves";

function BillPill({ status, waiting }: { status: string; waiting?: boolean }) {
  const s = billStatus(status, waiting);
  return <Pill tone={tone(s)}>{statusWords(s)}</Pill>;
}

/* ── Where it stands ───────────────────────────────────────────────────────── */

type Step = "ENTER" | "APPROVE" | "PAY" | "PAID";
/** Null for one that was reversed: it is on no road any more. */
function stepOf(bill: api.SupplierInvoiceRecord): Step | null {
  if (bill.status === "REVERSED") return null;
  if (bill.standing) return bill.standing.waiting ? "APPROVE" : "ENTER";
  return bill.status === "PAID" ? "PAID" : "PAY";
}

/** One sentence, for somebody who has never entered a supplier's invoice. */
function hint(bill: api.SupplierInvoiceRecord, moves: ReturnType<typeof useBillMoves>, asked?: AskedBill): string {
  const { approval, direct, mayPost } = moves;
  if (bill.standing?.waiting) {
    if (direct) return tr("It waits for your approval. Approving it puts it in the books.");
    if (approval && !approval.on_record) return approvalTurn(approval);
    const who = approval?.waits_for;
    return who ? tv("Waiting for approval: {{who}}.", { who }) : tr("Waiting for approval.");
  }
  if (bill.standing)
    return mayPost ? tr("A draft: it can still be corrected. Post it to put it in the books.") : tr("A draft: it can still be corrected. Send it for approval when it is complete.");
  if (bill.status === "PAID") return tr("In the books, and paid.");
  if (bill.status === "REVERSED") return tr("Reversed: its entry was written again the other way round, and nothing is owed on it.");
  if (asked && !(asked.left > 0)) return tr("In the books. Its payment is requested, and Finance pays it.");
  return tr("In the books. Its payment is still to be requested.");
}

function Standing({ bill, asked }: { bill: api.SupplierInvoiceRecord; asked?: AskedBill }) {
  const step = stepOf(bill);
  const moves = useBillMoves(bill, asked);
  return (
    <div className="space-y-4">
      <div className="space-y-2 rounded-xl border bg-card p-4">
        {step ? (
          <StepBar
            current={step}
            steps={[
              { key: "ENTER", label: tr("Enter") },
              { key: "APPROVE", label: tr("Approve") },
              { key: "PAY", label: trc("Pay", "invoice") },
              { key: "PAID", label: trc("Paid", "invoice") },
            ]}
          />
        ) : null}
        <p className="text-sm text-foreground">{hint(bill, moves, asked)}</p>
      </div>
      <RefusalCallout refusal={bill.refusal} />
      {bill.status === "REVERSED" && bill.reversal_reason ? (
        <Callout tone="info" title={tr("Why it was reversed")}>
          {bill.reversal_reason}
        </Callout>
      ) : null}
    </div>
  );
}

/* ── What it says ──────────────────────────────────────────────────────────── */

function Lines({ bill }: { bill: api.SupplierInvoiceRecord }) {
  const ccy = bill.currency;
  const withheld = Number(bill.wht_total) || 0;
  const vat = Number(bill.vat_total) || 0;
  const total = Number(bill.standing ? bill.draft_ttc : bill.amount_ttc) || 0;
  const sums = [
    { label: tr("Before VAT"), value: total - vat },
    { label: tr("VAT"), value: vat },
    ...(withheld ? [{ label: tr("Tax Withheld"), value: -withheld }] : []),
    { label: tr("To Pay the Supplier"), value: total - withheld },
  ];
  return (
    <Panel title={tr("What Was Billed")}>
      <Table>
        <THead>
          <TR>
            <TH>{tr("Item")}</TH>
            <TH className="hidden sm:table-cell">{tr("Account")}</TH>
            <TH className="text-right">{tr("Before VAT")}</TH>
            <TH className="hidden text-right sm:table-cell">{tr("VAT")}</TH>
          </TR>
        </THead>
        <TBody>
          {bill.lines.map((l, i) => (
            <TR key={i}>
              {/* On a phone the account goes under the item and the VAT is read below, so that the amount stays in view. */}
              <TD className="sm:min-w-[12rem]">
                {l.label}
                {l.expense_account ? <span className="micro block sm:hidden">{[l.expense_account, localName(l.account_label_en, l.account_label_fr)].filter(Boolean).join(" · ")}</span> : null}
                {Number(l.qty) !== 1 ? <span className="micro block">{tv("{{qty}} at {{price}}", { qty: num(Number(l.qty)), price: money(l.unit_price, ccy) })}</span> : null}
              </TD>
              <TD className="hidden text-muted-foreground sm:table-cell">
                {l.expense_account ? (
                  <>
                    <span className="num">{l.expense_account}</span>
                    <span className="micro block">{localName(l.account_label_en, l.account_label_fr)}</span>
                  </>
                ) : null}
              </TD>
              <TD className="num whitespace-nowrap text-right">{money(Number(l.qty) * Number(l.unit_price), ccy)}</TD>
              <TD className="num hidden text-right sm:table-cell">{money(l.vat_amount, ccy)}</TD>
            </TR>
          ))}
        </TBody>
      </Table>
      <dl className="ml-auto mt-3 w-full max-w-xs space-y-1.5 text-sm">
        {sums.map((s) => (
          <div key={s.label} className="flex items-baseline justify-between gap-3">
            <dt className="text-muted-foreground">{s.label}</dt>
            <dd className="num font-medium">{money(s.value, ccy)}</dd>
          </div>
        ))}
      </dl>
    </Panel>
  );
}

function Details({ bill }: { bill: api.SupplierInvoiceRecord }) {
  return (
    <Panel title={tr("Invoice Details")}>
      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <Fact label={tr("Company")} value={bill.company_name} />
        <Fact label={tr("Supplier's Number")} value={bill.supplier_ref} />
        <Fact label={tr("Invoice Date")} value={bill.invoice_date ? dateFmt(bill.invoice_date) : null} />
        <Fact label={tr("Due")} value={bill.due_on ? dateFmt(bill.due_on) : null} />
        <Fact label={tr("Entry Date")} value={bill.entry_on ? dateFmt(bill.entry_on) : null} />
        <Fact wide label={tr("No Purchase Order")} value={bill.no_po_reason ? noOrderReason(bill.no_po_reason, bill.no_po_note) : null} />
      </dl>
    </Panel>
  );
}

function Payments({ bill }: { bill: api.SupplierInvoiceRecord }) {
  if (!bill.payments.length) return null;
  return (
    <Panel title={tr("Payments")}>
      <Table>
        <THead>
          <TR>
            <TH>{tr("Date")}</TH>
            <TH>{tr("Note")}</TH>
            <TH className="text-right">{tr("Amount")}</TH>
          </TR>
        </THead>
        <TBody>
          {bill.payments.map((p) => (
            <TR key={p.payment_id}>
              <TD className="whitespace-nowrap">{dateFmt(p.paid_on)}</TD>
              <TD className="text-muted-foreground">{p.note}</TD>
              <TD className="num text-right">{money(p.amount, bill.currency)}</TD>
            </TR>
          ))}
        </TBody>
      </Table>
    </Panel>
  );
}

function Related({ bill, asked }: { bill: api.SupplierInvoiceRecord; asked?: AskedBill }) {
  const canOpen = useCanOpenRoute();
  /** Where a card goes, for a reader who may open it. For anybody else it still says the name. */
  const at = (ref: string) => {
    const url = entityRoute.urlFor(ref);
    return url && canOpen(url) ? url : undefined;
  };
  return (
    <Record360Rail>
      {bill.supplier_id ? <Record360Card label={tr("Supplier")} value={bill.supplier_name || tr("Open the Supplier")} to={at(`supplier:${bill.supplier_id}`)} /> : null}
      {bill.po_id ? <Record360Card label={tr("Purchase Order")} value={bill.order_ref || tr("Open the Order")} to={at(`purchase_order:${bill.po_id}`)} /> : null}
      {bill.dossier_id ? <Record360Card label={tr("Operations File")} value={bill.dossier_ref || trc("Open the File", "operations")} to={at(`dossier:${bill.dossier_id}`)} /> : null}
      {asked ? (
        <Record360Card label={tr("Payment Request")} value={asked.doc_number || tr("Open the Request")} hint={statusWords(asked.status, "CASH_REQUEST")} to={at(`cash_request:${asked.cash_request_id}`)} />
      ) : null}
      {bill.entry_id && at(`journal_entry:${bill.entry_id}`) ? <Record360Card label={tr("Ledger Entry")} value={tr("Open the Entry")} to={at(`journal_entry:${bill.entry_id}`)} /> : null}
    </Record360Rail>
  );
}

/* ── The page ──────────────────────────────────────────────────────────────── */

export function SupplierInvoice360({
  id,
  variant = "page",
  onChanged,
  onRead,
}: {
  id: string;
  variant?: "page" | "modal";
  /** The list behind a sheet reads again too. */
  onChanged?: () => void;
  onRead?: (bill: api.SupplierInvoiceRecord) => void;
}) {
  const { data: bill, loading, error, reload } = useResource(() => api.getSupplierInvoice(id), [id]);
  const { rows: requests, reload: reloadRequests } = useList<AskedBill>(ASKED_BILLS_PATH);
  const [editing, setEditing] = React.useState(false);
  const refresh = React.useCallback(() => {
    reload();
    reloadRequests();
    onChanged?.();
  }, [reload, reloadRequests, onChanged]);
  useTrailTitle(variant === "page" && bill ? billTitle(bill) : null);
  React.useEffect(() => {
    if (bill) onRead?.(bill);
  }, [bill, onRead]);

  if (loading) return <SkeletonTable rows={5} cols={4} />;
  if (error) return <ErrorState message={error} />;
  if (!bill) return <EmptyState title={tr("Not found")} hint={tr("This supplier invoice could not be loaded.")} />;

  const asked = requests?.find((r) => r.source_id === id);
  const ccy = bill.currency;
  const total = Number(bill.standing ? bill.draft_ttc : bill.amount_ttc) || 0;
  const late = bill.status === "POSTED_LOCKED" && !!bill.due_on && bill.due_on < todayISO();
  return (
    <div className="space-y-5">
      <WorksheetHeader
        variant={variant}
        title={billTitle(bill)}
        titleClassName={bill.ref ? "num" : undefined}
        pills={
          <>
            <BillPill status={bill.status} waiting={bill.standing?.waiting} />
            {late ? <Pill tone="bad">{trc("Overdue", "invoice")}</Pill> : null}
          </>
        }
        meta={[
          bill.supplier_name,
          money(total, ccy),
          bill.ref && bill.supplier_ref,
          bill.dossier_ref && tv("File {{ref}}", { ref: bill.dossier_ref }),
          bill.due_on && tv("Due {{date}}", { date: dateFmt(bill.due_on) }),
        ]}
        actions={<SupplierInvoiceActions bill={bill} asked={asked} onEdit={() => setEditing(true)} onChanged={refresh} />}
      />

      <Standing bill={bill} asked={asked} />

      {["POSTED_LOCKED", "PAID"].includes(bill.status) ? (
        <KpiRow stack>
          <KpiTile label={tr("Total TTC")} value={money(total, ccy)} />
          <KpiTile label={tr("Tax Withheld")} value={money(bill.wht_total, ccy)} />
          <KpiTile label={tr("Paid")} value={money(bill.amount_paid ?? 0, ccy)} tone={Number(bill.amount_paid) > 0 ? "ok" : undefined} />
          <KpiTile label={tr("Still to Pay")} value={money(bill.owed ?? 0, ccy)} tone={Number(bill.owed) > 0 ? "warn" : "ok"} />
        </KpiRow>
      ) : null}

      <Lines bill={bill} />
      <Details bill={bill} />
      <Payments bill={bill} />
      <Related bill={bill} asked={asked} />
      <RecordDetails kind="supplier_invoice" id={id} readWith={bill} />

      {editing ? <EditSupplierInvoice id={id} sentBack={bill.standing?.refused_because} onClose={() => setEditing(false)} onSaved={refresh} /> : null}
    </div>
  );
}

/** The phone shell, opened over the list from `?focus=<id>`. */
export function SupplierInvoice360Modal({
  id,
  row,
  onClose,
  onChanged,
}: {
  id: string;
  /** The list's row when it holds it, so the sheet has its name at once. */
  row?: api.SupplierInvoice | null;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const [read, setRead] = React.useState<api.SupplierInvoiceRecord>();
  const bill = read ?? row;
  return (
    <Dialog open onClose={onClose} size="xl" title={bill ? billTitle(bill) : tr("Supplier Invoice")} description={bill?.supplier_name || undefined}>
      <SupplierInvoice360 id={id} variant="modal" onChanged={onChanged} onRead={setRead} />
    </Dialog>
  );
}

/** `/payments/payables/:billId`: the desktop shell. */
export function SupplierInvoice360Page() {
  const { billId = "" } = useParams();
  return (
    <Record360Page basePath={PAYABLES_PATH} backLabel={tr("Payables")} id={billId}>
      <SupplierInvoice360 id={billId} />
    </Record360Page>
  );
}
