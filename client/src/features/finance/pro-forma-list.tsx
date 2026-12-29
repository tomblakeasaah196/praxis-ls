/**
 * Billing › Proformas & Deposits › Pro Formas (BIL-01): every quotation a client
 * accepted, what its pro forma asks for now, and the deposit invoices already
 * made on it. The deposit is asked for from here, in the same window as on the
 * quotation and on the file.
 */
import * as React from "react";
import { DocButton } from "@/components/doc-button";
import type { Column } from "@/components/data-list";
import { ListPage } from "@/components/list-page";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { AccessLink } from "@/components/ui/access-link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { depositInvoiceHref, PRO_FORMAS_PATH, startFrom, type DepositStart, type ProFormaRow } from "@/lib/deposit-invoice-api";
import { dateFmt, money } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import { useDebounced } from "@/lib/use-debounced";
import { useListPaged } from "@/lib/use-resource";
import { DepositInvoiceDialog } from "./deposit-invoice-dialog";
import { DepositViews } from "./deposit-view-switch";
import { useDepositRights } from "./deposit-views";

/** What the pro forma asks for, in its own words when no figure was chosen. */
function asksFor(r: ProFormaRow) {
  const { basis, amount } = r.deposit_asked;
  if (amount !== null) return money(amount, r.currency);
  return <span className="text-muted-foreground">{basis ? tr("To be discussed") : tr("Not chosen yet")}</span>;
}

export function ProFormaList() {
  const rights = useDepositRights();
  const [q, setQ] = React.useState("");
  const search = useDebounced(q.trim(), 300);
  const [page, setPage] = React.useState(0);
  React.useEffect(() => setPage(0), [search]);
  const [asking, setAsking] = React.useState<DepositStart | null>(null);
  const list = useListPaged<ProFormaRow>(PRO_FORMAS_PATH, { page, q: search });

  const columns: Column<ProFormaRow>[] = [
    {
      key: "doc_number",
      label: tr("Number"),
      render: (r) => (
        <span className="block">
          <span className="num font-medium text-foreground">{r.doc_number || tr("Quotation")}</span>
          {r.answered_at && <span className="micro block">{tv("accepted {{date}}", { date: dateFmt(r.answered_at) })}</span>}
        </span>
      ),
    },
    { key: "client", label: tr("Client"), render: (r) => <span className="font-medium text-foreground">{r.client_name || ""}</span> },
    { key: "file", label: tr("File"), render: (r) => (r.dossier_ref ? <span className="num text-muted-foreground">{r.dossier_ref}</span> : <span className="text-muted-foreground">{tr("No file yet")}</span>) },
    { key: "total", label: tr("Total"), className: "num text-right whitespace-nowrap", render: (r) => money(r.total_ttc, r.currency) },
    { key: "asked", label: tr("To Pay Now"), className: "num text-right whitespace-nowrap", render: asksFor },
    {
      key: "deposits",
      label: tr("Deposit Invoices"),
      render: (r) => (
        <span className="flex flex-col items-start">
          {r.deposit_invoices.map((d) => (
            <AccessLink key={d.deposit_invoice_id} to={depositInvoiceHref(d.deposit_invoice_id)} className="num text-primary-ink hover:underline">
              {d.doc_number}
            </AccessLink>
          ))}
        </span>
      ),
    },
    {
      key: "_a",
      label: "",
      render: (r) => (
        <div className="flex flex-wrap justify-end gap-2">
          {rights.ask && r.dossier_id && (
            <Button size="sm" variant={r.deposit_invoices.length ? "outline" : undefined} onClick={() => setAsking(startFrom(r))}>
              {tr("Ask for a Deposit")}
            </Button>
          )}
          <DocButton docType="PRO_FORMA" id={r.quotation_id} title={[tr("Pro Forma"), r.client_name].filter(Boolean).join(" · ")} label={tr("View")} />
        </div>
      ),
    },
  ];

  return (
    <ListPage<ProFormaRow>
      eyebrow={<HubCrumb area="Billing" to="/billing" />}
      title={tr("Proformas & Deposits")}
      description={tr("Every quotation a client accepted, ready to print as a pro forma and to ask a deposit on.")}
      tabs={
        <>
          <HubTabs />
          <DepositViews />
        </>
      }
      toolbar={
        <Input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label={tr("Search pro formas")}
          placeholder={tr("Search by number or client…")}
          className="w-full sm:max-w-xs"
        />
      }
      columns={columns}
      rows={list.rows}
      error={list.error}
      loading={list.loading}
      rowKey={(r) => r.quotation_id}
      empty={{ title: tr("No pro formas yet"), hint: tr("A quotation is listed here as soon as its client accepts it.") }}
      filtered={!!search}
      emptyFiltered={{
        title: tr("No Matching Pro Formas"),
        action: (
          <Button variant="outline" onClick={() => setQ("")}>
            {tr("Clear filters")}
          </Button>
        ),
      }}
      pagination={{ page: list.page, pageSize: list.pageSize, total: list.total, onPageChange: setPage }}
    >
      <DepositInvoiceDialog open={!!asking} start={asking ?? undefined} onClose={() => setAsking(null)} />
    </ListPage>
  );
}
