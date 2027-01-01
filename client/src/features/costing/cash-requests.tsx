/**
 * Payment requests: money asked for, and how far each request has gone. The LIST.
 *
 * The list rule in full (FRONTEND_GUIDE §3.2): a row opens its request, and
 * everything that can be done to it is on its page (`cash-request-buttons.tsx`).
 * The totals are the road a request travels, each narrows the list, and each says
 * how much money stands there. They count what the search finds, over every page.
 */
import * as React from "react";
import { useNavigate } from "react-router-dom";
import { useTrailTitle } from "@/app/layout/nav-trail-context";
import type { Column } from "@/components/data-list";
import { ListPage } from "@/components/list-page";
import { StateTiles } from "@/components/state-tiles";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { Button } from "@/components/ui/button";
import { KpiTile } from "@/components/ui/kpi-tile";
import { Pill } from "@/components/ui/pill";
import { SearchField } from "@/components/ui/search-field";
import * as api from "@/lib/costing-api";
import { dateFmt, money } from "@/lib/format";
import { tr, trc } from "@/lib/i18n";
import { recordPath, recordSheetPath, useRecordOpener } from "@/lib/record-360";
import { useCan } from "@/lib/route-access";
import { useListFilters } from "@/lib/use-list-filters";
import { isDesktopNow } from "@/lib/use-media-query";
import { useRegister } from "@/lib/use-register";
import { useResource } from "@/lib/use-resource";
import { CashRequest360Modal } from "./cash-request-360";
import { CashRequestForm } from "./cash-request-form";
import { CASH_REQUEST_BASE, categoryLabel, requestName, statusLabel, statusTone } from "./cash-request-model";

const PAGE_SIZE = 25;

const columns = (): Column<api.CashRequest>[] => [
  {
    key: "ref",
    label: tr("Number"),
    render: (r) => <span className={r.doc_number ? "num font-medium text-foreground" : "text-muted-foreground"}>{requestName(r)}</span>,
  },
  { key: "dossier_id", label: tr("File"), className: "num whitespace-nowrap", render: (r) => r.dossier_ref || "—" },
  { key: "beneficiary", label: tr("Beneficiary"), render: (r) => r.beneficiary || "" },
  { key: "category", label: tr("Type"), render: (r) => (r.category ? <Pill tone="mute">{categoryLabel(r.category)}</Pill> : null) },
  { key: "total_budget", label: tr("Amount"), className: "num text-right", render: (r) => money(r.amount ?? r.total_budget, r.currency || "XAF") },
  // What is urgent, for whoever decides (BIL-09). Empty for a request a person typed.
  { key: "due_on", label: tr("Due"), sort: "due_on", sortAs: "due", render: (r) => dateFmt(r.due_on) },
  { key: "status", label: tr("Status"), render: (r) => <Pill tone={statusTone(r.status)}>{statusLabel(r.status)}</Pill> },
];

export function CashRequestsPage() {
  const can = useCan("MOD-49");
  const navigate = useNavigate();
  // A link may open the list at a stage: Outflows' Disburse opens ?stage=to-disburse.
  const find = useListFilters(["stage"]);
  const list = useRegister<api.CashRequest>("/cash-requests", find.asked, {
    opensBy: "-created_at",
    bringForward: false,
    pageInAddress: true,
    pageSize: PAGE_SIZE,
  });
  const { data: totals, reload: recount } = useResource(() => api.cashRequestKpis(find.asked.q), [find.asked.q]);
  const [creating, setCreating] = React.useState(false);
  const { openRecord, sheetId, sheetRecord, closeSheet } = useRecordOpener(CASH_REQUEST_BASE, list.rows, (r) => r.cash_request_id);
  useTrailTitle(sheetRecord ? requestName(sheetRecord) : null);

  const some = (n: number | undefined) => (Number(n) > 0 ? "warn" : undefined);
  const newRequest = can("create") ? <Button onClick={() => setCreating(true)}>{tr("New Request")}</Button> : undefined;

  const toPay = totals ? totals.to_disburse + totals.partially_disbursed : undefined;

  return (
    <ListPage<api.CashRequest>
      eyebrow={<HubCrumb area="Payments" to="/payments" />}
      title={tr("Payment Requests")}
      description={tr("Money asked for against an operations file budget or the office's running costs.")}
      action={newRequest}
      tabs={<HubTabs />}
      kpis={
        <StateTiles
          value={find.asked.stage}
          onPick={(stage) => find.set("stage", stage)}
          tiles={[
            { value: "", label: trc("All", "requests"), count: totals?.total },
            { value: "to-validate", label: tr("To Validate"), count: totals?.to_validate, hint: money(totals?.to_validate_xaf), tone: some(totals?.to_validate) },
            { value: "to-approve", label: tr("To Approve"), count: totals?.to_approve, hint: money(totals?.to_approve_xaf), tone: some(totals?.to_approve) },
            { value: "to-disburse", label: tr("To Disburse"), count: toPay, hint: money(totals?.approved_not_paid_xaf), tone: some(toPay) },
            { value: "advances", label: tr("Cash Advances"), count: totals?.advances, hint: tr("Paid, not accounted for") },
            { value: "to-check", label: tr("To Check"), count: totals?.to_check, hint: tr("What was spent"), tone: some(totals?.to_check) },
          ]}
        >
          <KpiTile label={tr("Paid This Month")} value={money(totals?.paid_this_month_xaf)} />
        </StateTiles>
      }
      toolbar={
        <SearchField
          {...find.search}
          label={tr("Search payment requests")}
          placeholder={tr("Search by number, file or beneficiary…")}
          className="sm:max-w-sm"
        />
      }
      {...list.table}
      columns={columns()}
      rowKey={(r) => r.cash_request_id}
      onRowClick={openRecord}
      empty={{ title: tr("No payment requests yet"), hint: tr("Request an advance for an operations file."), action: newRequest }}
      filtered={find.narrowed}
      emptyFiltered={{
        title: tr("No Matching Payment Requests"),
        action: (
          <Button variant="outline" onClick={find.clear}>
            {tr("Clear Filters")}
          </Button>
        ),
      }}
    >
      {creating && (
        <CashRequestForm
          onClose={() => setCreating(false)}
          onCreated={(id, loadFailed) => {
            setCreating(false);
            // Its budget lines are on its page. Why they did not load is said there too,
            // beside the button that loads them again.
            navigate(isDesktopNow() ? recordPath(CASH_REQUEST_BASE, id) : recordSheetPath(CASH_REQUEST_BASE, id), {
              state: loadFailed ? { loadFailed } : undefined,
            });
          }}
        />
      )}
      {/* Phone only: a desktop `?focus=` was exchanged for the route. */}
      {sheetId && (
        <CashRequest360Modal
          key={sheetId}
          id={sheetId}
          reference={sheetRecord ? requestName(sheetRecord) : null}
          onClose={closeSheet}
          onChanged={() => {
            list.reload();
            recount();
          }}
        />
      )}
    </ListPage>
  );
}
