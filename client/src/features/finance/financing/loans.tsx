/**
 * Treasury › Financing (MOD-53, BIL-11): every loan and bank credit, what the
 * company owes and what it is owed, and the next payment due.
 *
 * Search, the views and the pages are the database's. The figures above the
 * list come from the loans themselves, in the company's currency.
 */
import * as React from "react";
import { useNavigate } from "react-router-dom";
import { loan as rules } from "@praxis/shared";
import type { LoanFacility } from "@praxis/shared/rules/loan";
import { ListPage } from "@/components/list-page";
import type { Column } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Input } from "@/components/ui/input";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { Select } from "@/components/ui/modal";
import { Pill } from "@/components/ui/pill";
import { Segmented } from "@/components/ui/segmented";
import { useToast } from "@/components/ui/toast";
import * as api from "@/lib/financing-api";
import { dateFmt, money, num } from "@/lib/format";
import { menuName, tn, tr, trc, tv } from "@/lib/i18n";
import { recordPath, useRecordOpener } from "@/lib/record-360";
import { useCan } from "@/lib/route-access";
import { useDebounced } from "@/lib/use-debounced";
import { useBaseCurrency } from "@/lib/use-base-currency";
import { useListPaged, useRefresh, useResource } from "@/lib/use-resource";
import { useUrlTab } from "@/lib/use-url-tab";
import { Loan360Modal } from "./loan-360";
import { LoanAccountsDialog } from "./loan-accounts";
import { LoanAgenda } from "./loan-agenda";
import { LoanForm } from "./loan-form";
import { creditName, FINANCING_PATH, isLent, isMoney, rateLine, STATUS_TONES, STATUS_WORDS } from "./loan-words";

type View = api.FinancingView | "due";
const VIEW_TABS = ["open", "due", "to-approve", "running", "closed", "all"] as const;
const VIEW_WORDS: Record<View, string> = {
  open: "Open", due: "Due Soon", "to-approve": "To Approve", running: "Running", closed: "Closed", all: "All",
};

const idOf = (l: api.Loan) => l.debt_engagement_id;

export function LoansPage() {
  const can = useCan("MOD-53");
  const mayChooseAccounts = useCan("MOD-70")("edit");
  const toast = useToast();
  const navigate = useNavigate();
  const base = useBaseCurrency();
  const [view, setView] = useUrlTab<View>(VIEW_TABS, "open");
  const [direction, setDirection] = React.useState("");
  const [facility, setFacility] = React.useState("");
  const [q, setQ] = React.useState("");
  const search = useDebounced(q.trim(), 300);
  const [page, setPage] = React.useState(0);
  const [creating, setCreating] = React.useState(false);
  const [accounts, setAccounts] = React.useState(false);
  React.useEffect(() => setPage(0), [view, direction, facility, search]);

  const summary = useResource(() => api.financingSummary(), []);
  const list = useListPaged<api.Loan>(view === "due" ? null : "/financing", { page, view, direction, facility, q: search });
  const refresh = useRefresh();
  const { openRecord, sheetId, sheetRecord, closeSheet } = useRecordOpener(FINANCING_PATH, list.rows, idOf);

  const s = summary.data;
  const columns: Column<api.Loan>[] = [
    {
      key: "doc_number",
      label: trc("Loan", "record"),
      render: (l) => (
        <span className="block min-w-0">
          <span className="font-medium text-foreground">{l.party_name || trc("Loan", "record")}</span>
          <span className="micro block">{l.doc_number}</span>
        </span>
      ),
    },
    {
      key: "facility",
      label: tr("Kind"),
      render: (l) => (
        <span className="block">
          {isLent(l) ? tr("Loan Granted") : creditName(l.facility)}
          <span className="micro block">{rateLine(l)}</span>
        </span>
      ),
    },
    { key: "principal", label: tr("Amount"), className: "num text-right whitespace-nowrap", render: (l) => money(l.principal, l.currency) },
    {
      key: "owed",
      label: tr("Still Owed"),
      className: "num text-right whitespace-nowrap",
      render: (l) => (isMoney(l) && ["ACTIVE", "SETTLED"].includes(l.status) ? money(l.owed.total, l.currency) : ""),
    },
    {
      key: "next",
      label: tr("Next Payment"),
      className: "whitespace-nowrap",
      render: (l) =>
        l.next ? (
          <span className="block">
            <span className={l.next.late ? "num font-medium text-destructive" : "num"}>{money(l.next.payment, l.currency)}</span>
            <span className="micro block">{l.next.late ? tv("late since {{date}}", { date: dateFmt(l.next.due_on) }) : dateFmt(l.next.due_on)}</span>
          </span>
        ) : (
          ""
        ),
    },
    { key: "status", label: tr("Status"), render: (l) => <Pill tone={STATUS_TONES[l.status]}>{tr(STATUS_WORDS[l.status])}</Pill> },
  ];

  /** The payment to look at first, ours or theirs, opened with a click. */
  const due = (label: string, late: string, d: api.DuePayment | null, none: string) => (
    <KpiTile
      label={d?.late ? late : label}
      value={d ? money(d.payment, d.currency) : tr("None")}
      hint={d ? dateFmt(d.due_on) : none}
      tone={d?.late ? "bad" : undefined}
      onClick={d ? () => navigate(recordPath(FINANCING_PATH, d.debt_engagement_id, "tab=payments")) : undefined}
    />
  );
  const add = can("create") ? <Button onClick={() => setCreating(true)}>{tr("New Loan")}</Button> : undefined;
  const shell = {
    eyebrow: <HubCrumb area="Treasury" to="/treasury" />,
    title: menuName("Financing"),
    description: tr("Loans, bank credits, guarantees and leases: what is owed, to whom, and when it is due."),
    action: (
      <div className="flex flex-wrap gap-2">
        {mayChooseAccounts ? <Button variant="outline" onClick={() => setAccounts(true)}>{tr("Loan Accounts")}</Button> : null}
        {add}
      </div>
    ),
    tabs: <HubTabs />,
  };
  const views = <Segmented<View> label={tr("Loans shown")} value={view} onChange={setView} options={VIEW_TABS.map((v) => ({ value: v, label: v === "open" ? trc("Open", "loans") : tr(VIEW_WORDS[v]) }))} />;
  const windows = (
    <>
      {accounts && <LoanAccountsDialog onClose={() => setAccounts(false)} />}
      {creating && (
        <LoanForm
          loan={null}
          onClose={() => setCreating(false)}
          onSaved={(l) => {
            setCreating(false);
            toast.success(tr("Sent for approval."));
            refresh();
            openRecord(l);
          }}
        />
      )}
      {/* Phone only: a desktop `?focus=` was exchanged for the route. */}
      {sheetId && <Loan360Modal key={sheetId} id={sheetId} row={sheetRecord} onClose={closeSheet} onChanged={refresh} />}
    </>
  );
  const filtered = Boolean(search || direction || facility) || view !== "open";

  if (view === "due") return <><LoanAgenda shell={shell} views={views} />{windows}</>;
  return (
    <ListPage<api.Loan>
      {...shell}
      kpis={
        <>
          <KpiRow>
            <KpiTile label={tr("We Owe")} value={money(s?.we_owe ?? 0, base)} hint={tn(s?.active_count ?? 0, "{{n}} credit running", "{{n}} credits running")} />
            {due(tr("Next Payment"), tr("Late Payment"), s?.next_payment ?? null, tr("Nothing is due"))}
            <KpiTile
              label={tr("To Approve")}
              value={num(s?.awaiting_approval.count ?? 0)}
              hint={s?.awaiting_approval.count ? money(s.awaiting_approval.amount, base) : undefined}
              onClick={() => setView("to-approve")}
              active={view === "to-approve"}
            />
            <KpiTile label={tr("Owed to Us")} value={money(s?.owed_to_us ?? 0, base)} hint={tn(s?.lent_count ?? 0, "{{n}} loan granted", "{{n}} loans granted")} />
            {s && s.next_receipt ? due(tr("Next Payment to Us"), tr("Late Payment to Us"), s.next_receipt, "") : null}
            {s && s.guaranteed > 0 ? <KpiTile label={tr("Guaranteed for Us")} value={money(s.guaranteed, base)} hint={tr("bank guarantees running")} /> : null}
          </KpiRow>
          {s && s.unconverted.length > 0 && (
            <Callout tone="warn">{tv("Loans in {{list}} are left out of these totals: no exchange rate for today.", { list: s.unconverted.join(", ") })}</Callout>
          )}
        </>
      }
      toolbar={
        <div className="flex w-full flex-wrap items-center gap-2">
          {views}
          <Input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label={tr("Search loans")}
            placeholder={tr("Search by number, lender or purpose…")}
            className="w-full sm:max-w-xs"
          />
          <Select aria-label={tr("Borrowed or lent")} value={direction} onChange={(e) => setDirection(e.target.value)} className="w-full sm:w-44">
            <option value="">{tr("Borrowed and Lent")}</option>
            <option value="BORROWED">{tr("Borrowed")}</option>
            <option value="LENT">{tr("Lent")}</option>
          </Select>
          <Select aria-label={tr("Kind of credit")} value={facility} onChange={(e) => setFacility(e.target.value)} className="w-full sm:w-52">
            <option value="">{tr("Every Kind")}</option>
            {(Object.keys(rules.FACILITIES) as LoanFacility[]).map((k) => <option key={k} value={k}>{creditName(k)}</option>)}
          </Select>
        </div>
      }
      columns={columns}
      rows={list.rows}
      error={list.error}
      loading={list.loading}
      rowKey={idOf}
      onRowClick={openRecord}
      empty={{ title: tr("No loan yet"), hint: tr("Record a loan, a credit line, a lease or a guarantee."), action: add }}
      filtered={filtered}
      emptyFiltered={{
        title: tr("No Matching Loans"),
        action: (
          <Button
            variant="outline"
            onClick={() => {
              setQ("");
              setDirection("");
              setFacility("");
              setView("open");
            }}
          >
            {tr("Clear Filters")}
          </Button>
        ),
      }}
      pagination={{ page: list.page, pageSize: list.pageSize, total: list.total, onPageChange: setPage }}
    >
      {windows}
    </ListPage>
  );
}
