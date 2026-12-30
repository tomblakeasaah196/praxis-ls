/**
 * Sales & CRM — Contact enquiries (F9, doc/SALES_CRM_FEATURES.md#F9).
 *
 * The desk for messages from the website's contact form: they arrive, get
 * classified, get answered, and either close or become a lead. A partnership
 * offer is an enquiry of type Partnership: the partnership register was removed
 * in the Sales lean revamp (doc/SALES_CRM_LEAN_REVAMP_GUIDE.md, D10).
 *
 * THE TILES PARTITION THE SET. One tile per correspondence status plus TOTAL,
 * and they add up under every filter combination with no row left over.
 *
 * That is a deliberate deviation from the legacy, which renders FOUR tiles
 * (Total / New (unread) / Responded / Closed) over FOUR statuses (NEW / READ /
 * RESPONDED / CLOSED). READ belongs to no tile there, so a message that has
 * been opened and not yet answered is counted into Total and displayed nowhere,
 * and the three sub-tiles do not sum to the first. Four tiles that do not add
 * up is the defect, not the specification — so the row here is the legacy's
 * four plus a Read tile.
 *
 * Two things stop it coming back: the API derives the tiles from its own status
 * list and asserts they sum to TOTAL before responding, and this screen renders
 * whatever it is given rather than keeping a hand-written copy. `Unrecognised`
 * appears only if a row carries a status the API does not know — visible rather
 * than silently absorbed.
 *
 * The legacy also computes its tiles in PHP by looping the page it just fetched
 * under LIMIT 200, so a desk with 300 messages reports "Total: 200". Here the
 * counts come from a GROUP BY over the whole filtered set, and the status
 * filter is dropped from that query so filtering to Responded still shows the
 * full summary instead of one tile equal to the total.
 */

import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { tenant, tenantDownload } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { SkeletonTable } from "@/components/ui/skeleton";
import { StatusPill } from "@/components/ui/pill";
import { Chips } from "@/components/ui/chips";
import { PageHeader } from "@/components/data-list";
import { Pagination } from "@/components/ui/pagination";
import { SortControl, UpdatedOn } from "@/components/list-order";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { pageShell } from "@/lib/layout";
import { dateFmt, enumLabel, labelOf } from "@/lib/format";
import { useListOrder } from "@/lib/list-order";
import { errMsg } from "@/lib/use-resource";
import { useFocusOpen } from "@/lib/use-focus-row";
import { ManageEnquiryModal } from "./enquiry-forms";

/** TOTAL plus one count per status; `OTHER` only ever appears if a row carries
 *  a status the API does not know, which the screen shows rather than hides. */
type Kpi = Record<string, number>;

/** Tile order and captions — lifecycle order, TOTAL first. Kept beside
 *  STATUS_FILTERS below so the two cannot drift apart. */
const KPI_TILES: { key: string; label: string; accent: string }[] = [
  { key: "TOTAL", label: "Total Messages", accent: "text-foreground" },
  { key: "NEW", label: "New (Unread)", accent: "text-warn" },
  { key: "READ", label: "Read", accent: "text-primary-ink" },
  { key: "RESPONDED", label: "Responded", accent: "text-ok" },
  { key: "CLOSED", label: "Closed", accent: "text-muted-foreground" },
];

const EMPTY_KPI: Kpi = KPI_TILES.reduce((a, t) => ({ ...a, [t.key]: 0 }), {} as Kpi);

const STATUS_FILTERS = [
  { value: "", label: "All" },
  { value: "NEW", label: "New (Unread)" },
  { value: "READ", label: "Read" },
  { value: "RESPONDED", label: "Responded" },
  { value: "CLOSED", label: "Closed" },
];

const TYPE_FILTERS = [
  { value: "", label: "All Types" },
  { value: "GENERAL_ENQUIRY", label: "General Enquiry" },
  { value: "PARTNERSHIP", label: "Partnership" },
  { value: "CAREERS", label: "Careers" },
  { value: "MEDIA", label: "Media" },
];

const TYPE_LABEL: Record<string, string> = {
  GENERAL_ENQUIRY: "General Enquiry",
  PARTNERSHIP: "Partnership",
  CAREERS: "Careers",
  MEDIA: "Media",
};

function KpiCard({ label, value, accent }: { label: string; value: number; accent: string }) {
  return (
    <div className="lux-card p-4">
      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{label}</p>
      <p className={`mt-2 text-2xl font-bold ${accent}`}>{value}</p>
    </div>
  );
}

/** Messages on one page of the list. */
const PAGE = 50;

export function EnquiriesPage() {
  const [statusFilter, setStatusFilter] = React.useState("");
  const [typeFilter, setTypeFilter] = React.useState("");
  const [search, setSearch] = React.useState("");
  const [data, setData] = React.useState<{ rows: any[]; total: number; kpi: Kpi } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [managing, setManaging] = React.useState<any | null>(null);

  const [page, setPage] = React.useState(0);
  const { sort, ...order } = useListOrder("/intake/enquiries", "-created_at", {
    also: [{ by: "created_at", label: tr("Received") }],
    restart: () => setPage(0),
  });
  // Another question starts on its first page.
  React.useEffect(() => setPage(0), [statusFilter, typeFilter, search]);

  const params = React.useCallback(() => {
    const p = new URLSearchParams();
    if (statusFilter) p.set("status", statusFilter);
    if (typeFilter) p.set("enquiry_type", typeFilter);
    if (search.trim()) p.set("q", search.trim());
    return p;
  }, [statusFilter, typeFilter, search]);

  const reload = React.useCallback(async () => {
    setError(null);
    try {
      const p = params();
      p.set("limit", String(PAGE));
      p.set("offset", String(page * PAGE));
      if (sort) p.set("sort", sort);
      const out = await tenant<any>(`/intake/enquiries?${p.toString()}`);
      // The backend returns { rows, total, kpi } directly (not wrapped in
      // data). Some endpoints wrap; tolerate both.
      const payload = out && typeof out === "object" && "rows" in out ? out : out?.data;
      setData({
        rows: payload?.rows || [],
        total: payload?.total || 0,
        kpi: payload?.kpi || EMPTY_KPI,
      });
    } catch (e) {
      setError(errMsg(e));
    }
  }, [params, page, sort]);

  React.useEffect(() => {
    void reload();
  }, [reload]);

  // The alert and the email about a message link here with `?focus=<id>`: open
  // that message, not the list it sits in.
  useFocusOpen(data?.rows, (r) => r.contact_enquiry_id, setManaging);

  function exportCsv() {
    const qs = params().toString();
    const today = new Date().toISOString().slice(0, 10);
    void tenantDownload(`/intake/enquiries/export.csv${qs ? `?${qs}` : ""}`, `contact_enquiries_${today}.csv`);
  }

  const rows = data?.rows || [];
  const kpi = data?.kpi || EMPTY_KPI;

  return (
    <section className={pageShell.wide}>
      <PageHeader
        eyebrow={<HubCrumb area="Sales & CRM" to="/sales" />}
        title={tr("General Enquiries")}
        description={tr("Messages from the website contact form. One tile per state, and they add up under every filter; replying is recorded separately from having merely read it.")}
      />
      <HubTabs />

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-5">
        {KPI_TILES.map((t) => (
          <KpiCard key={t.key} label={tr(t.label)} value={kpi[t.key] ?? 0} accent={t.accent} />
        ))}
        {kpi.OTHER ? <KpiCard label={tr("Unrecognised")} value={kpi.OTHER} accent="text-bad" /> : null}
      </div>

      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-md">
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={tr("Find a message by name, company, email, subject or text…")}
          />
        </div>
        <Button variant="outline" onClick={exportCsv} disabled={!rows.length}>
          {tr("Export CSV")}
        </Button>
      </div>

      <div className="mb-4 space-y-3">
        <Chips label={tr("Filter by Status")} value={statusFilter} options={STATUS_FILTERS.map((o) => ({ ...o, label: tr(o.label) }))} onChange={setStatusFilter} />
        <Chips label={tr("Filter by Enquiry Type")} value={typeFilter} options={TYPE_FILTERS.map((o) => ({ ...o, label: tr(o.label) }))} onChange={setTypeFilter} />
      </div>

      {error ? (
        <ErrorState message={error} />
      ) : data === null ? (
        <SkeletonTable />
      ) : rows.length === 0 ? (
        <EmptyState
          title={tr("No enquiries")}
          hint={tr("Messages from the website contact form land here to be classified, answered and routed.")}
        />
      ) : (
        <>
          {(data.total > 1) && <SortControl order={order} className="mb-2 justify-end" />}
          <div className="space-y-2">
            {rows.map((r) => {
              const id = String(r.contact_enquiry_id);
              const status = String(r.status || "NEW");
              // ONE source of truth for "was this triaged" — the FKs, never a
              // status value. The legacy computed its analogue two different ways
              // and the two disagreed.
              const routed = Boolean(r.lead_id);
              return (
                // No initials circle: a sender has no picture, and a letter alone
                // only takes room (owner, 17/12/2026).
                <div key={id} className="lux-card flex items-center gap-3 p-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="truncate text-sm font-semibold text-foreground">
                        {String(r.subject || "") || tr("(no subject)")}
                      </p>
                      <StatusPill status={status} />
                      <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                        {labelOf(TYPE_LABEL, String(r.enquiry_type || ""))}
                      </span>
                      {routed && (
                        <span className="rounded-full bg-[color-mix(in_srgb,var(--primary)_12%,transparent)] px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-primary-ink">
                          {tr("Lead Raised")}
                        </span>
                      )}
                    </div>
                    <p className="truncate text-xs text-muted-foreground">
                      {[r.name, r.company_name, r.email].filter(Boolean).join(" · ") ||
                        tr("Anonymous")}
                      {" · "}
                      {enumLabel(String(r.source || "WEBSITE"))} · {dateFmt(r.created_at)}
                      {r.responded_at ? ` · ${tv("answered {{date}}", { date: dateFmt(r.responded_at) })}` : ""}
                    </p>
                    <UpdatedOn at={r.changed_at} />
                  </div>
                  <Button size="sm" variant="outline" onClick={() => setManaging(r)}>
                    {tr("Manage")}
                  </Button>
                </div>
              );
            })}
          </div>
          <Pagination page={page} pageSize={PAGE} total={data.total} onPageChange={setPage} />
        </>
      )}

      <ManageEnquiryModal enquiry={managing} onClose={() => setManaging(null)} onDone={reload} />

    </section>
  );
}
