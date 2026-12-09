/**
 * Live shipments panel — the open dossiers, newest ETA first.
 *
 * Each row is a link to Operations filtered to that dossier's ref. In the iframe
 * these were `<div>`s that the injection script retro-fitted with `role="link"`
 * and a keydown handler, then routed through a `postMessage` bridge because the
 * frame could not navigate the app itself. A `<Link>` does all of that by being
 * a link.
 *
 * The progress bar is milestone completion from the milestone engine. It is
 * ABSENT, not zero, for a dossier with no template instantiated: "not tracked"
 * and "not started" are different facts and a 0%-width bar asserts the wrong one.
 */
import { Card } from "@/components/ui/card";
import { tr } from "@/lib/i18n";
import { EmptyState } from "@/components/ui/states";
import { Pill } from "@/components/ui/pill";
import { cn } from "@/lib/cn";
import { ArrowRightIcon } from "@/components/ui/icons";
import { MODE_ICON } from "../mode-icons";
import type { LiveShipment, ShipmentMode } from "../model";

const MODE_CHIP: Record<ShipmentMode, string> = {
  sea: "bg-[rgb(var(--brand-blue)_/_0.13)] text-[rgb(var(--brand-blue-ink))]",
  air: "bg-[rgb(var(--brand-blue-bright)_/_0.15)] text-[rgb(var(--brand-blue-bright))]",
  road: "bg-[color-mix(in_srgb,var(--primary)_14%,transparent)] text-primary-ink",
  rail: "bg-[rgb(var(--mode-rail)_/_0.15)] text-[rgb(var(--mode-rail))]",
  // Neutral on purpose: a file with no route should not borrow a transport
  // colour, because the colours are the legend on the map beside it.
  other: "bg-muted text-muted-foreground",
};

function ShipmentRow({
  s,
  selected,
  onSelect,
}: {
  s: LiveShipment;
  selected: boolean;
  onSelect: () => void;
}) {
  const Icon = MODE_ICON[s.mode];
  const hasRoute = !!(s.from || s.to);
  const meta = [s.stage, s.eta].filter(Boolean).join(" · ");

  return (
    <li>
      {/*
        A BUTTON NOW, NOT A LINK, and that is a deliberate downgrade in navigation
        to an upgrade in use. The row used to navigate away to Operations filtered
        by ref — which answered "show me this file" by throwing away the map, the
        other eleven files and the meeting's train of thought. Clicking a row now
        SELECTS the file: the map zooms to it, the itinerary opens beside it, and
        the link to the full file is one click further on inside that panel, for
        when the next question actually needs it.
      */}
      <button
        type="button"
        aria-pressed={selected}
        onClick={onSelect}
        className={cn(
          "flex w-full gap-3 rounded-md p-2.5 text-left transition-colors",
          selected ? "bg-accent/70" : "hover:bg-accent/60",
        )}
      >
        <span
          aria-hidden
          className={cn(
            "grid h-8 w-8 shrink-0 place-items-center rounded-md",
            MODE_CHIP[s.mode],
          )}
        >
          <Icon width={16} height={16} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center justify-between gap-2">
            <span className="num truncate text-label font-semibold text-primary-ink">
              {s.ref}
            </span>
            <Pill tone={s.tone}>{s.status}</Pill>
          </span>
          {/* Whose cargo it is, on its own line: a long ref already fills the
              line above, so brackets after it would cut off the name. */}
          {s.clientName && (
            <span
              data-client
              className="mt-0.5 block truncate text-label font-semibold text-foreground"
            >
              {s.clientName}
            </span>
          )}
          {/* Hide the whole line when neither end is known, rather than drawing
              a lone arrow pointing at nothing — which is what shipped before. */}
          {hasRoute && (
            <span className="mt-1 flex items-center gap-1.5 text-label font-medium text-foreground">
              <ArrowRightIcon
                width={13}
                height={13}
                className="shrink-0 text-muted-foreground"
              />
              <span className="truncate">
                {s.from && s.to ? `${s.from} → ${s.to}` : s.from || s.to}
              </span>
            </span>
          )}
          {meta && (
            <span className="mt-1 block truncate text-micro normal-case text-muted-foreground">
              {meta}
            </span>
          )}
          {s.progress !== null && (
            <span
              className="mt-2 block h-1.5 overflow-hidden rounded-full bg-[rgb(var(--ink)_/_0.08)]"
              role="progressbar"
              aria-label={`${s.ref} milestone progress`}
              aria-valuenow={s.progress}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <span
                className="block h-full rounded-full bg-[linear-gradient(90deg,rgb(var(--brand-blue-bright)),var(--primary))]"
                style={{ width: `${s.progress}%` }}
              />
            </span>
          )}
        </span>
      </button>
    </li>
  );
}

export function LiveShipments({
  shipments,
  selected,
  onSelect,
}: {
  shipments: LiveShipment[];
  /** The file under discussion, owned by the page. */
  selected?: string | null;
  onSelect?: (dossierId: string) => void;
}) {
  return (
    <Card className="flex min-w-0 flex-col">
      <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
        <h2 className="text-title font-semibold leading-none tracking-tight">
          {tr("Live Shipments")}
        </h2>
        {/* The files on this page of the list: the hero's count is every open
            file, so this one says "shown" rather than "active". */}
        <Pill tone={shipments.length ? "ok" : "mute"}>
          {`${shipments.length} shown`}
        </Pill>
      </div>
      {shipments.length ? (
        // `flex-1 min-h-0` rather than a fixed max-height: from xl the grid
        // stretches this card to the map's height, so the list fills exactly
        // that and scrolls inside it. A hardcoded cap left a row sliced in half
        // against a taller map, which reads as a rendering fault rather than as
        // "there is more below". Below xl the card is auto-height and the whole
        // list shows.
        <ul className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto p-1.5">
          {shipments.map((s) => (
            <ShipmentRow
              key={s.dossierId || s.ref}
              s={s}
              selected={selected === s.dossierId}
              onSelect={() => onSelect?.(s.dossierId)}
            />
          ))}
        </ul>
      ) : (
        <div className="p-4">
          <EmptyState
            title="No live shipments"
            hint="Open operations files appear here. If filters are set, press Reset."
            className="border-0 p-6"
          />
        </div>
      )}
    </Card>
  );
}
