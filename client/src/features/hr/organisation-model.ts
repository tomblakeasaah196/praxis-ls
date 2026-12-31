/**
 * The Organisation chart's shape, kept out of the component so it can be
 * tested without rendering: two forests from one payload.
 *
 *   departments   the scope tree (parent_scope_id), each node carrying its
 *                 people, head first
 *   people        the reporting tree (reports_to)
 *
 * Defensive the same way `buildScopeTree` is: a parent or manager that is not
 * on the chart makes a root rather than a missing node, and a cycle in data
 * that predates the server's guards is broken by visiting each id once. A
 * chart that silently drops somebody is worse than one with an odd root.
 */
import type { OrgCeo, OrgChart, OrgDepartment, OrgPerson } from "@/lib/org-chart-api";

export type DeptNode = OrgDepartment & {
  children: DeptNode[];
  /** Everyone in this department, head first, then by name. */
  members: OrgPerson[];
  depth: number;
};

export type PersonNode = OrgPerson & {
  /** Set for the other company's CEO: beside this company, not in it. */
  company?: string | null;
  reports: PersonNode[];
  depth: number;
};

export type OrgModel = {
  departments: DeptNode[];
  /** People whose department is not set (or not on the chart). */
  unplaced: OrgPerson[];
  people: PersonNode[];
  /** The other company's CEO, for the top of the departments. */
  ceos: PersonNode[];
  deptById: Map<string, OrgDepartment>;
  personById: Map<string, OrgPerson>;
};

/** True the first time an id is seen, false after: one visit per node. */
function firstVisit(seen: Set<string>, id: string): boolean {
  if (seen.has(id)) return false;
  seen.add(id);
  return true;
}

const byName = (a: { full_name: string }, b: { full_name: string }) =>
  a.full_name.localeCompare(b.full_name);

/** The other company's CEO in the shape the chart draws a person. */
const asPerson = (c: OrgCeo): OrgPerson & { company: string } => ({
  ...c,
  company: c.company ?? "",
  staff_no: null,
  status: "ACTIVE",
  has_account: true,
  scope_id: null,
  reports_to: null,
});

/** Everybody somebody here may report to: the people, and the other company's CEO. */
export function managersOf(chart: OrgChart | null | undefined): OrgPerson[] {
  return [...(chart?.ceos ?? []).map(asPerson), ...(chart?.people ?? [])];
}

/**
 * The mark beside somebody who is on the chart and not at work (PEO-25):
 * suspended, or hired with a first day still to come (`not_started`: somebody
 * already Active can have one too). "" for everybody else.
 * The words are dictionary keys, so the caller passes them through `tr`.
 */
export function standing(p: Pick<OrgPerson, "status" | "not_started">): "" | "Suspended" | "Not Started" {
  if (p.status === "SUSPENDED") return "Suspended";
  return p.status === "PENDING" || p.not_started ? "Not Started" : "";
}

/**
 * The head of the department a person is moving to, when they can become that
 * person's manager: not the person, not somebody who reports up to them (that
 * would loop) and not the manager they already have.
 */
export function headToFollow(chart: OrgChart, person: OrgPerson, scopeId: string | null): OrgPerson | undefined {
  const id = scopeId ? chart.departments.find((d) => d.scope_id === scopeId)?.head_employee_id : null;
  if (!id || id === person.employee_id || id === person.reports_to) return undefined;
  return reportingSubtree(chart, person.employee_id).has(id) ? undefined : chart.people.find((p) => p.employee_id === id);
}

export function buildOrgModel(chart: OrgChart | null | undefined): OrgModel {
  const departments = chart?.departments ?? [];
  const people = chart?.people ?? [];
  const deptById = new Map(departments.map((d) => [d.scope_id, d]));
  const ceos = (chart?.ceos ?? []).map(asPerson);
  const personById = new Map(managersOf(chart).map((p) => [p.employee_id, p]));

  /* ── departments ── */
  const members = new Map<string, OrgPerson[]>();
  const unplaced: OrgPerson[] = [];
  for (const p of people) {
    if (p.scope_id && deptById.has(p.scope_id)) {
      members.set(p.scope_id, [...(members.get(p.scope_id) ?? []), p]);
    } else unplaced.push(p);
  }
  const dNodes = new Map<string, DeptNode>();
  for (const d of departments) {
    const list = [...(members.get(d.scope_id) ?? [])].sort(byName);
    const head = d.head_employee_id;
    if (head) list.sort((a, b) => Number(b.employee_id === head) - Number(a.employee_id === head));
    dNodes.set(d.scope_id, { ...d, children: [], members: list, depth: 0 });
  }
  const dRoots: DeptNode[] = [];
  for (const n of dNodes.values()) {
    const parent = n.parent_scope_id ? dNodes.get(n.parent_scope_id) : undefined;
    if (parent && parent.scope_id !== n.scope_id) parent.children.push(n);
    else dRoots.push(n);
  }
  const seenD = new Set<string>();
  const shapeD = (list: DeptNode[], depth: number): DeptNode[] =>
    list
      .filter((n) => firstVisit(seenD, n.scope_id))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((n) => Object.assign(n, { depth, children: shapeD(n.children, depth + 1) }));
  // A cycle has no root, so anything still unseen after the walk is promoted.
  const deptForest = shapeD(dRoots, 0);
  for (const n of dNodes.values()) if (!seenD.has(n.scope_id)) deptForest.push(...shapeD([n], 0));

  /* ── people ── */
  const pNodes = new Map<string, PersonNode>();
  for (const p of [...ceos, ...people]) pNodes.set(p.employee_id, { ...p, reports: [], depth: 0 });
  const pRoots: PersonNode[] = [];
  for (const n of pNodes.values()) {
    const boss = n.reports_to ? pNodes.get(n.reports_to) : undefined;
    if (boss && boss.employee_id !== n.employee_id) boss.reports.push(n);
    else pRoots.push(n);
  }
  const seenP = new Set<string>();
  const shapeP = (list: PersonNode[], depth: number): PersonNode[] =>
    list
      .filter((n) => firstVisit(seenP, n.employee_id))
      .sort(byName)
      .map((n) => Object.assign(n, { depth, reports: shapeP(n.reports, depth + 1) }));
  // Somebody with reports sits before somebody without, so the chart opens on
  // its managers rather than on an alphabetical row of everyone unplaced. The
  // other company's CEO is above them all.
  const peopleForest = shapeP(pRoots, 0).sort(
    (a, b) => Number(b.company !== undefined) - Number(a.company !== undefined) || Number(b.reports.length > 0) - Number(a.reports.length > 0) || byName(a, b),
  );
  for (const n of pNodes.values()) if (!seenP.has(n.employee_id)) peopleForest.push(...shapeP([n], 0));

  return {
    departments: deptForest,
    unplaced: unplaced.sort(byName),
    people: peopleForest,
    ceos: ceos.map((c) => ({ ...c, reports: [], depth: 0 })),
    deptById,
    personById,
  };
}

/** A department and everything beneath it: where it may NOT be moved to. */
export function deptSubtree(chart: OrgChart | null | undefined, scopeId: string): Set<string> {
  const kids = new Map<string, string[]>();
  for (const d of chart?.departments ?? []) {
    if (d.parent_scope_id) kids.set(d.parent_scope_id, [...(kids.get(d.parent_scope_id) ?? []), d.scope_id]);
  }
  const out = new Set<string>();
  const walk = (id: string) => {
    if (out.has(id)) return;
    out.add(id);
    (kids.get(id) ?? []).forEach(walk);
  };
  walk(scopeId);
  return out;
}

/** A person and everyone who reports to them, however deep: who may NOT become their manager. */
export function reportingSubtree(chart: OrgChart | null | undefined, employeeId: string): Set<string> {
  const kids = new Map<string, string[]>();
  for (const p of chart?.people ?? []) {
    if (p.reports_to) kids.set(p.reports_to, [...(kids.get(p.reports_to) ?? []), p.employee_id]);
  }
  const out = new Set<string>();
  const walk = (id: string) => {
    if (out.has(id)) return;
    out.add(id);
    (kids.get(id) ?? []).forEach(walk);
  };
  walk(employeeId);
  return out;
}

/** Search: name, post or matricule, case and accent insensitive. */
export function fold(s: string | null | undefined): string {
  return (s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

export function personMatches(p: OrgPerson, term: string): boolean {
  const t = fold(term.trim());
  if (!t) return false;
  return fold(`${p.full_name} ${p.job_title ?? ""} ${p.staff_no ?? ""}`).includes(t);
}

export function deptMatches(d: OrgDepartment, term: string): boolean {
  const t = fold(term.trim());
  if (!t) return false;
  return fold(`${d.name} ${d.code}`).includes(t);
}

/**
 * A department code from its name, unique among `taken` (the server uppercases
 * and refuses a duplicate). "Human Resources" → "HR", "Finance" → "FINANCE".
 */
export function suggestCode(name: string, taken: Iterable<string>): string {
  const words = fold(name)
    .toUpperCase()
    .replace(/[^A-Z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return "";
  const base = (words.length > 1 ? words.map((w) => w[0]).join("") : words[0]).slice(0, 12);
  const used = new Set([...taken].map((c) => c.toUpperCase()));
  if (!used.has(base)) return base;
  for (let i = 2; i < 100; i++) if (!used.has(`${base}${i}`)) return `${base}${i}`;
  return base;
}
