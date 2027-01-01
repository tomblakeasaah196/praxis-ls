/**
 * The app's areas and their sections — one definition, two consumers.
 *
 * WHAT PROBLEM THIS SOLVES. Every area in this product is a hub with a tab
 * strip: `/finance/:section`, `/fleet/:section`, and so on. The ribbon's second
 * row shows those same destinations, because that is the point of a ribbon —
 * the navigation belongs in the chrome, not stacked a third time above the
 * data. If the two were written out separately they would drift, and the drift
 * would be invisible: a tab added to a hub simply would not appear in the
 * ribbon, and nobody would notice until a user could not find a screen they had
 * been told existed.
 *
 * So the section list lives here, as data. `hubTabs()` in `tabbed-hub.tsx`
 * zips it with the page components to build a hub's tabs; the ribbon reads it
 * directly. `areas.test.ts` pins that the two agree.
 *
 * COMPONENTS ARE DELIBERATELY ABSENT. Every screen in this app is a lazy route
 * (app.tsx), and the shell is eager — so a map that named components would drag
 * all sixty screens into the shell's chunk and undo the route splitting. Labels
 * and keys are all the chrome needs.
 *
 * THE TAXONOMY IS NOT HERE, AND MUST NOT BE. Which of the six workflow verbs an
 * area belongs to is `platform.module_catalogue.group_key`, delivered per
 * request by `GET /permissions/mine`. This file says what exists and what it is
 * called; the server says who may see it and where it sits. The join between
 * the two is by module key, which comes from `screen-registry.json` — the file
 * the house rules already require a new route to be registered in.
 */

import type * as React from "react";
import { routeAccess } from "@praxis/shared";

/** One destination inside an area. `to` defaults to `<basePath>/<key>`. */
export type AreaSection = {
  key: string;
  label: string;
  /** For sections that are not routed under their area — Governance's are all
   *  top-level paths (`/approvals`, `/audit`), which is historical and not
   *  worth a redirect table to hide. */
  to?: string;
};

/**
 * Areas where everyone who can sign in has something (Library: Learning), so
 * they are shown under the first verb a person holds when it is not the area's
 * own `family`.
 */
export const FOR_EVERYONE: ReadonlySet<string> = new Set(["library"]);

/**
 * A section offered only to a person who may DO something, not just read the
 * area. Kept beside AREAS rather than in a section literal, because the Help
 * Center's twin of this file (packages/shared/guide/areas.js) reads sections
 * as plain `{ key, label }`.
 *
 * The Library Trash (DOC-15, owner answer 5, 10/12/2026) is for whoever may
 * remove a document: `delete` on clients or suppliers, or Full on the vault.
 */
export const SECTION_NEEDS: Readonly<Record<string, { anyOf: readonly string[]; action: "delete" }>> = {
  // Whoever may remove a kind of document (document_vault.trash.js KINDS):
  // clients, suppliers, corporate entities, staff papers, or the vault itself
  // (Library audit X-04, D6).
  "/library/trash": { anyOf: ["MOD-03", "MOD-04", "MOD-01", "MOD-12", "MOD-64"], action: "delete" },
};

/**
 * Does this person get the section at `route`? Yes unless its one figure is
 * hidden from them, or SECTION_NEEDS names it and they hold none of its modules
 * with the action. Unknown actions (an older API, the first paint) are offered,
 * as `canDo` offers them.
 */
export function sectionOffered(
  access: { actions?: Record<string, string[]>; isCeo?: boolean; hiddenFields?: string[] },
  route: string,
): boolean {
  if (routeAccess.hidesItsField(access, route)) return false;
  const needs = SECTION_NEEDS[route];
  if (!needs || access.isCeo || !access.actions) return true;
  const held = access.actions;
  return needs.anyOf.some((m) => (held[m.toUpperCase()] ?? []).includes(needs.action));
}

export type Area = {
  /** Stable id. Used as a rail-pin key, so renaming one un-pins it. */
  key: string;
  label: string;
  /** Route prefix. `""` for areas that ARE a single screen (Control Tower). */
  basePath: string;
  /** Where the area's own landing page is. Defaults to `basePath`. */
  to?: string;
  /** The family an area sits in when its modules do not decide it. An area is
   *  normally placed by the vote of its screens' modules (ribbon-model.ts).
   *  This places one with no gated screen, meant for every signed-in person
   *  (the Help Center), and settles a TIE for a gated one whose tabs are spread
   *  evenly across families (Settings & Admin: Configure, Engage and Monitor
   *  one module each). It never outvotes a majority. Written after `to` and
   *  before `sections`, the order packages/shared/guide/areas.js reads. */
  family?: string;
  sections: AreaSection[];
};

/**
 * Ordered, and the order is what a user sees left to right in the ribbon's
 * second row. Areas within a family keep the sequence the product reads in
 * (sell → move → bill), not alphabetical.
 */
export const AREAS: Area[] = [
  { key: "tower", label: "Control Tower", basePath: "", to: "/", sections: [] },
  {
    key: "workspace",
    label: "My Workspace",
    basePath: "/workspace",
    // Four views of one queue. "Today" is the landing because it is the answer
    // to the question the page exists for — what wants me, and when — and it is
    // the only one that puts tasks and appointments in the SAME list, which is
    // the point of them sharing a surface rather than being two screens.
    //
    // Analytics is LAST and it is deliberately not first: it reports on the
    // other three, and a hub that opens on a dashboard asks the reader to
    // interpret before it lets them act. It is the same authorised task
    // population the other three draw, counted — never an HR appraisal, a KPI
    // rating or a compensation input, which live in Empower behind their own
    // module and their own grants.
    sections: [
      { key: "today", label: "Today" },
      { key: "tasks", label: "Tasks" },
      { key: "calendar", label: "Calendar" },
      // The private notebook (25/12/2026), beside what it is written about.
      // The same notes as the window the rail opens. Ungated: everybody has one.
      { key: "notes", label: "My Notes" },
      { key: "analytics", label: "Analytics" },
      // The person's own HR (3 Dec 2026): attendance, leave, pay, reviews,
      // contracts and discipline, as tabs of one page. It sits here because
      // this is the page about the person signed in, and the owner asked for
      // it to be reachable from My Workspace and not only the account menu.
      // Ungated: it reads only `/mine` endpoints.
      { key: "my-hr", label: "My HR" },
      // The payments and purchases the person asked for, and the cash they
      // hold to account for (Transact restructure §8, TRX-70). Here because
      // anyone may ask and approval is the control: no Finance or Procurement
      // grant is needed. Ungated: it calls only `/mine` endpoints.
      { key: "my-requests", label: "My Requests" },
      // Your own signature, name stamp and the seals you may apply, with every
      // signature you made (3 Dec 2026). Here for the same reason as My HR:
      // it is about the person signed in, and the owner asked for it as a tab
      // of My Workspace. Ungated: it reads only the caller's own marks.
      { key: "my-signature", label: "My Signature" },
      // Your own alerts and their settings, then how you sign in (4 Dec 2026).
      // Both are about the person signed in, like My HR and My Signature, and
      // both were under admin areas (Governance; Security & Access) that most
      // people cannot open. My Security is LAST, on the owner's word.
      // Ungated: each reads only the caller's own rows.
      { key: "notifications", label: "Notifications" },
      // Your own text size, fonts, rail shortcuts and Control Tower band
      // (SET-17, 10/12/2026): about the person signed in, so it is a tab here
      // for everyone, like My HR. Ungated: it reads only the caller's own row.
      { key: "my-appearance", label: "My Appearance" },
      { key: "my-security", label: "My Security" },
    ],
  },
  /**
   * Praxis AI — the assistant's workspace.
   *
   * IT SITS IN OVERVIEW, and the placement is load-bearing rather than tidy.
   * `buildRibbon` derives an area's family by VOTE of its screens' `module_key`
   * (ribbon-model.ts), and drops any area whose routes are ungated entirely,
   * so where this lands is decided by the registry entry for `/ai`, which gates
   * it on MOD-78 (Praxis AI). That module sits in the `monitor` group (platform
   * 0134), so it votes Overview, and a role without the Praxis AI line in its
   * permissions does not see the area at all (owner decision, 3 Dec 2026).
   *
   * WHY NOT BESIDE AI CONTROL. AI Control is gated on MOD-70 and lands in
   * Configure, which is right for it: it is where an administrator sees the
   * month's spend and sets the budget. This is where a user ASKS the assistant
   * something. Filing the two together would put a daily tool behind an admin
   * heading.
   *
   * WHY NOT INSIDE A MODULE FAMILY. It reads Finance and Operations and
   * Procurement. Under any one of them the label would misstate its scope.
   */
  { key: "ai", label: "Praxis AI", basePath: "/ai", sections: [] },
  { key: "comms", label: "Smart Comms", basePath: "/comms", sections: [] },
  {
    key: "support",
    label: "Support & Feedback",
    basePath: "/support",
    sections: [],
  },
  // The Help Center in the Monitor row (SET-11, 10/12/2026); the sidebar link
  // stays. It is open to everyone, so it has no module to vote with and
  // `family` places it instead (ribbon-model.ts).
  {
    key: "help",
    label: "Help Center",
    basePath: "/help",
    family: "monitor",
    sections: [],
  },

  {
    key: "sales",
    label: "Sales & CRM",
    basePath: "/sales",
    sections: [
      // The lean revamp (doc/SALES_CRM_LEAN_REVAMP_GUIDE.md §3.1).
      // Quote Requests, Opportunities and Meetings folded into Leads (a request
      // is the deal, a meeting is scheduled from the company); their old
      // addresses redirect (app.tsx). Proposals merged into Quotations in
      // PR 6; /sales/proposals redirects there.
      // Commercial was folded in here (owner, 23/12/2026): its Margin
      // Simulation became Margins, its calculator moved as it was, and Pricing
      // Variance is a view of Reconciliation. Its addresses redirect.
      { key: "leads", label: "Leads" },
      { key: "quotations", label: "Quotations" },
      { key: "margins", label: "Margins" },
      { key: "extra-charge-simulation", label: "Extra-charge Simulation" },
      { key: "enquiries", label: "General Enquiries" },
      { key: "success-stories", label: "Success Stories" },
    ],
  },
  {
    key: "procurement",
    label: "Procurement",
    basePath: "/procurement",
    sections: [
      { key: "purchase-requests", label: "Requests" },
      { key: "purchase-orders", label: "Purchase Orders" },
      { key: "goods-received", label: "Goods Received" },
      // Supplier Invoices moved to Transact › Payments as Payables (Transact
      // restructure D3, TRX-22); a purchase order still links to its invoices.
    ],
  },

  {
    key: "operations",
    label: "Operations",
    basePath: "/operations",
    sections: [
      { key: "files", label: "Files" },
      { key: "milestones", label: "Milestones" },
      { key: "transit-orders", label: "Transit Orders" },
      { key: "delivery-notes", label: "Delivery Notes" },
      // Service types moved to Master Data — the taxonomy IS master data
      // (0310_operations.sql:7). Backend module stays under operations and
      // rides MOD-29; only the UI regrouped.
    ],
  },
  {
    key: "costing",
    label: "Costing",
    basePath: "/costing",
    // Fulfil, right after Operations (Transact restructure D5, TRX-27): it
    // prices and follows an operations file. Cash Requests and Régie moved to
    // Transact › Payments (TRX-23); their old addresses redirect (app.tsx).
    sections: [
      { key: "costing", label: "Costing" },
      // ENG-04: Sales' asks to price a request before any file exists.
      { key: "requests", label: "Costing Requests" },
      { key: "cost-tracking", label: "Cost Tracking" },
      { key: "reconciliation", label: "Budget Reconciliation" },
    ],
  },
  {
    key: "wms",
    label: "Warehouse",
    basePath: "/wms",
    sections: [
      { key: "locations", label: "Locations" },
      { key: "inventory", label: "Inventory" },
      { key: "inbound", label: "Inbound / GRN" },
      { key: "outbound", label: "Outbound" },
      { key: "equipment", label: "Equipment" },
      { key: "cycle-counts", label: "Cycle Counts" },
    ],
  },
  {
    key: "fleet",
    label: "Fleet",
    basePath: "/fleet",
    sections: [
      { key: "vehicles", label: "Vehicles" },
      { key: "compliance", label: "Compliance" },
      { key: "work-orders", label: "Work Orders" },
      { key: "dispatch", label: "Dispatch" },
      { key: "fuel", label: "Fuel Log" },
      { key: "drivers", label: "Drivers" },
      { key: "incidents", label: "Incidents" },
    ],
  },

  /*
   * TRANSACT, FOUR AREAS (doc/TRANSACT_RESTRUCTURE_ENGINEERING_GUIDE.md §3.1,
   * TRX-20). Finance was one area of eleven tabs; it is now Billing (what
   * clients owe us), Payments (what leaves), Accounting (the books) and
   * Treasury (where the money is), in that order. Every old /finance/<key>
   * address redirects to its new home, id and query kept (app.tsx).
   */
  {
    key: "billing",
    label: "Billing",
    basePath: "/billing",
    sections: [
      // Receivables is the Ageing view of Invoices (?view=ageing, MOD-52).
      { key: "invoices", label: "Invoices" },
      { key: "proformas", label: "Proformas & Deposits" },
      { key: "credit-notes", label: "Credit Notes" },
    ],
  },
  {
    key: "payments",
    label: "Payments",
    basePath: "/payments",
    // Outflows replaced Office Expenses (PR 3 of the restructure, TRX-50);
    // /payments/office-expenses redirects to it.
    sections: [
      { key: "requests", label: "Payment Requests" },
      { key: "advances", label: "Cash Advances" },
      { key: "payables", label: "Payables" },
      { key: "outflows", label: "Outflows" },
    ],
  },
  {
    key: "accounting",
    label: "Accounting",
    basePath: "/accounting",
    sections: [
      { key: "journals", label: "Journals" },
      { key: "chart-of-accounts", label: "Chart of Accounts" },
      { key: "statements", label: "Statements" },
      { key: "tax", label: "Tax Center" },
      { key: "assets", label: "Assets" },
    ],
  },
  {
    key: "treasury",
    label: "Treasury",
    basePath: "/treasury",
    // Master Data creates accounts and holds their 360; Treasury operates them
    // (D15): the position board, transfers between accounts (MOD-82), the
    // reconciliation workspace across accounts (MOD-83) and financing.
    sections: [
      { key: "accounts", label: "Accounts" },
      { key: "transfers", label: "Transfers" },
      { key: "reconciliation", label: "Reconciliation" },
      { key: "financing", label: "Financing" },
    ],
  },

  {
    key: "hr",
    label: "People & HR",
    basePath: "/hr",
    sections: [
      // Lean round, 4 Dec 2026: Contracts is a view of Employees, Talent Pool
      // of Recruitment (was Vacancies), and SOPs and Trainings share one tab.
      // features/hr/section-views.tsx; the old paths redirect in app.tsx.
      { key: "employees", label: "Employees" },
      // The company structure, drawn with every employee (owner, 4 Dec 2026).
      // Was Security › Scopes, which drew only people with a login.
      { key: "organisation", label: "Organisation" },
      { key: "payroll", label: "Payroll" },
      { key: "recruitment", label: "Recruitment" },
      { key: "appraisals", label: "Appraisals" },
      { key: "discipline", label: "Discipline" },
      { key: "attendance", label: "Attendance" },
      { key: "leave", label: "Leave" },
      { key: "training", label: "Training & SOPs" },
    ],
  },

  {
    key: "master",
    label: "Master Data",
    basePath: "/master",
    sections: [
      { key: "clients", label: "Clients" },
      { key: "suppliers", label: "Suppliers" },
      { key: "corporate-entities", label: "Corporate Entities" },
      { key: "treasury-accounts", label: "Treasury" },
      { key: "currencies", label: "Currencies" },
      { key: "expense-rates", label: "Expense Rates" },
      { key: "financial-dictionary", label: "Financial Dictionary" },
      { key: "tax-jurisdictions", label: "Tax" },
      { key: "service-types", label: "Service Types" },
      { key: "operating-standards", label: "Operating Standards" },
    ],
  },
  {
    key: "library",
    label: "Library",
    basePath: "/library",
    // No overview page of its own: the area opens on Documents, with its tab
    // marked (Library audit X-05, owner decision D5, 15/12/2026).
    to: "/library/documents",
    // Everyone reads the Learning tab, with no grant of any kind (owner,
    // 29/12/2026), so for many people it is the only tab here and nothing votes
    // for a family: the area names its own.
    family: "configure",
    // The document library on its own, right after Master Data (Configure
    // review Q2, CFG-07). Search by reference lives in its one search box (Q4).
    sections: [
      { key: "documents", label: "Documents" },
      // Official texts, ours and the company's own (doc/DOCUMENT_LIBRARY.md §12).
      { key: "learning", label: "Learning" },
      { key: "trash", label: "Trash" },
    ],
  },
  {
    key: "control",
    label: "Control",
    basePath: "/control",
    // Vault & Compliance, Governance & Security and AI Control as ONE section
    // (Configure review Q1, CFG-01, 10/12/2026). Daily work first, on the
    // owner's word: what waits on a decision, then the flags, then the people
    // and roles, the record, and AI last. Each tab keeps the module that gated
    // it before the merge, so no grant moved. The old addresses redirect
    // (app.tsx, screen-registry.json redirects[]).
    sections: [
      { key: "overview", label: "Overview" },
      { key: "approvals", label: "Approvals" },
      { key: "approval-chains", label: "Approval Chains" },
      { key: "compliance-flags", label: "Compliance Flags" },
      { key: "users", label: "Users" },
      { key: "roles", label: "Roles" },
      // Who outside the company can sign in: client contacts and auditors
      // (SET-19, 10/12/2026). Beside the people and roles it is the outside
      // half of.
      { key: "portal-access", label: "Portal Access" },
      { key: "audit", label: "Audit Log" },
      { key: "ai", label: "AI Control" },
    ],
  },
  {
    key: "settings",
    label: "Settings & Admin",
    basePath: "/settings",
    family: "configure",
    // Exactly eight tabs, in the agreed order (SET-01, 10/12/2026), laid out
    // like Control: one tab bar, each tab a full page. Everything the old card
    // grid held has a home elsewhere or was removed on purpose
    // (features/settings/settings-hub.tsx says where each went).
    sections: [
      { key: "appearance", label: "Appearance" },
      { key: "login", label: "Login Screen" },
      { key: "pwa", label: "App & PWA" },
      { key: "website", label: "Website Pages" },
      { key: "numbering", label: "Numbering & Signatures" },
      { key: "document-templates", label: "Document Templates" },
      { key: "calls", label: "Calls" },
      { key: "catalogue", label: "Module Catalogue" },
    ],
  },
];

const BY_PATH = new Map(AREAS.map((a) => [a.basePath, a]));

/** One hub tab: a section, plus the page that renders it. */
export type HubTab = {
  key: string;
  label: string;
  Component: React.ComponentType;
};

/**
 * Build a hub's tabs from the shared section list plus this hub's page
 * components, keyed by section. `<TabbedHub tabs={hubTabs("/fleet", {…})}>`.
 *
 * A section with no component is DROPPED rather than throwing. A hub is a
 * routed screen: throwing here would take the whole area down for a typo in a
 * key, where dropping costs one missing tab. `areas.test.ts` asserts nothing is
 * ever dropped, so the mistake fails CI instead of production.
 *
 * Lives here rather than beside `TabbedHub` so that file exports components
 * only — a module that mixes the two breaks React Fast Refresh, which the lint
 * config reports.
 */
export function hubTabs(
  basePath: string,
  components: Record<string, React.ComponentType>,
): HubTab[] {
  return sectionsOf(basePath)
    .filter((s) => !!components[s.key])
    .map((s) => ({ key: s.key, label: s.label, Component: components[s.key] }));
}

/** Where a section actually points. */
export function sectionRoute(area: Area, section: AreaSection): string {
  return section.to ?? `${area.basePath}/${section.key}`;
}

/** An area's landing route. */
export function areaRoute(area: Area): string {
  return area.to ?? area.basePath;
}

/** The sections a hub at `basePath` owns. Empty for an unknown path rather than
 *  throwing: a hub that has not been added here should render no tabs, not take
 *  the screen down. `areas.test.ts` is what makes "not added here" a CI failure. */
export function sectionsOf(basePath: string): AreaSection[] {
  return BY_PATH.get(basePath)?.sections ?? [];
}

/**
 * The area a path is inside, longest prefix first.
 *
 * `/master` must not match `/my-appearance`, so a match requires the path to be
 * the base itself or to continue with a `/`. Control Tower (`basePath: ""`) is
 * excluded from prefix matching entirely and handled as the exact `/` case —
 * an empty prefix matches everything.
 */
/**
 * Area keys that existed before the Configure round (10/12/2026) and the
 * Transact restructure (17/12/2026), and what each became. A person's saved rail and tower pins are stored by key, so
 * without this a pinned Vault would silently vanish from their shortcuts.
 */
export const RENAMED_AREA_KEY: Record<string, string> = {
  vault: "library",
  governance: "control",
  "ai-control": "control",
  // Finance split into Billing, Payments, Accounting and Treasury (Transact
  // restructure, TRX-20). A pinned Finance opens Billing, its first area.
  finance: "billing",
  // Commercial was folded into Sales & CRM (23/12/2026).
  commercial: "sales",
};

/** A saved pin list read in today's keys, each area once, in its order. */
export function currentAreaKeys(saved: string[]): string[] {
  const out: string[] = [];
  for (const k of saved) {
    const key = RENAMED_AREA_KEY[k] ?? k;
    if (!out.includes(key)) out.push(key);
  }
  return out;
}

/**
 * Where a document's own page belongs. Every document opens at
 * /documents/<TYPE>/<id>, which is inside no area, so the ribbon stayed on
 * whichever family was open last: a payslip opened under Monitor (Empower QA
 * PAY-45). The type says whose document it is.
 */
const DOCUMENT_HOME: Record<string, string> = {
  PAYSLIP: "/hr",
  SALARY_ADVANCE_AGREEMENT: "/hr",
  EMPLOYMENT_CONTRACT: "/hr",
  SOP_DOCUMENT: "/hr",
  TRAINING_MINUTES: "/hr",
  FINAL_INVOICE: "/billing",
  PROFORMA_ADVANCE: "/billing",
  DEPOSIT_INVOICE: "/billing",
  CREDIT_NOTE: "/billing",
  PAYMENT_RECEIPT: "/billing",
  DUNNING_LETTER: "/billing",
  CASH_REQUEST: "/payments",
  CASH_PAYMENT_RECEIPT: "/payments",
  REGIE_ADVANCE: "/payments",
  SUPPLIER_INVOICE: "/payments",
  QUOTATION: "/sales",
  PRO_FORMA: "/sales",
  EXTRA_CHARGE_SIMULATION: "/sales",
  EXTRA_CHARGES: "/operations",
  COSTING: "/costing",
  RECONCILIATION_STATEMENT: "/costing",
  BANK_RECONCILIATION: "/treasury",
  CASH_COUNT_SHEET: "/treasury",
  BANK_AUTHORISATION: "/treasury",
  PURCHASE_ORDER: "/procurement",
  PURCHASE_REQUEST: "/procurement",
  DELIVERY_NOTE: "/operations",
  DELIVERY_SUMMARY: "/operations",
  TRANSIT_ORDER: "/operations",
  GOODS_RECEIVED: "/wms",
  GRN: "/wms",
  CYCLE_COUNT_SHEET: "/wms",
  TRIP_SHEET: "/fleet",
  WORK_ORDER: "/fleet",
};

/** The path the ribbon should light up: a document's area, or the path itself. */
export function homePath(pathname: string): string {
  const type = /^\/documents\/([A-Z_]+)\//.exec(pathname)?.[1];
  return (type && DOCUMENT_HOME[type]) || pathname;
}

/**
 * Records whose pages are not under the address of the section they open from:
 * Contracts is a view of Employees, and the candidates are Recruitment's. The
 * section is the one the row of pages lights.
 */
const KEPT_BY: [pages: string, section: string][] = [
  ["/hr/contracts/", "/hr/employees"],
  ["/hr/candidates/", "/hr/recruitment"],
];

/** The address the row of pages reads: the section a record's page belongs to, or the path itself. */
export function sectionPath(pathname: string): string {
  return KEPT_BY.find(([pages]) => pathname.startsWith(pages))?.[1] ?? pathname;
}

export function areaForPath(pathname: string): Area | undefined {
  if (pathname === "/") return AREAS.find((a) => a.key === "tower");
  let best: Area | undefined;
  for (const a of AREAS) {
    if (!a.basePath) continue;
    if (pathname !== a.basePath && !pathname.startsWith(a.basePath + "/"))
      continue;
    if (!best || a.basePath.length > best.basePath.length) best = a;
  }
  if (best) return best;
  // A section routed outside its area (Governance's four) — match by route.
  return AREAS.find((a) =>
    a.sections.some(
      (s) => s.to && (pathname === s.to || pathname.startsWith(s.to + "/")),
    ),
  );
}
