/**
 * The Leaflet half of GeoMap. Loaded lazily by `geo-map.tsx`; never import it
 * directly, or Leaflet lands in the bundle of whatever imported it.
 *
 * ── GROUPING PINS ──────────────────────────────────────────────────────────
 *
 * Thirty people clocking in at one yard are thirty pins on one spot. Pins
 * closer than CELL pixels at the current zoom are drawn as ONE round group
 * with the count, re-grouped on every zoom. Clicking a group zooms into it;
 * a group that is still one spot at street level opens a list instead. A
 * plugin would do the same in more code; this is a few dozen lines and has
 * no global `L` to patch.
 *
 * ── SCROLLING THE PAGE IS NOT ZOOMING THE MAP ──────────────────────────────
 *
 * The map sits in a scrolling page, so the mouse wheel only zooms once the map
 * has been clicked, and stops when the pointer leaves it. The + and − buttons,
 * double click, keyboard (+/−, arrows) and pinch on a phone always work.
 */
import * as React from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "./geo-map.css";
import { screenLang, tr } from "@/lib/i18n";
import type { GeoMapProps, GeoPin, GeoTone } from "./geo-map";

/** Pins nearer than this many pixels are grouped. */
const CELL = 48;
const MAX_ZOOM = 19;
/** A single spot opens at street level, not at country level. */
const SINGLE_ZOOM = 16;

// @french:keep the credit line the map providers ask for, word for word
const ATTRIBUTION =
  'Powered by <a href="https://www.geoapify.com/" target="_blank" rel="noopener noreferrer">Geoapify</a> | ' +
  '<a href="https://openmaptiles.org/" target="_blank" rel="noopener noreferrer">© OpenMapTiles</a> ' +
  '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap</a>';

/** The worst tone in a group: an off-site punch must not hide in a green dot. */
function groupTone(pins: GeoPin[]): GeoTone {
  if (pins.some((p) => p.tone === "bad")) return "bad";
  if (pins.some((p) => p.tone === "warn")) return "warn";
  if (pins.some((p) => p.tone === "ok")) return "ok";
  return "mute";
}

/** Popup content as DOM nodes with textContent: names and place labels are
 *  data, and none of it is ever parsed as HTML. */
function pinPopup(pin: GeoPin): HTMLElement {
  const box = document.createElement("div");
  const title = document.createElement("div");
  title.className = "geo-pop-title";
  title.textContent = pin.title;
  box.appendChild(title);
  for (const line of pin.lines) {
    const el = document.createElement("div");
    el.className = "geo-pop-line";
    el.textContent = line;
    box.appendChild(el);
  }
  return box;
}

function listPopup(pins: GeoPin[]): HTMLElement {
  const ul = document.createElement("ul");
  ul.className = "geo-pop-list";
  for (const p of pins) {
    const li = document.createElement("li");
    li.appendChild(pinPopup(p));
    ul.appendChild(li);
  }
  return ul;
}

export default function GeoMapView({ pins, fences = [], tileUrl, label }: GeoMapProps) {
  const host = React.useRef<HTMLDivElement | null>(null);
  const mapRef = React.useRef<L.Map | null>(null);
  const pinLayer = React.useRef<L.LayerGroup | null>(null);
  const fenceLayer = React.useRef<L.LayerGroup | null>(null);
  const tileLayer = React.useRef<L.TileLayer | null>(null);
  // The latest pins, for the zoom handler registered once at mount.
  const pinsRef = React.useRef<GeoPin[]>(pins);

  const drawPins = React.useCallback(() => {
    const map = mapRef.current;
    const layer = pinLayer.current;
    if (!map || !layer) return;
    layer.clearLayers();
    const zoom = map.getZoom();
    const buckets = new Map<string, GeoPin[]>();
    for (const p of pinsRef.current) {
      const pt = map.project([p.lat, p.lng], zoom);
      const key = `${Math.floor(pt.x / CELL)}:${Math.floor(pt.y / CELL)}`;
      const list = buckets.get(key);
      if (list) list.push(p);
      else buckets.set(key, [p]);
    }
    for (const list of buckets.values()) {
      if (list.length === 1) {
        const p = list[0];
        L.marker([p.lat, p.lng], {
          icon: L.divIcon({ className: `geo-pin geo-tone--${p.tone}`, iconSize: [16, 16] }),
          title: p.title,
          alt: p.title,
          keyboard: true,
          riseOnHover: true,
        })
          .bindPopup(() => pinPopup(p))
          .addTo(layer);
        continue;
      }
      const lat = list.reduce((s, p) => s + p.lat, 0) / list.length;
      const lng = list.reduce((s, p) => s + p.lng, 0) / list.length;
      const size = list.length < 10 ? 30 : list.length < 100 ? 36 : 42;
      const name = `${list.length} ${tr("clock-ins here")}`;
      const marker = L.marker([lat, lng], {
        icon: L.divIcon({
          className: `geo-cluster geo-tone--${groupTone(list)}`,
          html: `<span aria-hidden="true">${list.length}</span>`,
          iconSize: [size, size],
        }),
        title: name,
        alt: name,
        keyboard: true,
      }).addTo(layer);
      const bounds = L.latLngBounds(list.map((p) => [p.lat, p.lng] as [number, number]));
      const samePlace = bounds.getNorthEast().distanceTo(bounds.getSouthWest()) < 5;
      if (samePlace || zoom >= MAX_ZOOM - 1) {
        marker.bindPopup(() => listPopup(list));
      } else {
        marker.on("click", () => map.fitBounds(bounds, { padding: [48, 48], maxZoom: MAX_ZOOM }));
      }
    }
  }, []);

  /* Create the map once. */
  React.useEffect(() => {
    if (!host.current) return undefined;
    const reduce =
      typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const map = L.map(host.current, {
      maxZoom: MAX_ZOOM,
      scrollWheelZoom: false,
      zoomAnimation: !reduce,
      fadeAnimation: !reduce,
      markerZoomAnimation: !reduce,
      worldCopyJump: true,
    });
    map.attributionControl.setPrefix(false);
    map.setView([0, 0], 2);
    map.on("click", () => map.scrollWheelZoom.enable());
    map.on("mouseout", () => map.scrollWheelZoom.disable());
    map.on("zoomend", drawPins);
    fenceLayer.current = L.layerGroup().addTo(map);
    pinLayer.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    // The map measures its box once; a tab or sidebar that changes the width
    // afterwards would leave grey strips without this.
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => map.invalidateSize()) : null;
    ro?.observe(host.current);
    return () => {
      ro?.disconnect();
      map.remove();
      mapRef.current = null;
      pinLayer.current = null;
      fenceLayer.current = null;
      tileLayer.current = null;
    };
  }, [drawPins]);

  /* Leaflet writes its two buttons in English, once: they are named again when the reader's language is. */
  const lang = screenLang();
  React.useEffect(() => {
    for (const [cls, name] of [["in", tr("Zoom in")], ["out", tr("Zoom out")]]) {
      const button = host.current?.querySelector(`.leaflet-control-zoom-${cls}`);
      button?.setAttribute("title", name);
      button?.setAttribute("aria-label", name);
    }
  }, [lang, drawPins]);

  /* The street tiles. */
  React.useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    tileLayer.current?.remove();
    tileLayer.current = tileUrl
      ? L.tileLayer(tileUrl, { maxZoom: MAX_ZOOM, attribution: ATTRIBUTION, crossOrigin: false }).addTo(map)
      : null;
  }, [tileUrl]);

  /* Fences and pins, and the frame that fits them. */
  React.useEffect(() => {
    const map = mapRef.current;
    const layer = fenceLayer.current;
    if (!map || !layer) return;
    layer.clearLayers();
    // Everything that must be in the frame: the pins AND each whole fence, so a
    // worksite nobody clocked in at is still on screen.
    const frame: L.LatLng[] = [];
    for (const f of fences) {
      const centre = L.latLng(f.lat, f.lng);
      L.circle(centre, { radius: f.radius_m, className: "geo-fence", interactive: false }).addTo(layer);
      L.circleMarker(centre, { radius: 4, className: "geo-fence-centre" })
        .bindTooltip(`${f.label} · ${f.radius_m} m`)
        .addTo(layer);
      const box = centre.toBounds(f.radius_m * 2);
      frame.push(box.getNorthEast(), box.getSouthWest());
    }
    for (const p of pins) frame.push(L.latLng(p.lat, p.lng));
    pinsRef.current = pins;
    if (frame.length) {
      const b = L.latLngBounds(frame);
      if (b.getNorthEast().distanceTo(b.getSouthWest()) < 50) map.setView(b.getCenter(), SINGLE_ZOOM, { animate: false });
      else map.fitBounds(b, { padding: [32, 32], maxZoom: 17, animate: false });
    }
    drawPins();
  }, [pins, fences, drawPins]);

  return <div ref={host} className="geo-map" role="region" aria-label={label} />;
}
