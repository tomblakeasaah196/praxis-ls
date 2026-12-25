/**
 * The attendance map: clock-ins as pins on a real street map, worksites as
 * their geofence circles (owner decision, 4 Dec 2026).
 *
 * ── ONE MAP, TWO HOMES ─────────────────────────────────────────────────────
 *
 * The HR Map tab and an employee's own My HR history both draw the shared
 * `<GeoMap>`, through the one `toPins` below, so a manager and the employee
 * looking at the same punch read the same colour, time and distance.
 *
 * ── AND IT IS RBAC-GATED, WHICH IS WHY THE CLIENT DOES NOT CHOOSE ──────────
 *
 * The HR pins are whatever `/attendance/map` returned. The server decided the
 * scope from the caller's grants; this component never picks between a "team"
 * and a "self" request. My HR reads `/attendance/punches/mine`, which resolves
 * the employee from the token, so an HR manager on their own My HR page sees
 * themselves, not their team.
 *
 * The operations lanes the old outline map drew underneath are gone: on a
 * street map zoomed to a Douala yard, a lane to Bangui is a line off the edge
 * of the screen, and fetching the Control Tower for it cost a second request.
 */
import * as React from "react";
import { screenLang, tn, trIn, tr, tv } from "@/lib/i18n";
import { Pill } from "@/components/ui/pill";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { useResource, errMsg } from "@/lib/use-resource";
import { dateDmy, distanceFmt, isoDayIn, timeFmt, zoneCity } from "@/lib/format";
import { cn } from "@/lib/cn";
import * as api from "@/lib/hr-api";
import { GeoMap, type GeoFence, type GeoPin, type GeoTone } from "@/components/geo-map/geo-map";

/** Pin colour by what the punch's location actually was. The same words the
 *  pills use, so the map and the table cannot disagree. */
const TONE: Record<string, GeoTone> = {
  on_site: "ok",
  off_site: "bad",
  unfenced: "warn",
  // A reading that arrived after the tap (14403): where the phone found itself
  // LATER, not a verdict, so it is drawn in the warning colour.
  delayed_gps: "warn",
  no_gps: "mute",
};

const STATUS_WORD: Record<string, string> = {
  on_site: "On-site",
  off_site: "Off-site",
  unfenced: "No Worksite Set",
  delayed_gps: "Late Location",
  no_gps: "No Location",
};

/** Punches and fences as the map's plain data: who, when, where, how far. */
function toPins(
  punches: api.MapPunch[],
  worksites: api.MapWorkSite[],
  timeZone: string | null | undefined,
  lang: ReturnType<typeof screenLang>,
): GeoPin[] {
  const siteName = new Map(worksites.map((w) => [w.work_site_id, w.name]));
  return punches.map((p) => {
    const lines: string[] = [];
    if (p.clock_in_at) {
      const day = isoDayIn(new Date(p.clock_in_at), timeZone);
      const inAt = timeFmt(p.clock_in_at, timeZone);
      const outAt = p.clock_out_at ? timeFmt(p.clock_out_at, timeZone, day) : trIn(lang, "still open");
      lines.push(`${dateDmy(day)} · ${trIn(lang, "In")} ${inAt} · ${trIn(lang, "Out")} ${outAt}`);
    }
    const status = p.location_status ? trIn(lang, STATUS_WORD[p.location_status] || p.location_status) : "";
    if (p.distance_m != null) {
      const site = (p.work_site_id && siteName.get(p.work_site_id)) || trIn(lang, "the worksite");
      lines.push(`${status ? `${status} · ` : ""}${distanceFmt(p.distance_m)} ${trIn(lang, "from")} ${site}`);
    } else if (status) {
      lines.push(status);
    }
    if (p.geo_label) lines.push(p.geo_label);
    return {
      id: p.attendance_id,
      lat: p.latitude,
      lng: p.longitude,
      tone: (p.location_status && TONE[p.location_status]) || "mute",
      title: p.employee_name || trIn(lang, "Clock-in"),
      lines,
    };
  });
}

function toFences(worksites: api.MapWorkSite[]): GeoFence[] {
  return worksites.map((w) => ({ id: w.work_site_id, lat: w.latitude, lng: w.longitude, radius_m: w.radius_m, label: w.name }));
}

/** The line under every map: how many pins, the zone the times are in, and the
 *  punches that had no location (counted, never placed). */
function MapFooter({
  pins,
  fences,
  noGps,
  timeZone,
  tiles,
}: {
  pins: number;
  fences: number;
  noGps: number;
  timeZone?: string | null;
  tiles: boolean;
}) {
  const city = zoneCity(timeZone);
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
      <span className="micro normal-case text-muted-foreground">
        {tn(pins, "1 pin", "{{n}} pins")}
        {fences ? ` · ${tn(fences, "1 worksite", "{{n}} worksites")}` : ""}
        {city ? ` · ${tv("Times in {{city}} time", { city })}` : ""}
      </span>
      {noGps > 0 && (
        /* Counted, never placed. Inventing a coordinate for a punch that had
           none is the spoofing the guide forbids; dropping them in silence
           makes the map read as "everybody was on site". */
        <Pill tone="mute">
          {noGps} {tr("punch(es) with no location")}
        </Pill>
      )}
      {!tiles && (
        <span className="micro normal-case text-muted-foreground">
          {tr("The street map is not switched on. Ask Praxis to switch it on.")}
        </span>
      )}
    </div>
  );
}

/* ── My HR: the caller's own pins ─────────────────────────────────────────── */

/**
 * Reads `/attendance/punches/mine`, which resolves the employee from the TOKEN.
 * The tile URL and the zone come from the history report the page already
 * loaded, so this costs one request, not two.
 */
export function MyAttendanceMap({
  from,
  to,
  timeZone,
  tileUrl = null,
}: {
  from: string;
  to: string;
  timeZone?: string | null;
  tileUrl?: string | null;
}) {
  const lang = screenLang();
  const punches = useResource(() => api.myPunches({ from, to }), [from, to]);

  const { pins, noGps } = React.useMemo(() => {
    const rows = punches.data || [];
    const out: api.MapPunch[] = [];
    let missing = 0;
    for (const r of rows) {
      const lat = Number(r.latitude);
      const lng = Number(r.longitude);
      // `Number(null)` is 0, so presence is tested before the coercion: a
      // finite check alone would pin every no-GPS punch at 0°N 0°E.
      if (r.latitude == null || r.longitude == null || !Number.isFinite(lat) || !Number.isFinite(lng)) {
        missing += 1;
        continue;
      }
      out.push({
        attendance_id: r.attendance_id,
        employee_id: r.employee_id || "",
        employee_name: r.employee_name || null,
        clock_in_at: r.clock_in_at || null,
        clock_out_at: r.clock_out_at || null,
        latitude: lat,
        longitude: lng,
        distance_m: r.distance_m == null ? null : Number(r.distance_m),
        within_geofence: r.within_geofence ?? null,
        geo_label: r.geo_label || null,
        work_site_id: r.work_site_id || null,
        location_status: r.location_status,
      });
    }
    return { pins: toPins(out, [], timeZone, lang), noGps: missing };
  }, [punches.data, timeZone, lang]);

  if (punches.error) return <ErrorState message={errMsg(punches.error)} />;
  if (punches.loading && !punches.data) {
    return <div className="micro text-muted-foreground">{tr("Loading…")}</div>;
  }
  if (!pins.length) {
    return (
      <EmptyState
        title={tr("Nothing to map")}
        hint={
          noGps > 0
            ? tv("{{n}} of your clock-in(s) in this window had no location.", { n: noGps })
            : tr("None of your clock-ins in this window carried a location.")
        }
      />
    );
  }
  return (
    <div>
      <GeoMap pins={pins} tileUrl={tileUrl} label={tr("Map of your clock-in locations")} />
      <MapFooter pins={pins.length} fences={0} noGps={noGps} timeZone={timeZone} tiles={!!tileUrl} />
    </div>
  );
}

/* ── HR: the Map tab ──────────────────────────────────────────────────────── */

export function AttendanceMapTab({
  from,
  to,
  className,
}: {
  from: string;
  to: string;
  className?: string;
}) {
  const lang = screenLang();
  const map = useResource(() => api.attendanceMap({ from, to }), [from, to]);
  const data = map.data;
  const pins = React.useMemo(
    () => (data ? toPins(data.punches, data.worksites, data.timezone, lang) : []),
    [data, lang],
  );
  const fences = React.useMemo(() => (data ? toFences(data.worksites) : []), [data]);

  if (map.error) return <ErrorState message={errMsg(map.error)} />;
  if (map.loading && !data) {
    return <div className="micro text-muted-foreground">{tr("Loading…")}</div>;
  }
  if (!pins.length && !fences.length) {
    return (
      <EmptyState
        title={tr("Nothing to map")}
        hint={
          data?.no_gps_count
            ? tv("{{n}} clock-in(s) in this window had no location.", { n: data.no_gps_count })
            : tr("No clock-in in this window carried a location.")
        }
      />
    );
  }

  return (
    <div className={cn("space-y-3", className)}>
      {data?.truncated && (
        <p className="micro normal-case text-[rgb(var(--warn))]">
          {tr("Too many punches to plot them all. Narrow the window.")}
        </p>
      )}
      <GeoMap
        pins={pins}
        fences={fences}
        tileUrl={data?.tile_url ?? null}
        label={
          data?.scope === "self" ? tr("Map of your clock-in locations") : tr("Map of clock-in locations")
        }
      />
      <MapFooter
        pins={pins.length}
        fences={fences.length}
        noGps={data?.no_gps_count || 0}
        timeZone={data?.timezone}
        tiles={!!data?.tile_url}
      />
    </div>
  );
}
