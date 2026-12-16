/**
 * GeoMap: one street map for the whole product (owner decision, 4 Dec 2026).
 *
 * The attendance Map tab and an employee's own My HR history both draw it, so
 * a manager and an employee looking at the same punch see the same picture.
 *
 * ── LAZY, ALWAYS ───────────────────────────────────────────────────────────
 *
 * Leaflet and its stylesheet are ~45 KB gzipped that only two screens need, so
 * the real map lives in `geo-map-view.tsx` and is loaded on first render of
 * this wrapper. Nothing here imports Leaflet, which keeps it out of the main
 * bundle and out of every screen that never shows a map.
 *
 * ── WHAT IT TAKES ──────────────────────────────────────────────────────────
 *
 * Plain data, already decided by the caller: pins with a tone and the lines of
 * their popup, fences with a radius in metres, and the tile URL the server
 * handed out (null when no provider key is configured, in which case pins and
 * fences are drawn on a plain ground). It fetches nothing and decides no
 * permission, so two callers cannot apply different rules to one picture.
 */
import * as React from "react";
import { withChunkReload } from "@/lib/chunk-reload";
import { tr } from "@/lib/i18n";

export type GeoTone = "ok" | "bad" | "warn" | "mute";

export type GeoPin = {
  id: string;
  lat: number;
  lng: number;
  tone: GeoTone;
  /** Who: the first line of the popup, and the pin's accessible name. */
  title: string;
  /** When, where and how far: the rest of the popup, one line each. */
  lines: string[];
};

export type GeoFence = {
  id: string;
  lat: number;
  lng: number;
  radius_m: number;
  label: string;
};

export type GeoMapProps = {
  pins: GeoPin[];
  fences?: GeoFence[];
  tileUrl?: string | null;
  /** The map's accessible name, e.g. "Map of clock-in locations". */
  label: string;
};

const GeoMapView = React.lazy(withChunkReload(() => import("./geo-map-view")));

export function GeoMap(props: GeoMapProps) {
  return (
    <React.Suspense
      fallback={
        <div className="geo-map-loading flex h-[clamp(280px,55vh,520px)] items-center justify-center rounded-xl border bg-muted micro">
          {tr("Loading map…")}
        </div>
      }
    >
      <GeoMapView {...props} />
    </React.Suspense>
  );
}

export default GeoMap;
