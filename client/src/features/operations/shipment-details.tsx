/**
 * The Shared Shipment/Service Detail Component.
 *
 * ONE component, rendered by every screen that references an operations file —
 * costing, transit order, delivery note, the dossier 360. It is the reason this
 * feature exists: in the legacy system each of those screens re-derived "what is
 * the transport reference / the route / the conveyance for this file" for
 * itself, in its own language, and the copies had already drifted apart.
 *
 * IT KNOWS NOTHING ABOUT SERVICE TYPES. Not one branch on "sea" or "air"
 * anywhere below. The server resolves each fact to a FACET — a Bill of Lading
 * and a MAWB are both TRANSPORT_REF — and this renders whichever facets came
 * back, in the order they came back, named in the reader's language. A service
 * type invented years from now displays correctly here with no change to this
 * file, which is the whole point of the design.
 *
 * A FACET WITH NO VALUE IS ABSENT, NOT BLANK. A warehousing file has no route
 * and no vessel, so it renders neither — where the legacy panel showed
 * "Vessel: -", "Route: -", "Transport ref: -" on every storage job.
 *
 * FOUR AMOUNTS OF IT, and no fact twice in any of them:
 *   panel     everything the service defines, in its own groups: the file's page
 *   summary   the headline facts and the boxes, titled: a document's page
 *   facets    the headline facts alone, untitled: inside another panel
 *   strip     one line: above a form
 */
import * as React from "react";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { cn } from "@/lib/cn";
import { dateFmt, num } from "@/lib/format";
import { currentLocale, localName, tr, trc, tv } from "@/lib/i18n";
import * as api from "@/lib/operations-api";
import { useResource } from "@/lib/use-resource";

/* ── Small pieces ──────────────────────────────────────────────────────────── */

/** A date travels as 2027-01-04 and is read as 4 Jan 2027. Anything else is itself. */
const readable = (value: string | null) => (value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? dateFmt(value) : value);

/** "3 required fields to fill in", or that nothing is missing. */
function CompletenessPill({ c }: { c: api.ShipmentDetails["completeness"] }) {
  if (!c.total) return null;
  if (c.is_complete) return <Pill tone="ok">{trc("Complete", "filled in")}</Pill>;
  if (c.missing_required.length) return <Pill tone="warn">{tv("Still Required: {{n}}", { n: c.missing_required.length })}</Pill>;
  return <Pill tone="mute">{tv("Filled In: {{filled}} of {{total}}", { filled: c.filled, total: c.total })}</Pill>;
}

/** Headline facts side by side: two on a phone, four on a desktop. */
export function FactGrid({ children }: { children: React.ReactNode }) {
  return <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4">{children}</dl>;
}

/** One headline fact: the value, its name above it. `wide` gives a long one the room of two. */
export function FactTile({ label, title, wide, children }: { label: string; title?: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <div className={cn("min-w-0 rounded-md border border-border/60 bg-muted/25 px-3 py-2", wide && "col-span-2")} title={title}>
      <dt className="micro font-medium tracking-wide text-brand-blue-ink">{label}</dt>
      <dd className="mt-0.5 break-words text-sm font-medium text-foreground">{children}</dd>
    </div>
  );
}

/**
 * The headline facts, as tiles.
 *
 * `title` carries the fields behind a joined value, so "MSC ARUSHI / 128W" can
 * still say which half is the vessel.
 */
function FacetTiles({ facets }: { facets: api.Facet[] }) {
  return (
    <FactGrid>
      {facets.map((f) => (
        <FactTile
          key={f.role}
          label={f.label}
          title={f.parts.length > 1 ? f.parts.map((p) => `${p.label}: ${readable(p.value)}`).join(" · ") : undefined}
        >
          {readable(f.value)}
        </FactTile>
      ))}
    </FactGrid>
  );
}

/* ── Equipment ─────────────────────────────────────────────────────────────── */

/** One numbered box: what a delivery note names when it says which container
 *  carried the cargo. */
export function ContainerUnitRow({ index, unit }: { index: number; unit: api.ContainerUnit }) {
  const no = unit.container_no?.trim();
  return (
    <li className="grid grid-cols-[1.25rem_minmax(0,1fr)_auto] items-baseline gap-x-2 rounded-md border border-border/60 bg-background px-3 py-1.5">
      <span className="num micro text-muted-foreground">{index + 1}</span>
      <span className={no ? "num truncate text-sm font-medium text-foreground" : "truncate text-sm text-muted-foreground"}>
        {no || tr("No number yet")}
      </span>
      <span className="num micro truncate text-muted-foreground">
        {unit.seal_no ? tv("Seal {{number}}", { number: unit.seal_no }) : ""}
      </span>
    </li>
  );
}

/**
 * The boxes on the file.
 *
 * A grouped line is a count ("2 × 40' HC"). Once a box has a number it is
 * listed under its line, because that number is what the delivery note is
 * signed against.
 */
export function ContainerSummary({ block }: { block: api.ContainerBlock }) {
  if (!block.enabled || !block.lines.length) return null;
  const s = block.summary;
  const numbered = block.lines.some((l) => l.units?.length);
  return (
    <section className="space-y-3 rounded-lg border border-border/70 border-l-2 border-l-brand-blue bg-card px-4 py-3">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold uppercase tracking-wide text-brand-blue-ink">{tr("Containers")}</h3>
        {s ? (
          <span className="micro text-muted-foreground">
            {[
              tv("Boxes: {{n}}", { n: s.boxes }),
              tv("TEU: {{n}}", { n: num(s.teu) }),
              s.identified ? tv("Numbered: {{n}}", { n: s.identified }) : "",
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        ) : null}
      </header>
      <ul className="space-y-3">
        {block.lines.map((l, i) => (
          <li key={l.dossier_container_line_id || i} className="space-y-2 text-sm">
            <div className="flex flex-wrap items-baseline gap-x-2">
              <span className="font-medium text-foreground">
                <span className="num">{l.qty} ×</span> {localName(l.container_type_en, l.container_type_fr) || l.container_type_code}
              </span>
              {l.load_mode_en || l.load_mode_fr ? (
                <span className="micro text-muted-foreground">· {localName(l.load_mode_en, l.load_mode_fr)}</span>
              ) : null}
            </div>
            {l.units?.length ? (
              // As many to a row as fit with the whole number showing: this list is on
              // a page, in a window and on a phone.
              <ul className="grid gap-1.5 [grid-template-columns:repeat(auto-fill,minmax(min(100%,17rem),1fr))]">
                {l.units.map((u, ui) => (
                  <ContainerUnitRow key={u.dossier_container_unit_id || ui} index={ui} unit={u} />
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ul>
      {block.mode === "PER_BOX" && !numbered ? (
        <p className="micro text-muted-foreground">{tr("No box has its number yet.")}</p>
      ) : null}
    </section>
  );
}

/* ── Variants ──────────────────────────────────────────────────────────────── */

const STRIP_ROLES = ["TRANSPORT_REF", "CONVEYANCE", "ARRIVAL_DATE", "CARGO_DESC", "CUSTODY_LOCATION"];

/** The one-line header for a form that has its own layout and only wants the
 *  headline: route, reference, arrival. */
function Strip({ data }: { data: api.ShipmentDetails }) {
  const head = data.facet_order.filter((r) => STRIP_ROLES.includes(r)).slice(0, 4).map((r) => data.facets[r]!).filter(Boolean);
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
      <span className="num font-medium text-foreground">{data.dossier.ref}</span>
      {data.route_label ? <span className="text-foreground">{data.route_label}</span> : null}
      {head.map((f) => (
        <span key={f.role} className="text-muted-foreground">
          <span className="micro">{f.label}: </span>
          <span className="text-foreground">{readable(f.value)}</span>
        </span>
      ))}
    </div>
  );
}

/** Everything the service type defines, in its own groups and order: the form,
 *  read-only. `<h3>`, because the panel above is the `<h2>`. */
function Groups({ groups }: { groups: api.DetailGroupValue[] }) {
  return groups.map((g) => (
    <section
      key={g.code}
      className="space-y-3 rounded-lg border border-border/70 border-l-2 border-l-brand-blue bg-card px-4 py-3"
    >
      <h3 className="text-sm font-semibold uppercase tracking-wide text-brand-blue-ink">{g.label}</h3>
      <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
        {g.fields.map((f) => (
          <div key={f.key} className="min-w-0">
            <dt className="micro text-muted-foreground">{f.label}</dt>
            <dd className="mt-0.5 break-words text-sm text-foreground">{readable(f.display)}</dd>
          </div>
        ))}
      </dl>
    </section>
  ));
}

/* ── The component ─────────────────────────────────────────────────────────── */

export type ShipmentDetailsPanelProps = {
  /** Fetches when given. Ignored if `data` is supplied. */
  dossierId?: string;
  /** Pre-fetched, for a screen that already has it and must not ask twice. */
  data?: api.ShipmentDetails | null;
  /** How much of it: see the top of this file. */
  variant?: "panel" | "summary" | "facets" | "strip";
  /** Rendered top-right of the panel. */
  action?: React.ReactNode;
  title?: string;
  /** What the reader is looking at, behind an ⓘ beside the title. */
  about?: string;
  className?: string;
};

export function ShipmentDetailsPanel({
  dossierId,
  data: given,
  variant = "panel",
  action,
  title,
  about,
  className,
}: ShipmentDetailsPanelProps) {
  const fetched = useResource<api.ShipmentDetails | null>(
    () => (given || !dossierId ? Promise.resolve(null) : api.getShipmentDetails(dossierId)),
    [dossierId, given, currentLocale()],
  );
  const data = given || fetched.data;

  if (fetched.error) return <ErrorState message={fetched.error} />;
  if (!data) return <Skeleton className="h-24 w-full" />;
  if (variant === "strip") return <Strip data={data} />;

  const whole = variant === "panel";
  const facets = data.facet_order.map((r) => data.facets[r]!).filter(Boolean);
  const groups = data.groups
    .map((g) => ({ ...g, fields: g.fields.filter((f) => f.display !== null && f.display !== "") }))
    .filter((g) => g.fields.length);

  const body = (
    <div className="space-y-5">
      {data.route_label || (whole && data.completeness) ? (
        // The route as a real headline: this file goes from Antwerp to Douala,
        // and that ought to be the first thing you see.
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {data.route_label ? <p className="text-base font-semibold text-foreground">{data.route_label}</p> : null}
          {whole ? <CompletenessPill c={data.completeness} /> : null}
        </div>
      ) : null}
      {(whole ? groups : facets).length ? null : (
        // Not an error: a service with no form yet, or a form nobody has filled
        // in. Say which, rather than rendering nothing.
        <p className="text-sm text-muted-foreground">
          {data.field_set ? tr("Nothing has been filled in yet.") : tr("This service has no details to fill in. Add its fields under Service Types.")}
        </p>
      )}
      {!whole && facets.length ? <FacetTiles facets={facets} /> : null}
      {variant !== "facets" ? <ContainerSummary block={data.containers} /> : null}
      {whole ? <Groups groups={groups} /> : null}
    </div>
  );

  if (variant === "facets") return <div className={className}>{body}</div>;

  return (
    <Panel
      className={className}
      title={title || data.dossier.service_type_name || tr("Shipment Details")}
      about={about || (data.field_set?.is_stale ? tr("The form of this service has changed since this file was opened. What was filled in is kept.") : undefined)}
      action={action}
    >
      {body}
    </Panel>
  );
}

export default ShipmentDetailsPanel;
