/**
 * The Organisation chart (People & HR › Organisation).
 *
 * One read, `GET /employees/org-chart`: every employee not terminated, with or
 * without a login, and the department tree (`scope`, company → branch →
 * department). Gated on the employees module's `view`, like the roster.
 *
 * The writes are the ones that already exist, so the chart can never drift from
 * the record: a person moves through the ordinary employee PATCH (MOD-02
 * `edit`, with its loop check on `reports_to`), and a department through the
 * scope routes (MOD-67), which keep the approval tree and its cache in step.
 */
import { tenant, tenantDownload } from "./api-client";
import type { PersonCard } from "./smartcomm-api";

export type OrgDepartment = {
  scope_id: string;
  code: string;
  name: string;
  parent_scope_id: string | null;
  /** Resolved by the server against the people on the chart: null when the
   *  head left or was picked in the other environment. */
  head_employee_id: string | null;
  headcount: number;
};

export type OrgPerson = {
  employee_id: string;
  full_name: string;
  job_title: string | null;
  staff_no: string | null;
  /** ACTIVE, SUSPENDED or PENDING (a start date still to come). The chart
   *  marks the last two: see `standing` in organisation-model.ts. */
  status: string;
  /** Active already, with a first day still to come. */
  not_started?: boolean;
  /** Whether this person can sign in. Nobody is left off for lacking one. */
  has_account: boolean;
  scope_id: string | null;
  reports_to: string | null;
  /* The person card (5 Dec 2026). Absent on the PDF and AI reads, and all of
     them optional so a chart without them still draws. */
  /** Photo URL when HR has one; the avatar falls back to initials. */
  avatar_ref?: string | null;
  /** WORK email and phones. The personal ones are field-masked and never here. */
  email?: string | null;
  phone_mobile?: string | null;
  phone_desk?: string | null;
  /** The login to message and to read presence for. Null: no login. */
  user_id?: string | null;
  /** The member chose to hide when they were last here. */
  presence_hidden?: boolean;
  last_seen_at?: string | null;
};

/** The CEO of the other company, on each chart while the companies are kept
 *  apart: a card to look at and write to. In no department, count or record. */
export type OrgCeo = {
  employee_id: string;
  full_name: string;
  job_title: string | null;
  /** The company they lead. */
  company: string | null;
  avatar_ref?: string | null;
  user_id?: string | null;
  presence_hidden?: boolean;
  last_seen_at?: string | null;
};

/** One of the companies a CEO keeps apart (the company wall). */
export type OrgCompany = { entity_id: string; name: string };

export type OrgChart = {
  /** Both companies, for a CEO while they are kept apart. Otherwise empty. */
  companies?: OrgCompany[];
  departments: OrgDepartment[];
  people: OrgPerson[];
  ceos?: OrgCeo[];
  totals: {
    departments: number;
    people: number;
    without_account: number;
    without_department: number;
  };
};

export const fetchOrgChart = () => tenant<OrgChart>("/employees/org-chart");

/** One person's card by HR record: the same card Smart Comms opens. */
export const fetchOrgPersonCard = (employeeId: string) =>
  tenant<PersonCard>(`/employees/org-chart/people/${encodeURIComponent(employeeId)}`);

/** Who is online right now, keyed by login id. Advisory: `{}` when unknown. */
export const fetchOrgPresence = () =>
  tenant<{ online: Record<string, boolean> }>("/employees/org-chart/presence");

/** The chart as a PDF, drawn on the server by the document engine. Where the
 *  companies are kept apart it holds one of them, and must be told which. */
export const downloadOrgChartPdf = (lang: "en" | "fr", entityId?: string) =>
  tenantDownload(
    `/employees/org-chart/pdf?lang=${lang}${entityId ? `&entity_id=${encodeURIComponent(entityId)}` : ""}`,
    lang === "fr" ? "organigramme.pdf" : "organisation-chart.pdf",
  );

/* ── People: the ordinary employee edit ─────────────────────────────────── */

/** `null` puts them at the top of the chart. A loop is refused by the server. */
export const setManager = (employeeId: string, managerId: string | null) =>
  tenant(`/employees/${employeeId}`, {
    method: "PATCH",
    body: { reports_to: managerId },
  });

/**
 * `null` takes them out of every department. `reportsTo`, when given, moves
 * their reporting line in the same edit (ORG-03: "Also report to the head"),
 * so the two never disagree half way; the server loop-checks it as usual.
 */
export const setDepartment = (employeeId: string, scopeId: string | null, reportsTo?: string) =>
  tenant(`/employees/${employeeId}`, {
    method: "PATCH",
    body: reportsTo ? { scope_id: scopeId, reports_to: reportsTo } : { scope_id: scopeId },
  });

/* ── Departments: the scope routes ──────────────────────────────────────── */

export const createDepartment = (body: {
  code: string;
  name: string;
  parent_scope_id: string | null;
  entity_id?: string | null;
}) => tenant<{ scope_id: string }>("/scopes", { method: "POST", body });

/** Refused by the server, in words, while anything still hangs from it. */
export const removeDepartment = (scopeId: string) => tenant(`/scopes/${scopeId}`, { method: "DELETE" });

export const renameDepartment = (scopeId: string, name: string) =>
  tenant(`/scopes/${scopeId}`, { method: "PATCH", body: { name } });

/** `null` makes it a top-level unit. A loop is refused by the server. */
export const moveDepartment = (scopeId: string, parentId: string | null) =>
  tenant(`/scopes/${scopeId}`, {
    method: "PATCH",
    body: { parent_scope_id: parentId },
  });

export const setDepartmentHead = (scopeId: string, employeeId: string | null) =>
  tenant(`/scopes/${scopeId}/head`, {
    method: "PUT",
    body: { employee_id: employeeId },
  });
