/**
 * Billing › Proformas & Deposits › Deposit Invoices: every deposit asked for and
 * received (BIL-01). A row opens the paper, which is the deposit's own page: the
 * money is recorded there, given back or cancelled. One recorded before there
 * were deposit invoices is in the list too, under its own number, and opens its
 * receipt.
 *
 * An old link names a deposit with `?focus=<id>`, or the money recorded on it: the
 * server puts it first, whatever its age.
 */
import * as React from "react";
import { useNavigate } from "react-router-dom";
import { depositInvoice } from "@shared";
import type { Column } from "@/components/data-list";
import { ListPage } from "@/components/list-page";
import { StateTiles } from "@/components/state-tiles";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { Button } from "@/components/ui/button";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { Pill, type Tone } from "@/components/ui/pill";
import { SearchField } from "@/components/ui/search-field";
import { DEPOSITS_PATH, depositHref, depositInvoiceHref, type DepositInvoiceStatus, type DepositRow, type DepositTotals } from "@/lib/deposit-invoice-api";
import { dateFmt, money } from "@/lib/format";
import { tr, trc, tv } from "@/lib/i18n";
import { useCan } from "@/lib/route-access";
import { statusWords } from "@/lib/status-words";
import { tenant } from "@/lib/api-client";
import { useListFilters } from "@/lib/use-list-filters";
import { useRecordRefresh } from "@/lib/use-record-refresh";
import { useRegister } from "@/lib/use-register";
import { useResource } from "@/lib/use-resource";
import { DepositInvoiceDialog } from "./deposit-invoice-dialog";
import { DepositViews } from "./deposit-view-switch";
import { useDepositRights } from "./deposit-views";
import { RecordDeposit } from "./record-deposit";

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
  const navigate = useNavigate();
  const find = useListFilters(["status"]);
  const [asking, setAsking] = React.useState(false);
  const [recording, setRecording] = React.useState(false);

  const list = useRegister<DepositRow>(DEPOSITS_PATH, find.asked, {
    opensBy: "-issued_on",
    also: [{ by: "issued_on", label: tr("Date") }],
    pageInAddress: true,
    pageSize: 25,
  });
  const totals = useResource(() => tenant<DepositTotals>(`${DEPOSITS_PATH}/totals`), []);
  const t = totals.data;
  const refresh = useRecordRefresh([list.reload, totals.reload]);

  // A link may name the deposit recorded on one: the row is its deposit invoice's.
  const focus = list.focusId;
  const focused = focus ? (list.rows || []).find((r) => r.id === focus || r.advance_ids.includes(focus)) : undefined;

  const columns: Column<DepositRow>[] = [
    { key: "doc_number", label: tr("Number"), render: (r) => <Numbered r={r} /> },
    { key: "client", label: tr("Client"), render: (r) => <span className="font-medium text-foreground">{r.client_name || ""}</span> },
    { key: "file", label: tr("File"), render: (r) => <span className="num text-muted-foreground">{r.dossier_ref || ""}</span> },
    { key: "amount", label: tr("Amount"), className: "num text-right whitespace-nowrap", render: (r) => <Amount r={r} /> },
    { key: "applied", label: trc("Deducted", "advance"), className: "num text-right whitespace-nowrap", render: (r) => (r.received > 0 ? money(r.applied) : "") },
    { key: "held", label: tr("Left to Deduct"), className: "num text-right whitespace-nowrap", render: (r) => <Left r={r} /> },
    { key: "status", label: tr("Status"), render: (r) => <Pill tone={TONE[r.status]}>{statusWords(r.status)}</Pill> },
  ];
  const ask = rights.ask ? <Button onClick={() => setAsking(true)}>{tr("Ask for a Deposit")}</Button> : undefined;

  return (
    <ListPage<DepositRow>
      eyebrow={<HubCrumb area="Billing" to="/billing" />}
      title={tr("Proformas & Deposits")}
      description={tr("What clients are asked to pay before their invoice, and what they paid. The next invoice on the file deducts it.")}
      action={
        <div className="flex flex-wrap items-center gap-2">
          {can("create") && (
            <Button variant="outline" onClick={() => setRecording(true)}>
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
        <>
          <StateTiles
            value={find.asked.status}
            onPick={(status) => find.set("status", status)}
            tiles={[
              { value: "", label: tr("All Deposits"), count: list.figure("all") },
              ...depositInvoice.STATUSES.map((s) => ({ value: s, label: statusWords(s), count: list.figure(s.toLowerCase()) })),
            ]}
          />
          {/* A row of their own: beside five counts, the last amount fell alone below them. */}
          <KpiRow>
            <KpiTile label={tr("Waiting for Payment")} value={money(t?.unpaid_amount ?? 0)} />
            <KpiTile
              label={tr("Left to Deduct")}
              value={money(t?.held_amount ?? 0)}
              hint={t?.kept_amount ? tv("{{amount}} kept for a refund", { amount: money(t.kept_amount) }) : undefined}
            />
          </KpiRow>
        </>
      }
      toolbar={<SearchField {...find.search} label={tr("Search deposits")} placeholder={tr("Search by number, client or file…")} className="sm:max-w-sm" />}
      {...list.table}
      columns={columns}
      rowKey={(r) => (focused && r === focused && focus ? focus : r.id)}
      onRowClick={(r) => navigate(depositHref(r))}
      empty={{ title: tr("No deposits yet"), hint: tr("Ask a client for a deposit, or record what one already paid."), action: ask }}
      filtered={find.narrowed}
      emptyFiltered={{
        title: tr("No Matching Deposits"),
        action: (
          <Button variant="outline" onClick={find.clear}>
            {tr("Clear Filters")}
          </Button>
        ),
      }}
    >
      <DepositInvoiceDialog open={asking} onClose={() => setAsking(false)} />
      <RecordDeposit
        open={recording}
        onClose={() => setRecording(false)}
        onPaid={(id) => {
          refresh();
          if (id) navigate(depositInvoiceHref(id));
        }}
      />
    </ListPage>
  );
}
