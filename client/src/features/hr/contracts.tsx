/**
 * Contracts: issue a contract to an employee and move it DRAFT → ISSUED →
 * SIGNED → ENDED. Every step asks first, with the question the contract's own
 * page asks (use-contract-steps), and is offered only when the server would
 * take it (contract-state).
 */
import { pageShell } from "@/lib/layout";
import { tr, tv } from "@/lib/i18n";
import * as React from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { DocButton } from "@/components/doc-button";
import { Pill } from "@/components/ui/pill";
import { ErrorState } from "@/components/ui/states";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { TransitionButtons } from "@/components/ui/workflow";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { useToast } from "@/components/ui/toast";
import { useResource, useListPaged } from "@/lib/use-resource";
import { useDebounced } from "@/lib/use-debounced";
import { Input } from "@/components/ui/input";
import { Pagination } from "@/components/ui/pagination";
import { PAGE_SIZE } from "./my-hr-paged-state";
import { dateFmt } from "@/lib/format";
import * as api from "@/lib/hr-api";
import { groupContracts, type ContractGroup } from "./contracts-grouping";
import { UploadSigned } from "./contract-upload";
import { behindLabel, canRenew, endsOn, kindName, takesSignedCopy, type ContractStep } from "./contract-state";
import { ContractStatus } from "./contract-status";
import { NewContractForm } from "./new-contract";
import { useContractSteps } from "./use-contract-steps";
import { ContractRefusal, contractBox } from "./contract-refusal";
import { AccessLink } from "@/components/ui/access-link";
import { useCan, useCanMove } from "@/lib/route-access";
import { transitionActions } from "@praxis/shared";
import { PeopleViews } from "./section-view-switch";

const shell = pageShell.wide;
const TRANSITIONS: Record<string, ContractStep[]> = {
  DRAFT: ["ISSUED"],
  ISSUED: ["SIGNED", "ENDED"],
  SIGNED: ["ENDED"],
  ENDED: [],
};
const STATUS_LABEL: Record<string, string> = {
  ISSUED: "Issue Contract",
  SIGNED: "Mark Signed",
  ENDED: "End",
};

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
  // A status move asks for a different grant per target state. The map is the
  // one the route mounts, so only the moves this role may make are offered.
  const mayMove = useCanMove("MOD-12", transitionActions.contractStatus);
  /*
   * READ A PAGE OF ENGAGEMENTS AT A TIME. Unpaged, this was the newest fifty
   * contract rows, so a renewal could be on the screen while the term it
   * replaced was not, and the fifty-first contract could not be found at all.
   * A page counts people-and-kind (one row each, earlier terms behind it), and
   * brings every term of each, so a renewal never leaves the term it replaced.
   */
  const [term, setTerm] = React.useState("");
  const [page, setPage] = React.useState(0);
  const q = useDebounced(term.trim(), 300);
  React.useEffect(() => setPage(0), [q]);
  const rows = useListPaged<api.Contract>("/contracts", { page, pageSize: PAGE_SIZE, q });
  // The two dates nothing has ever read (0700). Asked for once, above the
  // table, because "six contracts lapse this month" is the thing somebody
  // opening this screen most needs to know and it was previously unanswerable.
  const lapsing = useResource(() => api.lapsingContracts(60), []);
  const navigate = useNavigate();
  const [creating, setCreating] = React.useState(false);
  /** Opening a contract is a NAVIGATION now, not a dialog. A four-page
   *  document does not fit in one, and a contract needs an address: a URL you
   *  can send, a page that survives a refresh, and a route the shell can
   *  permission-filter. See features/hr/contract-page. */
  const openContract = React.useCallback(
    (contractId: string) => navigate(`/hr/contracts/${contractId}`),
    [navigate],
  );
  const steps = useContractSteps();
  const toast = useToast();
  // The scan is filed in the Library and then tied to the contract: two rights,
  // both asked for before the button, so a refusal cannot leave a file tied to
  // nothing (PEO-14).
  const canUpload = can("edit") && can("create", "MOD-64");
  const [open, setOpen] = React.useState<Set<string>>(() => new Set());

  const groups = React.useMemo(() => groupContracts(rows.rows), [rows.rows]);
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

  async function step(c: api.Contract, to: ContractStep) {
    if (!(await steps.run(to, c))) return;
    rows.reload();
    // What was ended, renewed or marked signed may leave or join the prompts.
    lapsing.reload();
  }

  /**
   * Renewal (10708). A NEW draft contract supersedes this one: terms carried,
   * dates defaulting to the day after the term ends, same length. Straight onto
   * the renewal's own page, where the next thing to do happens: checking it
   * against the new dates. A contract has one renewal at a time, so asking
   * again opens the one that is there.
   */
  async function renew(c: api.Contract) {
    const renewed = await steps.run("RENEW", c);
    if (!renewed) return;
    if (renewed.already_renewed) toast.info(tr("This contract already has a renewal. It is open now."));
    navigate(`/hr/contracts/${renewed.hr_contract_id}`);
  }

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
        const behind = m?.group.history || [];
        const isOpen = m ? open.has(m.group.key) : false;
        return (
          <span className="flex flex-col items-start gap-0.5">
            <span className="font-medium text-foreground">
              {c.employee_name || ""}
            </span>
            {behind.length > 0 && m && (
              <button
                type="button"
                onClick={() => toggle(m.group.key)}
                aria-expanded={isOpen}
                className="text-xs text-muted-foreground underline-offset-2 hover:underline"
              >
                {isOpen ? tr("Hide") : tr("Show")} {behindLabel(behind)}
              </button>
            )}
          </span>
        );
      },
    },
    {
      key: "kind",
      label: tr("Contract"),
      render: (c) => (
        <span className="flex flex-col gap-0.5 text-muted-foreground">
          <span>{kindName(c.kind)}</span>
          {c.doc_number && <span className="num text-xs">{c.doc_number}</span>}
        </span>
      ),
    },
    {
      key: "eff",
      label: tr("Effective"),
      render: (c) => (
        <span className="num text-muted-foreground">
          {dateFmt(c.effective_on)}
        </span>
      ),
    },
    {
      key: "end",
      label: tr("Ends"),
      render: (c) => (
        <span className="num text-muted-foreground">{endsOn(c) ? dateFmt(endsOn(c)) : ""}</span>
      ),
    },
    {
      key: "status",
      label: tr("Status"),
      render: (c) => <ContractStatus contract={c} />,
    },
    {
      key: "_a",
      label: "",
      render: (c) => (
        <div className="flex items-center justify-end gap-2">
          {c.pdf_vault_id && <Pill tone="ok">{tr("Signed on file")}</Pill>}
          {/* The document states the pay, so it is not offered to a role that does not see it. */}
          {!c.pay_hidden && (
            <DocButton
              docType="EMPLOYMENT_CONTRACT"
              id={c.hr_contract_id}
              title={c.employee_name || kindName(c.kind)}
              label={tr("View")}
            />
          )}
          {canUpload && takesSignedCopy(c) && <UploadSigned contract={c} onDone={rows.reload} />}
          {c.status === "DRAFT" && can("delete") && (
            <Button
              size="sm"
              variant="ghost"
              icon={null}
              loading={steps.isBusy("DELETE", c)}
              disabled={steps.busy}
              onClick={() => void step(c, "DELETE")}
            >
              {tr("Delete Draft")}
            </Button>
          )}
          {canRenew(c) && can("create") && (
            <Button
              size="sm"
              variant="outline"
              loading={steps.isBusy("RENEW", c)}
              disabled={steps.busy}
              onClick={() => void renew(c)}
            >
              {tr("Renew")}
            </Button>
          )}
          <TransitionButtons
            items={(TRANSITIONS[c.status] || []).filter(mayMove).map((s) => ({
              to: s,
              label: tr(STATUS_LABEL[s] || s),
              variant: s === "ENDED" ? "outline" : "default",
              loading: steps.isBusy(s, c),
            }))}
            onTransition={(s) => void step(c, s as ContractStep)}
          />
        </div>
      ),
    },
    {
      key: "_edit",
      label: "",
      /* Two different jobs behind one button.
       *
       * On a DRAFT it opens the TEXT — the thing that decides whether the
       * printed PDF has any clauses in it. Past that the wording is fixed, but
       * the TERMS are not: every contract signed before this existed has no
       * notice period and no probation date on the row, and recording what the
       * signed paper says is what puts it in front of the expiry watcher. */
      render: (c) => (
        <div className="flex justify-end">
          {/* The contract page itself is read-only without `edit` (MOD-12), so a reader is offered Open. */}
          {c.status === "DRAFT" && can("edit") ? (
            <Button size="sm" variant="outline" icon={null} onClick={() => openContract(c.hr_contract_id)}>
              {tr("Edit")}
            </Button>
          ) : (
            <Button size="sm" variant="outline" icon={null} onClick={() => openContract(c.hr_contract_id)}>
              {tr("Open")}
            </Button>
          )}
        </div>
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
      {steps.error && (
        <div className="mb-3">
          <ErrorState message={steps.error} />
        </div>
      )}
      {steps.refusal && (
        <div className="mb-3">
          <ContractRefusal
            missing={steps.refusal.missing}
            onField={(f) => navigate(contractBox(steps.refusal!.id, f))}
            onOpen={() => openContract(steps.refusal!.id)}
          />
        </div>
      )}
      {(q || rows.loading || rows.total > 0) && (
        <div className="mb-3">
          <Input
            type="search"
            aria-label={tr("Search contracts")}
            placeholder={tr("Search")}
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            className="w-full sm:w-64"
          />
        </div>
      )}
      <DataList
        columns={cols}
        rows={rows.rows === null ? null : visible}
        error={rows.error}
        loading={rows.loading}
        rowKey={(c) => c.hr_contract_id}
        empty={
          q
            ? { title: tr("No contract matches that.") }
            : {
                title: tr("No contracts"),
                hint: tr("Draft a contract to get started."),
              }
        }
      />
      <Pagination page={rows.page} pageSize={rows.pageSize} total={rows.total} onPageChange={setPage} />
      {creating && (
        <NewContractForm
          onClose={() => setCreating(false)}
          onCreated={(c) => {
            setCreating(false);
            openContract(c.hr_contract_id);
          }}
        />
      )}
      {steps.question}
    </section>
  );
}

export default ContractsPage;
