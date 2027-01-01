/**
 * Billing › Proformas & Deposits › Pro Formas (BIL-01): every quotation a client
 * accepted, what its pro forma asks for now, and the deposit invoices already
 * made on it. A row opens the pro forma, where its deposit is asked for, changed
 * and sent.
 */
import { useNavigate } from "react-router-dom";
import type { Column } from "@/components/data-list";
import { ListPage } from "@/components/list-page";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { AccessLink } from "@/components/ui/access-link";
import { Button } from "@/components/ui/button";
import { SearchField } from "@/components/ui/search-field";
import { depositInvoiceHref, PRO_FORMAS_PATH, proFormaHref, type ProFormaRow } from "@/lib/deposit-invoice-api";
import { dateFmt, money } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import { useListFilters } from "@/lib/use-list-filters";
import { useRegister } from "@/lib/use-register";
import { DepositViews } from "./deposit-view-switch";

/** What the pro forma asks for, in its own words when no figure was chosen. */
function asksFor(r: ProFormaRow) {
  const { basis, amount } = r.deposit_asked;
  if (amount !== null) return money(amount, r.currency);
  return <span className="text-muted-foreground">{basis ? tr("To be discussed") : tr("Not chosen yet")}</span>;
}

export function ProFormaList() {
  const navigate = useNavigate();
  const find = useListFilters();
  const list = useRegister<ProFormaRow>(PRO_FORMAS_PATH, find.asked, {
    opensBy: "-answered_at",
    also: [{ by: "answered_at", label: tr("Accepted") }],
    bringForward: false,
    pageInAddress: true,
    pageSize: 25,
  });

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
      toolbar={<SearchField {...find.search} label={tr("Search pro formas")} placeholder={tr("Search by number or client…")} className="sm:max-w-sm" />}
      {...list.table}
      columns={columns}
      rowKey={(r) => r.quotation_id}
      onRowClick={(r) => navigate(proFormaHref(r.quotation_id))}
      empty={{ title: tr("No pro formas yet"), hint: tr("A quotation is listed here as soon as its client accepts it.") }}
      filtered={find.narrowed}
      emptyFiltered={{
        title: tr("No Matching Pro Formas"),
        action: (
          <Button variant="outline" onClick={find.clear}>
            {tr("Clear Filters")}
          </Button>
        ),
      }}
    />
  );
}
