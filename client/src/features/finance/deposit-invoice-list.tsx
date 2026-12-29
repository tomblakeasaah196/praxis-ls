/**
 * Billing › Proformas & Deposits › Deposit Invoices: every deposit asked for and
 * received (BIL-01). One recorded before there were deposit invoices is in it
 * too, under its own number, and opens its receipt.
 *
 * `?focus=<id>` is a deposit invoice, or the deposit recorded on it: the server
 * puts it first, whatever its age, so the link always finds it.
 */
import * as React from "react";
import { useSearchParams } from "react-router-dom";
import { depositInvoice } from "@shared";
import { DocButton } from "@/components/doc-button";
import type { Column } from "@/components/data-list";
import { ListPage } from "@/components/list-page";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { Select } from "@/components/ui/modal";
import { Pill, type Tone } from "@/components/ui/pill";
import { DEPOSITS_PATH, depositPaper, isOpen, type DepositInvoiceStatus, type DepositRow, type DepositTotals } from "@/lib/deposit-invoice-api";
import { dateFmt, money } from "@/lib/format";
import { tn, tr, trc, tv } from "@/lib/i18n";
import { useCan } from "@/lib/route-access";
import { statusWords } from "@/lib/status-words";
import { tenant } from "@/lib/api-client";
import { useDebounced } from "@/lib/use-debounced";
import { useFocusRow } from "@/lib/use-focus-row";
import { useListPaged, useRefresh, useResource } from "@/lib/use-resource";
import { DepositInvoiceDialog } from "./deposit-invoice-dialog";
import { DepositViews } from "./deposit-view-switch";
import { useDepositRights } from "./deposit-views";
import { RecordDeposit } from "./record-deposit";
import { RefundDeposit } from "./refund-deposit";

const TONE: Record<DepositInvoiceStatus, Tone> = { UNPAID: "warn", PART_PAID: "orange", PAID: "ok", CANCELLED: "mute" };

/** The number, with the day it was asked or, for an older one, received. */
function Numbered({ r }: { r: DepositRow }) {
  return (
    <span className="block">
      <span className="num font-medium text-foreground">{r.doc_number || tr("Deposit")}</span>
      <span className="micro block">{dateFmt(r.issued_on)}</span>
    </span>
  );
}

function Amount({ r }: { r: DepositRow }) {
  return (
    <>
      {money(r.amount)}
      {r.status === "PART_PAID" && <span className="micro block">{tv("{{amount}} received", { amount: money(r.received) })}</span>}
      {r.refunded > 0 && <span className="micro block">{tv("{{amount}} given back", { amount: money(r.refunded) })}</span>}
      {r.vat_amount > 0 && <span className="micro block">{tv("VAT {{amount}}", { amount: money(r.vat_amount) })}</span>}
    </>
  );
}

/** What the next invoice can take, and what a refund asked for keeps (INV-56). */
function Left({ r }: { r: DepositRow }) {
  if (!(r.received > 0)) return null;
  return (
    <>
      <span className="font-medium">{money(r.left_to_deduct)}</span>
      {r.kept_for_refund > 0 && <span className="micro block">{tv("{{amount}} kept for a refund", { amount: money(r.kept_for_refund) })}</span>}
    </>
  );
}

export function DepositInvoiceList() {
  const rights = useDepositRights();
  /** The money is Finance's alone. */
  const can = useCan("MOD-50");
  const [params] = useSearchParams();
  const focus = params.get("focus") || undefined;
  const [q, setQ] = React.useState("");
  const search = useDebounced(q.trim(), 300);
  const [status, setStatus] = React.useState("");
  const [page, setPage] = React.useState(0);
  React.useEffect(() => setPage(0), [search, status]);
  const [asking, setAsking] = React.useState(false);
  /** The deposit invoice money is recorded on; empty, one the window finds or makes. */
  const [recording, setRecording] = React.useState<string | null>(null);
  /** The deposit whose unused part the client gets back. */
  const [refunding, setRefunding] = React.useState<DepositRow | null>(null);
  const refresh = useRefresh();

  const list = useListPaged<DepositRow>(DEPOSITS_PATH, { page, q: search, status, focus });
  const totals = useResource(() => tenant<DepositTotals>(`${DEPOSITS_PATH}/totals`), []);
  const t = totals.data;

  // A link may name the deposit recorded on one: the row is its deposit invoice's.
  const focused = focus ? (list.rows || []).find((r) => r.id === focus || r.advance_ids.includes(focus)) : undefined;
  useFocusRow(list.rows);

  const columns: Column<DepositRow>[] = [
    { key: "doc_number", label: tr("Number"), render: (r) => <Numbered r={r} /> },
    { key: "client", label: tr("Client"), render: (r) => <span className="font-medium text-foreground">{r.client_name || ""}</span> },
    { key: "file", label: tr("File"), render: (r) => <span className="num text-muted-foreground">{r.dossier_ref || ""}</span> },
    { key: "amount", label: tr("Amount"), className: "num text-right whitespace-nowrap", render: (r) => <Amount r={r} /> },
    { key: "applied", label: trc("Deducted", "advance"), className: "num text-right whitespace-nowrap", render: (r) => (r.received > 0 ? money(r.applied) : "") },
    { key: "held", label: tr("Left to Deduct"), className: "num text-right whitespace-nowrap", render: (r) => <Left r={r} /> },
    { key: "status", label: tr("Status"), render: (r) => <Pill tone={TONE[r.status]}>{statusWords(r.status)}</Pill> },
    {
      key: "_a",
      label: "",
      render: (r) => (
        <div className="flex flex-wrap justify-end gap-2">
          {r.kind === "DEPOSIT_INVOICE" && isOpen(r) && can("create") && (
            <Button size="sm" variant="outline" onClick={() => setRecording(r.id)}>
              {tr("Record Money")}
            </Button>
          )}
          {r.refundable.length > 0 && can("edit") && (
            <Button size="sm" variant="outline" onClick={() => setRefunding(r)}>
              {tr("Refund")}
            </Button>
          )}
          <DocButton
            {...depositPaper(r)}
            title={[r.kind === "DEPOSIT_INVOICE" ? tr("Deposit Invoice") : tr("Advance Receipt"), r.client_name].filter(Boolean).join(" · ")}
            label={tr("View")}
          />
        </div>
      ),
    },
  ];

  const filtered = Boolean(search || status);
  const ask = rights.ask ? <Button onClick={() => setAsking(true)}>{tr("Ask for a Deposit")}</Button> : undefined;

  return (
    <ListPage<DepositRow>
      eyebrow={<HubCrumb area="Billing" to="/billing" />}
      title={tr("Proformas & Deposits")}
      description={tr("What clients are asked to pay before their invoice, and what they paid. The next invoice on the file deducts it.")}
      action={
        <div className="flex flex-wrap items-center gap-2">
          {can("create") && (
            <Button variant="outline" onClick={() => setRecording("")}>
              {tr("Record a Deposit Received")}
            </Button>
          )}
          {ask}
        </div>
      }
      tabs={
        <>
          <HubTabs />
          <DepositViews />
        </>
      }
      kpis={
        <KpiRow>
          <KpiTile
            label={tr("Waiting for Payment")}
            value={money(t?.unpaid_amount ?? 0)}
            hint={t?.unpaid_count ? tn(t.unpaid_count, "{{n}} deposit invoice", "{{n}} deposit invoices") : undefined}
          />
          <KpiTile
            label={tr("Left to Deduct")}
            value={money(t?.held_amount ?? 0)}
            hint={t?.kept_amount ? tv("{{amount}} kept for a refund", { amount: money(t.kept_amount) }) : undefined}
          />
        </KpiRow>
      }
      toolbar={
        <div className="flex w-full flex-wrap items-center gap-2">
          <Input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label={tr("Search deposits")}
            placeholder={tr("Search by number, client or file…")}
            className="w-full sm:max-w-xs"
          />
          <Select aria-label={tr("Status")} value={status} onChange={(e) => setStatus(e.target.value)} className="w-full sm:w-44">
            <option value="">{tr("Every Status")}</option>
            {depositInvoice.STATUSES.map((s) => (
              <option key={s} value={s}>
                {statusWords(s)}
              </option>
            ))}
          </Select>
        </div>
      }
      columns={columns}
      rows={list.rows}
      error={list.error}
      loading={list.loading}
      rowKey={(r) => (focused && r === focused && focus ? focus : r.id)}
      highlightRowKey={focus}
      empty={{ title: tr("No deposits yet"), hint: tr("Ask a client for a deposit, or record what one already paid."), action: ask }}
      filtered={filtered}
      emptyFiltered={{
        title: tr("No Matching Deposits"),
        action: (
          <Button
            variant="outline"
            onClick={() => {
              setQ("");
              setStatus("");
            }}
          >
            {tr("Clear filters")}
          </Button>
        ),
      }}
      pagination={{ page: list.page, pageSize: list.pageSize, total: list.total, onPageChange: setPage }}
    >
      <DepositInvoiceDialog open={asking} onClose={() => setAsking(false)} />
      <RecordDeposit open={recording !== null} depositInvoiceId={recording} onClose={() => setRecording(null)} onPaid={refresh} />
      <RefundDeposit row={refunding} onClose={() => setRefunding(null)} onAsked={refresh} />
    </ListPage>
  );
}
