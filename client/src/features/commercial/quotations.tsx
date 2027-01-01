/**
 * Sales & CRM › Quotations, the list (doc/SALES_CRM_LEAN_REVAMP_GUIDE.md §3.4).
 *
 * Number, company, request, total (money-gated on the server), status, viewed,
 * valid until. Under Declined, why clients say no is added up above the list
 * (quotation-refusals.tsx), and each row says the reason instead of the two
 * last dates. Whoever may see margins also gets Cost, Margin and Margin % on
 * each row, and their totals under the filters above the list (owner,
 * 23/12/2026); the server sends neither to anyone else. Chips: All, Draft, Sent, Accepted, Declined, Expired. One
 * button, New Quotation (the templates screen was retired with the Full
 * Proposal, 17/12/2026). Paged and searched on the server; the search, the
 * status and the page are in the address, where Back finds them.
 *
 * A row opens the editor at /sales/quotations/<id>. An old `?focus=<id>` link
 * (a notification, an email, the AI) goes there too.
 *
 * The settings button beside New Quotation opens the standard terms every new
 * quotation starts with (owner, 17/12/2026; it held the default margin before),
 * for an approver only (MOD-27 `approve`). `?settings=open` opens it too: the costing's quotation dialog and
 * the old Settings › Commercial address link here.
 */
import * as React from "react";
import { Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { tr } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Chips } from "@/components/ui/chips";
import { Pill } from "@/components/ui/pill";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/modal";
import { SearchField } from "@/components/ui/search-field";
import { SearchSelect } from "@/components/ui/search-select";
import { AccessLink } from "@/components/ui/access-link";
import { ListPage } from "@/components/list-page";
import { lossInk, pct } from "@/lib/margin-words";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import type { Column } from "@/components/data-list";
import { useCan } from "@/lib/route-access";
import { tenant } from "@/lib/api-client";
import { readerName } from "@/lib/dict-label";
import { dateFmt, money } from "@/lib/format";
import { useListOrder } from "@/lib/list-order";
import { useListFilters } from "@/lib/use-list-filters";
import { PAGE_PARAM, pageOf } from "@/lib/use-register";
import { useResource } from "@/lib/use-resource";
import { listQuotationPage, quotationHref, type QuotationListRow } from "@/lib/quotation-api";
import { stageLabel } from "@/lib/lead-api";
import { useStartQuotation } from "@/features/sales/new-quotation";
import { PageSettingsButton } from "@/components/page-settings-button";
import { QuotationSettingsDialog } from "./quotation-settings";
import { CurrencyPicker, MarginStrip } from "./margin-totals";
import { QuotationRefusals, REFUSAL_MONTHS, refusalMonths } from "./quotation-refusals";
import { STATUS_CHIPS, statusLabel, statusTone } from "./quotation-words";

const PAGE = 50;

export function QuotationsPage() {
  const [params] = useSearchParams();
  const focus = params.get("focus");
  // An old link (`?focus=<id>`) opens the editor, and replaces itself so Back skips it.
  if (focus) return <Navigate to={quotationHref(focus)} replace />;
  return <QuotationsList />;
}

/** A margin that reads too high says so: some of its charges have no cost. */
function RowMargin({ row, children }: { row: QuotationListRow; children: React.ReactNode }) {
  const f = row.figures;
  if (!f) return <>—</>;
  return (
    <span className={lossInk(f.margin)}>
      {children}
      {f.uncosted > 0 ? <span className="micro block">{tr("Costs missing")}</span> : null}
    </span>
  );
}

const MARGIN_COLUMNS = (): Column<QuotationListRow>[] => [
  { key: "cost", label: tr("Cost"), className: "num whitespace-nowrap text-right", render: (r) => (r.figures ? money(r.figures.cost, r.currency) : "—") },
  { key: "margin", label: tr("Margin"), className: "num whitespace-nowrap text-right", render: (r) => <RowMargin row={r}>{money(r.figures?.margin, r.currency)}</RowMargin> },
  { key: "margin_pct", label: tr("Margin %"), className: "num whitespace-nowrap text-right", render: (r) => <span className={r.figures ? lossInk(r.figures.margin) : undefined}>{pct(r.figures?.percent)}</span> },
];

/** Why the client said no, and what they wrote beside it. */
function Refusal({ row: { decline } }: { row: QuotationListRow }) {
  if (!decline) return <span className="text-muted-foreground">{tr("No reason recorded")}</span>;
  return (
    <span className="block min-w-[14rem] max-w-prose">
      {readerName(decline.label_en, decline.label_fr)}
      {decline.note ? <span className="micro line-clamp-3 block break-words">{decline.note}</span> : null}
    </span>
  );
}

/** What is read of a declined quotation, where the others say when it was viewed and until when it holds. */
const REFUSED_COLUMNS = (): Column<QuotationListRow>[] => [
  { key: "answered_at", label: tr("Declined On"), sort: "answered_at", render: (r) => (r.answered_at ? dateFmt(r.answered_at) : "") },
  { key: "decline", label: tr("Reason Given"), render: (r) => <Refusal row={r} /> },
];

function QuotationsList() {
  const navigate = useNavigate();
  const can = useCan("MOD-27");
  const [params, setParams] = useSearchParams();
  const settingsOpen = can("approve") && params.get("settings") === "open";
  const setSettingsOpen = (on: boolean) =>
    setParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        if (on) p.set("settings", "open");
        else p.delete("settings");
        return p;
      },
      { replace: true },
    );
  const find = useListFilters(["status", "reason", "months"], { months: REFUSAL_MONTHS });
  const { status, q } = find.asked;
  const months = refusalMonths(find.asked.months);
  // Only among the declined ones: a link that names a reason and another status is that status.
  const declined = status === "REJECTED";
  const reason = declined ? find.asked.reason : "";
  const page = pageOf(params);
  const setPage = (to: number) =>
    setParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        if (to) p.set(PAGE_PARAM, String(to + 1));
        else p.delete(PAGE_PARAM);
        return p;
      },
      { replace: true },
    );
  const [creating, setCreating] = React.useState(false);
  const [currency, setCurrency] = React.useState<string | null>(null);

  const { sort, ...order } = useListOrder("/quotations", "-created_at", { restart: () => setPage(0) });
  const res = useResource(() => listQuotationPage({ status, reason, months, q, sort, offset: page * PAGE, limit: PAGE }), [status, reason, reason && months, q, sort, page]);
  const data = res.data;
  const moneyVisible = data?.moneyVisible !== false;
  // Euros and francs are never added together: one currency's totals at a time.
  const totals = data?.totals ?? [];
  const shownTotals = totals.find((t) => t.currency === currency) ?? totals[0];

  const columns: Column<QuotationListRow>[] = [
    {
      key: "doc_number",
      label: tr("Number"),
      className: "num whitespace-nowrap font-medium",
      render: (r) => (
        <span className="inline-flex items-center gap-1.5">
          {r.doc_number || tr("Draft")}
          {r.version > 1 ? <span className="text-xs text-muted-foreground">v{r.version}</span> : null}
        </span>
      ),
    },
    { key: "client_name", label: tr("Company"), render: (r) => r.client_name || r.lead_name || "" },
    { key: "quote_request_ref", label: tr("Request"), render: (r) => r.quote_request_ref || r.quote_request_title || "" },
    {
      key: "total_ttc",
      label: tr("Total"),
      className: "num whitespace-nowrap text-right",
      render: (r) => (moneyVisible && r.total_ttc !== null && r.total_ttc !== undefined ? money(r.total_ttc, r.currency) : ""),
    },
    ...(data?.marginVisible ? MARGIN_COLUMNS() : []),
    { key: "status", label: tr("Status"), render: (r) => <Pill tone={statusTone(r.status)}>{statusLabel(r.status)}</Pill> },
    ...(declined
      ? REFUSED_COLUMNS()
      : ([
          { key: "viewed_at", label: tr("Viewed"), sort: "viewed_at", render: (r) => (r.viewed_at ? dateFmt(r.viewed_at) : "") },
          { key: "valid_until", label: tr("Valid Until"), sort: "valid_until", sortAs: "due", render: (r) => (r.valid_until ? dateFmt(r.valid_until) : "") },
        ] as Column<QuotationListRow>[])),
  ];

  const newButton = can("create") ? <Button onClick={() => setCreating(true)}>{tr("New Quotation")}</Button> : null;

  return (
    <ListPage
      eyebrow={<HubCrumb area="Sales & CRM" to="/sales" />}
      title={tr("Quotations")}
      description={tr("One priced document per offer, priced on its worksheet, approved, then sent with a link the client answers on.")}
      action={
        <div className="flex flex-wrap items-center gap-2">
          {newButton}
          {can("approve") && <PageSettingsButton label={tr("Quotation Settings")} onClick={() => setSettingsOpen(true)} />}
        </div>
      }
      tabs={<HubTabs />}
      toolbar={
        <div className="flex flex-wrap items-center gap-3">
          <SearchField {...find.search} label={tr("Search quotations")} placeholder={tr("Number, company or request")} className="sm:max-w-xs" />
          <Chips
            label={tr("Filter quotations by status")}
            value={status}
            options={STATUS_CHIPS.map((c) => ({ value: c.value, label: tr(c.label) }))}
            onChange={(v) => find.change({ status: v === status ? "" : v, reason: "", months: REFUSAL_MONTHS })}
          />
          {shownTotals && <CurrencyPicker value={shownTotals.currency} options={totals.map((t) => t.currency)} onChange={setCurrency} />}
        </div>
      }
      kpis={
        shownTotals || declined ? (
          <>
            {shownTotals && (
              <div className="mb-4">
                <MarginStrip totals={shownTotals} currency={shownTotals.currency} />
              </div>
            )}
            {declined && (
              <QuotationRefusals
                months={months}
                reason={reason}
                onMonths={(m) => find.change({ months: m })}
                onReason={(r) => find.set("reason", r)}
              />
            )}
          </>
        ) : undefined
      }
      order={order}
      columns={columns}
      rows={data ? data.rows : null}
      error={res.error}
      loading={res.loading && !data}
      rowKey={(r) => r.quotation_id}
      onRowClick={(r) => navigate(quotationHref(r.quotation_id))}
      empty={{ title: tr("No quotations yet"), action: newButton }}
      emptyFiltered={{
        title: tr("No quotations match"),
        action: (
          <Button variant="outline" onClick={find.clear}>
            {tr("Clear Filters")}
          </Button>
        ),
      }}
      filtered={find.narrowed}
      pagination={data ? { page, pageSize: PAGE, total: data.total, hasMore: (page + 1) * PAGE < data.total, onPageChange: setPage } : undefined}
    >
      <NewQuotationDialog open={creating} onClose={() => setCreating(false)} />
      <QuotationSettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </ListPage>
  );
}

type RequestOption = { quote_request_id: string; public_ref: string | null; title: string | null; stage: string };

/**
 * New Quotation from the list (§3.4): pick a company and, if it has one open,
 * the request it answers. A costing is quoted from its own sheet, as today.
 */
function NewQuotationDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { start, busy } = useStartQuotation();
  const [lead, setLead] = React.useState<{ id: string; name: string; clientId: string | null } | null>(null);
  const [requestId, setRequestId] = React.useState("");

  React.useEffect(() => {
    if (!open) return;
    setLead(null);
    setRequestId("");
  }, [open]);

  const requests = useResource<RequestOption[]>(
    async () => {
      if (!lead) return [];
      const p = new URLSearchParams({ lead_id: lead.id, open: "1", limit: "20" });
      const out = await tenant<{ rows?: RequestOption[] }>(`/quote-requests?${p.toString()}`);
      return out?.rows || [];
    },
    [lead?.id],
  );
  React.useEffect(() => {
    const rows = requests.data || [];
    setRequestId(rows.length === 1 ? rows[0].quote_request_id : "");
  }, [requests.data]);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={tr("New Quotation")}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button disabled={!lead} loading={busy} onClick={() => lead && void start({ leadId: lead.id, clientId: lead.clientId, requestId: requestId || null })}>
            {tr("Create Draft")}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label={tr("Company")} required>
          <SearchSelect
            path="/leads?view=open"
            value={lead?.name || null}
            placeholder={tr("Search companies")}
            getLabel={(r) => String(r.company_name || "")}
            getKey={(r) => String(r.lead_id)}
            onSelect={(r) => setLead({ id: String(r.lead_id), name: String(r.company_name || ""), clientId: r.client_id ? String(r.client_id) : null })}
          />
        </Field>
        <Field label={tr("Request")}>
          <Select value={requestId} disabled={!lead} onChange={(e) => setRequestId(e.target.value)}>
            <option value="">{tr("None")}</option>
            {(requests.data || []).map((r) => (
              <option key={r.quote_request_id} value={r.quote_request_id}>
                {[r.public_ref || r.title || "", stageLabel(r.stage)].filter(Boolean).join(" · ")}
              </option>
            ))}
          </Select>
        </Field>
        <p className="text-xs">
          <AccessLink to="/costing/costing" className="text-primary-ink underline">
            {tr("Start From a Costing")}
          </AccessLink>
        </p>
      </div>
    </Dialog>
  );
}
