/**
 * PinMap: one spot on a map, to look at or to put there.
 *
 * Without `onMove` it is a picture of where a place is. With it, a click puts the
 * pin and the pin can be dragged: how somebody shows a gate no map has the
 * address of. Lazy like GeoMap, for the same reason: Leaflet stays out of every
 * screen that draws no map.
 */
import * as React from "react";
import { withChunkReload } from "@/lib/chunk-reload";
import { cn } from "@/lib/cn";
import { tr } from "@/lib/i18n";

export type Spot = { lat: number; lng: number };
export type PinMapProps = {
  spot: Spot | null;
  onMove?: (spot: Spot) => void;
  tileUrl: string | null;
  /** The map's accessible name. */
  label: string;
  /** Its height, as a class. */
  className?: string;
};

const PinMapView = React.lazy(withChunkReload(() => import("./pin-map-view")));

export const PinMap = (props: PinMapProps) => (
  <React.Suspense
    fallback={
      <div className={cn("flex items-center justify-center rounded-xl border bg-muted micro", props.className)}>{tr("Loading map…")}</div>
    }
  >
    <PinMapView {...props} />
  </React.Suspense>
);
