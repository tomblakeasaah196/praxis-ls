/**
 * Contracts — lifecycle workstation (replaces the CRUD table). Issue a contract
 * to an employee and move it DRAFT → ISSUED → SIGNED → ENDED. A signed/ended
 * contract is terminal for forward flow.
 */
import { pageShell } from "@/lib/layout";
import { tr, tv } from "@/lib/i18n";
import * as React from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { DocButton } from "@/components/doc-button";
import { Modal, Field, Select } from "@/components/ui/modal";
import { Pill, type Tone } from "@/components/ui/pill";
import { ErrorState } from "@/components/ui/states";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { TransitionButtons } from "@/components/ui/workflow";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { useResource, useList, useListPaged, errMsg } from "@/lib/use-resource";
import { useDebounced } from "@/lib/use-debounced";
import { Input } from "@/components/ui/input";
import { Pagination } from "@/components/ui/pagination";
import { PAGE_SIZE } from "./my-hr-paged-state";
import { dateFmt, enumLabel } from "@/lib/format";
import * as api from "@/lib/hr-api";
import { groupContracts, type ContractGroup } from "./contracts-grouping";
import { UploadSigned } from "./contract-upload";
import { CONTRACT_KINDS, KIND_LABEL } from "./contract-vocab";
import { AccessLink } from "@/components/ui/access-link";
import { useCan, useCanMove } from "@/lib/route-access";
import { transitionActions } from "@praxis/shared";
import { PeopleViews } from "./section-view-switch";

const shell = pageShell.wide;
const STATUS_TONE: Record<string, Tone> = {
  DRAFT: "mute",
  ISSUED: "blue",
  SIGNED: "ok",
  ENDED: "mute",
};
const TRANSITIONS: Record<string, string[]> = {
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

/** What a new contract can amend: one the person has been given. */
const AMENDABLE = new Set(["ISSUED", "SIGNED"]);

function NewContractForm({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (c: api.Contract) => void;
}) {
  const { rows: employees } = useList<{
    employee_id: string;
    full_name?: string;
  }>("/employees");
  const [f, setF] = React.useState({
    employee_id: "",
    kind: "EMPLOYMENT",
    language: "",
    effective_on: "",
    end_on: "",
    amends_contract_id: "",
  });
  const set = (k: keyof typeof f, v: string) => setF((s) => ({ ...s, [k]: v }));
  const amending = f.kind === "AMENDMENT";
  /* The person's contracts, read only when an amendment needs one picked. */
  const theirs = useResource(
    () =>
      amending && f.employee_id
        ? api.listContracts({ employee_id: f.employee_id })
        : Promise.resolve([] as api.Contract[]),
    [amending, f.employee_id],
  );
  const amendable = (theirs.data || []).filter((c) => AMENDABLE.has(c.status) && c.kind !== "AMENDMENT");
  React.useEffect(() => {
    // The newest one is almost always the one being changed.
    if (amending && !f.amends_contract_id && amendable[0]) set("amends_contract_id", amendable[0].hr_contract_id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [amending, amendable[0]?.hr_contract_id]);

  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const created = await api.createContract({
        employee_id: f.employee_id || undefined,
        kind: f.kind,
        language: f.language === "en" || f.language === "fr" ? f.language : undefined,
        effective_on: f.effective_on || undefined,
        end_on: amending ? undefined : f.end_on || undefined,
        amends_contract_id: amending ? f.amends_contract_id || undefined : undefined,
      });
      onCreated(created);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={tr("New Contract")}
      description={tr(
        "It starts as a draft with the company's wording for that kind and language, and opens in the editor.",
      )}
    >
      <form className="space-y-4" onSubmit={submit}>
        <Field label={tr("Employee")} required>
          <Select
            value={f.employee_id}
            onChange={(e) => setF((s) => ({ ...s, employee_id: e.target.value, amends_contract_id: "" }))}
          >
            <option value="">{tr("Choose a person")}</option>
            {(employees || []).map((d) => (
              <option key={d.employee_id} value={d.employee_id}>
                {d.full_name || d.employee_id}
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Kind")} required>
            <Select value={f.kind} onChange={(e) => set("kind", e.target.value)}>
              {CONTRACT_KINDS.map((k) => (
                <option key={k} value={k}>
                  {tr(KIND_LABEL[k])}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label={tr("Language")}
            about={tr(
              "The language the contract is written in. The clauses are stored in it, so the choice is about the text, not about printing.",
            )}
          >
            <Select value={f.language} onChange={(e) => set("language", e.target.value)}>
              <option value="">{tr("Company Default")}</option>
              <option value="en">English</option>
              <option value="fr">{tr("Français")}</option>
            </Select>
          </Field>
        </div>
        {amending && (
          <Field label={tr("Contract to Amend")} required>
            <Select
              value={f.amends_contract_id}
              disabled={!f.employee_id}
              onChange={(e) => set("amends_contract_id", e.target.value)}
            >
              <option value="">
                {f.employee_id && !theirs.loading && !amendable.length
                  ? tr("No issued contract to amend")
                  : tr("Choose a contract")}
              </option>
              {amendable.map((c) => (
                <option key={c.hr_contract_id} value={c.hr_contract_id}>
                  {[c.doc_number || tr(KIND_LABEL[c.kind || ""] || "Contract"), dateFmt(c.effective_on)]
                    .filter(Boolean)
                    .join(", ")}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={amending ? tr("Takes Effect On") : tr("Start Date")}>
            <DateField value={f.effective_on} onChange={(iso) => set("effective_on", iso)} />
          </Field>
          {!amending && (
            <Field label={tr("End Date")} about={tr("Leave it empty for an open-ended contract.")}>
              <DateField value={f.end_on} min={f.effective_on || undefined} onChange={(iso) => set("end_on", iso)} />
            </Field>
          )}
        </div>
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button
            type="submit"
            loading={busy}
            disabled={!f.employee_id || busy || (amending && !f.amends_contract_id)}
          >
            {tr("Create Draft")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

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
function LapsingPanel({
  data,
  onOpen,
}: {
  data: { expiring: api.LapsingContract[]; probation: api.LapsingContract[] } | null;
  /** By id, not by row: the contract that lapses need not be on the page in hand. */
  onOpen: (contractId: string) => void;
}) {
  if (!data) return null;
  const items = [
    ...data.probation.map((l) => ({ ...l, what: "probation ends" as const })),
    ...data.expiring.map((l) => ({ ...l, what: "expires" as const })),
  ].sort((a, b) => a.days_left - b.days_left);
  if (!items.length) return null;

  return (
    <div className="mb-4 flex flex-col gap-2">
      {items.slice(0, 6).map((l) => {
        return (
          <div
            key={`${l.hr_contract_id}-${l.what}`}
            className="lux-card flex flex-wrap items-center justify-between gap-3 px-4 py-2 text-sm"
          >
            <span>
              <span className="font-medium text-foreground">{l.employee_name ? `${l.employee_name}:` : ""}</span>{" "}
              <span className="text-muted-foreground">
                {l.what} {dateFmt(l.what === "expires" ? l.end_on : l.probation_ends_on)}
              </span>
            </span>
            <div className="flex items-center gap-2">
              <Pill tone={l.days_left <= 7 ? "bad" : "warn"}>
                {l.days_left === 0 ? tr("Today") : l.days_left === 1 ? tr("1 day") : tv("{{n}} days", { n: l.days_left })}
              </Pill>
              <Button size="sm" variant="outline" onClick={() => onOpen(l.hr_contract_id)}>
                {tr("Open")}
              </Button>
            </div>
          </div>
        );
      })}
      {items.length > 6 && (
        <p className="text-xs text-muted-foreground">
          …and {items.length - 6} more in the next 60 days.
        </p>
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
  const [busy, setBusy] = React.useState<string | null>(null);
  const [renewing, setRenewing] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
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

  async function toStatus(c: api.Contract, status: string) {
    setBusy(c.hr_contract_id + status);
    setError(null);
    try {
      await api.setContractStatus(c.hr_contract_id, status);
      rows.reload();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  /**
   * Renewal (10708). A NEW draft contract supersedes this one — terms carried,
   * dates defaulting to the day after the term ends, same length. The editor
   * opens on the new DRAFT so the text can be drafted against the new dates
   * (the signed wording is never copied: it carries the old dates).
   */
  async function renew(c: api.Contract) {
    setRenewing(c.hr_contract_id);
    setError(null);
    try {
      const renewed = await api.renewContract(c.hr_contract_id);
      rows.reload();
      lapsing.reload();
      // Straight onto the renewal's own page, which is where the next thing to
      // do — redraft it against the new dates — actually happens.
      navigate(`/hr/contracts/${renewed.hr_contract_id}`);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setRenewing(null);
    }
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
              <span>{tr("Earlier term")}</span>
              {c.doc_number && <span className="num text-xs">{c.doc_number}</span>}
            </span>
          );
        const earlier = m?.group.history.length || 0;
        const isOpen = m ? open.has(m.group.key) : false;
        return (
          <span className="flex flex-col items-start gap-0.5">
            <span className="font-medium text-foreground">
              {c.employee_name || ""}
            </span>
            {earlier > 0 && m && (
              <button
                type="button"
                onClick={() => toggle(m.group.key)}
                aria-expanded={isOpen}
                className="text-xs text-muted-foreground underline-offset-2 hover:underline"
              >
                {isOpen ? tr("Hide") : tr("Show")} {earlier}{" "}
                {earlier === 1 ? tr("earlier term") : tr("earlier terms")}
              </button>
            )}
          </span>
        );
      },
    },
    {
      key: "kind",
      label: tr("Kind"),
      render: (c) => (
        <span className="text-muted-foreground">
          {KIND_LABEL[c.kind || ""] ? tr(KIND_LABEL[c.kind || ""]) : enumLabel(c.kind)}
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
        <span className="num text-muted-foreground">{c.end_on ? dateFmt(c.end_on) : ""}</span>
      ),
    },
    {
      key: "status",
      label: tr("Status"),
      render: (c) => (
        <Pill tone={STATUS_TONE[c.status] || "mute"}>
          {enumLabel(c.status)}
        </Pill>
      ),
    },
    {
      key: "_a",
      label: "",
      render: (c) => (
        <div className="flex items-center justify-end gap-2">
          {c.pdf_vault_id && <Pill tone="ok">{tr("Signed on file")}</Pill>}
          <DocButton
            docType="EMPLOYMENT_CONTRACT"
            id={c.hr_contract_id}
            title={
              c.employee_name || `Contract ${c.hr_contract_id.slice(0, 8)}`
            }
            label={tr("View")}
          />
          <UploadSigned contract={c} onDone={rows.reload} />
          {/* A draft has no agreed term to renew; anything past it does. */}
          {c.status !== "DRAFT" && (
            <Button
              size="sm"
              variant="outline"
              loading={renewing === c.hr_contract_id}
              disabled={!!renewing || !!busy}
              onClick={() => renew(c)}
            >
              {tr("Renew")}
            </Button>
          )}
          <TransitionButtons
            items={(TRANSITIONS[c.status] || []).filter(mayMove).map((s) => ({
              to: s,
              label: tr(STATUS_LABEL[s] || s),
              variant: s === "ENDED" ? "outline" : "default",
              loading: busy === c.hr_contract_id + s,
            }))}
            onTransition={(s) => toStatus(c, s)}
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
      {error && (
        <div className="mb-3">
          <ErrorState message={error} />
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
    </section>
  );
}

export default ContractsPage;
