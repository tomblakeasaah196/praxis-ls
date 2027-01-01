/**
 * Governance: Approval Chains (tracker WF-01 to WF-09, owner review of
 * 09/12/2026, decisions of 10/12/2026).
 *
 * Every approvable event in the product is on this page, so nothing that can
 * wait for a decision is invisible (WF-09). Each one is in exactly one of three
 * states: it follows a chain, it needs no approval, or nobody has decided yet.
 *
 * A chain opens in its own window (WF-08) with two views. Steps is the editor:
 * the list in order, each step answered by a role or by the requester's line
 * manager (WF-01), reordered with the arrows (WF-02), removed after a question
 * (WF-03), inserted anywhere with the numbers following (WF-04). Who answers a
 * step is the only thing a step needs (WF-05); a part of the company and an
 * amount band are behind More Conditions. Nothing is written until Save
 * Changes, and one save is one version. History lists every version: what the
 * chain was, who changed it and why.
 *
 * Replaces the Workflows screen, whose Add Step dialog forced the APPROVER
 * capability on every step (so a step for a role nobody had that capability in
 * could never be answered), whose Steps column read a count the API never
 * sent, and whose order field refused a number already taken.
 */
import * as React from "react";
import { pageShell } from "@/lib/layout";
import { screenLang, tr, trc, tv } from "@/lib/i18n";
import { approvalEventName, chainName, roleLabels } from "@/lib/names";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { Switch } from "@/components/ui/switch";
import { InfoHint } from "@/components/ui/info-hint";
import { Segmented } from "@/components/ui/segmented";
import { ErrorState, EmptyState, LoadingRow } from "@/components/ui/states";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { StateTiles } from "@/components/state-tiles";
import { SearchField } from "@/components/ui/search-field";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { Callout } from "@/components/ui/callout";
import { RowActions } from "@/components/ui/row-actions";
import { ChevronIcon, TrashIcon, PlusIcon } from "@/components/ui/icons";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { useResource, errMsg } from "@/lib/use-resource";
import { money, num, dateTimeFmt } from "@/lib/format";
import { cn } from "@/lib/cn";
import * as wf from "@/lib/workflow-api";
import { AUTHORITY_LABEL, fetchRoles, type Role } from "@/lib/rbac";
import { fetchScopeTree, buildScopeTree, type ScopeTreeNode } from "@/lib/scope-api";
import { useCan } from "@/lib/route-access";
import { fold } from "@/lib/search-match";
import { useListFilters } from "@/lib/use-list-filters";

/* ── words ────────────────────────────────────────────────────────────────── */

const LINE_MANAGER = "__line_manager__";

type Names = {
  role: (id?: string | null) => string | null;
  scope: (id?: string | null) => string | null;
};

/** Who answers a step, in the words the chain is read in. */
function approverOf(s: Pick<wf.WorkflowStep, "approver_kind" | "role_id">, names: Names): string {
  if (s.approver_kind === "LINE_MANAGER") return tr("Line Manager");
  return names.role(s.role_id) || tr("A role no longer on file");
}

function bandOf(s: Pick<wf.WorkflowStep, "min_amount_xaf" | "max_amount_xaf">): string | null {
  const lo = s.min_amount_xaf;
  const hi = s.max_amount_xaf;
  if (lo == null && hi == null) return null;
  if (lo != null && hi != null) return tv("{{lo}} to {{hi}} XAF", { lo: money(lo), hi: money(hi) });
  if (lo != null) return tv("From {{lo}} XAF", { lo: money(lo) });
  return tv("Up to {{hi}} XAF", { hi: money(hi) });
}

/** What starts a chain, in the reader's language. */
const eventOf = (c: Pick<wf.ApprovalChain, "event_name" | "event_type_key">): string =>
  approvalEventName(c.event_name) || c.event_type_key;

/**
 * Who still decides once an event "needs no approval", as a whole sentence, or
 * null when nobody does. Switching a chain off does not always let a record
 * through: a payment request, an order or a payroll is asked of somebody in any
 * case, and the screen says so before it is switched off (ACC-13).
 */
function stillAsked(c: wf.ApprovalChain): string | null {
  switch (c.without_chain?.not_needed) {
    case "ASKED":
      return tr("Whoever may approve the record in its register is asked instead.");
    case "GENERAL":
      return tr("The record follows the chain of all payment requests at this step.");
    case "POSTER":
      return tr("Whoever may approve the record posts it.");
    default:
      return null;
  }
}

/** What is asked before a chain is switched off, wherever that is done: who decides instead, or that nobody does. */
function switchingOff(c: wf.ApprovalChain) {
  const name = chainName(c.name, c.event_name) || eventOf(c);
  const asked = stillAsked(c);
  return {
    title: asked ? tv("Use no chain for {{name}}?", { name }) : tv("{{name}} needs no approval?", { name }),
    body: asked ? (
      <>
        <p>
          {c.is_active
            ? tr("Its chain is turned off. Items already waiting keep their approvals. You can turn it back on later.")
            : tr("You can change this later.")}
        </p>
        <p className="mt-2">
          {asked} {tr("The Audit Log records that you switched it off.")}
        </p>
      </>
    ) : (
      <>
        <p>
          {c.is_active
            ? tr("Its chain is turned off, so nothing new waits for a decision. Items already waiting keep their approvals. You can turn it back on later.")
            : tr("Nothing will wait for a decision on it. You can change this later.")}
        </p>
        <p className="mt-2">
          {tv("From now on, {{event}} goes through with nobody checking it. The Audit Log records that you switched it off.", {
            event: eventOf(c),
          })}
        </p>
      </>
    ),
    confirmLabel: asked ? tr("Use No Chain") : tr("Needs No Approval"),
    cancelLabel: asked ? tr("Keep It") : tr("Keep Approval"),
  };
}

/** "Line Manager › CEO", the chain read left to right. */
function StepTrail({ steps, names }: { steps: wf.WorkflowStep[]; names: Names }) {
  if (!steps.length) return <span className="text-sm text-muted-foreground">{tr("No steps yet")}</span>;
  return (
    <ol className="flex flex-wrap items-center gap-1.5" aria-label={tr("Steps in order")}>
      {steps.map((s, i) => (
        <li key={s.workflow_step_id || i} className="flex items-center gap-1.5">
          {i > 0 && (
            <ChevronIcon className="-rotate-90 text-muted-foreground" width={12} height={12} />
          )}
          <Pill tone={s.step_kind === "VALIDATE" ? "blue" : "mute"}>
            <span>{s.step_kind === "VALIDATE" ? tv("Validate: {{who}}", { who: approverOf(s, names) }) : approverOf(s, names)}</span>
          </Pill>
        </li>
      ))}
    </ol>
  );
}

function useNames(): Names & { roles: Role[]; scopes: ScopeTreeNode[]; loading: boolean } {
  const roles = useResource(() => fetchRoles(), []);
  const scopes = useResource(() => fetchScopeTree(), []);
  const flat = React.useMemo(() => {
    const out: ScopeTreeNode[] = [];
    const walk = (ns: ScopeTreeNode[]) =>
      ns.forEach((n) => {
        out.push(n);
        walk(n.children);
      });
    walk(buildScopeTree(scopes.data || []));
    return out;
  }, [scopes.data]);
  const labels = roleLabels(roles.data || []);
  return {
    roles: roles.data || [],
    scopes: flat,
    loading: roles.loading,
    role: (id) => (id && labels.get(id)) || null,
    scope: (id) => {
      const s = flat.find((x) => x.scope_id === id);
      return s ? s.name : null;
    },
  };
}

/* ── the page ─────────────────────────────────────────────────────────────── */

/** Where an event stands. Each is in exactly one, and each has its total above the list. */
type Standing = "ON" | "OFF" | "NONE" | "NOT_NEEDED";
const standingOf = (c: wf.ApprovalChain): Standing => {
  if (c.approval_needed === false) return "NOT_NEEDED";
  if (!c.workflow_id) return "NONE";
  return c.is_active ? "ON" : "OFF";
};

export function ApprovalChainsPage() {
  const can = useCan("MOD-67");
  const toast = useToast();
  const [confirm, confirmDialog] = useConfirm();
  const chains = useResource(() => wf.listApprovalChains(), []);
  const names = useNames();
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);

  const find = useListFilters(["state"]);

  const all = chains.data || [];
  const count = (s: Standing) => all.filter((c) => standingOf(c) === s).length;
  // Found by the chain, by what starts it, or by who answers one of its steps.
  const asked = fold(find.asked.q);
  const shown = all.filter(
    (c) =>
      (!find.asked.state || standingOf(c) === find.asked.state) &&
      (!asked || fold([chainName(c.name, c.event_name), eventOf(c), ...(c.steps || []).map((s) => approverOf(s, names))].join(" ")).includes(asked)),
  );
  const needing = shown.filter((c) => c.approval_needed !== false);
  const none = shown.filter((c) => c.approval_needed === false);
  // `openId` null must open nothing: an event with no chain has workflow_id null too.
  const open = openId ? all.find((c) => c.workflow_id === openId) || null : null;

  async function setUp(c: wf.ApprovalChain) {
    setBusy(c.event_type_key);
    try {
      const made = await wf.createWorkflow({
        event_type_key: c.event_type_key,
        name: c.event_name || c.event_type_key,
      });
      await chains.reload();
      setOpenId(made.workflow_id);
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  async function needsNone(c: wf.ApprovalChain) {
    const name = chainName(c.name, c.event_name) || eventOf(c);
    const asked = stillAsked(c);
    const ok = await confirm(switchingOff(c));
    if (!ok) return;
    setBusy(c.event_type_key);
    try {
      await wf.setApprovalNeeded(c.event_type_key, false);
      toast.success(asked ? tv("{{name}} now uses no chain.", { name }) : tv("{{name}} now needs no approval.", { name }));
      await chains.reload();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  async function needsApproval(c: wf.ApprovalChain) {
    setBusy(c.event_type_key);
    try {
      await wf.setApprovalNeeded(c.event_type_key, true);
      await chains.reload();
      // Back to needing approval: the chain stays off until someone has looked at it.
      if (c.workflow_id) setOpenId(c.workflow_id);
      else toast.success(tr("It needs approval again. Set up its chain."));
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  const columns: Column<wf.ApprovalChain>[] = [
    {
      key: "name",
      label: tr("Approval Chain"),
      render: (c) => (
        <div className="min-w-0">
          <div className="font-medium text-foreground">{chainName(c.name, c.event_name) || eventOf(c)}</div>
          <div className="text-xs text-muted-foreground">
            {tv("Starts when: {{event}}", { event: eventOf(c) })}
          </div>
        </div>
      ),
    },
    {
      key: "steps",
      label: tr("Steps"),
      render: (c) => (c.workflow_id ? <StepTrail steps={c.steps || []} names={names} /> : null),
    },
    {
      key: "state",
      label: tr("Status"),
      render: (c) =>
        !c.workflow_id ? (
          <Pill tone="warn">{tr("No Chain Yet")}</Pill>
        ) : c.is_active ? (
          <Pill tone="ok">{trc("On", "chain")}</Pill>
        ) : (
          <Pill tone="mute">{trc("Off", "chain")}</Pill>
        ),
    },
    {
      key: "waiting",
      label: tr("Waiting"),
      className: "num text-right",
      render: (c) => (c.pending_count ? num(c.pending_count) : ""),
    },
    {
      key: "_a",
      label: tr("Approval"),
      render: (c) =>
        can("edit") ? (
          <RowActions>
            {!c.workflow_id && can("create") && (
              <Button size="sm" loading={busy === c.event_type_key} onClick={() => void setUp(c)}>
                {tr("Set Up Chain")}
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              disabled={busy === c.event_type_key}
              onClick={() => void needsNone(c)}
            >
              {tr("Needs No Approval")}
            </Button>
          </RowActions>
        ) : null,
    },
  ];

  const noneColumns: Column<wf.ApprovalChain>[] = [
    {
      key: "name",
      label: tr("Event"),
      render: (c) => (
        <div className="min-w-0">
          <div className="font-medium text-foreground">{eventOf(c)}</div>
          {stillAsked(c) && <div className="text-xs text-muted-foreground">{stillAsked(c)}</div>}
          {c.name && <div className="text-xs text-muted-foreground">{tv("Chain kept: {{name}}", { name: chainName(c.name, c.event_name) })}</div>}
        </div>
      ),
    },
    {
      key: "_a",
      label: "",
      render: (c) =>
        can("edit") ? (
          <RowActions>
            <Button
              size="sm"
              variant="outline"
              loading={busy === c.event_type_key}
              onClick={() => void needsApproval(c)}
            >
              {tr("Needs Approval")}
            </Button>
          </RowActions>
        ) : null,
    },
  ];

  return (
    <section className={pageShell.wide}>
      {confirmDialog}
      <PageHeader
        eyebrow={<HubCrumb area="Control" to="/control" />}
        title={tr("Approval Chains")}
        description={tr(
          "Every event that can wait for a decision, and who decides it, in order. A chain runs in LIVE and TEST alike: a change saved in LIVE is copied to TEST.",
        )}
      />
      <HubTabs />
      <StateTiles
        value={find.asked.state}
        onPick={(s) => find.set("state", s)}
        tiles={[
          { value: "", label: tr("All Events"), count: all.length },
          { value: "ON", label: tr("Chains On"), count: count("ON") },
          // Rare: a chain somebody switched off while its event still needs approval.
          ...(count("OFF") ? [{ value: "OFF", label: tr("Chains Off"), count: count("OFF") }] : []),
          { value: "NONE", label: tr("No Chain Yet"), count: count("NONE") },
          { value: "NOT_NEEDED", label: tr("Need No Approval"), count: count("NOT_NEEDED") },
        ]}
      />
      <div className="mb-4">
        <SearchField
          {...find.search}
          label={tr("Search approval chains")}
          placeholder={tr("Search by chain, event or approver…")}
          className="sm:max-w-sm"
        />
      </div>
      {/* Nothing here, but something in the panel below: an empty list above it would say nothing was found. */}
      {needing.length > 0 || !none.length ? (
        <DataList
          columns={columns}
          rows={chains.data ? needing : null}
          error={chains.error}
          loading={chains.loading}
          rowKey={(c) => c.event_type_key}
          onRowClick={(c) => (c.workflow_id ? setOpenId(c.workflow_id) : undefined)}
          empty={
            find.narrowed
              ? {
                  title: tr("No Matching Approval Chains"),
                  action: (
                    <Button variant="outline" onClick={find.clear}>
                      {tr("Clear Filters")}
                    </Button>
                  ),
                }
              : { title: tr("Every event needs no approval") }
          }
        />
      ) : null}
      {none.length > 0 && (
        <Panel title={tr("No Approval Needed")} className="mt-6">
          <DataList columns={noneColumns} rows={none} error={null} loading={false} rowKey={(c) => c.event_type_key} />
        </Panel>
      )}
      {open && (
        <ChainWindow
          chain={open}
          names={names}
          canEdit={can("edit")}
          onClose={() => setOpenId(null)}
          onSaved={() => void chains.reload()}
        />
      )}
    </section>
  );
}

/* ── who can actually decide (owner decision D4, 15/12/2026) ─────────────── */

/** The authority a step can require, in the words of the company. */
const AUTHORITY = AUTHORITY_LABEL;

/**
 * Why nobody but the CEO could answer this step, or null when someone can.
 * Whoever may edit chains keeps the last word: the screen warns, the save
 * goes through, and the Audit Log line carries the same warning.
 */
export function stepProblem(
  step: Pick<wf.StepDraft, "approver_kind" | "role_id" | "capability_code">,
  chain: Pick<wf.ApprovalChain, "decider_role_ids" | "capabilities_held">,
  names: Names,
): string | null {
  if (step.approver_kind === "LINE_MANAGER") return null;
  const deciders = chain.decider_role_ids;
  if (step.role_id && deciders && !deciders.includes(step.role_id)) {
    return tv("{{role}} cannot decide this step: the role has no Approve on this register. Only the CEO could.", {
      role: names.role(step.role_id) || tr("This role"),
    });
  }
  if (step.capability_code && !(chain.capabilities_held || []).includes(step.capability_code)) {
    return tv("Nobody holds the {{authority}} this step requires. Only the CEO could decide it.", {
      authority: tr(AUTHORITY[step.capability_code] || step.capability_code),
    });
  }
  return null;
}

/* ── the chain window ─────────────────────────────────────────────────────── */

type Draft = wf.StepDraft & { key: string };
let draftSeq = 0;
const keyOf = () => `d${(draftSeq += 1)}`;

const toDraft = (s: wf.WorkflowStep): Draft => ({
  key: s.workflow_step_id || keyOf(),
  workflow_step_id: s.workflow_step_id,
  step_kind: s.step_kind,
  approver_kind: s.approver_kind === "LINE_MANAGER" ? "LINE_MANAGER" : "ROLE",
  role_id: s.role_id ?? null,
  scope_id: s.scope_id ?? null,
  capability_code: s.capability_code ?? null,
  min_amount_xaf: s.min_amount_xaf == null ? null : Number(s.min_amount_xaf),
  max_amount_xaf: s.max_amount_xaf == null ? null : Number(s.max_amount_xaf),
});
const sameSteps = (a: Draft[], b: Draft[]) =>
  JSON.stringify(a.map(({ key: _k, ...x }) => x)) === JSON.stringify(b.map(({ key: _k, ...x }) => x));

function ChainWindow({
  chain,
  names,
  canEdit,
  onClose,
  onSaved,
}: {
  chain: wf.ApprovalChain;
  names: ReturnType<typeof useNames>;
  canEdit: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [confirm, confirmDialog] = useConfirm();
  const [view, setView] = React.useState<"steps" | "history">("steps");
  const initial = React.useMemo(() => (chain.steps || []).map(toDraft), [chain.steps]);
  const [steps, setSteps] = React.useState<Draft[]>(initial);
  // A chain Praxis ships is shown by its name in the reader's language, and keeps
  // the stored one until somebody types another.
  const shownName = chainName(chain.name, chain.event_name);
  const [name, setName] = React.useState(shownName);
  const [active, setActive] = React.useState(!!chain.is_active);
  const activeLabelId = React.useId();
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const versions = useResource(() => wf.listVersions(chain.workflow_id as string), [chain.workflow_id, chain.version_no]);

  const stepsChanged = !sameSteps(steps, initial);
  const headChanged = name.trim() !== shownName || active !== !!chain.is_active;
  const dirty = stepsChanged || headChanged;
  const incomplete = steps.some((s) => s.approver_kind === "ROLE" && !s.role_id);

  const patch = (key: string, p: Partial<Draft>) =>
    setSteps((xs) => xs.map((x) => (x.key === key ? { ...x, ...p } : x)));
  const move = (i: number, by: number) =>
    setSteps((xs) => {
      const j = i + by;
      if (j < 0 || j >= xs.length) return xs;
      const next = xs.slice();
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  const add = () =>
    setSteps((xs) => [...xs, { key: keyOf(), step_kind: "APPROVE", approver_kind: "ROLE", role_id: null }]);

  async function remove(i: number) {
    const s = steps[i];
    const ok = await confirm({
      title: tv("Remove step {{n}}?", { n: i + 1 }),
      body: tv("{{who}} no longer decides here. The steps after it move up one. Nothing changes until you save.", {
        who: approverOf(s, names),
      }),
      confirmLabel: tr("Remove Step"),
      cancelLabel: tr("Keep It"),
    });
    if (ok) setSteps((xs) => xs.filter((x) => x.key !== s.key));
  }

  async function save() {
    if (!chain.workflow_id) return;
    const problems = stepsChanged
      ? steps.map((st, i) => ({ n: i + 1, why: stepProblem(st, chain, names) })).filter((p) => p.why)
      : [];
    if (problems.length) {
      const ok = await confirm({
        title: tr("Save a chain only the CEO can finish?"),
        body: (
          <ul className="list-disc space-y-1 pl-5">
            {problems.map((p) => (
              <li key={p.n}>{tv("Step {{n}}: {{why}}", { n: p.n, why: p.why as string })}</li>
            ))}
          </ul>
        ),
        confirmLabel: tr("Save Anyway"),
        cancelLabel: tr("Keep Editing"),
      });
      if (!ok) return;
    }
    if (chain.is_active && !active && !(await confirm(switchingOff(chain)))) return;
    setBusy(true);
    setError(null);
    try {
      if (stepsChanged) {
        await wf.saveSteps(
          chain.workflow_id,
          steps.map(({ key: _k, ...s }) => s),
          note.trim() || undefined,
        );
      }
      if (headChanged) {
        await wf.updateWorkflow(chain.workflow_id, {
          ...(name.trim() !== shownName ? { name: name.trim() } : {}),
          ...(active !== !!chain.is_active ? { is_active: active } : {}),
          ...(!stepsChanged && note.trim() ? { change_note: note.trim() } : {}),
        });
      }
      toast.success(tr("Approval chain saved."));
      setNote("");
      onSaved();
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      dirty={dirty}
      size="lg"
      title={chainName(chain.name, chain.event_name) || approvalEventName(chain.event_name) || tr("Approval Chain")}
      description={tv("Starts when: {{event}}", { event: eventOf(chain) })}
      footer={
        view === "steps" && canEdit ? (
          <>
            <Button variant="outline" onClick={onClose} disabled={busy}>
              {tr("Cancel")}
            </Button>
            <Button onClick={() => void save()} loading={busy} disabled={!dirty || incomplete || busy || !name.trim()}>
              {tr("Save Changes")}
            </Button>
          </>
        ) : undefined
      }
    >
      {confirmDialog}
      <div className="space-y-5">
        <Segmented
          label={tr("Chain views")}
          value={view}
          onChange={setView}
          options={[
            { value: "steps", label: tr("Steps") },
            { value: "history", label: tv("History ({{n}})", { n: num(versions.data?.length ?? 0) }) },
          ]}
        />

        {view === "steps" ? (
          <>
            <div className="grid gap-4 sm:grid-cols-[1fr_auto] sm:items-end">
              <Field label={tr("Name")} required>
                <Input value={name} onChange={(e) => setName(e.target.value)} disabled={!canEdit} maxLength={120} />
              </Field>
              <div className="flex items-center gap-2 pb-2">
                <span id={activeLabelId} className="text-sm font-medium text-foreground">
                  {tr("Chain On")}
                </span>
                <InfoHint label={tr("About Chain On")}>
                  {tr("Off, nothing new waits on this chain. Items already waiting keep their approvals.")}
                </InfoHint>
                <Switch checked={active} onChange={setActive} disabled={!canEdit} aria-labelledby={activeLabelId} />
              </div>
            </div>

            {chain.pending_count > 0 && (
              <p className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
                {/* @prose:keep a consequence, said at the point of change. */}
                {tv("{{n}} waiting now. They finish on the steps they started with.", { n: num(chain.pending_count) })}
              </p>
            )}

            {steps.length ? (
              <ol className="space-y-2" aria-label={tr("Steps in order")}>
                {steps.map((s, i) => (
                  <StepCard
                    key={s.key}
                    step={s}
                    index={i}
                    count={steps.length}
                    names={names}
                    problem={stepProblem(s, chain, names)}
                    canEdit={canEdit}
                    onChange={(p) => patch(s.key, p)}
                    onMove={(by) => move(i, by)}
                    onRemove={() => void remove(i)}
                  />
                ))}
              </ol>
            ) : (
              <EmptyState
                title={tr("No steps yet")}
                hint={tr("With no steps, it asks nobody. A record goes through, or waits for an approver.")}
              />
            )}

            {canEdit && (
              <Button variant="outline" size="sm" icon={<PlusIcon width={14} height={14} />} onClick={add}>
                {tr("Add Step")}
              </Button>
            )}

            {canEdit && dirty && (
              <Field label={tr("What Changed")} about={tr("Shown in the chain's history beside this version.")}>
                <Input
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  maxLength={500}
                  placeholder={tr("Optional")}
                />
              </Field>
            )}
            {error && <ErrorState message={error} />}
          </>
        ) : (
          <History versions={versions} names={names} />
        )}
      </div>
    </Modal>
  );
}

function StepCard({
  step,
  index,
  count,
  names,
  problem,
  canEdit,
  onChange,
  onMove,
  onRemove,
}: {
  step: Draft;
  index: number;
  count: number;
  names: ReturnType<typeof useNames>;
  problem: string | null;
  canEdit: boolean;
  onChange: (p: Partial<Draft>) => void;
  onMove: (by: number) => void;
  onRemove: () => void;
}) {
  const hasConditions = !!(
    step.scope_id ||
    step.capability_code ||
    step.min_amount_xaf != null ||
    step.max_amount_xaf != null
  );
  const [more, setMore] = React.useState(hasConditions);
  const approverValue = step.approver_kind === "LINE_MANAGER" ? LINE_MANAGER : step.role_id || "";
  const id = `step-${step.key}`;
  const n = index + 1;

  return (
    <li className="rounded-lg border border-border bg-card p-3">
      <div className="flex flex-wrap items-end gap-3">
        <span
          className="mb-2 grid h-7 w-7 shrink-0 place-items-center rounded-full bg-primary/15 text-xs font-semibold text-primary-ink"
          aria-hidden
        >
          {n}
        </span>
        <Field label={tr("Who Decides")} required className="min-w-[12rem] flex-1">
          <Select
            id={`${id}-who`}
            value={approverValue}
            disabled={!canEdit}
            onChange={(e) => {
              const v = e.target.value;
              onChange(
                v === LINE_MANAGER
                  ? { approver_kind: "LINE_MANAGER", role_id: null }
                  : { approver_kind: "ROLE", role_id: v || null },
              );
            }}
          >
            <option value="">{tr("Choose…")}</option>
            <option value={LINE_MANAGER}>{tr("The requester's line manager")}</option>
            <optgroup label={tr("A role")}>
              {names.roles.map((r) => (
                <option key={r.role_id} value={r.role_id}>
                  {names.role(r.role_id)}
                </option>
              ))}
            </optgroup>
          </Select>
        </Field>
        <Field label={tr("Decision")} className="w-36">
          <Select
            id={`${id}-kind`}
            value={step.step_kind}
            disabled={!canEdit}
            onChange={(e) => onChange({ step_kind: e.target.value as Draft["step_kind"] })}
          >
            <option value="APPROVE">{tr("Approve")}</option>
            <option value="VALIDATE">{tr("Validate")}</option>
          </Select>
        </Field>
        {canEdit && (
          <div className="mb-0.5 flex items-center gap-1">
            <Button
              size="icon"
              variant="ghost"
              className="h-9 w-9"
              icon={null}
              aria-label={tv("Move step {{n}} up", { n })}
              title={tr("Move Up")}
              disabled={index === 0}
              onClick={() => onMove(-1)}
            >
              <ChevronIcon className="rotate-180" />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className="h-9 w-9"
              icon={null}
              aria-label={tv("Move step {{n}} down", { n })}
              title={tr("Move Down")}
              disabled={index === count - 1}
              onClick={() => onMove(1)}
            >
              <ChevronIcon />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className="h-9 w-9 text-bad"
              icon={null}
              aria-label={tv("Remove step {{n}}", { n })}
              title={tr("Remove Step")}
              onClick={onRemove}
            >
              <TrashIcon width={16} height={16} />
            </Button>
          </div>
        )}
      </div>

      {problem && (
        <div className="mt-2 pl-10">
          <Callout tone="warn">{problem}</Callout>
        </div>
      )}

      <div className="mt-2 pl-10">
        <button
          type="button"
          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-primary-ink"
          aria-expanded={more}
          aria-controls={`${id}-more`}
          onClick={() => setMore((m) => !m)}
        >
          <ChevronIcon className={cn("transition-transform", more ? "" : "-rotate-90")} width={12} height={12} />
          {tr("More Conditions")}
          {!more && hasConditions && (
            <span className="text-foreground">
              {screenLang() === "fr" ? "\u00a0: " : ": "}
              {[
                names.scope(step.scope_id),
                step.capability_code ? tr(AUTHORITY[step.capability_code] || step.capability_code) : null,
                bandOf(step),
              ]
                .filter(Boolean)
                .join(", ")}
            </span>
          )}
        </button>
        {more && (
          <div id={`${id}-more`} className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field
              label={tr("Part of the Company")}
              about={tr("Only people in this part of the company, or above it, decide this step. Left empty, it is company-wide.")}
            >
              <Select
                value={step.scope_id || ""}
                disabled={!canEdit}
                onChange={(e) => onChange({ scope_id: e.target.value || null })}
              >
                <option value="">{tr("Company-wide")}</option>
                {names.scopes.map((sc) => (
                  <option key={sc.scope_id} value={sc.scope_id}>
                    {`${"  ".repeat(sc.depth)}${sc.name}`}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label={tr("Authority Required")}
              about={tr("Only people given this authority in Users decide this step. Left empty, the role alone decides.")}
            >
              <Select
                value={step.capability_code || ""}
                disabled={!canEdit}
                onChange={(e) =>
                  onChange({ capability_code: (e.target.value || null) as Draft["capability_code"] })
                }
              >
                <option value="">{trc("None", "feminine")}</option>
                <option value="VALIDATOR">{tr("Validating Authority")}</option>
                <option value="APPROVER">{tr("Signing Authority")}</option>
              </Select>
            </Field>
            <Field label={tr("From Amount (XAF)")} about={tr("The step applies only to items of at least this amount.")}>
              <Input
                type="number"
                min="0"
                className="num text-right"
                value={step.min_amount_xaf ?? ""}
                disabled={!canEdit}
                placeholder={trc("Any", "amount")}
                onChange={(e) => onChange({ min_amount_xaf: e.target.value === "" ? null : Number(e.target.value) })}
              />
            </Field>
            <Field label={tr("Up to Amount (XAF)")} about={tr("The step applies only to items of at most this amount.")}>
              <Input
                type="number"
                min="0"
                className="num text-right"
                value={step.max_amount_xaf ?? ""}
                disabled={!canEdit}
                placeholder={trc("Any", "amount")}
                onChange={(e) => onChange({ max_amount_xaf: e.target.value === "" ? null : Number(e.target.value) })}
              />
            </Field>
          </div>
        )}
      </div>
    </li>
  );
}

/* ── history ──────────────────────────────────────────────────────────────── */

function History({
  versions,
  names,
}: {
  versions: { data: wf.WorkflowVersion[] | null; loading: boolean; error: string | null };
  names: Names;
}) {
  if (versions.loading) return <LoadingRow label={tr("Loading the history…")} />;
  if (versions.error) return <ErrorState message={versions.error} />;
  const list = versions.data || [];
  if (!list.length) return <EmptyState title={tr("No versions yet")} />;
  return (
    <ol className="space-y-3" aria-label={tr("Versions, newest first")}>
      {list.map((v, i) => {
        const steps = (v.snapshot.steps || []).map((s, k) => ({ ...s, workflow_step_id: `${v.workflow_version_id}-${k}` }));
        return (
          <li key={v.workflow_version_id} className="rounded-lg border border-border p-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="flex items-center gap-2">
                <span className="font-medium text-foreground">{tv("Version {{n}}", { n: v.version_no })}</span>
                {i === 0 && <Pill tone="ok">{trc("Current", "version")}</Pill>}
                {v.snapshot.is_active === false && <Pill tone="mute">{trc("Off", "chain")}</Pill>}
              </span>
              <span className="text-xs text-muted-foreground">
                {[dateTimeFmt(v.created_at), v.changed_by_name].filter(Boolean).join(" · ")}
              </span>
            </div>
            {v.change_note && <p className="mt-1 text-sm text-foreground">{v.change_note}</p>}
            <div className="mt-2">
              <StepTrail steps={steps as wf.WorkflowStep[]} names={names} />
            </div>
          </li>
        );
      })}
    </ol>
  );
}
