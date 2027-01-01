/** The Leaflet half of PinMap. Loaded lazily by `pin-map.tsx`; never import it directly. */
import * as React from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "./geo-map.css";
import { screenLang, tr } from "@/lib/i18n";
import { ATTRIBUTION } from "./attribution";
import type { PinMapProps } from "./pin-map";

const MAX_ZOOM = 19;
const SPOT_ZOOM = 16;
/** Where a map with no pin yet opens: Douala, where the place search leans too. */
const HOME: [number, number] = [4.05, 9.7];
const HOME_ZOOM = 12;

export default function PinMapView({ spot, onMove, tileUrl, label, className }: PinMapProps) {
  const host = React.useRef<HTMLDivElement | null>(null);
  const mapRef = React.useRef<L.Map | null>(null);
  const pinRef = React.useRef<L.Marker | null>(null);
  const move = React.useRef(onMove);
  move.current = onMove;
  const editable = Boolean(onMove);

  React.useEffect(() => {
    if (!host.current) return undefined;
    const still = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const map = L.map(host.current, {
      maxZoom: MAX_ZOOM,
      zoomControl: editable,
      // A picture of a place scrolls with its page; the map in the window is worked on.
      scrollWheelZoom: editable,
      dragging: editable,
      doubleClickZoom: editable,
      touchZoom: editable,
      keyboard: editable,
      zoomAnimation: !still,
      fadeAnimation: !still,
      markerZoomAnimation: !still,
    });
    map.attributionControl.setPrefix(false);
    map.setView(HOME, HOME_ZOOM);
    if (editable) {
      map.on("click", (e) => {
        // Wrapped: a map panned once around the world counts past 180.
        const at = e.latlng.wrap();
        move.current?.({ lat: at.lat, lng: at.lng });
      });
      for (const [cls, name] of [["in", tr("Zoom in")], ["out", tr("Zoom out")]]) {
        const button = host.current.querySelector(`.leaflet-control-zoom-${cls}`);
        button?.setAttribute("title", name);
        button?.setAttribute("aria-label", name);
      }
    }
    mapRef.current = map;
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => map.invalidateSize()) : null;
    ro?.observe(host.current);
    return () => {
      ro?.disconnect();
      map.remove();
      mapRef.current = null;
      pinRef.current = null;
    };
  }, [editable]);

  const lang = screenLang();
  React.useEffect(() => {
    const map = mapRef.current;
    if (!map || !tileUrl) return undefined;
    const tiles = L.tileLayer(tileUrl, { maxZoom: MAX_ZOOM, attribution: ATTRIBUTION, crossOrigin: false }).addTo(map);
    return () => void tiles.remove();
  }, [tileUrl, editable, lang]);

  const lat = spot?.lat;
  const lng = spot?.lng;
  React.useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (lat === undefined || lng === undefined) {
      pinRef.current?.remove();
      pinRef.current = null;
      return;
    }
    if (pinRef.current) {
      pinRef.current.setLatLng([lat, lng]);
      // A pin just dropped by hand is in view already: the map must not jump under it.
      if (!map.getBounds().contains([lat, lng])) map.setView([lat, lng]);
      return;
    }
    const pin = L.marker([lat, lng], {
      icon: L.divIcon({ className: "geo-drop", html: '<span aria-hidden="true"></span>', iconSize: [28, 28], iconAnchor: [14, 28] }),
      draggable: editable,
      keyboard: editable,
      title: editable ? tr("Drag the pin to the exact spot") : undefined,
      alt: label,
    }).addTo(map);
    pin.on("dragend", () => {
      const at = pin.getLatLng().wrap();
      move.current?.({ lat: at.lat, lng: at.lng });
    });
    pinRef.current = pin;
    map.setView([lat, lng], Math.max(map.getZoom(), SPOT_ZOOM), { animate: false });
  }, [lat, lng, editable, label]);

  return (
    <div className={className}>
      <div ref={host} className="geo-map geo-map--pin" role="region" aria-label={label} />
    </div>
  );
}
