/**
 * KPI drill-downs — pure builders, one per Control Tower card.
 *
 * There is no dedicated drill-down endpoint and none is needed: every figure
 * here comes from a list the user is already entitled to read. Any source that
 * 403s (fleet is feature-gated, reports likewise) yields an empty drill-down
 * with an explanatory message rather than breaking the tower.
 *
 * WHAT CHANGED FROM THE IFRAME BUILD. The old builders returned HTML strings
 * with deliberate `<b>` markup, so every interpolated database value had to go
 * through a hand-written `escHtml` before being injected with `innerHTML` into a
 * frame running `allow-scripts allow-same-origin` — which the HTML spec
 * documents as effectively no sandbox at all. These return DATA. React escapes
 * it, `escHtml` is gone, and the whole class of bug goes with it.
 */
import type { Tone } from "@/components/ui/pill";
import { approvalLine } from "@/features/governance/approval-words";
import { runStatus } from "@/features/hr/payroll-shared";
import { originMissingLabel } from "@/features/operations/shared";
import { SEVERITY_LABEL, severityTone } from "@/features/vault/compliance-severity";
import { dateFmt, friendlyModule, percentFmt, timeFmt } from "@/lib/format";
import type { Agenda } from "@/lib/financing-api";
import { localName, tn, tr, trc, tv } from "@/lib/i18n";
import { stageLabel as leadStage } from "@/lib/lead-api";
import { monthYear } from "@/lib/months";
import { ownerLabelFrom } from "@/lib/operations-api";
import { serverWords } from "@/lib/server-words";
import { stageLabel } from "@/lib/stage-name";
import { daysBetween, fileRoute, grouped, isLockedFinal, str, type Row } from "./model";

export type DrillCell = string | { text: string; tone: Tone };
export type DrillColumn = { label: string; align?: "right" };
export type DrillRow = { key: string; cells: DrillCell[] };

export type Drill = {
  title: string;
  badge: { tone: Tone; text: string };
  /** Headline figures above the table. */
  meta: { label: string; value: string }[];
  columns: DrillColumn[];
  rows: DrillRow[];
  /** Stated basis when the table ranks a sample rather than the whole set. */
  note?: string;
  cta: { label: string; to: string };
  empty: { title: string; hint?: string };
};

/**
 * Where each card's CTA sends the user — keyed by CATALOG id now that the band
 * carries more than the original four. The old card keys (`sla`, `overdue`,
 * `fleet`) are gone deliberately: one name for a tile, from the catalog to the
 * drill to the route, because an alias table between the band's ids and the
 * drill's ids is a second source of truth waiting for the first divergence.
 */
export const KPI_ROUTE: Record<string, string> = {
  revenue: "/billing/invoices",
  receivables_overdue: "/billing/invoices?view=ageing",
  sla_on_time: "/operations/files",
  fleet_utilisation: "/fleet",
  proformas_open: "/billing/proformas",
  journals_unposted: "/accounting/journals",
  files_active: "/operations/files",
  approvals_awaiting: "/control/approvals",
  compliance_open: "/control/compliance-flags",
  needs_location: "/operations/files",
  // Human Capital (PR-4) — the module hubs the tiles drill into.
  headcount: "/hr/employees",
  attendance_today: "/hr/attendance",
  leave_pending: "/hr/leave",
  vacancies_open: "/hr/recruitment",
  payroll_run_state: "/hr/payroll",
  attrition_90d: "/hr/employees",
  // Operations, Fleet & Warehouse (PR-2) — folded in from the temporary
  // KPI_ROUTE_PR2 table now that the three domain PRs have all landed and
  // there is no longer a parallel branch whose lines this would collide with.
  late_vs_eta: "/operations/files",
  dwell_days: "/operations/milestones",
  fleet_docs_expiring: "/fleet/compliance",
  work_orders_open: "/fleet/work-orders",
  warehouse_occupancy: "/wms",
  // Money and Sales & Procurement (PR-3).
  cash_collected: "/billing/invoices?view=ageing",
  payables_overdue: "/payments/payables",
  loans_due: "/treasury/financing?tab=due",
  cash_requests_awaiting: "/payments/requests",
  margin_closed: "/sales/margins",
  dso: "/billing/invoices?view=ageing",
  pipeline_won: "/sales/leads?view=board",
  quote_requests_open: "/sales/leads?view=board",
  pos_in_flight: "/procurement/purchase-orders",
  purchase_requests: "/procurement/purchase-requests",
};

/** "1 day", "12 days". */
const dayNoun = (n: number) => tn(n, "1 day", "{{n}} days");

/** A record's status, severity or kind as a person reads it, in their language.
 *  Not `enumLabel`, which keeps short codes as they are ("XAF"): LOW is a word. */
const word = (code: unknown, context = "state"): string => {
  const s = str(code).trim().toLowerCase().replace(/_/g, " ");
  return s && trc(s.charAt(0).toUpperCase() + s.slice(1), context);
};

/** Catalog tile ids are the drill ids; anything else opens no drill. */
export type KpiId = string;

/** What an invoice was billed for once its credit notes are taken off: the figure on the card counts it so. */
const billedOn = (r: Row) => (Number(r.total_ttc) || 0) - (Number(r.credited) || 0);

/**
 * Revenue → locked FINAL invoices less their credit notes, ranked by client.
 *
 * `authoritativeTotal` comes from `/dashboard/kpis`, which is a SQL SUM over
 * every posted paper. The rows come from `/final-invoices`, which the API clamps
 * to 200. Those two can disagree on a tenant with more than 200 invoices, and
 * quietly showing a ranking that sums to less than the headline is exactly the
 * kind of unreconciled pair the receivables card was rebuilt to avoid. So the
 * headline stays authoritative, the shares are computed over what was actually
 * read, and `note` states the basis when the two differ.
 *
 * `creditNotes` are the list of them: one on no invoice is on no row above, and
 * the headline takes it off its client all the same.
 */
export function buildRevenueDrill(
  invoices: Row[] | null,
  creditNotes: Row[] | null,
  currency: string,
  authoritativeTotal: number | null,
  availableCount: number,
): Drill {
  const finals = (invoices || []).filter(isLockedFinal);
  const onNoInvoice = (creditNotes || []).filter((r) => !r.reverses_invoice_id && /_LOCKED$/.test(str(r.status)));
  const byClient = new Map<string, { name: string; total: number; count: number }>();
  const add = (r: Row, amount: number, count: number) => {
    const key = str(r.client_id) || "—";
    const prev = byClient.get(key) || { name: "", total: 0, count: 0 };
    byClient.set(key, { name: prev.name || str(r.client_name), total: prev.total + amount, count: prev.count + count });
  };
  finals.forEach((r) => add(r, billedOn(r), 1));
  onNoInvoice.forEach((r) => add(r, 0 - (Number(r.total_ttc) || 0), 0));
  const scannedTotal = [...byClient.values()].reduce((s, c) => s + c.total, 0);
  const ranked = [...byClient.entries()].sort(
    (a, b) => b[1].total - a[1].total,
  );
  const headline = authoritativeTotal ?? scannedTotal;
  const sampled = availableCount > (invoices || []).length;

  return {
    title: tr("Revenue · Locked Invoices"),
    badge: {
      tone: "orange",
      text: tn(finals.length, "1 locked invoice", "{{n}} locked invoices"),
    },
    meta: [
      { label: tr("Revenue"), value: `${grouped(headline)} ${currency}` },
      { label: tr("Locked Invoices"), value: String(finals.length) },
      { label: tr("Clients"), value: String(ranked.length) },
      ...(ranked.length
        ? [{ label: trc("Top", "client"), value: ranked[0][1].name || tr("Unattributed") }]
        : []),
    ],
    columns: [
      { label: tr("Client") },
      { label: tr("Invoices"), align: "right" },
      { label: currency, align: "right" },
      { label: trc("Share", "portion"), align: "right" },
    ],
    rows: ranked.slice(0, 8).map(([id, v]) => ({
      key: id,
      cells: [
        v.name || tr("Unattributed"),
        String(v.count),
        grouped(v.total),
        scannedTotal > 0
          ? percentFmt(Math.round((v.total / scannedTotal) * 100))
          : "—",
      ],
    })),
    note: sampled
      ? tv("Ranked over the {{n}} most recent invoices of {{total}}. The revenue figure above covers all of them.", {
          n: (invoices || []).length,
          total: availableCount,
        })
      : undefined,
    cta: { label: tr("Open Invoices"), to: KPI_ROUTE.revenue },
    empty: {
      title: tr("No revenue posted yet"),
      hint: tr("Revenue lands here as final invoices are issued and locked."),
    },
  };
}

/** SLA → dossiers with both an ETA and an ATA. Late ones surface first, worst
 *  slip at the top: that is what a controller opens this card to see. */
export function buildSlaDrill(dossiers: Row[] | null): Drill {
  const measured = (dossiers || []).filter((d) => d.eta && d.ata);
  const scored = measured.map((d) => {
    const slip = daysBetween(new Date(str(d.eta)), new Date(str(d.ata)));
    return { d, slip, onTime: slip <= 0 };
  });
  const late = scored.filter((s) => !s.onTime);
  const pct = measured.length
    ? Math.round(((measured.length - late.length) / measured.length) * 100)
    : null;
  const route = (d: Row) => fileRoute(d) || "—";

  return {
    title: tr("On-time Delivery"),
    badge: {
      tone: late.length ? "warn" : "ok",
      text: tn(measured.length, "1 arrival measured", "{{n}} arrivals measured"),
    },
    meta: [
      { label: tr("On Time"), value: pct === null ? "—" : percentFmt(pct) },
      { label: tr("Measured"), value: String(measured.length) },
      { label: tr("Late"), value: String(late.length) },
    ],
    columns: [
      { label: tr("File") },
      { label: tr("Route") },
      { label: tr("ETA") },
      { label: tr("Result") },
    ],
    rows: [
      ...late.sort((a, b) => b.slip - a.slip),
      ...scored.filter((s) => s.onTime),
    ]
      .slice(0, 8)
      .map((s) => ({
        key: str(s.d.dossier_id) || str(s.d.ref),
        cells: [
          str(s.d.ref),
          route(s.d),
          dateFmt(s.d.eta),
          {
            text: s.onTime
              ? tr("On time")
              : tn(s.slip, "1 day late", "{{n}} days late"),
            tone: (s.onTime ? "ok" : s.slip > 3 ? "bad" : "warn") as Tone,
          },
        ],
      })),
    cta: { label: tr("Open Operations Files"), to: KPI_ROUTE.sla_on_time },
    empty: {
      title: tr("No arrivals recorded yet"),
      hint: tr("An on-time rate needs both an ETA and an ATA on an operations file."),
    },
  };
}

/**
 * Overdue → `GET /receivables/overdue`.
 *
 * Amounts are `outstanding` (total_ttc net of payment_allocation), the same
 * basis as the KPI card's total, so these rows sum to the headline figure by
 * construction. That reconciliation was the point of MOD-52: previously the card
 * came from the ageing buckets (net of receipts) and the list from raw invoices
 * (not), and they could disagree on screen.
 */
export function buildOverdueDrill(
  payload: {
    total?: number;
    count?: number;
    clients?: number;
    invoices?: Row[];
  } | null,
  currency: string,
): Drill {
  const invoices = payload?.invoices || [];
  const oldest = invoices.length ? Number(invoices[0].days_overdue) || 0 : 0;

  return {
    title: tr("Receivables · Past Due"),
    badge: { tone: "warn", text: tr("Outstanding past due date") },
    meta: [
      {
        label: tr("Outstanding"),
        value: `${grouped(Number(payload?.total) || 0)} ${currency}`,
      },
      { label: tr("Invoices"), value: String(payload?.count ?? invoices.length) },
      { label: tr("Clients"), value: String(payload?.clients ?? 0) },
      ...(invoices.length
        ? [{ label: trc("Oldest", "invoice"), value: dayNoun(oldest) }]
        : []),
    ],
    columns: [
      { label: tr("Invoice") },
      { label: tr("Client") },
      { label: currency, align: "right" },
      { label: tr("Age") },
    ],
    rows: invoices.slice(0, 8).map((r) => {
      const age = Number(r.days_overdue) || 0;
      return {
        key: str(r.invoice_id) || str(r.doc_number),
        cells: [
          str(r.doc_number) || str(r.invoice_id).slice(0, 8),
          str(r.client_name) || "—",
          grouped(Number(r.outstanding) || 0),
          { text: dayNoun(age), tone: (age > 30 ? "bad" : "warn") as Tone },
        ],
      };
    }),
    cta: { label: tr("Open Receivables"), to: KPI_ROUTE.receivables_overdue },
    empty: {
      title: tr("Nothing past due"),
      hint: tr("Every locked invoice is within its payment terms."),
    },
  };
}

/** Fleet → the vehicle register (feature-gated `fleet`; empty when off). */
export function buildFleetDrill(vehicles: Row[] | null): Drill {
  const all = vehicles || [];
  const active = all.filter((v) => str(v.status).toUpperCase() === "ACTIVE");

  return {
    title: tr("Fleet Utilisation"),
    badge: { tone: "blue", text: tv("{{n}} of {{total}} active", { n: active.length, total: all.length }) },
    meta: [
      { label: trc("Active", "count"), value: String(active.length) },
      { label: tr("Fleet Size"), value: String(all.length) },
      {
        label: tr("Utilisation"),
        value: all.length
          ? percentFmt(Math.round((active.length / all.length) * 100))
          : "—",
      },
    ],
    columns: [{ label: tr("Vehicle") }, { label: tr("Category") }, { label: tr("Status") }],
    rows: all.slice(0, 8).map((v) => ({
      key: str(v.vehicle_id) || str(v.registration),
      cells: [
        str(v.registration) || str(v.vehicle_id).slice(0, 8),
        word(v.category, "vehicle") || "—",
        {
          text: word(v.status),
          tone: (str(v.status).toUpperCase() === "ACTIVE"
            ? "blue"
            : "mute") as Tone,
        },
      ],
    })),
    cta: { label: tr("Open Fleet"), to: KPI_ROUTE.fleet_utilisation },
    empty: {
      title: tr("No vehicles visible"),
      hint: tr("The fleet module may be switched off for this tenant, or you may not have the grant to read it."),
    },
  };
}

/* ── the band's second six (PR-1 tiles whose counts already existed) ─────────
 *
 * Same contract as the four originals — data in, a `Drill` out, React escapes
 * it, no HTML strings — and the same honesty rule: a source that failed shows
 * its failure in `empty`, and rows are a scan of the list the caller can
 * already read (the count headline above them stays authoritative because it
 * is the SQL aggregate, not this page).
 */

/** Operations · active → the open work, the one number that needs no source
 *  beyond the dossier list the SLA card already pulls. */
export function buildFilesActiveDrill(dossiers: Row[] | null): Drill {
  const open = (dossiers || []).filter((d) => {
    const s = str(d.status).toUpperCase();
    return s === "OPEN" || s === "IN_PROGRESS";
  });
  const inProgress = open.filter((d) => str(d.status).toUpperCase() === "IN_PROGRESS").length;
  return {
    title: tr("Active Operations Files"),
    badge: { tone: "blue", text: tn(open.length, "1 active", "{{n}} active") },
    meta: [
      { label: trc("Active", "count"), value: String(open.length) },
      { label: tr("In Progress"), value: String(inProgress) },
      { label: trc("Not Started", "count"), value: String(open.length - inProgress) },
    ],
    columns: [
      { label: tr("File") },
      { label: tr("Route") },
      { label: tr("Status") },
      { label: trc("Opened", "date"), align: "right" },
    ],
    rows: open.slice(0, 8).map((d) => ({
      key: str(d.dossier_id) || str(d.ref),
      cells: [
        str(d.ref) || str(d.dossier_id).slice(0, 8),
        fileRoute(d) || "—",
        {
          text: word(d.status),
          tone: (str(d.status).toUpperCase() === "IN_PROGRESS" ? "blue" : "mute") as Tone,
        },
        dateFmt(d.created_at),
      ],
    })),
    cta: { label: tr("Open Operations Files"), to: KPI_ROUTE.files_active },
    empty: {
      title: tr("Nothing moving"),
      hint: tr("No files are open or in progress right now."),
    },
  };
}

/** Location queue → files the map cannot honestly plot, straight from the
 *  tower's own filtered read (`?verified=UNVERIFIED`), so the drill and the
 *  map's badge agree by construction, not by a re-derived heuristic. */
export function buildNeedsLocationDrill(shipments: Row[] | null): Drill {
  const list = shipments || [];
  return {
    title: tr("Files That Need a Verified Place"),
    badge: { tone: "warn", text: tv("{{n}} in the queue", { n: list.length }) },
    meta: [{ label: tr("Needs a Location"), value: String(list.length) }],
    columns: [{ label: tr("File") }, { label: tr("Origin Named") }, { label: tr("Destination Named") }, { label: tr("Status") }],
    rows: list.slice(0, 8).map((d) => ({
      key: str(d.dossier_id) || str(d.ref),
      cells: [
        str(d.ref) || str(d.dossier_id).slice(0, 8),
        d.origin_missing === true ? originMissingLabel(str(d.service_key)) : str(d.origin) || "—",
        str(d.destination) || "—",
        word(d.status),
      ],
    })),
    cta: { label: tr("Open Operations Files"), to: KPI_ROUTE.needs_location },
    empty: {
      title: tr("The map can plot everything"),
      hint: tr("Every file says where it leaves from, and every place named is verified."),
    },
  };
}

/** Approvals · awaiting → the runtime queue (`/approvals` — the rows are
 *  already narrowed to what the caller could act on; the count on the tile is
 *  tenant-wide, so the note says which scan this is). */
export function buildApprovalsDrill(rows: Row[] | null): Drill {
  const list = rows || [];
  return {
    title: tr("Approvals Awaiting"),
    badge: { tone: "orange", text: tn(list.length, "1 open task", "{{n}} open tasks") },
    meta: [{ label: tr("Pending"), value: String(list.length) }],
    columns: [{ label: trc("Record", "approval") }, { label: tr("Module") }, { label: trc("Raised", "approval"), align: "right" }],
    rows: list.slice(0, 8).map((r) => ({
      key: str(r.task_id) || str(r.entity_ref),
      cells: [
        approvalLine(r) || "—",
        r.module_key ? friendlyModule(str(r.module_key)) : "—",
        dateFmt(r.created_at),
      ],
    })),
    cta: { label: tr("Open Approvals"), to: KPI_ROUTE.approvals_awaiting },
    empty: {
      title: tr("Nothing waiting"),
      hint: tr("No approval task is pending, or the approvals queue is not yours to open."),
    },
  };
}

/** Compliance · open flags → the vault's flag list (`/compliance`), severity
 *  first because that is what the register is for. */
export function buildComplianceDrill(rows: Row[] | null): Drill {
  const list = rows || [];
  return {
    title: tr("Open Compliance Flags"),
    badge: { tone: "bad", text: tn(list.length, "1 unresolved", "{{n}} unresolved") },
    meta: [
      { label: tr("Open Flags"), value: String(list.length) },
      {
        label: trc("High", "count"),
        value: String(list.filter((r) => severityTone(str(r.severity)) === "bad").length),
      },
    ],
    columns: [{ label: trc("Flag", "compliance") }, { label: tr("Severity") }, { label: tr("Raised"), align: "right" }],
    rows: list.slice(0, 8).map((r) => ({
      key: str(r.flag_id) || String(r.id ?? ""),
      cells: [
        serverWords(str(r.message)) || "—",
        { text: tr(SEVERITY_LABEL[str(r.severity)] ?? word(r.severity, "severity")), tone: severityTone(str(r.severity)) },
        dateFmt(r.created_at),
      ],
    })),
    cta: { label: tr("Open the Register"), to: KPI_ROUTE.compliance_open },
    empty: {
      title: tr("No open flags"),
      hint: tr("Nothing is unresolved in the compliance register right now."),
    },
  };
}

/** Proformas · open → the proforma invoices (`/proformas`). The tile counts
 *  ALL of them, so the headline stays the aggregate and the table shows
 *  the recent ones with their money. */
export function buildProformasDrill(rows: Row[] | null, currency: string, authoritativeCount: number | null): Drill {
  const list = rows || [];
  const total = list.reduce((s, r) => s + (Number(r.total_ttc) || 0), 0);
  return {
    title: tr("Proforma Invoices"),
    badge: {
      tone: "blue",
      text: tn(authoritativeCount ?? list.length, "1 issued", "{{n}} issued"),
    },
    meta: [
      { label: tr("Proformas"), value: String(authoritativeCount ?? list.length) },
      { label: tr("Value (Page)"), value: `${grouped(total)} ${currency}` },
    ],
    columns: [
      { label: tr("Document") },
      { label: tr("Status") },
      { label: currency, align: "right" },
    ],
    rows: list.slice(0, 8).map((r) => ({
      key: str(r.invoice_id) || str(r.doc_number),
      cells: [
        str(r.doc_number) || tr("Draft"),
        word(r.status, "proforma"),
        grouped(Number(r.total_ttc) || 0),
      ],
    })),
    note:
      list.length && authoritativeCount !== null && authoritativeCount > list.length
        ? tv("Ranked over the {{n}} most recent of {{total}}.", { n: list.length, total: authoritativeCount })
        : undefined,
    cta: { label: tr("Open Proformas"), to: KPI_ROUTE.proformas_open },
    empty: {
      title: tr("No proformas issued"),
      hint: tr("Proforma invoices land here as commercial quotes are raised."),
    },
  };
}

/** Journals · unposted → draft journal entries, the accounting backlog the
 *  briefing has long mentioned in passing. */
export function buildJournalsDrill(rows: Row[] | null): Drill {
  const drafts = (rows || []).filter((r) => str(r.status).toLowerCase() === "draft");
  return {
    title: tr("Unposted Journal Entries"),
    badge: { tone: "mute", text: tn(drafts.length, "1 draft", "{{n}} drafts") },
    meta: [
      { label: tr("Drafts"), value: String(drafts.length) },
      { label: tr("Of Which Today"), value: String(drafts.filter((r) => str(r.entry_date).startsWith(new Date().toISOString().slice(0, 10))).length) },
    ],
    columns: [{ label: tr("Entry") }, { label: tr("Date") }, { label: tr("Status") }],
    rows: drafts.slice(0, 8).map((r) => ({
      key: str(r.entry_id),
      cells: [
        String(r.entry_no ?? "—"),
        dateFmt(r.entry_date),
        word(r.status),
      ],
    })),
    cta: { label: tr("Open Journals"), to: KPI_ROUTE.journals_unposted },
    empty: {
      title: tr("Ledger is current"),
      hint: tr("No draft journal entries: everything raised has been posted."),
    },
  };
}

/* ── PR-2: Operations, Fleet & Warehouse (guide §12) ─────────────────────────
 *
 * Same contract as everything above: data in, a `Drill` out, one page cap
 * (200) per the existing pattern, and the count on the tile stays the SQL
 * aggregate — these tables are the scan behind it. The 403 rule holds too: the
 * builders never see an error, because `useKpiDrilldown` returns the source's
 * error BEFORE calling them, so a user without the grant reads "you don't have
 * permission", never an empty-state that sounds like "all clear".
 *
 * `stock_value` has no builder on purpose: it is still hidden (no cost column
 * on `inventory_item` — see the catalog entry) and a drill for a tile that
 * cannot paint would be the two-place lie the band exists to end.
 */

/** Route for a tile id, or null when the tile opens no hub. One table again:
 *  `KPI_ROUTE_PR2` was a merge-ordering device, not a second vocabulary, and
 *  two route tables are two places to look when a drill sends you nowhere. */
export function kpiRoute(id: string): string | null {
  return KPI_ROUTE[id] ?? null;
}

/** Start of today in the browser's clock, for a DATE-typed ETA comparison —
 *  the server counts `eta < CURRENT_DATE`, so a file due today is not late. */
const startOfToday = (now: Date) => new Date(now.getFullYear(), now.getMonth(), now.getDate());

/**
 * Past ETA · undelivered → open files whose ETA is behind us with no ATA.
 * Same predicate as the tile's SQL (`status ∈ {OPEN, IN_PROGRESS} ∧ eta <
 * today ∧ ata IS NULL`), most overdue first — the one a controller phones
 * about before the others.
 */
export function buildLateVsEtaDrill(dossiers: Row[] | null, now: Date = new Date()): Drill {
  const today = startOfToday(now);
  const late = (dossiers || [])
    .filter((d) => {
      const s = str(d.status).toUpperCase();
      if (s !== "OPEN" && s !== "IN_PROGRESS") return false;
      if (!d.eta || d.ata) return false;
      const eta = new Date(str(d.eta));
      return !Number.isNaN(eta.getTime()) && eta < today;
    })
    .map((d) => ({ d, days: daysBetween(new Date(str(d.eta)), today) }))
    .sort((a, b) => b.days - a.days);
  const worst = late.length ? late[0].days : 0;
  return {
    title: tr("Past ETA · Undelivered"),
    badge: { tone: late.length ? "bad" : "ok", text: tv("{{n}} late", { n: late.length }) },
    meta: [
      { label: tr("Past ETA"), value: String(late.length) },
      { label: tr("Over a Week"), value: String(late.filter((l) => l.days > 7).length) },
      ...(late.length ? [{ label: tr("Worst"), value: dayNoun(worst) }] : []),
    ],
    columns: [{ label: tr("File") }, { label: tr("Route") }, { label: tr("ETA") }, { label: tr("Overdue By"), align: "right" }],
    rows: late.slice(0, 8).map(({ d, days }) => ({
      key: str(d.dossier_id) || str(d.ref),
      cells: [
        str(d.ref) || str(d.dossier_id).slice(0, 8),
        fileRoute(d) || "—",
        dateFmt(d.eta),
        { text: dayNoun(days), tone: (days > 7 ? "bad" : "warn") as Tone },
      ],
    })),
    cta: { label: tr("Open Operations Files"), to: KPI_ROUTE.late_vs_eta },
    empty: {
      title: tr("Nothing past its ETA"),
      hint: tr("Every open file with an ETA is either not due yet or already has an arrival recorded."),
    },
  };
}

/* ── Human Capital (PR-4, guide §5.5/D12) — the six HR tiles ────────────────
 *
 * Same contract as everything above: data from a list the caller can already
 * read (the `/employees`, `/attendance`, `/leave`, `/vacancies` and `/payroll`
 * pages, one API page each), a `Drill` out, and an honest `note` whenever the
 * table is a scan rather than the aggregate the tile counted.
 */

/** Payroll's terminal states — the client mirror of the tile's SQL predicate
 *  (`status NOT IN ('DISBURSED','REJECTED')`), kept beside the builder so the
 *  headline and the drill's "in flight" count cannot drift. */
const PAYROLL_TERMINAL = new Set(["DISBURSED", "REJECTED"]);

/** A payroll status pill — the state machine's stages, coloured the way the
 *  payroll hub colours them. */
function payrollStatusTone(status: string): Tone {
  if (status === "DISBURSED" || status === "VALIDATED") return "ok";
  if (status === "REJECTED") return "bad";
  if (status === "SUBMITTED" || status === "APPROVED") return "warn";
  return "blue";
}

/** Headcount → the active staff register (`/employees?active=true`).
 *
 *  The register's list endpoint carries no `meta.total` (it predates the
 *  shared kit's paged shape), so this drill is an honest PAGE SCAN, like the
 *  proformas one: the figures count the page, and the note names the basis
 *  when the page sits at its cap — never a total the endpoint never sent.
 */
export function buildHeadcountDrill(employees: Row[] | null): Drill {
  const list = employees || [];
  const departments = new Set(
    list.map((e) => str(e.department).trim()).filter(Boolean),
  );
  return {
    title: tr("Active Employees"),
    badge: { tone: "blue", text: tn(list.length, "1 active", "{{n}} active") },
    meta: [
      { label: tr("Active (Page)"), value: String(list.length) },
      { label: tr("Departments"), value: String(departments.size) },
    ],
    columns: [
      { label: tr("Employee") },
      { label: tr("Department") },
      { label: tr("Job Title") },
    ],
    rows: list.slice(0, 8).map((e) => ({
      key: str(e.employee_id) || str(e.full_name),
      cells: [
        str(e.full_name) || str(e.employee_id).slice(0, 8) || "—",
        str(e.department) || "—",
        str(e.job_title) || "—",
      ],
    })),
    note:
      list.length >= 200
        ? tr("The table lists the 200 most recent active employees; the tile's headcount covers the whole register.")
        : undefined,
    cta: { label: tr("Open the Staff Register"), to: KPI_ROUTE.headcount },
    empty: {
      title: tr("No active employees"),
      hint: tr("The staff register is empty. Add employees and the headcount follows."),
    },
  };
}

/**
 * Dwell → the milestone engine's delay attribution (`/milestones/attribution`),
 * which is the closest read the module exposes to "where does the time go":
 * settled slips by owner tier. The headline days come from the tile (the
 * anchor→target-lock average), so the caller passes it through; the table
 * explains it, it does not recompute it.
 */
export function buildDwellDrill(
  attribution: { by_tier?: Row[]; by_stage?: Row[] } | null,
  dwellDays: number | null,
): Drill {
  const tiers = attribution?.by_tier || [];
  const stages = attribution?.by_stage || [];
  const totalHours = tiers.reduce((s, t) => s + (Number(t.total_hours) || 0), 0);
  // The owner by the name this company gave it, in the reader's language. A company
  // that has since deleted the owner leaves only its code.
  const tierName = (r: Row) => {
    const name = localName(str(r.owner_name), str(r.owner_name_fr));
    return name && name !== str(r.owner_tier) ? name : ownerLabelFrom(null, str(r.owner_tier).toUpperCase());
  };
  return {
    title: tr("Dwell · Arrival to Delivery"),
    badge: { tone: "mute", text: dwellDays === null ? tr("No delivery measured") : tv("{{days}} average", { days: dayNoun(dwellDays) }) },
    meta: [
      { label: tr("Average Dwell"), value: dwellDays === null ? "—" : dayNoun(dwellDays) },
      { label: tr("Slips Attributed"), value: String(tiers.reduce((s, t) => s + (Number(t.slips) || 0), 0)) },
      { label: tr("Hours Lost"), value: String(Math.round(totalHours)) },
    ],
    columns: [{ label: tr("Stage") }, { label: tr("Charged To") }, { label: tr("Slips"), align: "right" }, { label: tr("Avg Hours"), align: "right" }],
    rows: stages.slice(0, 8).map((r, i) => ({
      key: `${str(r.code)}-${str(r.owner_tier)}-${i}`,
      cells: [
        stageLabel(str(r.label), str(r.label_en)) || str(r.code) || "—",
        tierName(r),
        String(Number(r.slips) || 0),
        String(Number(r.avg_hours) || 0),
      ],
    })),
    note: stages.length ? tr("Slips are settled milestone variances; force-majeure stays counted, never netted away.") : undefined,
    cta: { label: tr("Open Milestones"), to: KPI_ROUTE.dwell_days },
    empty: {
      title: tr("No slips to attribute"),
      hint: tr("Attribution fills in as milestones complete late and are charged to a tier."),
    },
  };
}

/**
 * Attendance · today → the day's punches (`/attendance?date=<today>`).
 *
 * The tile carries the pair the drill cannot re-derive from one page: how many
 * people were EXPECTED (the roster's working days, minus leave and holidays)
 * is a server-side fact. The table is the raw punch log — distinct employees,
 * not punch rows, because a person who badges in and out is one present, not
 * two.
 */
export function buildAttendanceDrill(punches: Row[] | null): Drill {
  const list = punches || [];
  const byEmployee = new Map<string, Row>();
  list.forEach((p) => {
    const key = str(p.employee_id) || str(p.employee_name) || String(p.attendance_id ?? "");
    if (!key || !byEmployee.has(key)) byEmployee.set(key, p);
  });
  const present = [...byEmployee.values()];
  const stillIn = present.filter((p) => !p.clock_out_at).length;
  return {
    title: tr("Attendance · Today"),
    badge: {
      tone: "ok",
      text: tn(present.length, "1 clocked in", "{{n}} clocked in"),
    },
    meta: [
      { label: trc("Clocked In", "count"), value: String(present.length) },
      { label: tr("Punches"), value: String(list.length) },
      { label: tr("Still Clocked In"), value: String(stillIn) },
    ],
    columns: [
      { label: tr("Employee") },
      { label: tr("Department") },
      { label: trc("Clock In", "time") },
      { label: trc("Clock Out", "time") },
    ],
    rows: present.slice(0, 8).map((p) => ({
      key: str(p.attendance_id) || str(p.employee_id),
      cells: [
        str(p.employee_name) || str(p.employee_id).slice(0, 8) || "—",
        str(p.department) || "—",
        p.clock_in_at ? timeFmt(str(p.clock_in_at), str(p.timezone)) : "—",
        p.clock_out_at ? timeFmt(str(p.clock_out_at), str(p.timezone)) : { text: trc("In", "present"), tone: "ok" as Tone },
      ],
    })),
    note:
      list.length >= 200
        ? tr("The table lists the 200 most recent punches of the day.")
        : undefined,
    cta: { label: tr("Open Attendance"), to: KPI_ROUTE.attendance_today },
    empty: {
      title: tr("Nobody has clocked in yet"),
      hint: tr("Punches land here as the team badges in. The tile's expected count comes from the roster's working days."),
    },
  };
}

/**
 * Fleet docs → `/vehicle-compliance/expiring?days=30`, the same window and the
 * same "lapsed counts too" rule as the tile's SQL. Lapsed first, then soonest.
 */
export function buildFleetDocsDrill(rows: Row[] | null): Drill {
  const list = [...(rows || [])].sort((a, b) => (Number(a.days_left) || 0) - (Number(b.days_left) || 0));
  const lapsed = list.filter((r) => (Number(r.days_left) || 0) < 0).length;
  const kindName = (k: string) =>
    ({ INSURANCE: tr("Insurance"), VISITE_TECHNIQUE: tr("Technical inspection") })[k] || k || "—";
  return {
    title: tr("Fleet Documents · Expiring Within 30 Days"),
    badge: { tone: lapsed ? "bad" : list.length ? "warn" : "ok", text: tv("{{n}} to renew", { n: list.length }) },
    meta: [
      { label: trc("Expiring", "count"), value: String(list.length) },
      { label: tr("Already Lapsed"), value: String(lapsed) },
      { label: tr("Vehicles"), value: String(new Set(list.map((r) => str(r.vehicle_id))).size) },
    ],
    columns: [{ label: tr("Vehicle") }, { label: tr("Document") }, { label: tr("Expires") }, { label: tr("Status") }],
    rows: list.slice(0, 8).map((r) => {
      const left = Number(r.days_left) || 0;
      return {
        key: str(r.compliance_id) || `${str(r.vehicle_id)}-${str(r.kind)}`,
        cells: [
          str(r.registration) || str(r.vehicle_id).slice(0, 8) || "—",
          kindName(str(r.kind).toUpperCase()),
          dateFmt(r.expires_on),
          {
            text: left < 0 ? tv("Lapsed {{days}} ago", { days: dayNoun(-left) }) : left === 0 ? tr("Expires today") : trc("{{days}} left", "expiry", { days: dayNoun(left) }),
            tone: (left < 0 ? "bad" : left <= 7 ? "warn" : "mute") as Tone,
          },
        ],
      };
    }),
    cta: { label: tr("Open Fleet Compliance"), to: KPI_ROUTE.fleet_docs_expiring },
    empty: {
      title: tr("Nothing expiring"),
      hint: tr("No insurance or inspection on the register falls due in the next 30 days."),
    },
  };
}

/** Leave · pending → the queue the Leave screen decides — the same filter
 *  (`status=REQUESTED`, salary advances excluded) so the tile, this table and
 *  the hub all count one queue. */
export function buildLeaveDrill(rows: Row[] | null): Drill {
  const list = (rows || []).filter((r) => str(r.status).toUpperCase() === "REQUESTED");
  const oldest = list.reduce<string | null>((acc, r) => {
    const on = str(r.starts_on || r.created_at);
    return on && (!acc || on < acc) ? on : acc;
  }, null);
  return {
    title: tr("Leave Requests · Pending"),
    badge: { tone: "warn", text: tv("{{n}} awaiting a decision", { n: list.length }) },
    meta: [
      { label: tr("Pending"), value: String(list.length) },
      ...(oldest ? [{ label: tr("Earliest Starts"), value: dateFmt(oldest) }] : []),
    ],
    columns: [
      { label: tr("Employee") },
      { label: tr("Type") },
      { label: trc("From", "date") },
      { label: trc("To", "date") },
    ],
    rows: list.slice(0, 8).map((r) => ({
      key: str(r.leave_request_id) || str(r.employee_id),
      cells: [
        str(r.employee_name) || str(r.employee_id).slice(0, 8) || "—",
        r.leave_type_name ? tr(str(r.leave_type_name)) : trc("Leave", "one"),
        dateFmt(r.starts_on),
        dateFmt(r.ends_on),
      ],
    })),
    cta: { label: tr("Open the Leave Queue"), to: KPI_ROUTE.leave_pending },
    empty: {
      title: tr("Nothing awaiting a decision"),
      hint: tr("Every leave request has been approved or rejected."),
    },
  };
}

/** Work orders → `/work-orders`, open and in-progress only, oldest first —
 *  the one that has waited longest is the one a workshop lead asks about. */
export function buildWorkOrdersDrill(rows: Row[] | null, now: Date = new Date()): Drill {
  const open = (rows || [])
    .filter((r) => {
      const s = str(r.status).toUpperCase();
      return s === "OPEN" || s === "IN_PROGRESS";
    })
    .map((r) => ({ r, age: r.opened_on ? daysBetween(new Date(str(r.opened_on)), now) : 0 }))
    .sort((a, b) => b.age - a.age);
  const corrective = open.filter(({ r }) => str(r.kind).toUpperCase() === "CORRECTIVE").length;
  return {
    title: trc("Open Work Orders", "state"),
    badge: { tone: "mute", text: tn(open.length, "1 open", "{{n}} open") },
    meta: [
      { label: trc("Open", "count"), value: String(open.length) },
      { label: trc("Corrective", "count"), value: String(corrective) },
      { label: trc("Preventive", "count"), value: String(open.length - corrective) },
    ],
    columns: [{ label: tr("Vehicle") }, { label: tr("Kind") }, { label: tr("Status") }, { label: tr("Open For"), align: "right" }],
    rows: open.slice(0, 8).map(({ r, age }) => ({
      key: str(r.work_order_id),
      cells: [
        str(r.registration) || str(r.vehicle_id).slice(0, 8) || tr("Equipment"),
        str(r.kind).toUpperCase() === "CORRECTIVE" ? tr("Corrective") : tr("Preventive"),
        {
          text: word(r.status),
          tone: (str(r.status).toUpperCase() === "IN_PROGRESS" ? "blue" : "mute") as Tone,
        },
        dayNoun(age),
      ],
    })),
    cta: { label: tr("Open Work Orders"), to: KPI_ROUTE.work_orders_open },
    empty: {
      title: tr("Workshop is clear"),
      hint: tr("No maintenance order is open or in progress."),
    },
  };
}

/** Vacancies · open → the open roles. The list endpoint has no status filter,
 *  so the OPEN filter is client-side over one page — and the note says so,
 *  because a page of recent closed roles can sit under a live count. */
export function buildVacanciesDrill(rows: Row[] | null): Drill {
  const list = (rows || []).filter((v) => str(v.status).toUpperCase() === "OPEN");
  const posted = list.filter((v) => v.posted_to_website).length;
  return {
    title: tr("Open Vacancies"),
    badge: { tone: "mute", text: tn(list.length, "1 open", "{{n}} open") },
    meta: [
      { label: trc("Open", "count"), value: String(list.length) },
      { label: tr("On the Website"), value: String(posted) },
    ],
    columns: [
      { label: trc("Role", "job") },
      { label: tr("Department") },
      { label: trc("Posted", "vacancy"), align: "right" },
    ],
    rows: list.slice(0, 8).map((v) => ({
      key: str(v.vacancy_id) || str(v.title),
      cells: [
        str(v.title) || str(v.vacancy_id).slice(0, 8) || "—",
        str(v.department) || "—",
        dateFmt(v.created_at),
      ],
    })),
    note:
      (rows || []).length >= 200
        ? tr("The table lists the 200 most recent vacancies; the count covers the open ones among them.")
        : undefined,
    cta: { label: tr("Open Recruitment"), to: KPI_ROUTE.vacancies_open },
    empty: {
      title: tr("No open vacancies"),
      hint: tr("Nothing is being hired for right now: open a vacancy and it lands here."),
    },
  };
}

/**
 * Warehouse occupancy → `/locations` joined client-side with `/inventory`
 * (the location list has no on-hand column; the join is exactly what §9
 * allows when a module endpoint lacks a foreign figure). Only locations with
 * a recorded capacity count — the same basis as the tile — and the headline
 * ratio is the TILE's pair, passed in, so the modal cannot contradict the card
 * when either list is clipped at its page cap.
 */
export function buildWarehouseOccupancyDrill(
  locations: Row[] | null,
  items: Row[] | null,
  pair: { value: number; denominator: number } | null,
): Drill {
  const onHand = new Map<string, number>();
  (items || []).forEach((i) => {
    if (str(i.state).toUpperCase() === "DISPATCHED" || !i.location_id) return;
    const k = str(i.location_id);
    onHand.set(k, (onHand.get(k) || 0) + (Number(i.qty_on_hand) || 0));
  });
  const withCap = (locations || [])
    .filter((l) => Number(l.capacity_units) > 0)
    .map((l) => {
      const cap = Number(l.capacity_units);
      const used = onHand.get(str(l.location_id)) || 0;
      return { l, cap, used, pct: Math.round((used / cap) * 100) };
    })
    .sort((a, b) => b.pct - a.pct);
  const measurable = !!pair && pair.denominator > 0;
  const headline = measurable ? percentFmt(Math.round(pair.value)) : "—";
  const label = (l: Row) =>
    str(l.label) || [str(l.zone), str(l.aisle), str(l.rack), str(l.bin), str(l.yard)].filter(Boolean).join("-") || str(l.location_id).slice(0, 8);
  return {
    title: tr("Warehouse Occupancy"),
    badge: {
      tone: measurable ? (pair.value >= 90 ? "warn" : "orange") : "mute",
      text: measurable ? tv("{{pct}} of recorded capacity", { pct: headline }) : tr("No capacity recorded"),
    },
    meta: [
      { label: tr("Occupancy"), value: headline },
      { label: tr("Capacity Units"), value: measurable ? grouped(pair.denominator) : "—" },
      { label: tr("Locations with Capacity"), value: String(withCap.length) },
      { label: tr("Full (≥ 90 %)"), value: String(withCap.filter((x) => x.pct >= 90).length) },
    ],
    columns: [{ label: trc("Location", "warehouse") }, { label: tr("On Hand"), align: "right" }, { label: tr("Capacity"), align: "right" }, { label: trc("Occupied", "capacity"), align: "right" }],
    rows: withCap.slice(0, 8).map(({ l, cap, used, pct }) => ({
      key: str(l.location_id),
      cells: [
        label(l),
        grouped(used),
        grouped(cap),
        { text: percentFmt(pct), tone: (pct >= 90 ? "warn" : pct === 0 ? "mute" : "orange") as Tone },
      ],
    })),
    note: measurable
      ? tr("Units are whatever each location records as capacity; a site mixing pallets and bags reads approximately.")
      : tr("Give locations a capacity (Warehouse → Locations) and this ratio becomes measurable."),
    cta: { label: tr("Open Warehouse"), to: KPI_ROUTE.warehouse_occupancy },
    empty: {
      title: tr("No location has a recorded capacity"),
      hint: tr("Occupancy is units on hand against capacity. With no capacity recorded there is nothing to divide by."),
    },
  };
}

/**
 * Payroll → the runs, in-flight first (`/payroll`, plus the latest in-flight
 * run's payslips for the money figures).
 *
 * THE SALARY RULE (guide §9): figures a salary-masked reader cannot see arrive
 * NULL from the API, and a null figure renders as "—" here — NEVER as 0,
 * because "Net: 0 XAF" over a payroll that was simply withheld from the
 * reader is the leak-shaped answer this drill exists not to give. (Today the
 * tile itself is unavailable to a masked reader — §4.3 — so this is the
 * defence in depth for the day `sensitive_scope: "drill"` makes the count
 * visible while the figures stay masked.)
 */
export function buildPayrollDrill(
  runs: Row[] | null,
  detail: { items?: Row[] } | null,
  currency: string,
): Drill {
  const all = runs || [];
  const inFlight = all.filter((r) => !PAYROLL_TERMINAL.has(str(r.status).toUpperCase()));
  const settled = all.filter((r) => PAYROLL_TERMINAL.has(str(r.status).toUpperCase()));
  const items = detail?.items || [];
  const net = items.reduce((s, it) => {
    const v = Number(it.net_pay);
    return Number.isFinite(v) ? s + v : s;
  }, 0);
  const figuresComplete = items.length > 0 && items.every((it) => it.net_pay !== null && it.net_pay !== undefined);
  return {
    title: tr("Payroll Runs"),
    badge: {
      tone: "orange",
      text: inFlight.length
        ? tv("{{n}} in flight", { n: inFlight.length })
        : tr("All runs settled"),
    },
    meta: [
      { label: tr("In Flight"), value: String(inFlight.length) },
      { label: tr("Latest Period"), value: monthYear(str(all[0]?.period_code)) || "—" },
      { label: tr("Payslips (in Flight)"), value: items.length ? String(items.length) : "—" },
      {
        label: tv("Net (In Flight), {{currency}}", { currency }),
        value: figuresComplete ? `${grouped(net)} ${currency}` : "—",
      },
    ],
    columns: [
      { label: tr("Period") },
      { label: tr("Status") },
      { label: tr("Updated"), align: "right" },
    ],
    rows: [...inFlight, ...settled].slice(0, 8).map((r) => {
      const status = str(r.status).toUpperCase() || "—";
      return {
        key: str(r.payroll_run_id) || str(r.period_code),
        cells: [
          monthYear(str(r.period_code)) || str(r.payroll_run_id).slice(0, 8) || "—",
          { text: runStatus(status), tone: payrollStatusTone(status) },
          dateFmt(r.updated_at ?? r.created_at),
        ],
      };
    }),
    note: all.length >= 200
      ? tr("The table lists the 200 most recent runs; the in-flight count is the tile's figure over all periods.")
      : undefined,
    cta: { label: tr("Open Payroll"), to: KPI_ROUTE.payroll_run_state },
    empty: {
      title: tr("No payroll runs yet"),
      hint: tr("A run appears here each payroll period is opened: the count stays 0 until then, truthfully."),
    },
  };
}

/** The attrition window, in days — the client half of the tile's rolling
 *  `interval '90 days'`, used only to rank the register the drill lists. */
const ATTRITION_WINDOW_DAYS = 90;

/**
 * Attrition · 90 days → the non-active register (`/employees?status=TERMINATED,SUSPENDED`).
 *
 * THE NOTE IS THE HONESTY (guide §9): the tile counts employee.deactivated
 * EVENTS in the rolling window — an event log, append-only, immune to a
 * reactivation rewriting history — while this table is the register's CURRENT
 * state: who is off the active list now, terminations with their leaving
 * date, suspensions without one. Two different truths, named side by side
 * rather than blurred into one.
 */
export function buildAttritionDrill(rows: Row[] | null): Drill {
  const list = rows || [];
  const now = new Date();
  const leftWithinWindow = list.filter((e) => {
    const on = str(e.terminated_on);
    if (!on) return false;
    const days = daysBetween(new Date(on), now);
    return Number.isFinite(days) && days <= ATTRITION_WINDOW_DAYS;
  }).length;
  return {
    title: tr("Attrition · 90 Days"),
    badge: { tone: "bad", text: tn(leftWithinWindow, "1 left within 90 days", "{{n}} left within 90 days") },
    meta: [
      { label: tr("Left Within 90 Days"), value: String(leftWithinWindow) },
      { label: tr("Off the Active Register"), value: String(list.length) },
    ],
    columns: [
      { label: tr("Employee") },
      { label: tr("Status") },
      { label: tr("Left On"), align: "right" },
    ],
    rows: list.slice(0, 8).map((e) => {
      const status = str(e.status).toUpperCase();
      return {
        key: str(e.employee_id) || str(e.full_name),
        cells: [
          str(e.full_name) || str(e.employee_id).slice(0, 8) || "—",
          { text: word(status, "employee") || "—", tone: (status === "TERMINATED" ? "bad" : "warn") as Tone },
          e.terminated_on ? dateFmt(e.terminated_on) : "—",
        ],
      };
    }),
    note:
      tr("The headline counts the employees deactivated over the last 90 days; the rows are the current non-active register (suspensions and terminations)."),
    cta: { label: tr("Open the Staff Register"), to: KPI_ROUTE.attrition_90d },
    empty: {
      title: tr("Nobody has left"),
      hint: tr("No employee has been deactivated in the last 90 days, and the register holds no one off the active list."),
    },
  };
}

/* ── Money + Sales & Procurement (PR-3, guide §5.1/§5.4) ────────────────────
 *
 * Same contract as everything above: data from a list the caller can already
 * read, a `Drill` out, one 200-row page, and an honest `note` whenever the
 * table is a scan rather than the aggregate the tile counted. The builders
 * never see an error — `useKpiDrilldown` returns the source's error before
 * calling them — so a reader without the grant gets the permission message,
 * never an empty state that sounds like "all clear".
 *
 * Two of these take the tile's own resolved figure rather than recomputing it
 * from the page: `margin_closed` is an average and `dso` a weighted average,
 * and an average over a clipped page is a different number from the one on
 * the card. The modal must not contradict the tile it opened from.
 */

/** Cash collected · MTD → posted receipts this month (`/receivables?month=current`). */
export function buildCashCollectedDrill(rows: Row[] | null, currency: string): Drill {
  const list = rows || [];
  const total = list.reduce((sum, r) => sum + (Number(r.amount) || 0), 0);
  return {
    title: tr("Cash Collected This Month"),
    badge: { tone: "ok", text: `${grouped(total)} ${currency}` },
    meta: [
      { label: trc("Receipts", "money"), value: String(list.length) },
      { label: tv("Collected ({{currency}})", { currency }), value: grouped(total) },
    ],
    columns: [{ label: trc("Received", "date") }, { label: trc("Method", "payment") }, { label: currency, align: "right" }],
    rows: list.slice(0, 8).map((r) => ({
      key: str(r.receipt_id),
      cells: [dateFmt(r.received_on), word(r.method, "method") || "—", grouped(Number(r.amount) || 0)],
    })),
    note: list.length >= 200 ? tr("The table lists the 200 most recent receipts; the tile totals the month.") : undefined,
    cta: { label: tr("Open Receivables"), to: KPI_ROUTE.cash_collected },
    empty: {
      title: tr("Nothing collected yet this month"),
      hint: tr("Posted receipts land here as payments are recorded. The month is young, not empty."),
    },
  };
}

/** What is left to pay on an invoice or a supplier's bill, worked out by the server as the tiles are (invoice-owed.sql): in francs, as the tile. */
const stillOwed = (r: Row) => Number(r.owed_xaf ?? r.owed) || 0;

/** Payables · past due → supplier invoices past their due date (`/supplier-invoices`). */
export function buildPayablesDrill(rows: Row[] | null, currency: string): Drill {
  const today = new Date();
  const due = (rows || []).filter(
    (r) =>
      ["MATCHED", "POSTED_LOCKED"].includes(str(r.status)) &&
      r.due_on &&
      new Date(str(r.due_on)) < today &&
      stillOwed(r) > 0,
  );
  const total = due.reduce((sum, r) => sum + stillOwed(r), 0);
  const ranked = [...due].sort((a, b) => stillOwed(b) - stillOwed(a));
  return {
    title: tr("Supplier Invoices Past Due"),
    badge: { tone: "warn", text: `${grouped(total)} ${currency}` },
    meta: [
      { label: tr("Invoices"), value: String(due.length) },
      { label: tv("Outstanding ({{currency}})", { currency }), value: grouped(total) },
    ],
    columns: [{ label: tr("Document") }, { label: tr("Due") }, { label: tr("Days") , align: "right" }, { label: currency, align: "right" }],
    rows: ranked.slice(0, 8).map((r) => ({
      key: str(r.supplier_invoice_id) || str(r.doc_number),
      cells: [
        str(r.doc_number) || str(r.supplier_ref) || "—",
        dateFmt(r.due_on),
        String(daysBetween(new Date(str(r.due_on)), today)),
        grouped(stillOwed(r)),
      ],
    })),
    note: (rows || []).length >= 200 ? tr("Ranked over the 200 most recent invoices; the tile totals them all.") : undefined,
    cta: { label: tr("Open Supplier Debt"), to: KPI_ROUTE.payables_overdue },
    empty: {
      title: tr("Nothing past due"),
      hint: tr("Every supplier invoice is either settled or not yet at its due date."),
    },
  };
}

/**
 * Loan payments, 30 days → Financing's own Due Soon list. The tile and the
 * list read the same agenda, so the total here is the one it answers with.
 */
export function buildLoansDueDrill(agenda: Agenda | null, currency: string): Drill {
  const ours = (agenda?.rows || []).filter((r) => r.direction !== "LENT");
  const late = ours.filter((r) => r.late).length;
  const total = agenda?.to_pay ?? 0;
  return {
    title: tr("Loan Payments in the Next 30 Days"),
    badge: { tone: late ? "bad" : "warn", text: `${grouped(total)} ${currency}` },
    meta: [
      { label: tr("Payments"), value: String(ours.length) },
      { label: tr("Already Late"), value: String(late) },
    ],
    columns: [{ label: trc("Loan", "record") }, { label: tr("Due") }, { label: tr("Status") }, { label: currency, align: "right" }],
    rows: ours.slice(0, 8).map((r) => ({
      key: [r.debt_engagement_id, r.kind, r.no ?? r.fee_kind ?? "", r.due_on].join(":"),
      cells: [
        [r.party_name, r.doc_number].filter(Boolean).join(", ") || trc("Loan", "record"),
        dateFmt(r.due_on),
        r.late ? tr("Late") : r.status === "ASKED" ? tr("Payment Asked") : tr("To Come"),
        r.in_francs === null ? `${grouped(r.amount)} ${r.currency}` : grouped(r.in_francs),
      ],
    })),
    cta: { label: tr("Open Financing"), to: KPI_ROUTE.loans_due },
    empty: { title: tr("No loan payment due in the next 30 days.") },
  };
}

/** Cash requests · awaiting → submitted or validated (`/cash-requests`). */
export function buildCashRequestsDrill(rows: Row[] | null, currency: string): Drill {
  const waiting = (rows || []).filter((r) => ["SUBMITTED", "VALIDATED"].includes(str(r.status)));
  // A request may be in euros: `amount_xaf` is what the tile adds up.
  const inFrancs = (r: Row) => Number(r.amount_xaf ?? r.amount) || 0;
  const total = waiting.reduce((sum, r) => sum + inFrancs(r), 0);
  return {
    title: tr("Cash Requests Awaiting a Decision"),
    badge: { tone: "bad", text: tv("{{n}} waiting", { n: waiting.length }) },
    meta: [
      { label: tr("Requests"), value: String(waiting.length) },
      { label: tv("Requested ({{currency}})", { currency }), value: grouped(total) },
    ],
    columns: [{ label: tr("Document") }, { label: tr("Stage") }, { label: tr("Raised") }, { label: currency, align: "right" }],
    rows: waiting.slice(0, 8).map((r) => ({
      key: str(r.cash_request_id) || str(r.doc_number),
      cells: [
        str(r.doc_number) || tr("No number yet"),
        // SUBMITTED waits on a validator, VALIDATED on an approver — naming
        // which desk it sits at is the point of opening this modal.
        str(r.status) === "SUBMITTED" ? tr("Awaiting validation") : tr("Awaiting approval"),
        dateFmt(r.created_at),
        grouped(inFrancs(r)),
      ],
    })),
    cta: { label: tr("Open Cash Requests"), to: KPI_ROUTE.cash_requests_awaiting },
    empty: {
      title: tr("No request is waiting"),
      hint: tr("Every raised cash request has been decided."),
    },
  };
}

/**
 * Margin · closed files → the accepted quotations on completed files
 * (`/quotations?closed_file=1`, the MOD-27 read the tile is gated on).
 *
 * `marginPct` and `closedCount` come from the TILE: the average is computed
 * server-side over every closed file, and re-averaging a 200-row page would
 * put a different number in the modal than on the card.
 *
 * A quotation with a charge nobody costed is not in the average, so it is
 * counted in the note instead of listed with a margin that reads too high. A row
 * with no figures at all is one the server withheld: masking is decided there
 * (`field_visibility`), and the dash is the honest rendering of it.
 */
export function buildMarginDrill(
  rows: Row[] | null,
  marginPct: number | null,
  closedCount: number,
): Drill {
  type Figures = { percent?: number | null; uncosted?: number } | null | undefined;
  const figuresOf = (r: Row) => r.figures as Figures;
  const all = rows || [];
  const list = all.filter((r) => !figuresOf(r)?.uncosted);
  const uncosted = all.length - list.length;
  const withheld = list.some((r) => !figuresOf(r));
  return {
    title: tr("Margin on Closed Files"),
    badge: { tone: "orange", text: marginPct === null ? tr("Not measurable") : percentFmt(marginPct) },
    meta: [
      { label: tr("Closed Files Measured"), value: String(closedCount) },
      { label: tr("Average Margin"), value: marginPct === null ? "—" : percentFmt(marginPct) },
    ],
    columns: [{ label: tr("Quotation") }, { label: tr("Client") }, { label: tr("Margin"), align: "right" }],
    rows: list.slice(0, 8).map((r) => {
      const pct = figuresOf(r)?.percent;
      return {
        key: str(r.quotation_id),
        cells: [
          str(r.doc_number) || str(r.title) || "—",
          str(r.client_name) || "—",
          pct === null || pct === undefined ? "—" : percentFmt(pct),
        ],
      };
    }),
    note: withheld
      ? tr("Some per-file margins are not shown for your role; the average above is the aggregate you may read.")
      : uncosted > 0
        ? tr("Quotations with a charge that has no cost are left out.")
        : undefined,
    cta: { label: tr("Open Margins"), to: KPI_ROUTE.margin_closed },
    empty: {
      title: tr("No closed file has a quotation to measure"),
      hint: tr("It needs a completed file, and a cost on every charge of its quotation."),
    },
  };
}

/**
 * DSO → the unpaid final invoices behind the figure (`/final-invoices`).
 *
 * `dsoDays` is the tile's weighted average over every open invoice; the table
 * ranks the page by age, from each invoice's own date, so the reader sees what
 * is pulling it up.
 */
export function buildDsoDrill(rows: Row[] | null, dsoDays: number | null, currency: string): Drill {
  const today = new Date();
  const open = (rows || []).filter((r) => isLockedFinal(r) && stillOwed(r) > 0);
  const age = (r: Row) => daysBetween(new Date(str(r.invoice_date)), today);
  const ranked = [...open].sort((a, b) => age(b) - age(a));
  const outstanding = open.reduce((sum, r) => sum + stillOwed(r), 0);
  return {
    title: tr("Days Sales Outstanding"),
    badge: { tone: "blue", text: dsoDays === null ? tr("Not measurable") : dayNoun(dsoDays) },
    meta: [
      { label: trc("Open Invoices", "state"), value: String(open.length) },
      { label: tv("Outstanding ({{currency}})", { currency }), value: grouped(outstanding) },
      { label: tr("Weighted Age"), value: dsoDays === null ? "—" : dayNoun(dsoDays) },
    ],
    columns: [{ label: tr("Invoice") }, { label: trc("Issued", "date") }, { label: tr("Age"), align: "right" }, { label: currency, align: "right" }],
    rows: ranked.slice(0, 8).map((r) => ({
      key: str(r.invoice_id) || str(r.doc_number),
      cells: [
        str(r.doc_number) || str(r.invoice_id).slice(0, 8),
        dateFmt(r.invoice_date),
        String(age(r)),
        grouped(stillOwed(r)),
      ],
    })),
    note: (rows || []).length >= 200 ? tr("Ranked over the 200 most recent invoices; the tile weights them all.") : undefined,
    cta: { label: tr("Open Receivables"), to: KPI_ROUTE.dso },
    empty: {
      title: tr("Nothing is outstanding"),
      hint: tr("Every locked final invoice has been settled: there is no age to weigh."),
    },
  };
}

/** Won · this month → requests settled won (`/quote-requests?stage=WON`). */
export function buildPipelineWonDrill(rows: Row[] | null, currency: string): Drill {
  const monthStart = new Date();
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);
  const won = (rows || []).filter(
    (r) => str(r.stage) === "WON" && r.settled_at && new Date(str(r.settled_at)) >= monthStart,
  );
  const total = won.reduce((sum, r) => sum + (Number(r.estimated_value) || 0), 0);
  return {
    title: tr("Won This Month"),
    badge: { tone: "ok", text: `${grouped(total)} ${currency}` },
    meta: [
      { label: trc("Requests", "won"), value: String(won.length) },
      { label: tv("Value ({{currency}})", { currency }), value: grouped(total) },
    ],
    columns: [{ label: trc("Request", "won") }, { label: trc("Settled", "won") }, { label: currency, align: "right" }],
    rows: won.slice(0, 8).map((r) => ({
      key: str(r.quote_request_id) || str(r.public_ref),
      cells: [
        str(r.title) || str(r.lead_company_name) || str(r.public_ref) || "—",
        dateFmt(r.settled_at),
        grouped(Number(r.estimated_value) || 0),
      ],
    })),
    cta: { label: tr("Open Leads"), to: KPI_ROUTE.pipeline_won },
    empty: {
      title: tr("Nothing won yet this month"),
      hint: tr("Requests appear here as they are won. The month is young, not empty."),
    },
  };
}

/** Quote requests · open → what a client is still waiting on (`/quote-requests`). */
export function buildQuoteRequestsDrill(rows: Row[] | null): Drill {
  // The stages still waiting on us (the KPI's own definition, lean revamp PR 2).
  const OPEN = ["NEW", "CONTACTED", "MEETING"];
  const open = (rows || []).filter((r) => OPEN.includes(str(r.stage)));
  const today = new Date();
  const waiting = (r: Row) => daysBetween(new Date(str(r.created_at)), today);
  const ranked = [...open].sort((a, b) => waiting(b) - waiting(a));
  return {
    title: tr("Quote Requests Awaiting an Answer"),
    badge: { tone: "blue", text: tn(open.length, "1 open", "{{n}} open", "request") },
    meta: [
      { label: trc("Open Requests", "state"), value: String(open.length) },
      { label: tr("Longest Waiting"), value: ranked.length ? dayNoun(waiting(ranked[0])) : "—" },
    ],
    columns: [{ label: tr("Reference") }, { label: tr("Requester") }, { label: tr("Stage") }, { label: trc("Waiting", "duration"), align: "right" }],
    rows: ranked.slice(0, 8).map((r) => ({
      key: str(r.quote_request_id) || str(r.public_ref),
      cells: [
        str(r.public_ref) || str(r.quote_request_id).slice(0, 8),
        str(r.lead_company_name) || str(r.requester_company) || str(r.requester_name) || "—",
        leadStage(str(r.stage)) || "—",
        tv("{{n}} d", { n: waiting(r) }),
      ],
    })),
    cta: { label: tr("Open Quote Requests"), to: KPI_ROUTE.quote_requests_open },
    empty: {
      title: tr("Every request has been answered"),
      hint: tr("Nothing is waiting on a quote from us."),
    },
  };
}

/**
 * POs · awaiting receipt → issued orders with no goods in (`/purchase-orders`).
 *
 * The tile measures the absence of a `grn_inbound` row, not the PO's status,
 * so a PO whose goods arrived without anyone moving its status stops counting
 * when the GRN lands. The page cannot see GRNs, so the table lists issued POs
 * and the note says what the tile counted — an honest scan, not a second
 * definition.
 */
export function buildPosInFlightDrill(rows: Row[] | null, inFlight: number, currency: string): Drill {
  const ISSUED = ["ISSUED_LOCKED", "APPROVED_LOCKED", "PARTIAL"];
  const issued = (rows || []).filter((r) => ISSUED.includes(str(r.status)));
  // At the rate of each order's day; one whose currency has none is left out (orders-in-francs.js).
  const inFrancs = (r: Row) => (r.total_ttc_xaf === undefined ? r.total_ttc : r.total_ttc_xaf);
  const total = issued.reduce((sum, r) => sum + (Number(inFrancs(r)) || 0), 0);
  return {
    title: tr("Purchase Orders Awaiting Receipt"),
    badge: { tone: "warn", text: tv("{{n}} in flight", { n: inFlight }) },
    meta: [
      { label: tr("Awaiting Receipt"), value: String(inFlight) },
      { label: tv("Issued Value ({{currency}})", { currency }), value: grouped(total) },
    ],
    columns: [{ label: tr("Order") }, { label: tr("Supplier") }, { label: trc("Due", "delivery") }, { label: currency, align: "right" }],
    rows: issued.slice(0, 8).map((r) => ({
      key: str(r.po_id) || str(r.doc_number),
      cells: [
        str(r.doc_number) || str(r.po_id).slice(0, 8),
        str(r.supplier_name) || "—",
        dateFmt(r.delivery_on ?? r.due_on),
        inFrancs(r) === null ? "—" : grouped(Number(inFrancs(r)) || 0),
      ],
    })),
    note:
      issued.length !== inFlight
        ? tr("The table lists issued orders; the tile counts those with no goods received yet.")
        : undefined,
    cta: { label: tr("Open Purchase Orders"), to: KPI_ROUTE.pos_in_flight },
    empty: {
      title: tr("Nothing is awaiting receipt"),
      hint: tr("Every issued order has had its goods received."),
    },
  };
}

/** Requests · awaiting PO → raised, not yet ordered (`/purchase-requests`). */
export function buildPurchaseRequestsDrill(rows: Row[] | null): Drill {
  const PENDING = ["SUBMITTED", "APPROVED"];
  const pending = (rows || []).filter((r) => PENDING.includes(str(r.status)));
  return {
    title: tr("Purchase Requests Awaiting an Order"),
    badge: { tone: "mute", text: tv("{{n}} waiting", { n: pending.length }) },
    meta: [
      { label: tr("Awaiting a PO"), value: String(pending.length) },
      { label: trc("Approved", "count"), value: String(pending.filter((r) => str(r.status) === "APPROVED").length) },
    ],
    columns: [{ label: tr("Request") }, { label: tr("Department") }, { label: tr("Stage") }, { label: tr("Raised") }],
    rows: pending.slice(0, 8).map((r) => ({
      key: str(r.pr_id) || str(r.doc_number),
      cells: [
        str(r.doc_number) || str(r.pr_id).slice(0, 8),
        str(r.department) || "—",
        str(r.status) === "APPROVED" ? tr("Approved, awaiting PO") : tr("Awaiting approval"),
        dateFmt(r.created_at),
      ],
    })),
    cta: { label: tr("Open Purchase Requests"), to: KPI_ROUTE.purchase_requests },
    empty: {
      title: tr("Nothing is awaiting an order"),
      hint: tr("Every approved request has been turned into a purchase order."),
    },
  };
}
