/**
 * Payroll (MOD-17): three tabs, Current Run, Run History and Deductions (14790).
 *
 * ── CURRENT RUN IS A HYBRID, BY THE OWNER'S CHOICE ──────────────────────────
 *
 * When a month is unfinished (anything but Paid or Rejected) the tab opens
 * INSIDE it: the run page itself, stepper, checks and employees, because that
 * month is what anybody opening Payroll has come to finish. When nothing is
 * unfinished, it shows a card per entity with "Start <Month> Run". A tenant
 * with several entities and more than one unfinished month gets the cards,
 * each opening its run, rather than one month chosen for them.
 *
 * ── A PAST RUN IS A PAGE ────────────────────────────────────────────────────
 *
 * Run History lists every month; a row opens /hr/payroll/runs/:runId
 * (payroll-run.tsx), a full page rather than the 768px dialog this used to be,
 * so the run can be linked, bookmarked and read beside the ledger.
 *
 * ── DEDUCTIONS ──────────────────────────────────────────────────────────────
 *
 * Was the Salary Advances screen, one hub section of its own. It now holds
 * every amount taken from net pay with its reason, authority and evidence
 * (payroll-deductions.tsx), and /hr/advances redirects here.
 */
import { pageShell } from "@/lib/layout";
import { tr, tv } from "@/lib/i18n";
import * as React from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { MonthSelect } from "@/components/ui/month-select";
import { Pill } from "@/components/ui/pill";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { SectionTabs } from "@/components/ui/section-tabs";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { useResource, useList, useListPaged } from "@/lib/use-resource";
import { addMonths } from "@/lib/months";
import { useDebounced } from "@/lib/use-debounced";
import { Pagination } from "@/components/ui/pagination";
import { PAGE_SIZE } from "./my-hr-paged-state";
import { useUrlTab } from "@/lib/use-url-tab";
import { num } from "@/lib/format";
import * as api from "@/lib/hr-api";
import { useCan } from "@/lib/route-access";
import { DeductionsTab, type RecordMode } from "./payroll-deductions";
import { RunView } from "./payroll-run";
import { PayrollRatesModal } from "./payroll-rates";
import {
  RUN_STATUS_LABEL,
  RUN_STATUS_TONE,
  countryText,
  entityName,
  entityPlans,
  foreignPayroll,
  francs,
  payrollErrMsg,
  periodLabel,
  thisMonth,
  type Entity,
} from "./payroll-shared";

const shell = pageShell.wide;

const PAYROLL_TABS = ["current", "history", "deductions"] as const;
type PayrollTab = (typeof PAYROLL_TABS)[number];
/** What each tab is called. The VALUE is the URL; this is what a person reads. */
const TAB_LABEL: Record<PayrollTab, string> = {
  current: "Current Run",
  history: "Run History",
  deductions: "Deductions",
};

/* ── Current Run ──────────────────────────────────────────────────────────── */

function EntityCard({
  plan,
  onStart,
  starting,
}: {
  plan: ReturnType<typeof entityPlans>[number];
  onStart: (entityId: string, period: string) => void;
  starting: boolean;
}) {
  const can = useCan("MOD-17");
  const navigate = useNavigate();
  const { entity, open, last, next } = plan;
  const abroad = foreignPayroll(entity);
  return (
    <Card className="flex flex-col gap-3 p-5">
      <div className="min-w-0">
        <h3 className="truncate text-title font-semibold">{entityName(entity)}</h3>
        {last ? (
          <p className="text-sm text-muted-foreground">
            {tv("Last run: {{month}}", { month: periodLabel(last.period_code) })}{" "}
            <Pill tone={RUN_STATUS_TONE[last.status] || "mute"}>{tr(RUN_STATUS_LABEL[last.status] || last.status)}</Pill>
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">{tr("No payroll run yet")}</p>
        )}
      </div>
      {last && Number(last.net_total) > 0 && (
        <div className="grid grid-cols-2 gap-2 text-sm">
          <div>
            <div className="text-micro uppercase text-muted-foreground">{tr("Employees")}</div>
            <div className="num font-semibold">{num(last.headcount || 0)}</div>
          </div>
          <div>
            <div className="text-micro uppercase text-muted-foreground">{tr("Net Pay")}</div>
            <div className="num font-semibold">{francs(last.net_total)}</div>
          </div>
        </div>
      )}
      <div className="mt-auto">
        {open ? (
          <Button onClick={() => navigate(`/hr/payroll/runs/${open.payroll_run_id}`)}>
            {tv("Open {{month}} Run", { month: periodLabel(open.period_code) })}
          </Button>
        ) : abroad ? (
          <p className="text-sm text-muted-foreground">
            {tv("In {{country}}. Praxis prepares payroll only for companies in Cameroon.", { country: countryText(abroad) })}
          </p>
        ) : (
          can("create") && (
            <Button loading={starting} onClick={() => onStart(entity.entity_id, next)}>
              {tv("Start {{month}} Run", { month: periodLabel(next) })}
            </Button>
          )
        )}
      </div>
    </Card>
  );
}

function CurrentRun({ onCreate }: { onCreate: () => void }) {
  // Starting a run is POST /payroll, `create` on MOD-17.
  const can = useCan("MOD-17");
  const runs = useResource(() => api.listPayrollRuns(), []);
  const { rows: entities, loading: entitiesLoading } = useList<Entity>("/entities");
  const [starting, setStarting] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const plans = React.useMemo(
    () => (runs.data && entities ? entityPlans(entities, runs.data) : []),
    [entities, runs.data],
  );
  const unfinished = plans.filter((p) => p.open);

  async function start(entityId: string, period: string) {
    setStarting(entityId);
    setError(null);
    try {
      await api.createPayrollRun({ entity_id: entityId, period_code: period });
      runs.reload();
    } catch (e) {
      setError(payrollErrMsg(e));
    } finally {
      setStarting(null);
    }
  }

  if (runs.error) return <ErrorState message={runs.error} />;
  if (runs.loading || entitiesLoading || !runs.data) {
    return (
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  // One unfinished month: open inside it. The other entities, if any, keep a
  // card each above it so starting their month is still one click.
  if (unfinished.length === 1) {
    const only = unfinished[0];
    const others = plans.filter((p) => p !== only);
    return (
      <div className="space-y-6">
        {others.length > 0 && (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {others.map((p) => (
              <EntityCard key={p.entity.entity_id} plan={p} onStart={start} starting={starting === p.entity.entity_id} />
            ))}
          </div>
        )}
        {error && <ErrorState message={error} />}
        <RunView runId={only.open!.payroll_run_id} embedded onChanged={runs.reload} />
      </div>
    );
  }

  if (!plans.length) {
    return (
      <Card className="flex flex-col items-start gap-3 p-6">
        <p className="text-sm text-muted-foreground">{tr("No entity to run payroll for yet.")}</p>
        {can("create") && (
          <Button variant="outline" onClick={onCreate}>
            {tr("New Run")}
          </Button>
        )}
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {error && <ErrorState message={error} />}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {plans.map((p) => (
          <EntityCard key={p.entity.entity_id} plan={p} onStart={start} starting={starting === p.entity.entity_id} />
        ))}
      </div>
    </div>
  );
}

/* ── Run History ──────────────────────────────────────────────────────────── */

function RunHistory() {
  const navigate = useNavigate();
  /* A page at a time: the list used to be the newest fifty, whatever the tenant
     had run. Search (a month in either language, or an entity) and the status
     are the server's. */
  const [term, setTerm] = React.useState("");
  const [status, setStatus] = React.useState("");
  const [page, setPage] = React.useState(0);
  const q = useDebounced(term.trim(), 300);
  React.useEffect(() => setPage(0), [q, status]);
  const runs = useListPaged<api.PayrollRun>("/payroll", { page, pageSize: PAGE_SIZE, q, status });
  const { rows: entities } = useList<Entity>("/entities");
  const multiEntity = (entities || []).length > 1;

  const cols: Column<api.PayrollRun>[] = [
    {
      key: "period",
      label: tr("Month"),
      render: (r) => <span className="font-medium text-foreground">{periodLabel(r.period_code)}</span>,
    },
    ...(multiEntity
      ? [
          {
            key: "entity",
            label: tr("Entity"),
            render: (r: api.PayrollRun) => <span className="text-sm">{r.entity_name || ""}</span>,
          },
        ]
      : []),
    {
      key: "status",
      label: tr("Status"),
      render: (r) => <Pill tone={RUN_STATUS_TONE[r.status] || "mute"}>{tr(RUN_STATUS_LABEL[r.status] || r.status)}</Pill>,
    },
    { key: "headcount", label: tr("Employees"), className: "num text-right", render: (r) => num(r.headcount || 0) },
    { key: "gross", label: tr("Gross"), className: "num text-right", render: (r) => num(Math.round(Number(r.gross_total || 0))) },
    { key: "net", label: tr("Net Pay"), className: "num text-right", render: (r) => num(Math.round(Number(r.net_total || 0))) },
    {
      key: "cost",
      label: tr("Employer Cost"),
      className: "num text-right",
      render: (r) => num(Math.round(Number(r.gross_total || 0) + Number(r.employer_total || 0))),
    },
    {
      key: "gl",
      label: tr("Ledger"),
      render: (r) =>
        r.entry_id ? <Pill tone="ok">{tr("Posted")}</Pill> : <span className="text-xs text-muted-foreground">{tr("Not Posted")}</span>,
    },
  ];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          className="max-w-xs"
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          placeholder={tr("Search runs")}
          aria-label={tr("Search runs")}
        />
        <Select aria-label={tr("Status")} className="w-auto" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">{tr("All Statuses")}</option>
          {Object.keys(RUN_STATUS_LABEL).map((s) => (
            <option key={s} value={s}>
              {tr(RUN_STATUS_LABEL[s])}
            </option>
          ))}
        </Select>
      </div>
      <DataList
        columns={cols}
        rows={runs.rows}
        error={runs.error}
        loading={runs.loading}
        rowKey={(r) => r.payroll_run_id}
        onRowClick={(r) => navigate(`/hr/payroll/runs/${r.payroll_run_id}`)}
        empty={{ title: q || status ? tr("No run matches that") : tr("No payroll runs yet") }}
      />
      <Pagination page={runs.page} pageSize={runs.pageSize} total={runs.total} onPageChange={setPage} />
    </div>
  );
}

/* ── New run ──────────────────────────────────────────────────────────────── */

function NewRunForm({ onClose, onSaved }: { onClose: () => void; onSaved: (id: string) => void }) {
  const { rows: all } = useList<Entity>("/entities");
  // Only a company whose payroll Praxis knows is offered (PAY-41).
  const entities = React.useMemo(() => all?.filter((en) => !foreignPayroll(en)), [all]);
  const [entityId, setEntityId] = React.useState("");
  const [period, setPeriod] = React.useState(thisMonth);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // One entity is the common case: pick it rather than ask.
  React.useEffect(() => {
    if (!entityId && entities && entities.length === 1) setEntityId(entities[0].entity_id);
  }, [entities, entityId]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const run = await api.createPayrollRun({ entity_id: entityId, period_code: period });
      onSaved(run.payroll_run_id);
      onClose();
    } catch (err) {
      setError(payrollErrMsg(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={tr("New Payroll Run")}
      description={tr("One run per entity per month. A month that was rejected is opened again.")}
    >
      <form className="space-y-4" onSubmit={submit}>
        <Field label={tr("Entity")} required>
          <Select value={entityId} onChange={(e) => setEntityId(e.target.value)}>
            <option value="">{tr("Choose an entity")}</option>
            {(entities || []).map((en) => (
              <option key={en.entity_id} value={en.entity_id}>
                {entityName(en)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={tr("Month")} required>
          <MonthSelect value={period} onChange={setPeriod} from={addMonths(thisMonth(), -24)} to={addMonths(thisMonth(), 2)} />
        </Field>
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button type="submit" loading={busy} disabled={!entityId || !period || busy}>
            {tr("Create Run")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/* ── the page ─────────────────────────────────────────────────────────────── */

export function PayrollPage() {
  const can = useCan("MOD-17");
  const navigate = useNavigate();
  const [tab, setTab] = useUrlTab(PAYROLL_TABS, "current");
  const [creatingRun, setCreatingRun] = React.useState(false);
  const [creatingDeduction, setCreatingDeduction] = React.useState<RecordMode | null>(null);
  const [ratesOpen, setRatesOpen] = React.useState(false);

  const write =
    tab === "deductions"
      ? can("approve") && (
          // Two doors, because the two jobs ask for different things: an
          // advance is a schedule the employee agreed, a deduction is an
          // event with a reason and the paper behind it.
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setCreatingDeduction("deduction")}>
              {tr("Record a Deduction")}
            </Button>
            <Button onClick={() => setCreatingDeduction("advance")}>{tr("Record an Advance")}</Button>
          </div>
        )
      : can("create") && (
          <Button variant={tab === "current" ? "outline" : "default"} onClick={() => setCreatingRun(true)}>
            {tr("New Run")}
          </Button>
        );
  // Rates is a read: everyone who opens Payroll sees the rates in use (PAY-06).
  const action = (
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" onClick={() => setRatesOpen(true)}>
        {tr("Rates")}
      </Button>
      {write}
    </div>
  );

  return (
    <section className={shell}>
      <PageHeader
        eyebrow={<HubCrumb area="People & HR" to="/hr" />}
        title={tr("Payroll")}
        description={tr(
          "The month's run for each entity, every past run, and everything taken from net pay. Taxes and CNPS follow the CGI and the CNPS rates in force for the month.",
        )}
        action={action}
      />
      <HubTabs />
      <div className="mb-4">
        <SectionTabs
          label={tr("Payroll sections")}
          value={tab}
          onChange={setTab}
          tabs={PAYROLL_TABS.map((t) => ({ value: t, label: tr(TAB_LABEL[t]) }))}
        />
      </div>
      {tab === "current" && <CurrentRun onCreate={() => setCreatingRun(true)} />}
      {tab === "history" && <RunHistory />}
      {tab === "deductions" && (
        <DeductionsTab creating={creatingDeduction} onCreatingChange={setCreatingDeduction} />
      )}
      <PayrollRatesModal open={ratesOpen} onClose={() => setRatesOpen(false)} />
      {creatingRun && (
        <NewRunForm
          onClose={() => setCreatingRun(false)}
          onSaved={(id) => navigate(`/hr/payroll/runs/${id}`)}
        />
      )}
    </section>
  );
}

export default PayrollPage;
