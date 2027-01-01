/**
 * Contracts: the register. A row opens the contract, and every step of its life
 * (DRAFT → ISSUED → SIGNED → ENDED), its paper and its signed copy are on that
 * page (owner, 31/12/2026: no action buttons on a row).
 */
import { useListFilters } from "@/lib/use-list-filters";
import { pageShell } from "@/lib/layout";
import { tr, trc, tv } from "@/lib/i18n";
import * as React from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { StateTiles } from "@/components/state-tiles";
import { SearchField } from "@/components/ui/search-field";
import { useRecordRefresh } from "@/lib/use-record-refresh";
import { useRegister } from "@/lib/use-register";
import { useResource } from "@/lib/use-resource";
import { PAGE_SIZE } from "./my-hr-paged-state";
import { dateFmt } from "@/lib/format";
import * as api from "@/lib/hr-api";
import { eachContract, groupContracts, type ContractGroup } from "./contracts-grouping";
import { behindLabel, endsOn, kindName } from "./contract-state";
import { ContractStatus } from "./contract-status";
import { NewContractForm } from "./new-contract";
import { AccessLink } from "@/components/ui/access-link";
import { useCan } from "@/lib/route-access";
import { PeopleViews } from "./section-view-switch";

const shell = pageShell.wide;

/**
 * What lapses soon.
 *
 * A fixed term that expires unnoticed is an employee working without a
 * contract; a probation that passes unnoticed is a confirmation nobody made —
 * and in most jurisdictions silence confirms them, so the deadline the employer
 * needed to act before goes by and the decision is made by default. Neither was
 * visible anywhere until 0700, because nothing had ever read `end_on`.
 *
 * Rendered as a strip rather than a table: it is a prompt to act, and it should
 * cost no vertical space at all on the common day when nothing is lapsing.
 */
const PROMPT_ROWS = 6;

function LapsingPanel({
  data,
  onOpen,
}: {
  data: Awaited<ReturnType<typeof api.lapsingContracts>> | null;
  /** By id, not by row: the contract that lapses need not be on the page in hand. */
  onOpen: (contractId: string) => void;
}) {
  const [all, setAll] = React.useState(false);
  if (!data) return null;
  const items = [
    // Past its end and still open: it stays here until HR renews or ends it (PEO-15).
    ...(data.past_end || []).map((l) => ({ ...l, what: "past" as const })),
    ...data.probation.map((l) => ({ ...l, what: "probation" as const })),
    ...data.expiring.map((l) => ({ ...l, what: "expires" as const })),
  ].sort((a, b) => a.days_left - b.days_left);
  if (!items.length) return null;
  const more = items.length - PROMPT_ROWS;

  return (
    <div className="mb-4 flex flex-col gap-2">
      {(all ? items : items.slice(0, PROMPT_ROWS)).map((l) => {
        const text =
          l.what === "past"
            ? tv("Ended on {{date}}, not renewed or closed", { date: dateFmt(l.end_on) })
            : l.what === "probation"
              ? tv("Probation ends on {{date}}", { date: dateFmt(l.probation_ends_on) })
              : tv("Ends on {{date}}", { date: dateFmt(l.end_on) });
        return (
          <div
            key={`${l.hr_contract_id}-${l.what}`}
            className="lux-card flex flex-wrap items-center justify-between gap-3 px-4 py-2 text-sm"
          >
            <span>
              <span className="font-medium text-foreground">{l.employee_name ? `${l.employee_name}:` : ""}</span>{" "}
              <span className="text-muted-foreground">{text}</span>
            </span>
            <div className="flex items-center gap-2">
              <Pill tone={l.days_left <= 7 ? "bad" : "warn"}>
                {l.what === "past"
                  ? tr("Past Its End")
                  : l.days_left === 0
                    ? tr("Today")
                    : l.days_left === 1
                      ? tr("1 day")
                      : tv("{{n}} days", { n: l.days_left })}
              </Pill>
              <Button size="sm" variant="outline" onClick={() => onOpen(l.hr_contract_id)}>
                {tr("Open")}
              </Button>
            </div>
          </div>
        );
      })}
      {more > 0 && (
        <button
          type="button"
          aria-expanded={all}
          onClick={() => setAll((v) => !v)}
          className="self-start text-xs text-muted-foreground underline-offset-2 hover:underline"
        >
          {all ? tr("Show Less") : tv("Show {{n}} More", { n: more })}
        </button>
      )}
    </div>
  );
}

export function ContractsPage() {
  const can = useCan("MOD-12");
  /*
   * READ A PAGE OF ENGAGEMENTS AT A TIME. Unpaged, this was the newest fifty
   * contract rows, so a renewal could be on the screen while the term it
   * replaced was not, and the fifty-first contract could not be found at all.
   * A page counts people-and-kind (one row each, earlier terms behind it), and
   * brings every term of each, so a renewal never leaves the term it replaced.
   */
  const find = useListFilters(["status"]);
  const rows = useRegister<api.Contract>("/contracts", find.asked, { opensBy: "-effective_on", pageSize: PAGE_SIZE, bringForward: false, pageInAddress: true });
  // The two dates nothing has ever read (0700). Asked for once, above the
  // table, because "six contracts lapse this month" is the thing somebody
  // opening this screen most needs to know and it was previously unanswerable.
  const lapsing = useResource(() => api.lapsingContracts(60), []);
  const navigate = useNavigate();
  const [creating, setCreating] = React.useState(false);
  const refresh = useRecordRefresh([]);
  /** Opening a contract is a NAVIGATION now, not a dialog. A four-page
   *  document does not fit in one, and a contract needs an address: a URL you
   *  can send, a page that survives a refresh, and a route the shell can
   *  permission-filter. See features/hr/contract-page. */
  const openContract = React.useCallback(
    (contractId: string) => navigate(`/hr/contracts/${contractId}`),
    [navigate],
  );
  const [open, setOpen] = React.useState<Set<string>>(() => new Set());

  // The totals count contracts, the folded ones too. Pressed, one leaves those
  // very contracts, each on a row, so its figure is what is on the screen.
  const { status } = find.asked;
  const groups = React.useMemo(() => (status ? eachContract : groupContracts)(rows.rows), [rows.rows, status]);
  /** Which group each contract belongs to, and whether it is a superseded
   *  term — the two things the cell renderers need and a row does not carry. */
  const meta = React.useMemo(() => {
    const m = new Map<string, { group: ContractGroup; isHistory: boolean }>();
    for (const g of groups) {
      m.set(g.head.hr_contract_id, { group: g, isHistory: false });
      for (const h of g.history) m.set(h.hr_contract_id, { group: g, isHistory: true });
    }
    return m;
  }, [groups]);
  /** Head rows, each followed by its earlier terms while the row is open. */
  const visible = React.useMemo(
    () =>
      groups.flatMap((g) =>
        open.has(g.key) ? [g.head, ...g.history] : [g.head],
      ),
    [groups, open],
  );
  const toggle = (key: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  const cols: Column<api.Contract>[] = [
    {
      key: "emp",
      label: tr("Employee"),
      render: (c) => {
        const m = meta.get(c.hr_contract_id);
        if (m?.isHistory)
          return (
            <span className="flex items-center gap-2 pl-4 text-muted-foreground">
              <span aria-hidden>↳</span>
              {/* A renewal still being drafted is not a term anybody has had. */}
              <span>{c.status === "DRAFT" ? tr("Draft") : tr("Earlier term")}</span>
            </span>
          );
        return <span className="font-medium text-foreground">{c.employee_name || ""}</span>;
      },
    },
    {
      key: "kind",
      label: tr("Contract"),
      render: (c) => {
        const m = meta.get(c.hr_contract_id);
        const behind = (!m?.isHistory && m?.group.history) || [];
        const isOpen = m ? open.has(m.group.key) : false;
        return (
          <span className="flex flex-col items-start gap-0.5 text-muted-foreground">
            <span>{kindName(c.kind)}</span>
            {c.doc_number && <span className="num text-xs">{c.doc_number}</span>}
            {/* Beside the name it would be a button inside the button that opens the row. */}
            {behind.length > 0 && m && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  toggle(m.group.key);
                }}
                aria-expanded={isOpen}
                className="text-xs underline-offset-2 hover:underline"
              >
                {isOpen ? tr("Hide") : tr("Show")} {behindLabel(behind)}
              </button>
            )}
          </span>
        );
      },
    },
    {
      key: "eff",
      label: tr("Effective"),
      sort: "effective_on",
      render: (c) => (
        <span className="num text-muted-foreground">
          {dateFmt(c.effective_on)}
        </span>
      ),
    },
    {
      key: "end",
      label: tr("Ends"),
      sort: "ends_on",
      sortAs: "due",
      render: (c) => (
        <span className="num text-muted-foreground">{endsOn(c) ? dateFmt(endsOn(c)) : ""}</span>
      ),
    },
    {
      key: "status",
      label: tr("Status"),
      render: (c) => (
        <span className="flex flex-wrap items-center gap-1.5">
          <ContractStatus contract={c} />
          {c.pdf_vault_id && <Pill tone="ok">{tr("Signed on file")}</Pill>}
        </span>
      ),
    },
  ];

  return (
    <section className={shell}>
      <PageHeader
        eyebrow={<HubCrumb area="People & HR" to="/hr" />}
        title={tr("Contracts")}
        description={tr("Issue and progress employee contracts through their lifecycle.")}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <AccessLink to="/hr/contracts/configure" className="btn-surface inline-flex h-10 items-center rounded-[11px] px-[17px] text-[13px] font-semibold">
              {tr("Configure")}
            </AccessLink>
            {can("create") && <Button onClick={() => setCreating(true)}>{tr("New Contract")}</Button>}
          </div>
        }
      />
      <HubTabs />{" "}
      <PeopleViews />
      <LapsingPanel data={lapsing.data} onOpen={openContract} />
      <StateTiles
        value={status}
        onPick={(picked) => find.set("status", picked)}
        tiles={[
          { value: "", label: tr("Contracts"), count: rows.figure("all") },
          { value: "DRAFT", label: tr("Drafts"), count: rows.figure("draft") },
          { value: "ISSUED", label: tr("Issued"), count: rows.figure("issued"), tone: "info" },
          { value: "SIGNED", label: trc("Signed", "count"), count: rows.figure("signed"), tone: "ok" },
          { value: "ENDED", label: trc("Ended", "contracts"), count: rows.figure("ended") },
        ]}
      />
      <SearchField {...find.search} label={tr("Search contracts")} placeholder={tr("Search by name, title or number…")} className="mb-3 sm:max-w-sm" />
      <DataList
        {...rows.table}
        columns={cols}
        rows={rows.rows === null ? null : visible}
        rowKey={(c) => c.hr_contract_id}
        onRowClick={(c) => openContract(c.hr_contract_id)}
        empty={
          find.narrowed
            ? { title: tr("No contract matches that.") }
            : {
                title: tr("No contracts"),
                hint: tr("Draft a contract to get started."),
              }
        }
      />
      {creating && (
        <NewContractForm
          onClose={() => setCreating(false)}
          onCreated={(c) => {
            setCreating(false);
            refresh();
            openContract(c.hr_contract_id);
          }}
        />
      )}
    </section>
  );
}

export default ContractsPage;
