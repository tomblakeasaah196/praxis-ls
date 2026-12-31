/**
 * Sales & CRM › Leads: the open pipeline, one row per company
 * (doc/SALES_CRM_LEAN_REVAMP_GUIDE.md §3.2, owner decisions D2, D3, D4;
 * ENG-07: a client is here only while something is open on it, otherwise it
 * is in Master Data › Clients, one click away under ⋯).
 *
 * Desktop first (D1): a split pane, the list on the left and the company's 360
 * on the right; on a phone the record opens in a sheet over the list. A
 * List | Board toggle swaps the list for the board of requests (desktop only).
 *
 * THE LIST IS PAGED AND FILTERED ON THE SERVER (gap 10). A chip (All, always,
 * then Mine, Prospects, Clients; Archived is under ⋯: owner 17/12/2026), a tile (Due Today, Overdue, Open Value, each also a filter) and
 * a search (company, contact, email, phone, or a request's reference) go to
 * `GET /leads`, which answers one page, its total and the three tiles over the
 * same set, so a tile never disagrees with the rows under it.
 *
 * The settings button beside Capture Lead opens Task Settings (LED-09): who a
 * new lead is sent to is one of its lines. For whoever may change them there,
 * a person who may approve in My Workspace (MOD-00A `approve`).
 */
import * as React from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { tabStep } from "@/lib/pressed-tab";
import { pageShell } from "@/lib/layout";
import { tr, tv } from "@/lib/i18n";
import { useListOrder } from "@/lib/list-order";
import { useResource } from "@/lib/use-resource";
import { money, moneyCompact, num } from "@/lib/format";
import { useCan, useCanOpenRoute } from "@/lib/route-access";
import { isDesktopNow, useIsDesktop } from "@/lib/use-media-query";
import { PageHeader } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Chips } from "@/components/ui/chips";
import { Segmented } from "@/components/ui/segmented";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { SplitPane } from "@/components/ui/split-pane";
import { IndexList, IndexPane } from "@/components/ui/index-pane";
import { IndexRow } from "@/components/ui/index-row";
import { SortControl } from "@/components/list-order";
import { Pill } from "@/components/ui/pill";
import { Pagination } from "@/components/ui/pagination";
import { MoreMenu } from "@/components/ui/more-menu";
import { DropdownItem } from "@/components/ui/dropdown-menu";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import { listLeads, VIEW_LABEL, type LeadListQuery, type LeadRow, type LeadView } from "@/lib/lead-api";
import { lead as leadShape } from "@shared";
import { CaptureLeadDialog } from "./lead-capture";
import { DueDate } from "./due-date";
import { LeadRecordView } from "./lead-360";
import { LeadsBoard } from "./leads-board";
import { TaskSettingsDialog } from "@/features/workspace/tasks/task-settings";
import { PageSettingsButton } from "@/components/page-settings-button";
import { DEFAULT_LEAD_VIEW, emptyViewHint, nothingAnywhere, otherLeadViews } from "./leads-view-memory";
import { useRequestCompany, type RequestCompany } from "./request-company";

const PAGE = 50;
const VIEWS = leadShape.VIEWS as readonly LeadView[];
/** The chips: every view but Archived, which is under ⋯ beside the search. */
const viewOptions = () => VIEWS.filter((v) => v !== "archived").map((v) => ({ value: v, label: tr(VIEW_LABEL[v]) }));
type Mode = "list" | "board";

/** Search as you type, sent once the typing pauses. */
function useDebounced(value: string, ms = 300) {
  const [out, setOut] = React.useState(value);
  React.useEffect(() => {
    const h = window.setTimeout(() => setOut(value), ms);
    return () => window.clearTimeout(h);
  }, [value, ms]);
  return out;
}

function LeadIndexRow({ r, selected, onOpen, moneyVisible }: { r: LeadRow; selected: boolean; onOpen: () => void; moneyVisible: boolean }) {
  const value = moneyVisible && Number(r.open_value || 0) > 0 ? moneyCompact(Number(r.open_value), r.open_currency || "XAF") : null;
  return (
    <IndexRow selected={selected} onClick={onOpen} changedAt={r.changed_at} className="items-center gap-2">
      {/* No avatar: a company is only ever its initial here, and the room is
          the next step's (owner 17/12/2026). */}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate font-medium">{r.company_name}</span>
          <Pill tone={r.is_client ? "ok" : "blue"} className="shrink-0">
            {r.is_client ? tr("Client") : tr("Prospect")}
          </Pill>
        </span>
        <span className="flex min-w-0 items-center justify-between gap-2 text-xs text-muted-foreground">
          {r.status === "ARCHIVED" ? (
            <span>{tr("Archived")}</span>
          ) : r.next_step_due_at ? (
            <span className="min-w-0 truncate">
              <DueDate at={r.next_step_due_at} /> {r.next_step_action ? `· ${r.next_step_action}` : ""}
            </span>
          ) : (
            <span>{tr("No next step")}</span>
          )}
          {value ? <span className="num shrink-0">{value}</span> : null}
        </span>
      </span>
    </IndexRow>
  );
}

export function LeadsPage() {
  const can = useCan("MOD-20");
  const canSettings = useCan("MOD-00A")("approve");
  const navigate = useNavigate();
  const isDesktop = useIsDesktop();
  const [params, setParams] = useSearchParams();
  const mode: Mode = params.get("view") === "board" && isDesktop ? "board" : "list";
  // Always All first; Mine is one click (owner 17/12/2026).
  const [view, setView] = React.useState<LeadView>(DEFAULT_LEAD_VIEW);
  const canOpen = useCanOpenRoute();
  const [due, setDue] = React.useState<"" | "today" | "overdue">("");
  const [hasValue, setHasValue] = React.useState(false);
  const [search, setSearch] = React.useState("");
  const [page, setPage] = React.useState(0);
  const [selId, setSelId] = React.useState<string | null>(null);
  const [capture, setCapture] = React.useState(false);
  const [settings, setSettings] = React.useState(false);
  const q = useDebounced(search);

  // A new filter starts at the first page.
  React.useEffect(() => setPage(0), [view, due, hasValue, q]);

  // The soonest next step first; what was archived, the latest first.
  const archived = view === "archived";
  const { sort, ...order } = useListOrder("/leads", archived ? "" : "next_step_due_at", {
    opensAs: archived ? tv("{{what}}, Newest First", { what: tr("Archived") }) : undefined,
    also: [
      { by: "next_step_due_at", label: tr("Next Step"), as: "due" },
      { by: "name", label: tr("Company"), as: "name" },
    ],
    restart: () => setPage(0),
  });
  const query: LeadListQuery = { view, due, has_value: hasValue, q, sort, limit: PAGE, offset: page * PAGE };
  const res = useResource(() => listLeads(query), [view, due, hasValue, q, sort, page]);
  const rows = res.data?.rows ?? null;
  const tiles = res.data?.tiles ?? null;
  const moneyVisible = Boolean(tiles?.money_visible);

  // E2E-45: `?request=` with no company chosen (a reload, a link) opens the
  // request's OWN company, which may be on another page of the list or outside
  // the chip, on a phone too: somebody asked for it.
  const requestId = params.get("request");
  const { company: asked, asking } = useRequestCompany(selId ? null : requestId);
  const [named, setNamed] = React.useState<RequestCompany | null>(null);
  const openCompany = React.useCallback((c: RequestCompany) => {
    setNamed(c);
    setSelId(c.lead_id);
  }, []);

  // Otherwise open the first company once the list arrives, on a desktop, so the
  // right pane is never an empty frame. On a phone the record is a sheet, and
  // opening one unasked would cover the list.
  const askedId = asked?.lead_id || null;
  React.useEffect(() => {
    if (selId || asking) return;
    if (askedId && asked) openCompany(asked);
    else if (rows && rows.length && isDesktopNow()) openCompany(rows[0]);
    // `asked` is a new object on every render; its id is what decides.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, selId, asking, askedId]);

  const closeCompany = () => {
    setSelId(null);
    // Its request goes with it, or closing the company would open it again.
    if (requestId)
      setParams(
        (prev) => {
          const p = new URLSearchParams(prev);
          p.delete("request");
          return p;
        },
        { replace: true },
      );
  };

  const setMode = (m: Mode) =>
    m !== mode &&
    setParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        if (m === "board") p.set("view", "board");
        else p.delete("view");
        return p;
      },
      tabStep(),
    );

  // CRM-02: an empty view counts the others under the same filters, so it can
  // say where the companies are instead of reading as "no leads at all".
  const isEmpty = rows !== null && rows.length === 0;
  const others = otherLeadViews(view, VIEWS);
  const elsewhere = useResource(
    async () => {
      if (!isEmpty) return {};
      const totals = await Promise.all(
        others.map((v) => listLeads({ view: v, due, has_value: hasValue, q, limit: 1, offset: 0 }).then((r) => r.total)),
      );
      return Object.fromEntries(others.map((v, i) => [v, totals[i]])) as Partial<Record<LeadView, number>>;
    },
    [isEmpty, view, due, hasValue, q],
  );
  const viewHint = isEmpty && elsewhere.data ? emptyViewHint(view, elsewhere.data, others) : null;
  const noFilters = !due && !hasValue && !q;
  // All Open keeps its own empty state (Capture Lead); a narrower view says it is empty everywhere.
  const emptyEverywhere = isEmpty && noFilters && view !== "open" && nothingAnywhere(elsewhere.data, others);

  const selected: RequestCompany | null = rows?.find((r) => r.lead_id === selId) || (named && named.lead_id === selId ? named : null);
  const filtered = view !== "open" || !!due || hasValue || !!q;

  return (
    <section className={pageShell.wide}>
      <PageHeader
        eyebrow={<HubCrumb area="Sales & CRM" to="/sales" />}
        title={tr("Leads")}
        description={tr("The open pipeline: every prospect, and each client with something open. Every open company has a dated next step.")}
        action={
          <div className="flex flex-wrap items-center gap-2">
            {can("create") && <Button onClick={() => setCapture(true)}>{tr("Capture Lead")}</Button>}
            {canSettings && <PageSettingsButton label={tr("Task Settings")} onClick={() => setSettings(true)} />}
          </div>
        }
      />
      <TaskSettingsDialog open={settings && canSettings} onClose={() => setSettings(false)} />
      <HubTabs />

      <div className="mb-3 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <Chips label={tr("Filter Companies")} value={view} options={viewOptions()} onChange={(v) => setView(v as LeadView)} />
          {view === "archived" ? (
            <Button variant="outline" size="sm" onClick={() => setView(DEFAULT_LEAD_VIEW)}>
              {tr("Archived")} ✕
            </Button>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          <Input
            aria-label={tr("Search companies")}
            placeholder={tr("Company, contact, phone or reference")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="lg:w-72"
          />
          {isDesktop ? (
            <Segmented
              label={tr("View")}
              value={mode}
              onChange={setMode}
              options={[
                { value: "list", label: tr("List") },
                { value: "board", label: tr("Board") },
              ]}
            />
          ) : null}
          <MoreMenu label={tr("More Views")}>
            <DropdownItem onSelect={() => setView("archived")}>{tr("Archived")}</DropdownItem>
            {canOpen("/master/clients") ? <DropdownItem to="/master/clients">{tr("All Clients")}</DropdownItem> : null}
          </MoreMenu>
        </div>
      </div>

      <KpiRow>
        <KpiTile
          label={tr("Due Today")}
          value={num(tiles?.due_today ?? 0)}
          tone={due === "today" ? "warn" : "accent"}
          onClick={() => setDue(due === "today" ? "" : "today")}
        />
        <KpiTile
          label={tr("Overdue")}
          value={num(tiles?.overdue ?? 0)}
          tone={due === "overdue" || (tiles?.overdue ?? 0) > 0 ? "bad" : "accent"}
          onClick={() => setDue(due === "overdue" ? "" : "overdue")}
        />
        {moneyVisible ? (
          <KpiTile
            label={tr("Open Value")}
            value={tiles?.open_value != null ? money(tiles.open_value, tiles.open_currency || "XAF") : tr("None")}
            tone={hasValue ? "ok" : "accent"}
            onClick={() => setHasValue(!hasValue)}
          />
        ) : null}
      </KpiRow>

      <div className="mt-4">
        {mode === "board" ? (
          <LeadsBoard q={q} moneyVisible={moneyVisible} />
        ) : res.error ? (
          <ErrorState message={res.error} />
        ) : (
          <SplitPane
            storageKey="sales.leads"
            label={tr("Company List Width")}
            defaultSize={320}
            min={240}
            max={520}
            activeKind={tr("Company")}
            active={!!selected}
            recordKey={selId}
            onClose={closeCompany}
            sheetTitle={selected ? selected.company_name : null}
          >
            <IndexPane>
              <SortControl order={order} />
              <IndexList>
                {rows === null ? (
                  <LoadingRow label={tr("Loading…")} />
                ) : rows.length === 0 && viewHint ? (
                  <EmptyState
                    title={viewHint.title}
                    hint={viewHint.hint}
                    action={
                      <Button variant="outline" onClick={() => setView(viewHint.switchTo)}>
                        {viewHint.switchLabel}
                      </Button>
                    }
                  />
                ) : rows.length === 0 && emptyEverywhere ? (
                  <EmptyState
                    title={tv("Nothing in {{view}}", { view: tr(VIEW_LABEL[view]) })}
                    hint={tr("No companies in any view yet.")}
                    action={can("create") ? <Button onClick={() => setCapture(true)}>{tr("Capture Lead")}</Button> : undefined}
                  />
                ) : rows.length === 0 ? (
                  <EmptyState
                    title={filtered ? tr("No companies match") : tr("The pipeline is empty")}
                    action={
                      filtered ? (
                        <Button
                          variant="outline"
                          onClick={() => {
                            setView("open");
                            setDue("");
                            setHasValue(false);
                            setSearch("");
                          }}
                        >
                          {tr("Show All")}
                        </Button>
                      ) : can("create") ? (
                        <Button onClick={() => setCapture(true)}>{tr("Capture Lead")}</Button>
                      ) : undefined
                    }
                  />
                ) : (
                  rows.map((r) => (
                    <LeadIndexRow key={r.lead_id} r={r} selected={r.lead_id === selId} onOpen={() => openCompany(r)} moneyVisible={moneyVisible} />
                  ))
                )}
              </IndexList>
              <Pagination page={page} pageSize={PAGE} total={res.data?.total} onPageChange={setPage} />
            </IndexPane>
            {selected ? (
              <LeadRecordView
                key={selected.lead_id}
                leadId={selected.lead_id}
                placeholder={{ title: selected.company_name }}
                onChanged={res.reload}
                onOtherCompany={openCompany}
              />
            ) : (
              <EmptyState title={rows && rows.length ? tr("Pick a company from the list.") : tr("No company open")} />
            )}
          </SplitPane>
        )}
      </div>

      <CaptureLeadDialog
        open={capture}
        onClose={() => setCapture(false)}
        onOpenLead={(id) => {
          res.reload();
          navigate(`/sales/leads/${id}`);
        }}
      />
    </section>
  );
}
