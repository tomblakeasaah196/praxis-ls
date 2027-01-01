/**
 * Cash advances: money handed to a person that receipts must justify. The LIST
 * (Avances à justifier, D11, TRX-23; the table and the API keep `regie`).
 *
 * A row opens the advance on its own page (`cash-advance-360.tsx`), where it is
 * justified, and where View is. The totals say how much is held and how much of
 * it is late, and each narrows the list. The server counts the days of each
 * advance from the window it was given, never this page.
 */
import { useTrailTitle } from "@/app/layout/nav-trail-context";
import type { Column } from "@/components/data-list";
import { ListPage } from "@/components/list-page";
import { StateTiles } from "@/components/state-tiles";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { AccessLink } from "@/components/ui/access-link";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { SearchField } from "@/components/ui/search-field";
import * as api from "@/lib/costing-api";
import { dateFmt, money } from "@/lib/format";
import { tr, trc } from "@/lib/i18n";
import { useRecordOpener } from "@/lib/record-360";
import { useCan } from "@/lib/route-access";
import { useListFilters } from "@/lib/use-list-filters";
import { useRegister } from "@/lib/use-register";
import { useResource } from "@/lib/use-resource";
import { CashAdvance360Modal } from "./cash-advance-360";
import { CASH_REQUEST_BASE } from "./cash-request-model";
import { MyAdvances, WindowPill } from "./regie-detail";
import { advanceName, CASH_ADVANCE_BASE, regieStateLabel, regieTone } from "./regie-model";

const PAGE_SIZE = 25;

const columns = (): Column<api.Regie>[] => [
  { key: "ref", label: tr("Number"), render: (r) => <span className="num font-medium text-foreground">{advanceName(r)}</span> },
  { key: "holder_name", label: tr("Held By"), render: (r) => r.holder_name || "" },
  {
    key: "request_number",
    label: tr("Payment Request"),
    className: "num",
    render: (r) => (
      <>
        {r.request_number || ""}
        {r.dossier_ref ? <span className="micro block">{r.dossier_ref}</span> : null}
      </>
    ),
  },
  { key: "amount", label: tr("Amount"), className: "num text-right", render: (r) => money(r.amount, r.currency) },
  { key: "open_balance", label: trc("Open", "amount"), className: "num text-right", render: (r) => (Number(r.open_balance) > 0 ? money(r.open_balance, r.currency) : "") },
  {
    key: "status",
    label: tr("Status"),
    render: (r) => (
      <span className="flex flex-wrap items-center gap-1.5">
        <Pill tone={regieTone(r.state)}>{regieStateLabel(r.state)}</Pill>
        {Number(r.open_balance) > 0 ? <WindowPill days={r.days_to_window} aged={r.is_aged} /> : null}
        {/* The holder declared something Finance has not checked yet (15570). */}
        {Number(r.pending_claims) > 0 ? <Pill tone="warn">{tr("To Check")}</Pill> : null}
      </span>
    ),
  },
  { key: "issued_on", label: trc("Issued", "advancedate"), sort: "issued_on", render: (r) => dateFmt(r.issued_on || r.created_at) },
];

export function RegiePage() {
  const can = useCan("MOD-49");
  const find = useListFilters(["stage"]);
  const list = useRegister<api.Regie>("/regie", find.asked, { opensBy: "-issued_on", bringForward: false, pageInAddress: true, pageSize: PAGE_SIZE });
  const { data: totals, reload: recount } = useResource(() => api.regieKpis(), []);
  const { openRecord, sheetId, sheetRecord, closeSheet } = useRecordOpener(CASH_ADVANCE_BASE, list.rows, (r) => r.regie_advance_id);
  useTrailTitle(sheetRecord ? advanceName(sheetRecord) : null);

  return (
    <ListPage<api.Regie>
      eyebrow={<HubCrumb area="Payments" to="/payments" />}
      title={tr("Cash Advances")}
      description={tr("Cash paid out by a payment request marked as a cash advance, its justification and its ageing.")}
      action={
        can("create") ? (
          <AccessLink to={CASH_REQUEST_BASE} className="text-sm font-medium text-primary-ink underline-offset-2 hover:underline">
            {tr("New Payment Request")}
          </AccessLink>
        ) : undefined
      }
      tabs={<HubTabs />}
      kpis={
        <>
          <StateTiles
            value={find.asked.stage}
            onPick={(stage) => find.set("stage", stage)}
            tiles={[
              { value: "", label: trc("All", "advances"), count: totals?.total },
              { value: "open", label: tr("Held by Staff"), count: totals?.held_count, hint: money(totals?.held) },
              { value: "overdue", label: tr("Overdue"), count: totals?.overdue_count, hint: money(totals?.overdue), tone: totals?.overdue_count ? "bad" : undefined },
              { value: "due-week", label: tr("Due This Week"), count: totals?.due_this_week_count, hint: money(totals?.due_this_week), tone: totals?.due_this_week_count ? "warn" : undefined },
              { value: "to-check", label: tr("To Check"), count: totals?.to_check_count, tone: totals?.to_check_count ? "warn" : undefined },
            ]}
          />
          <MyAdvances onOpen={(id) => openRecord({ regie_advance_id: id })} />
        </>
      }
      toolbar={
        <SearchField
          {...find.search}
          label={tr("Search cash advances")}
          placeholder={tr("Search by number, holder, request or file…")}
          className="sm:max-w-sm"
        />
      }
      {...list.table}
      columns={columns()}
      rowKey={(r) => r.regie_advance_id}
      onRowClick={openRecord}
      empty={{ title: tr("No advances"), hint: tr("A cash advance is paid out by disbursing a payment request marked as one.") }}
      filtered={find.narrowed}
      emptyFiltered={{
        title: tr("No Matching Cash Advances"),
        action: (
          <Button variant="outline" onClick={find.clear}>
            {tr("Clear Filters")}
          </Button>
        ),
      }}
    >
      {/* Phone only: a desktop `?focus=` was exchanged for the route. */}
      {sheetId && (
        <CashAdvance360Modal
          key={sheetId}
          id={sheetId}
          name={sheetRecord ? advanceName(sheetRecord) : null}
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
