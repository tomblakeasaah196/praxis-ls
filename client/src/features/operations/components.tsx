/**
 * Shared Operations UI blocks.
 *
 * Split from `./shared` so the pure helpers can be imported without JSX, and
 * lifted out of `features/operations/pages.tsx` in Phase 3 (audit F7) — these
 * five were private to a 928-line file, so a sibling screen needing the same
 * label/value row had to copy it.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/states";
import { VaultPreviewDialog, type VaultPreviewDocument } from "@/components/vault-preview-dialog";
import { useResource } from "@/lib/use-resource";
import * as api from "@/lib/operations-api";
import { localName, tn, tr, tv } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { stageName } from "@/features/workspace/labels";
import { docTypeLabel } from "@/features/vault/signature-vocab";
import { milestonePct } from "./shared";

/**
 * Milestone progress cell for the files table.
 *
 * A dossier with no chain seeded says so quietly rather than drawing an empty
 * bar at "0%", which reads as broken rather than as untracked.
 */
export function MilestoneCell({ row }: { row: api.Dossier }) {
  if (!row.milestone_total)
    return <span className="micro">{tr("No milestones yet")}</span>;
  const pct = milestonePct(row);
  return (
    <div className="min-w-[9rem] max-w-[12rem]">
      <div className="micro mb-1 truncate">
        {/* In the reader's language (QA-3): `current_milestone` is the
            chain's French name and an English reader was shown it. */}
        {stageName(row.current_milestone, row.current_milestone_en) || (pct >= 100 ? tr("All milestones done") : "")}
      </div>
      <div className="flex items-center gap-2">
        <div
          className="h-1.5 flex-1 rounded-full bg-[rgb(var(--ink-3)/0.15)]"
          role="progressbar"
          aria-label={tv("Milestones of {{ref}}", { ref: row.ref })}
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div
            className="h-full rounded-full bg-primary transition-all"
            style={{ width: `${pct}%` }}
          />
        </div>
        <span className="num text-micro text-muted-foreground">{pct}%</span>
      </div>
    </div>
  );
}

/** Label/value row used across the 360° modal's money tab. */
export function MoneyRow({
  label,
  value,
  strong,
  toneCls,
}: {
  label: string;
  value: React.ReactNode;
  strong?: boolean;
  toneCls?: string;
}) {
  return (
    <div className="flex items-center justify-between rounded-md border border-border px-3 py-1.5">
      <span
        className={`text-sm ${strong ? "font-medium text-foreground" : "text-muted-foreground"}`}
      >
        {label}
      </span>
      <span
        className={`num text-sm ${toneCls || (strong ? "font-medium text-foreground" : "text-foreground")}`}
      >
        {value}
      </span>
    </div>
  );
}

/** Role → person row for the 360° modal's people tab. */
export function PersonRow({
  role,
  p,
}: {
  role: string;
  p: api.OverviewPerson | undefined;
}) {
  const name = p?.name || tr("Unknown");
  const initials = name
    .split(/\s+/)
    .map((w) => w[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  return (
    <div className="flex items-center justify-between rounded-md border border-border px-3 py-2">
      <span className="micro uppercase tracking-wide">{role}</span>
      {p ? (
        <span className="flex items-center gap-2">
          <span
            aria-hidden
            className="grid h-6 w-6 place-items-center rounded-full bg-primary/15 text-micro font-semibold text-primary-ink"
          >
            {initials}
          </span>
          <span className="text-sm text-foreground">{name}</span>
        </span>
      ) : (
        <span className="micro">{tr("Nobody yet")}</span>
      )}
    </div>
  );
}

/** That papers are there which this reader may not open: how many, and nothing else of them (INV-45). */
export function ClosedDocuments({ n }: { n: number }) {
  if (!n) return null;
  return (
    <p className="text-sm text-muted-foreground">
      {tn(n, "{{n}} document is not open to you.", "{{n}} documents are not open to you.")}
    </p>
  );
}

/** A titled group of document rows, with its own empty copy. */
export function DocGroup<T>({
  title,
  count,
  action,
  rows,
  closed = 0,
  empty,
  render,
  keyOf,
  lead,
}: {
  title: string;
  /** Stands over the rows and holds some of them itself: the list below is then the rest. */
  lead?: React.ReactNode;
  /** How many there are in all, when the list below may be only the latest. */
  count?: number;
  /** What starts a new one. */
  action?: React.ReactNode;
  rows: T[];
  /** How many more there are that this reader may not open. */
  closed?: number;
  empty: string;
  render: (r: T) => React.ReactNode;
  keyOf: (r: T) => string;
}) {
  const total = Math.max(count ?? 0, rows.length + closed);
  return (
    <section>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-foreground">
          {title}
          {total > 0 && <span className="num ml-1.5 font-normal text-muted-foreground">{total}</span>}
        </h2>
        {action}
      </div>
      {lead}
      {rows.length ? (
        <ul className="space-y-1.5">
          {rows.map((r) => (
            <li key={keyOf(r)}>{render(r)}</li>
          ))}
        </ul>
      ) : lead || closed ? null : (
        <p className="text-sm text-muted-foreground">{empty}</p>
      )}
      {!lead && total > rows.length + closed && rows.length > 0 && (
        <p className="micro mt-1.5">{tv("The {{n}} latest are shown.", { n: rows.length + closed })}</p>
      )}
      {closed > 0 && (
        <div className="mt-1.5">
          <ClosedDocuments n={closed} />
        </div>
      )}
    </section>
  );
}

/** One row inside a DocGroup — identifier on the left, metadata on the right. */
export function DocRow({
  label,
  children,
}: {
  label: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-md border border-border px-3 py-1.5">
      {label}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">{children}</div>
    </div>
  );
}

/**
 * The file's own vault documents, so an operator can look at what is actually
 * attached before ticking the corresponding box: the checklist alone is just a
 * list of nouns, and an order raised on a file whose B/L was never uploaded
 * should be visible at the moment of decision.
 */
export function DossierDocuments({ dossierId }: { dossierId: string }) {
  const { data, error, loading } = useResource(
    () => api.listDossierDocuments(dossierId),
    [dossierId],
  );
  const [preview, setPreview] = React.useState<VaultPreviewDocument | null>(null);

  if (error) return <ErrorState message={error} />;

  const { open: rows, closed } = api.byAccess(data || []);
  if (!loading && rows.length === 0 && closed === 0)
    return (
      <p className="text-sm text-muted-foreground">
        {tr("Nothing is attached to this file yet.")}
      </p>
    );

  return (
    <div className="rounded-md border border-line">
      <div className="micro border-b border-line px-3 py-1.5 text-muted-foreground">
        {tr("Attached to This File")}
      </div>
      {rows.map((d) => {
        const title =
          localName(d.doc_type_name_en, d.doc_type_name_fr) ||
          (d.doc_type ? tr(docTypeLabel(d.doc_type)) : tr("Document"));
        return (
          <div
            key={d.doc_id}
            className="flex items-center justify-between gap-2 border-b border-line px-3 py-1.5 last:border-b-0"
          >
            <div className="min-w-0 flex-1">
              <span className="block truncate text-sm text-foreground">
                {title}
                {d.version_no && d.version_no > 1 ? ` · v${d.version_no}` : ""}
              </span>
              {d.original_name && (
                <span className="micro block truncate text-muted-foreground">{d.original_name}</span>
              )}
            </div>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-label={tv("Preview {{name}}", { name: d.original_name || title })}
              onClick={() => setPreview({ doc_id: d.doc_id, title, filename: d.original_name })}
            >
              {tr("Preview")}
            </Button>
          </div>
        );
      })}
      {closed > 0 && (
        <div className="px-3 py-1.5">
          <ClosedDocuments n={closed} />
        </div>
      )}
      <VaultPreviewDialog document={preview} onClose={() => setPreview(null)} />
    </div>
  );
}

/**
 * One label-over-value cell in a record's facts grid.
 *
 * `<dt>`/`<dd>`, so the grid it sits in is a real description list and a screen
 * reader announces "Direction · Import" as one fact rather than two loose
 * strings. A fact nobody has given is absent, not a dash; a long one wraps, so
 * a delivery address is never cut in half.
 */
export function Fact({
  label,
  value,
  wide,
}: {
  label: string;
  value?: React.ReactNode;
  /** Two columns: an address, a sentence. */
  wide?: boolean;
}) {
  if (value === null || value === undefined || value === "" || value === false) return null;
  return (
    <div className={cn("min-w-0", wide && "col-span-2")}>
      <dt className="micro text-muted-foreground">{label}</dt>
      <dd className="break-words font-medium text-foreground">{value}</dd>
    </div>
  );
}
