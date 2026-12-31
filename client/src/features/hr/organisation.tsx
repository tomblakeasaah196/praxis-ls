/**
 * People & HR › Organisation: the company structure, built on the chart itself
 * (owner's decision, 4 Dec 2026).
 *
 * ── WHAT IT REPLACES ────────────────────────────────────────────────────────
 * Security › Scopes drew the same `scope` tree (company → branch → department)
 * but with the app USERS placed in each node, so most of the company was not on
 * it: drivers, warehouse staff and guards rarely have a login. This draws every
 * employee in HR records, login or not, and marks who has none.
 *
 * ── TWO VIEWS OF ONE COMPANY ────────────────────────────────────────────────
 *   Departments       the scope tree; each box carries its head and its people
 *   Reporting Lines   who reports to whom (`employee.reports_to`, 0493)
 *
 * ── EDITING ON THE CHART ────────────────────────────────────────────────────
 * Drag a person onto a manager (either view) to set their line; onto a
 * department box to move them there; drag a department onto another to put it
 * underneath. Every one of those is ALSO a button in the sheet a box opens
 * (Change Manager, Change Department, Move Department), because a drag cannot
 * be done from a keyboard, a screen reader or a phone.
 *
 * A drop asks before it writes (PEO-24, 22/12/2026): a hand that slips on a
 * crowded chart used to change somebody's manager at once, with nothing to undo
 * it. The question offers "Also Report to the head", as the sheet does.
 *
 * The writes are the existing ones, so nothing here can disagree with the
 * record: a person through PATCH /employees/:id (MOD-02 `edit`, loop-checked on
 * the server), a department through the scope routes (MOD-67), which keep
 * approval routing and its cache in step. Each control asks `useCan` for the
 * same grant its route checks, and is not drawn for a role that lacks it.
 */
import * as React from "react";
import { useUrlTab } from "@/lib/use-url-tab";
import { tr, tv, currentLocale } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/modal";
import { Segmented } from "@/components/ui/segmented";
import { Pill } from "@/components/ui/pill";
import { Avatar } from "@/components/ui/avatar";
import { InfoHint } from "@/components/ui/info-hint";
import { AccessLink } from "@/components/ui/access-link";
import { EmptyState } from "@/components/ui/states";
import { SkeletonTable } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { useConfirm } from "@/components/ui/use-confirm";
import { DropdownItem, DropdownMenu } from "@/components/ui/dropdown-menu";
import { ScreenError } from "@/components/connection/screen-error";
import { PlusIcon, DownloadIcon } from "@/components/ui/icons";
import { PageHeader } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { useResource, errMsg } from "@/lib/use-resource";
import { useCan } from "@/lib/route-access";
import { tokenStore } from "@/lib/token-store";
import { cn } from "@/lib/cn";
import * as api from "@/lib/org-chart-api";
import { OrgAvatar } from "./org-avatar";
import type { OrgChart, OrgDepartment, OrgPerson } from "@/lib/org-chart-api";
import {
  buildOrgModel,
  deptMatches,
  deptSubtree,
  headToFollow,
  managersOf,
  personMatches,
  reportingSubtree,
  standing,
  suggestCode,
  type DeptNode,
  type PersonNode,
} from "./organisation-model";
import { shell } from "./shared";

const VIEW_TABS = ["departments", "people"] as const;
type View = (typeof VIEW_TABS)[number];
type Drag = { kind: "person" | "dept"; id: string } | null;
/** A person dropped somewhere, waiting for a yes. `to` null: no department. */
type Dropped = { personId: string; onto: "person" | "dept"; to: string | null } | null;

/** A department box draws this many avatars before a "+N" button. An avatar is
 *  the same size whatever the name, so a box holds far more of them than it ever
 *  held names. */
const BOX_PEOPLE = 12;
/** How often the green dots are refreshed while the screen is open. */
const PRESENCE_POLL_MS = 30_000;
/** The box id the people without a department sit in. */
const UNPLACED = "__unplaced__";

export function OrganisationPage() {
  const can = useCan("MOD-02");
  // People move through the employee edit; departments through the scope routes.
  const movesPeople = can("edit");
  const addsDepts = can("create", "MOD-67");
  const editsDepts = can("edit", "MOD-67");
  const removesDepts = can("delete", "MOD-67");

  const chart = useResource(() => api.fetchOrgChart(), [], { fresh: true });
  const model = React.useMemo(() => buildOrgModel(chart.data), [chart.data]);
  const toast = useToast();
  const [confirm, confirmDialog] = useConfirm();

  const [view, setView] = useUrlTab<View>(VIEW_TABS, "departments");
  const [q, setQ] = React.useState("");
  const [folded, setFolded] = React.useState<Set<string>>(() => new Set());
  const [openDept, setOpenDept] = React.useState<string | null>(null);
  const [openPerson, setOpenPerson] = React.useState<string | null>(null);
  const [adding, setAdding] = React.useState<{ parent: string | null } | null>(null);
  const [drag, setDrag] = React.useState<Drag>(null);
  const [over, setOver] = React.useState<string | null>(null);
  const [dropped, setDropped] = React.useState<Dropped>(null);
  const [downloading, setDownloading] = React.useState(false);
  // Department boxes showing every person rather than the first few.
  const [opened, setOpened] = React.useState<Set<string>>(() => new Set());

  const term = q.trim();
  const personHit = React.useCallback((p: OrgPerson) => personMatches(p, term), [term]);
  const deptHit = React.useCallback((d: OrgDepartment) => deptMatches(d, term), [term]);
  const hits = React.useMemo(() => {
    if (!term || !chart.data) return 0;
    return (
      managersOf(chart.data).filter(personHit).length + chart.data.departments.filter(deptHit).length
    );
  }, [term, chart.data, personHit, deptHit]);

  /* ── presence: the green dots ─────────────────────────────────────────── */

  // Who is online right now, by login id. Advisory: a failed poll leaves the
  // last answer, and an empty map reads as "unknown", never as "offline".
  const [online, setOnline] = React.useState<Record<string, boolean>>({});
  const loaded = Boolean(chart.data);
  React.useEffect(() => {
    if (!loaded) return;
    let alive = true;
    const poll = () => {
      if (document.visibilityState === "hidden") return;
      api
        .fetchOrgPresence()
        .then((r) => {
          if (alive && r?.online) setOnline(r.online);
        })
        .catch(() => {
          /* @silent:network presence is advisory; the card falls back to "last seen". */
        });
    };
    poll();
    const timer = window.setInterval(poll, PRESENCE_POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [loaded]);

  /** People who report to each person, for the card. */
  const reportCount = React.useMemo(() => {
    const m = new Map<string, number>();
    for (const p of chart.data?.people ?? []) if (p.reports_to) m.set(p.reports_to, (m.get(p.reports_to) ?? 0) + 1);
    return m;
  }, [chart.data]);

  const name = (id: string | null | undefined) =>
    (id && model.personById.get(id)?.full_name) || "";
  const deptName = (id: string | null | undefined) =>
    (id && model.deptById.get(id)?.name) || "";

  /* ── writes, shared by the drag and the sheets ────────────────────────── */

  async function run(work: () => Promise<unknown>, done: string) {
    try {
      await work();
      toast.success(done);
      chart.reload();
      return true;
    } catch (e) {
      // The server's own sentence: "X already reports to this employee…".
      toast.error(errMsg(e));
      return false;
    }
  }

  const changeManager = (personId: string, managerId: string | null) =>
    run(
      () => api.setManager(personId, managerId),
      managerId
        ? tv("{{name}} now reports to {{manager}}.", { name: name(personId), manager: name(managerId) })
        : tv("{{name}} no longer has a manager.", { name: name(personId) }),
    );

  /** `reportsTo`: also move their line to the department's head (ORG-03). */
  const changeDepartment = (personId: string, scopeId: string | null, reportsTo?: string) =>
    run(
      () => (reportsTo ? api.setDepartment(personId, scopeId, reportsTo) : api.setDepartment(personId, scopeId)),
      scopeId && reportsTo
        ? tv("{{name}} moved to {{department}} and now reports to {{manager}}.", {
            name: name(personId),
            department: deptName(scopeId),
            manager: name(reportsTo),
          })
        : scopeId
          ? tv("{{name}} moved to {{department}}.", { name: name(personId), department: deptName(scopeId) })
          : tv("{{name}} is no longer in a department.", { name: name(personId) }),
    );

  /**
   * Re-parenting a department changes who can reach its records (a person
   * placed in a unit acts for everything beneath it), so it is confirmed, and
   * the confirm says so at the moment it matters. In TEST it changes the
   * drawing only: access and approvals always follow LIVE's tree (PEO-26).
   */
  async function moveDepartment(scopeId: string, parentId: string | null) {
    const inTest = tokenStore.getEnv() === "sandbox";
    const ok = await confirm({
      title: parentId
        ? tv("Move {{department}} under {{parent}}?", { department: deptName(scopeId), parent: deptName(parentId) })
        : tv("Make {{department}} a top level unit?", { department: deptName(scopeId) }),
      body: inTest
        ? tr("You are in TEST: only this chart changes. Who reaches which records and approvals always follows the LIVE chart.")
        : parentId
        ? tv(
            "People placed in {{parent}}, and in the units above it, will reach the records and approvals of {{department}}.",
            { department: deptName(scopeId), parent: deptName(parentId) },
          )
        : tr("It stops sitting under any other unit, and the people placed above it no longer reach its records and approvals."),
      confirmLabel: tr("Move Department"),
    });
    if (!ok) return false;
    return run(
      () => api.moveDepartment(scopeId, parentId),
      parentId
        ? tv("{{department}} now sits under {{parent}}.", { department: deptName(scopeId), parent: deptName(parentId) })
        : tv("{{department}} is now a top level unit.", { department: deptName(scopeId) }),
    );
  }

  /** Only an empty department is offered for removal; the server checks again
   *  and names anything the chart does not show (a vacancy, an approval step). */
  async function removeDepartment(scopeId: string) {
    const department = deptName(scopeId);
    const ok = await confirm({
      title: tv("Remove {{department}}?", { department }),
      body: tr("Nobody is in it and nothing sits under it. It leaves the chart and every department list. This cannot be undone."),
      confirmLabel: tr("Remove Department"),
      destructive: true,
    });
    if (!ok) return;
    if (await run(() => api.removeDepartment(scopeId), tv("{{department}} removed.", { department }))) setOpenDept(null);
  }

  /* ── drag and drop (desktop) ──────────────────────────────────────────── */

  const startDrag = (d: NonNullable<Drag>) => (e: React.DragEvent) => {
    e.stopPropagation();
    e.dataTransfer.effectAllowed = "move";
    // Firefox starts no drag without data.
    e.dataTransfer.setData("text/plain", d.id);
    setDrag(d);
  };
  const endDrag = () => {
    setDrag(null);
    setOver(null);
  };

  /** Can what is being dragged land on this target? */
  function accepts(target: { kind: "person" | "dept"; id: string }): boolean {
    if (!drag || drag.id === target.id) return false;
    if (drag.kind === "person") {
      if (!movesPeople) return false;
      const mover = model.personById.get(drag.id);
      // Where they already are is not a move, so it asks nothing.
      if (target.kind === "person") return mover?.reports_to !== target.id && !reportingSubtree(chart.data, drag.id).has(target.id);
      return (mover?.scope_id ?? UNPLACED) !== target.id; // a department box, or the No Department box
    }
    // A department lands only on another department, never inside itself.
    return editsDepts && target.kind === "dept" && target.id !== UNPLACED && !deptSubtree(chart.data, drag.id).has(target.id);
  }

  const dropProps = (target: { kind: "person" | "dept"; id: string }) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!accepts(target)) return;
      e.preventDefault();
      e.stopPropagation();
      setOver(`${target.kind}:${target.id}`);
    },
    onDragLeave: () => setOver((o) => (o === `${target.kind}:${target.id}` ? null : o)),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const d = drag;
      endDrag();
      if (!d || !accepts(target)) return;
      if (d.kind === "dept") void moveDepartment(d.id, target.id);
      else setDropped({ personId: d.id, onto: target.kind, to: target.id === UNPLACED ? null : target.id });
    },
  });
  const isOver = (kind: "person" | "dept", id: string) => over === `${kind}:${id}`;

  /* ── folding ──────────────────────────────────────────────────────────── */

  const toggle = (id: string) =>
    setFolded((f) => {
      const next = new Set(f);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  // A search opens everything, so no match hides inside a folded branch.
  const isFolded = (id: string) => !term && folded.has(id);
  const collapseAll = () => {
    const ids = new Set<string>();
    if (view === "departments") {
      const walk = (n: DeptNode) => {
        if (n.children.length && n.depth >= 1) ids.add(n.scope_id);
        n.children.forEach(walk);
      };
      model.departments.forEach(walk);
    } else {
      const walk = (n: PersonNode) => {
        if (n.reports.length && n.depth >= 1) ids.add(n.employee_id);
        n.reports.forEach(walk);
      };
      model.people.forEach(walk);
    }
    setFolded(ids);
  };

  async function downloadPdf(entityId?: string) {
    setDownloading(true);
    try {
      await api.downloadOrgChartPdf(currentLocale().startsWith("fr") ? "fr" : "en", entityId);
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setDownloading(false);
    }
  }

  const companies = chart.data?.companies ?? [];
  const pdfButton = {
    variant: "outline" as const,
    icon: <DownloadIcon width={16} height={16} aria-hidden />,
    loading: downloading,
  };

  /* ── boxes ────────────────────────────────────────────────────────────── */

  const foldButton = (id: string, count: number) => {
    if (!count) return null;
    const shut = isFolded(id);
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          toggle(id);
        }}
        aria-expanded={!shut}
        aria-label={shut ? tr("Expand") : tr("Collapse")}
        className="absolute -bottom-3 left-1/2 z-[1] flex h-6 min-w-6 -translate-x-1/2 items-center justify-center rounded-full border border-border bg-card px-1.5 text-xs font-semibold text-muted-foreground hover:bg-accent"
      >
        {shut ? `+${count}` : "−"}
      </button>
    );
  };

  /**
   * The avatar and its card, shared by both views. `online` is undefined (not
   * false) for someone with no login or who hides it, so the card says nothing
   * rather than "offline".
   */
  const avatarOf = (p: OrgPerson, isHead = false) => (
    <OrgAvatar
      person={p}
      isHead={isHead}
      online={p.user_id && !p.presence_hidden ? online[p.user_id] : undefined}
      hit={personHit(p)}
      department={deptName(p.scope_id)}
      manager={name(p.reports_to)}
      directReports={reportCount.get(p.employee_id) ?? 0}
      onManage={() => setOpenPerson(p.employee_id)}
    />
  );

  /** An avatar in a department box: draggable onto a manager or a department,
   *  and a drop target for somebody who should report to this person. */
  const personAvatar = (p: OrgPerson, isHead = false) => (
    // Dragging is a pointer shortcut layered over the real button inside, whose
    // card opens the sheet where Change Manager does the same by keyboard.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <span
      key={p.employee_id}
      draggable={movesPeople}
      onDragStart={startDrag({ kind: "person", id: p.employee_id })}
      onDragEnd={endDrag}
      {...dropProps({ kind: "person", id: p.employee_id })}
      className={cn(
        "inline-flex rounded-full",
        isOver("person", p.employee_id) && "org-drop",
        drag?.kind === "person" && drag.id === p.employee_id && "opacity-50",
      )}
    >
      {avatarOf(p, isHead)}
    </span>
  );

  const deptBox = (n: DeptNode) => {
    const all = opened.has(n.scope_id);
    const memberHit = term ? n.members.some(personHit) : false;
    const shown = all || memberHit ? n.members : n.members.slice(0, BOX_PEOPLE);
    const head = n.head_employee_id ? model.personById.get(n.head_employee_id) : undefined;
    return (
      // A pointer shortcut over the box's buttons: its name opens the sheet,
      // where Move Department and Change Manager do the same by keyboard.
      // eslint-disable-next-line jsx-a11y/no-static-element-interactions
      <div
        draggable={editsDepts}
        onDragStart={startDrag({ kind: "dept", id: n.scope_id })}
        onDragEnd={endDrag}
        {...dropProps({ kind: "dept", id: n.scope_id })}
        className={cn(
          // Sized by its people, not by a fixed width: the name and the head are
          // written out in full (no truncation), and the avatars wrap.
          "relative w-max min-w-44 max-w-80 rounded-xl border border-border bg-card px-3.5 pb-4 pt-3 text-left shadow-sm transition-colors",
          isOver("dept", n.scope_id) && "org-drop",
          deptHit(n) && "border-ring ring-2 ring-ring/30",
          drag?.kind === "dept" && drag.id === n.scope_id && "opacity-50",
        )}
      >
        <button type="button" onClick={() => setOpenDept(n.scope_id)} className="block w-full text-left">
          <span className="block break-words font-semibold">{n.name}</span>
          <span className="block break-words text-xs text-muted-foreground">
            {head ? tv("Head: {{name}}", { name: head.full_name }) : tr("No Head")}
          </span>
        </button>
        {n.members.length ? (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            {shown.map((p) => personAvatar(p, p.employee_id === n.head_employee_id))}
            {n.members.length > shown.length && (
              <button
                type="button"
                onClick={() => setOpened((o) => new Set(o).add(n.scope_id))}
                aria-label={tv("Show All {{n}}", { n: n.members.length })}
                className="grid h-9 w-9 place-items-center rounded-full border border-border text-xs font-semibold text-muted-foreground hover:bg-accent"
              >
                +{n.members.length - shown.length}
              </button>
            )}
          </div>
        ) : (
          <p className="mt-2 text-xs text-muted-foreground">{tr("Nobody in this department")}</p>
        )}
        {foldButton(n.scope_id, n.children.length)}
      </div>
    );
  };

  const deptLi = (n: DeptNode): React.ReactNode => (
    <li key={n.scope_id}>
      {deptBox(n)}
      {n.children.length > 0 && !isFolded(n.scope_id) && <ul>{n.children.map(deptLi)}</ul>}
    </li>
  );

  const unplacedBox = () => {
    if (!model.unplaced.length && !(drag?.kind === "person")) return null;
    return (
      <li key={UNPLACED}>
        <div
          {...dropProps({ kind: "dept", id: UNPLACED })}
          className={cn(
            "relative w-max min-w-44 max-w-80 rounded-xl border border-dashed border-input px-3.5 pb-3 pt-3",
            isOver("dept", UNPLACED) && "org-drop",
          )}
        >
          <div className="flex items-center gap-1.5">
            <span className="font-semibold">{tr("No Department")}</span>
            <span className="micro">{model.unplaced.length}</span>
          </div>
          {model.unplaced.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-3">
              {model.unplaced.map((p) => personAvatar(p))}
            </div>
          )}
        </div>
      </li>
    );
  };

  const personCard = (n: PersonNode) => {
    const nextDoor = n.company !== undefined;
    const dept = n.scope_id ? model.deptById.get(n.scope_id) : undefined;
    return (
      // A pointer shortcut over the card's button, which opens the sheet where
      // Change Manager does the same by keyboard.
      // eslint-disable-next-line jsx-a11y/no-static-element-interactions
      <div
        draggable={movesPeople && !nextDoor}
        onDragStart={startDrag({ kind: "person", id: n.employee_id })}
        onDragEnd={endDrag}
        {...dropProps({ kind: "person", id: n.employee_id })}
        className={cn(
          "relative w-48 rounded-xl border border-border bg-card px-3 pb-4 pt-3 text-center shadow-sm transition-colors",
          isOver("person", n.employee_id) && "org-drop",
          personHit(n) && "border-ring ring-2 ring-ring/30",
          drag?.kind === "person" && drag.id === n.employee_id && "opacity-50",
        )}
      >
        <div className="mb-1.5 flex justify-center">{avatarOf(n)}</div>
        {nextDoor ? (
          <span className="block truncate text-sm font-semibold">{n.full_name}</span>
        ) : (
          <button
            type="button"
            onClick={() => setOpenPerson(n.employee_id)}
            className="block w-full truncate text-sm font-semibold hover:underline"
          >
            {n.full_name}
          </button>
        )}
        <span className="block truncate text-xs text-muted-foreground">{n.job_title || " "}</span>
        <span className="mt-1.5 flex flex-wrap justify-center gap-1">
          {standing(n) && <Pill tone="warn">{tr(standing(n))}</Pill>}
          {n.company && <Pill tone="mute">{n.company}</Pill>}
          {dept && <Pill tone="mute">{dept.name}</Pill>}
          {!n.has_account && <Pill tone="mute">{tr("No Login")}</Pill>}
        </span>
        {foldButton(n.employee_id, n.reports.length)}
      </div>
    );
  };

  const personLi = (n: PersonNode): React.ReactNode => (
    <li key={n.employee_id}>
      {personCard(n)}
      {n.reports.length > 0 && !isFolded(n.employee_id) && <ul>{n.reports.map(personLi)}</ul>}
    </li>
  );

  /* ── the page ─────────────────────────────────────────────────────────── */

  const empty = chart.data && !chart.data.people.length && !chart.data.departments.length;
  const totals = chart.data?.totals;

  return (
    <section className={shell}>
      {confirmDialog}
      <PageHeader
        eyebrow={<HubCrumb area="People & HR" to="/hr" />}
        title={tr("Organisation")}
        description={tr(
          "The company structure: every employee in HR records, with or without a login, in their department and under their line manager. Drag a person onto a manager or a department, or a department under another; each box's sheet does the same from the keyboard.",
        )}
        action={
          <div className="flex flex-wrap gap-2">
            {companies.length > 1 ? (
              // One company on a paper that may be passed on (the company wall).
              <DropdownMenu label={tr("Company to Print")} trigger={<Button {...pdfButton}>{tr("Download PDF")}</Button>}>
                {companies.map((c) => (
                  <DropdownItem key={c.entity_id} onSelect={() => downloadPdf(c.entity_id)}>
                    {c.name}
                  </DropdownItem>
                ))}
              </DropdownMenu>
            ) : (
              <Button {...pdfButton} onClick={() => downloadPdf()}>
                {tr("Download PDF")}
              </Button>
            )}
            {can("create", "MOD-67") && <Button onClick={() => setAdding({ parent: null })}>{tr("Add Department")}</Button>}
          </div>
        }
      />
      <HubTabs />
      {chart.error ? (
        <ScreenError message={chart.error} what={tr("Organisation")} onRetry={chart.reload} />
      ) : !chart.data ? (
        <SkeletonTable rows={6} cols={3} />
      ) : empty ? (
        <EmptyState
          title={tr("Nobody is in HR records yet")}
          action={
            can("create", "MOD-67") ? <Button onClick={() => setAdding({ parent: null })}>{tr("Add Department")}</Button> : undefined
          }
        />
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Segmented
              label={tr("Chart view")}
              value={view}
              onChange={setView}
              options={[
                { value: "departments", label: tr("Departments") },
                { value: "people", label: tr("Reporting Lines") },
              ]}
            />
            <Input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={tr("Name, post or department")}
              aria-label={tr("Search the chart")}
              className="w-56 max-sm:w-full"
            />
            {term && (
              <span className="text-xs text-muted-foreground" aria-live="polite">
                {hits === 1 ? tr("1 match") : tv("{{n}} matches", { n: hits })}
              </span>
            )}
            <span className="flex-1" />
            <Button variant="ghost" size="sm" onClick={() => setFolded(new Set())}>
              {tr("Expand All")}
            </Button>
            <Button variant="ghost" size="sm" onClick={collapseAll}>
              {tr("Collapse All")}
            </Button>
            {totals && (
              <span className="text-xs text-muted-foreground">
                {tv("{{people}} people · {{departments}} departments · {{nologin}} without a login", {
                  people: totals.people,
                  departments: totals.departments,
                  nologin: totals.without_account,
                })}
              </span>
            )}
            {(movesPeople || editsDepts) && (
              <InfoHint label={tr("About moving on the chart")}>
                {tr(
                  "Drag a person onto their new manager or department, or a department onto the unit it belongs under. Without a mouse, open the box and use Change Manager, Change Department or Move Department.",
                )}
              </InfoHint>
            )}
          </div>
          <div className="rounded-xl border border-border bg-muted/30">
            <div className="org-tree" data-testid="org-tree">
              {view === "departments" ? (
                <ul>
                  {model.ceos.map(personLi)}
                  {model.departments.map(deptLi)}
                  {unplacedBox()}
                </ul>
              ) : (
                <ul>{model.people.map(personLi)}</ul>
              )}
            </div>
          </div>
        </div>
      )}

      {dropped && chart.data && (
        <DroppedPersonDialog
          chart={chart.data}
          move={dropped}
          onClose={() => setDropped(null)}
          onChangeManager={changeManager}
          onChangeDepartment={changeDepartment}
        />
      )}
      {openPerson && chart.data && (
        <PersonSheet
          chart={chart.data}
          personId={openPerson}
          canMove={movesPeople}
          onClose={() => setOpenPerson(null)}
          onChangeManager={changeManager}
          onChangeDepartment={changeDepartment}
          onOpenDepartment={(id) => {
            setOpenPerson(null);
            setOpenDept(id);
          }}
        />
      )}
      {openDept && chart.data && (
        <DepartmentSheet
          chart={chart.data}
          scopeId={openDept}
          canEdit={editsDepts}
          canAdd={addsDepts}
          canRemove={removesDepts}
          onClose={() => setOpenDept(null)}
          onRemove={removeDepartment}
          onMove={moveDepartment}
          onRename={(id, next) =>
            run(() => api.renameDepartment(id, next), tv("Renamed to {{name}}.", { name: next }))
          }
          onSetHead={(id, emp) =>
            run(
              () => api.setDepartmentHead(id, emp),
              emp
                ? tv("{{name}} now heads {{department}}.", { name: name(emp), department: deptName(id) })
                : tv("{{department}} no longer has a head.", { department: deptName(id) }),
            )
          }
          onAddUnder={(id) => {
            setOpenDept(null);
            setAdding({ parent: id });
          }}
          onOpenPerson={(id) => {
            setOpenDept(null);
            setOpenPerson(id);
          }}
        />
      )}
      {adding && chart.data && (
        <AddDepartmentDialog
          chart={chart.data}
          parent={adding.parent}
          onClose={() => setAdding(null)}
          onSaved={(label) => {
            setAdding(null);
            toast.success(tv("{{name}} added.", { name: label }));
            chart.reload();
          }}
        />
      )}
    </section>
  );
}

/* ── The question a drop asks ───────────────────────────────────────────── */

function DroppedPersonDialog({
  chart,
  move,
  onClose,
  onChangeManager,
  onChangeDepartment,
}: {
  chart: OrgChart;
  move: NonNullable<Dropped>;
  onClose: () => void;
  onChangeManager: (id: string, managerId: string | null) => Promise<boolean>;
  onChangeDepartment: (id: string, scopeId: string | null, reportsTo?: string) => Promise<boolean>;
}) {
  const [followHead, setFollowHead] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const p = chart.people.find((x) => x.employee_id === move.personId);
  if (!p) return null;
  const boss = p.reports_to ? managersOf(chart).find((x) => x.employee_id === p.reports_to) : undefined;
  const home = p.scope_id ? chart.departments.find((d) => d.scope_id === p.scope_id) : undefined;
  const toBoss = move.onto === "person" ? managersOf(chart).find((x) => x.employee_id === move.to) : undefined;
  const toDept = move.onto === "dept" ? chart.departments.find((d) => d.scope_id === move.to) : undefined;
  const head = headToFollow(chart, p, toDept?.scope_id ?? null);

  // The question in full, both names, where it can wrap: a title is one line.
  const question = toBoss
    ? tv("Make {{manager}} {{name}}'s manager?", { manager: toBoss.full_name, name: p.full_name })
    : toDept
      ? tv("Move {{name}} to {{department}}?", { name: p.full_name, department: toDept.name })
      : tv("Take {{name}} out of their department?", { name: p.full_name });
  const now =
    move.onto === "person"
      ? boss && tv("They report to {{manager}} now.", { manager: boss.full_name })
      : home && tv("They are in {{department}} now.", { department: home.name });

  async function save() {
    setBusy(true);
    const ok =
      move.onto === "person"
        ? await onChangeManager(p!.employee_id, move.to)
        : await onChangeDepartment(p!.employee_id, move.to, head && followHead ? head.employee_id : undefined);
    if (ok) onClose();
    else setBusy(false);
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={move.onto === "person" ? tr("Change Manager") : tr("Change Department")}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {tr("Cancel")}
          </Button>
          <Button loading={busy} onClick={save}>
            {move.onto === "person" ? tr("Change Manager") : tr("Change Department")}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <p className="font-medium text-foreground">{question}</p>
        <p>{now || tr("Their employee record changes too.")}</p>
        {head && <FollowHead head={head} checked={followHead} onChange={setFollowHead} />}
      </div>
    </Dialog>
  );
}

/** "Also Report to the head", ticked by default: moving someone to a department
 *  almost always moves their line too (ORG-03). */
function FollowHead({ head, checked, onChange }: { head: OrgPerson; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <Checkbox
      label={tv("Also Report to {{name}}", { name: head.full_name })}
      checked={checked}
      onCheckedChange={onChange}
      about={tr("They head the department you picked. Reporting Lines shows the new line at once.")}
      aboutLabel={tr("About Also Report To")}
    />
  );
}

/* ── The person's sheet: what the chart knows, and the keyboard moves ───── */

function PersonSheet({
  chart,
  personId,
  canMove,
  onClose,
  onChangeManager,
  onChangeDepartment,
  onOpenDepartment,
}: {
  chart: OrgChart;
  personId: string;
  canMove: boolean;
  onClose: () => void;
  onChangeManager: (id: string, managerId: string | null) => Promise<boolean>;
  onChangeDepartment: (id: string, scopeId: string | null, reportsTo?: string) => Promise<boolean>;
  onOpenDepartment: (id: string) => void;
}) {
  const p = chart.people.find((x) => x.employee_id === personId);
  const [manager, setManager] = React.useState(p?.reports_to ?? "");
  const [dept, setDept] = React.useState(p?.scope_id ?? "");
  const [busy, setBusy] = React.useState<"manager" | "dept" | null>(null);
  // Ticked again whenever another department is picked.
  const [followHead, setFollowHead] = React.useState(true);
  React.useEffect(() => {
    setManager(p?.reports_to ?? "");
    setDept(p?.scope_id ?? "");
  }, [p?.reports_to, p?.scope_id]);
  React.useEffect(() => setFollowHead(true), [dept]);
  if (!p) return null;

  // Nobody beneath this person can become their manager: that would loop.
  const below = reportingSubtree(chart, p.employee_id);
  const managers = managersOf(chart).filter((x) => !below.has(x.employee_id)).sort((a, b) => a.full_name.localeCompare(b.full_name));
  const departments = [...chart.departments].sort((a, b) => a.name.localeCompare(b.name));
  const boss = p.reports_to ? managersOf(chart).find((x) => x.employee_id === p.reports_to) : undefined;
  const home = p.scope_id ? chart.departments.find((d) => d.scope_id === p.scope_id) : undefined;
  const reports = chart.people.filter((x) => x.reports_to === p.employee_id).length;
  const head = headToFollow(chart, p, dept || null);

  async function save(kind: "manager" | "dept") {
    setBusy(kind);
    try {
      if (kind === "manager") await onChangeManager(p!.employee_id, manager || null);
      else await onChangeDepartment(p!.employee_id, dept || null, head && followHead ? head.employee_id : undefined);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Dialog open onClose={onClose} title={p.full_name} placement="right">
      <div className="space-y-4">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          {standing(p) && (
            <>
              <dt className="text-muted-foreground">{tr("Status")}</dt>
              <dd>
                <Pill tone="warn">{tr(standing(p))}</Pill>
              </dd>
            </>
          )}
          <dt className="text-muted-foreground">{tr("Post")}</dt>
          <dd>{p.job_title || ""}</dd>
          <dt className="text-muted-foreground">{tr("Matricule")}</dt>
          <dd>{p.staff_no || ""}</dd>
          <dt className="text-muted-foreground">{tr("Department")}</dt>
          <dd>
            {home ? (
              <button type="button" className="text-primary-ink hover:underline" onClick={() => onOpenDepartment(home.scope_id)}>
                {home.name}
              </button>
            ) : (
              tr("No Department")
            )}
          </dd>
          <dt className="text-muted-foreground">{tr("Manager")}</dt>
          <dd>{boss ? boss.full_name : tr("No Manager")}</dd>
          <dt className="text-muted-foreground">{tr("Direct Reports")}</dt>
          <dd>{reports}</dd>
          <dt className="text-muted-foreground">{tr("Login")}</dt>
          <dd>{p.has_account ? tr("Has a login") : tr("No login yet")}</dd>
        </dl>

        {canMove && (
          <>
            <div className="flex items-end gap-2">
              <Field label={tr("Manager")} className="flex-1">
                <Select value={manager} onChange={(e) => setManager(e.target.value)}>
                  <option value="">{tr("No Manager")}</option>
                  {managers.map((m) => (
                    <option key={m.employee_id} value={m.employee_id}>
                      {m.job_title ? `${m.full_name}, ${m.job_title}` : m.full_name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Button
                variant="outline"
                loading={busy === "manager"}
                disabled={manager === (p.reports_to ?? "")}
                onClick={() => save("manager")}
              >
                {tr("Change Manager")}
              </Button>
            </div>
            <div className="flex items-end gap-2">
              <Field label={tr("Department")} className="flex-1">
                <Select value={dept} onChange={(e) => setDept(e.target.value)}>
                  <option value="">{tr("No Department")}</option>
                  {departments.map((d) => (
                    <option key={d.scope_id} value={d.scope_id}>
                      {d.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Button
                variant="outline"
                loading={busy === "dept"}
                disabled={dept === (p.scope_id ?? "")}
                onClick={() => save("dept")}
              >
                {tr("Change Department")}
              </Button>
            </div>
            {head && dept !== (p.scope_id ?? "") && (
              <FollowHead head={head} checked={followHead} onChange={setFollowHead} />
            )}
          </>
        )}

        <AccessLink
          to={`/hr/employees?focus=${encodeURIComponent(p.employee_id)}`}
          className="inline-block text-sm font-medium text-primary-ink hover:underline"
        >
          {tr("Open Employee Record")}
        </AccessLink>
      </div>
    </Dialog>
  );
}

/* ── The department's sheet ─────────────────────────────────────────────── */

function DepartmentSheet({
  chart,
  scopeId,
  canEdit,
  canAdd,
  canRemove,
  onClose,
  onRemove,
  onMove,
  onRename,
  onSetHead,
  onAddUnder,
  onOpenPerson,
}: {
  chart: OrgChart;
  scopeId: string;
  canEdit: boolean;
  canAdd: boolean;
  canRemove: boolean;
  onClose: () => void;
  onRemove: (id: string) => Promise<void>;
  onMove: (id: string, parentId: string | null) => Promise<boolean>;
  onRename: (id: string, name: string) => Promise<boolean>;
  onSetHead: (id: string, employeeId: string | null) => Promise<boolean>;
  onAddUnder: (id: string) => void;
  onOpenPerson: (id: string) => void;
}) {
  const d = chart.departments.find((x) => x.scope_id === scopeId);
  const [label, setLabel] = React.useState(d?.name ?? "");
  const [head, setHead] = React.useState(d?.head_employee_id ?? "");
  const [parent, setParent] = React.useState(d?.parent_scope_id ?? "");
  const [busy, setBusy] = React.useState<"name" | "head" | "parent" | null>(null);
  React.useEffect(() => {
    setLabel(d?.name ?? "");
    setHead(d?.head_employee_id ?? "");
    setParent(d?.parent_scope_id ?? "");
  }, [d?.name, d?.head_employee_id, d?.parent_scope_id]);
  if (!d) return null;

  const members = chart.people
    .filter((p) => p.scope_id === d.scope_id)
    .sort((a, b) => a.full_name.localeCompare(b.full_name));
  // Its own people first in the head picker: a head is nearly always one of them.
  const others = managersOf(chart)
    .filter((p) => p.scope_id !== d.scope_id)
    .sort((a, b) => a.full_name.localeCompare(b.full_name));
  const inside = deptSubtree(chart, d.scope_id);
  const parents = chart.departments
    .filter((x) => !inside.has(x.scope_id))
    .sort((a, b) => a.name.localeCompare(b.name));
  const above = d.parent_scope_id ? chart.departments.find((x) => x.scope_id === d.parent_scope_id) : undefined;
  const empty = members.length === 0 && inside.size <= 1;
  const headPerson = d.head_employee_id ? managersOf(chart).find((p) => p.employee_id === d.head_employee_id) : undefined;

  async function save(kind: "name" | "head" | "parent") {
    setBusy(kind);
    try {
      if (kind === "name") await onRename(d!.scope_id, label.trim());
      else if (kind === "head") await onSetHead(d!.scope_id, head || null);
      else await onMove(d!.scope_id, parent || null);
    } finally {
      setBusy(null);
    }
  }

  const personOption = (p: OrgPerson) => (
    <option key={p.employee_id} value={p.employee_id}>
      {p.job_title ? `${p.full_name}, ${p.job_title}` : p.full_name}
    </option>
  );

  return (
    <Dialog open onClose={onClose} title={d.name} placement="right">
      <div className="space-y-4">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-muted-foreground">{tr("Code")}</dt>
          <dd>{d.code}</dd>
          <dt className="text-muted-foreground">{tr("Head")}</dt>
          <dd>{headPerson ? headPerson.full_name : tr("No Head")}</dd>
          <dt className="text-muted-foreground">{tr("Sits Under")}</dt>
          <dd>{above ? above.name : tr("Top Level")}</dd>
          <dt className="text-muted-foreground">{tr("People")}</dt>
          <dd>{members.length}</dd>
        </dl>

        {canEdit && (
          <>
            <div className="flex items-end gap-2">
              <Field label={tr("Name")} className="flex-1">
                <Input value={label} maxLength={160} onChange={(e) => setLabel(e.target.value)} />
              </Field>
              <Button
                variant="outline"
                loading={busy === "name"}
                disabled={!label.trim() || label.trim() === d.name}
                onClick={() => save("name")}
              >
                {tr("Rename")}
              </Button>
            </div>
            <div className="flex items-end gap-2">
              <Field label={tr("Head")} className="flex-1">
                <Select value={head} onChange={(e) => setHead(e.target.value)}>
                  <option value="">{tr("No Head")}</option>
                  {members.length > 0 && <optgroup label={d.name}>{members.map(personOption)}</optgroup>}
                  {others.length > 0 && <optgroup label={tr("Everyone else")}>{others.map(personOption)}</optgroup>}
                </Select>
              </Field>
              <Button
                variant="outline"
                loading={busy === "head"}
                disabled={head === (d.head_employee_id ?? "")}
                onClick={() => save("head")}
              >
                {tr("Set Head")}
              </Button>
            </div>
            <div className="flex items-end gap-2">
              <Field label={tr("Sits Under")} className="flex-1">
                <Select value={parent} onChange={(e) => setParent(e.target.value)}>
                  <option value="">{tr("Top Level")}</option>
                  {parents.map((x) => (
                    <option key={x.scope_id} value={x.scope_id}>
                      {x.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Button
                variant="outline"
                loading={busy === "parent"}
                disabled={parent === (d.parent_scope_id ?? "")}
                onClick={() => save("parent")}
              >
                {tr("Move Department")}
              </Button>
            </div>
          </>
        )}

        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">{tr("People")}</h3>
            {canAdd && (
              <Button variant="ghost" size="sm" icon={<PlusIcon width={14} height={14} aria-hidden />} onClick={() => onAddUnder(d.scope_id)}>
                {tr("Add Department Under It")}
              </Button>
            )}
          </div>
          {members.length ? (
            <ul className="space-y-0.5">
              {members.map((p) => (
                <li key={p.employee_id}>
                  <button
                    type="button"
                    onClick={() => onOpenPerson(p.employee_id)}
                    className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left hover:bg-accent"
                  >
                    <Avatar name={p.full_name} size="sm" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm">{p.full_name}</span>
                      {p.job_title && <span className="block truncate text-xs text-muted-foreground">{p.job_title}</span>}
                    </span>
                    {standing(p) && <Pill tone="warn">{tr(standing(p))}</Pill>}
                    {!p.has_account && <Pill tone="mute">{tr("No Login")}</Pill>}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">{tr("Nobody in this department")}</p>
          )}
        </div>

        {canRemove && (
          <div className="flex items-center gap-1.5 border-t border-border pt-4">
            <Button variant="outline" size="sm" disabled={!empty} onClick={() => onRemove(d.scope_id)}>
              {tr("Remove Department")}
            </Button>
            <InfoHint label={tr("About removing a department")}>
              {tr("Only an empty department can be removed: move its people and the departments under it first.")}
            </InfoHint>
          </div>
        )}
      </div>
    </Dialog>
  );
}

/* ── Add Department ─────────────────────────────────────────────────────── */

function AddDepartmentDialog({
  chart,
  parent,
  onClose,
  onSaved,
}: {
  chart: OrgChart;
  parent: string | null;
  onClose: () => void;
  onSaved: (name: string) => void;
}) {
  const [label, setLabel] = React.useState("");
  const [code, setCode] = React.useState("");
  const [codeTouched, setCodeTouched] = React.useState(false);
  const [under, setUnder] = React.useState(parent ?? "");
  const [company, setCompany] = React.useState("");
  const companies = chart.companies ?? [];
  const [busy, setBusy] = React.useState(false);
  const toast = useToast();
  const taken = React.useMemo(() => chart.departments.map((d) => d.code), [chart.departments]);
  const shownCode = codeTouched ? code : suggestCode(label, taken);
  const departments = [...chart.departments].sort((a, b) => a.name.localeCompare(b.name));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api.createDepartment({
        name: label.trim(),
        code: shownCode.trim(),
        parent_scope_id: under || null,
        ...(company ? { entity_id: company } : {}),
      });
      onSaved(label.trim());
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={tr("Add Department")}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {tr("Cancel")}
          </Button>
          <Button type="submit" form="org-add-department" loading={busy} disabled={!label.trim() || !shownCode.trim()}>
            {tr("Add Department")}
          </Button>
        </>
      }
    >
      <form id="org-add-department" onSubmit={submit} className="space-y-3">
        <Field label={tr("Name")} required>
          <Input value={label} maxLength={160} onChange={(e) => setLabel(e.target.value)} />
        </Field>
        <Field label={tr("Code")} required about={tr("A short code, unique in the company. Suggested from the name; change it if you like.")}>
          <Input
            value={shownCode}
            maxLength={40}
            onChange={(e) => {
              setCodeTouched(true);
              setCode(e.target.value.toUpperCase());
            }}
          />
        </Field>
        <Field label={tr("Sits Under")}>
          <Select value={under} onChange={(e) => setUnder(e.target.value)}>
            <option value="">{tr("Top Level")}</option>
            {departments.map((d) => (
              <option key={d.scope_id} value={d.scope_id}>
                {d.name}
              </option>
            ))}
          </Select>
        </Field>
        {companies.length > 1 && (
          <Field
            label={tr("Company")}
            about={tr("Your companies are kept apart: only the company you choose sees this department. Every Company shows it to both, until people of one company only are in it.")}
          >
            <Select value={company} onChange={(e) => setCompany(e.target.value)}>
              <option value="">{tr("Every Company")}</option>
              {companies.map((c) => (
                <option key={c.entity_id} value={c.entity_id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
      </form>
    </Dialog>
  );
}
