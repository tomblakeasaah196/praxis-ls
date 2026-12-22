/**
 * What the two tabs of the Help Center draw their folders with (doc/HELP_CENTER.md
 * §5.5, §7.5): a grid of tiles, each saying what is inside it, and the trail back
 * out. One set of components, so Articles and Videos cannot come to look like two
 * different places.
 */
import * as React from "react";
import { Link } from "react-router-dom";
import { cn } from "@/lib/cn";
import { tr } from "@/lib/i18n";
import { Skeleton } from "@/components/ui/skeleton";
import type { IP } from "@/app/layout/nav-icons";

/** One, two, three, then four across. Phones: one. */
const GRID = "grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4";

export function FolderGrid({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <ul className={GRID} aria-label={label}>
      {children}
    </ul>
  );
}

/**
 * A folder: its icon, its name, how much is in it, and the names of what is in
 * it, so a reader looking for Smart Comms sees which family to press.
 */
export function FolderTile({
  to,
  label,
  count,
  inside,
  Icon,
}: {
  to: string;
  label: string;
  count: string;
  inside: string[];
  Icon: (p: IP) => React.JSX.Element;
}) {
  return (
    <li>
      <Link
        to={to}
        className="group flex h-full items-start gap-3 rounded-lg border bg-card p-4 transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-muted text-primary-ink">
          <Icon className="h-5 w-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-3">
            <span className="truncate font-medium group-hover:text-primary-ink">{label}</span>
            <span className="micro shrink-0 tabular-nums">{count}</span>
          </span>
          {/* No `block` beside line-clamp: it would undo the clamp's own display, and a long list would never end. */}
          <span className="mt-0.5 line-clamp-2 text-sm text-muted-foreground">{inside.join(" · ")}</span>
        </span>
      </Link>
    </li>
  );
}

/** Articles › Monitor › My Workspace: each step but the last goes back to it. */
export function FolderTrail({ steps, className }: { steps: { label: string; to?: string }[]; className?: string }) {
  return (
    <nav aria-label={tr("Breadcrumb")} className={cn("text-sm", className)}>
      <ol className="flex flex-wrap items-center gap-1.5">
        {steps.map((s, i) => (
          <li key={`${i}-${s.label}`} className="flex items-center gap-1.5">
            {i > 0 && (
              <span aria-hidden className="text-muted-foreground">
                ›
              </span>
            )}
            {s.to ? (
              <Link to={s.to} className="text-primary-ink hover:underline">
                {s.label}
              </Link>
            ) : (
              <span aria-current={i === steps.length - 1 ? "page" : undefined} className="font-medium">
                {s.label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** The folders before their names arrive, in the places they will take. */
export function FolderSkeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} className={GRID}>
      {Array.from({ length: 6 }, (_, i) => (
        <Skeleton key={i} className="h-[5.75rem]" />
      ))}
    </div>
  );
}
