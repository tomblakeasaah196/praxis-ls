/**
 * Billing › Invoices › By File (BIL-01): one row for each operations file with
 * what its client accepted, what was billed, what was received and what is left.
 *
 * It answers "where does this file stand?" in one place, where the invoices, the
 * deposits and the receipts each had a part of it. Totals only: an invoice is
 * never compared line by line with its quotation (decision D9).
 */
import * as React from "react";
import type { Column } from "@/components/data-list";
import { ListPage } from "@/components/list-page";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { AccessLink } from "@/components/ui/access-link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { Select } from "@/components/ui/modal";
import { tenant } from "@/lib/api-client";
import { BY_FILE_PATH, type FileBilling, type FileBillingTotals, type FilesShown } from "@/lib/billing-by-file-api";
import { money } from "@/lib/format";
import { tr } from "@/lib/i18n";
import { useDebounced } from "@/lib/use-debounced";
import { useListPaged, useResource } from "@/lib/use-resource";
import { InvoiceViews } from "./invoice-view-switch";

const amount = "num text-right whitespace-nowrap";
/** A figure that is nothing says nothing, so what matters is read first. */
const some = (n: number) => (n ? money(n) : "");

/** In francs, or each in its own currency when one has no rate. */
function Quoted({ r }: { r: FileBilling }) {
  if (r.quoted !== null) return <>{money(r.quoted)}</>;
  return (
    <>
      {r.quotations.map((q) => (
        <span key={q.quotation_id} className="block">
          {money(q.total_ttc, q.currency)}
        </span>
      ))}
    </>
  );
}

export function InvoicesByFile() {
  const [q, setQ] = React.useState("");
  const search = useDebounced(q.trim(), 300);
  const [show, setShow] = React.useState<FilesShown | "">("");
  const [page, setPage] = React.useState(0);
  React.useEffect(() => setPage(0), [search, show]);

  const list = useListPaged<FileBilling>(BY_FILE_PATH, { page, q: search, show });
  // The totals follow the filter, whatever the page.
  const filter = new URLSearchParams({ ...(search ? { q: search } : {}), ...(show ? { show } : {}) }).toString();
  const totals = useResource(() => tenant<FileBillingTotals>(`${BY_FILE_PATH}/totals${filter ? `?${filter}` : ""}`), [filter]);
  const t = totals.data;

  const columns: Column<FileBilling>[] = [
    {
      key: "file",
      label: tr("File"),
      render: (r) => (
        <AccessLink to={`/operations/files/${r.dossier_id}`} whenDenied="text" className="num font-medium text-foreground hover:underline">
          {r.dossier_ref}
        </AccessLink>
      ),
    },
    { key: "client", label: tr("Client"), render: (r) => <span className="font-medium text-foreground">{r.client_name || ""}</span> },
    { key: "quoted", label: tr("Accepted Quotation"), className: amount, render: (r) => <Quoted r={r} /> },
    { key: "billed", label: tr("Billed"), className: amount, render: (r) => some(r.billed) || (r.invoices ? money(0) : <span className="text-muted-foreground">{tr("Not billed yet")}</span>) },
    { key: "received", label: tr("Received"), className: amount, render: (r) => some(r.received) },
    { key: "left", label: tr("Left to Pay"), className: amount, render: (r) => <span className="font-medium text-foreground">{some(r.left_to_pay)}</span> },
    { key: "ahead", label: tr("Paid Ahead"), className: amount, render: (r) => some(r.paid_ahead) },
  ];

  return (
    <ListPage<FileBilling>
      eyebrow={<HubCrumb area="Billing" to="/billing" />}
      title={tr("Invoices")}
      description={tr("What each operations file was quoted, billed and paid, VAT included. Paid Ahead is money no invoice has used yet: a deposit, or an invoice credited after it was paid. An invoice that names no file is in All Invoices.")}
      tabs={
        <>
          <HubTabs />
          <InvoiceViews />
        </>
      }
      kpis={
        <KpiRow>
          <KpiTile label={tr("Billed")} value={money(t?.billed ?? 0)} />
          <KpiTile label={tr("Received")} value={money(t?.received ?? 0)} />
          <KpiTile label={tr("Left to Pay")} value={money(t?.left_to_pay ?? 0)} />
          <KpiTile label={tr("Paid Ahead")} value={money(t?.paid_ahead ?? 0)} />
        </KpiRow>
      }
      toolbar={
        <div className="flex w-full flex-wrap items-center gap-2">
          <Input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label={tr("Search files")}
            placeholder={tr("Search by file or client…")}
            className="w-full sm:max-w-xs"
          />
          <Select aria-label={tr("Show")} value={show} onChange={(e) => setShow(e.target.value as FilesShown | "")} className="w-full sm:w-52">
            <option value="">{tr("Every File")}</option>
            <option value="left">{tr("Something Left to Pay")}</option>
            <option value="not_billed">{tr("Not Billed Yet")}</option>
            <option value="paid_ahead">{tr("Paid Ahead")}</option>
          </Select>
        </div>
      }
      columns={columns}
      rows={list.rows}
      error={list.error || totals.error}
      loading={list.loading}
      rowKey={(r) => r.dossier_id}
      empty={{ title: tr("No file has money on it yet"), hint: tr("A file is listed here once a client accepts its quotation, pays a deposit or is invoiced.") }}
      filtered={Boolean(search || show)}
      emptyFiltered={{
        title: tr("No files match"),
        action: (
          <Button
            variant="outline"
            onClick={() => {
              setQ("");
              setShow("");
            }}
          >
            {tr("Clear filters")}
          </Button>
        ),
      }}
      pagination={{ page: list.page, pageSize: list.pageSize, total: list.total, onPageChange: setPage }}
    />
  );
}
