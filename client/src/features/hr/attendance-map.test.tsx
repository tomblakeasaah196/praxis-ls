/**
 * The attendance map tab and My HR's own pins, on the shared street map
 * (owner decision, 4 Dec 2026).
 *
 * WHAT THESE PIN
 *
 *   - A pin is only ever drawn for a punch that HAD a coordinate. `Number(null)`
 *     is 0, so the failure mode is not a missing pin: it is a confident one in
 *     the Gulf of Guinea.
 *   - A pin's popup says who, the exact clock times in the workplace's zone,
 *     and the distance in km, never "734426 m".
 *   - The street tiles come from the URL the server handed out; with none, the
 *     map still draws and says the street map is off.
 *   - My HR reads `/attendance/punches/mine`, never the map endpoint, so an HR
 *     manager on their own My HR page sees themselves, not their team.
 *
 * Leaflet itself does not run in jsdom (no layout), so GeoMap is replaced by a
 * stand-in that lists the data it was handed. The data is the contract.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen } from "@testing-library/react";

/** Hoisted: `vi.mock` factories run before the module body, so a plain `const`
 *  declared below would not exist yet when the factory closes over it. */
const h = vi.hoisted(() => ({ tenantSpy: vi.fn() }));

vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  const base = await apiClientMock();
  return {
    ...base,
    // Delegates to the harness's fixture resolver, but records the PATH — the
    // "did this screen even ask for the lanes" assertion is the point.
    tenant: (p: string, ...rest: unknown[]) => {
      h.tenantSpy(p);
      return (base.tenant as (...a: unknown[]) => unknown)(p, ...rest);
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => {
  const { authContextMock } = await import("@/test/screen-harness");
  return authContextMock();
});

const attendanceMap = vi.fn();
const myPunches = vi.fn();
vi.mock("@/lib/hr-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/hr-api")>("@/lib/hr-api");
  return {
    ...actual,
    attendanceMap: (...a: unknown[]) => attendanceMap(...a),
    myPunches: (...a: unknown[]) => myPunches(...a),
  };
});

const geoMap = vi.fn();
vi.mock("@/components/geo-map/geo-map", () => ({
  GeoMap: (props: { pins: { id: string; title: string; tone: string; lines: string[] }[]; fences?: { id: string; label: string }[]; tileUrl?: string | null; label: string }) => {
    geoMap(props);
    return (
      <div role="region" aria-label={props.label} data-tiles={props.tileUrl || ""}>
        {props.pins.map((p) => (
          <div key={p.id} data-testid="pin" data-tone={p.tone}>
            {[p.title, ...p.lines].join(" | ")}
          </div>
        ))}
        {(props.fences || []).map((f) => (
          <div key={f.id} data-testid="fence">{f.label}</div>
        ))}
      </div>
    );
  },
}));

import { renderScreen } from "@/test/screen-harness";
import { AttendanceMapTab, MyAttendanceMap } from "./attendance-map";
import type { AttendanceMap, MapPunch, AttendanceRow } from "@/lib/hr-api";

const FROM = "2026-08-03";
const TO = "2026-08-07";

const pin = (over: Partial<MapPunch> = {}): MapPunch => ({
  attendance_id: "p1",
  employee_id: "e1",
  employee_name: "Ada Mbarga",
  clock_in_at: "2026-08-03T06:20:00Z",
  clock_out_at: null,
  latitude: 4.05,
  longitude: 9.7,
  distance_m: 12,
  within_geofence: true,
  geo_label: "Bonabéri yard",
  location_status: "on_site",
  ...over,
});

const mapPayload = (over: Partial<AttendanceMap> = {}): AttendanceMap => ({
  from: FROM,
  to: TO,
  scope: "team",
  punches: [pin()],
  worksites: [
    { work_site_id: "s1", name: "Bonabéri yard", latitude: 4.0501, longitude: 9.7001, radius_m: 150 },
  ],
  no_gps_count: 0,
  truncated: false,
  timezone: "Africa/Douala",
  tiles: null,
  ops: { allowed: false },
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  attendanceMap.mockResolvedValue(mapPayload());
  myPunches.mockResolvedValue([]);
});

/* ── The HR map tab ───────────────────────────────────────────────────────── */

describe("AttendanceMapTab", () => {
  it("asks for the window it was given, and draws the pins and the fence", async () => {
    renderScreen(<AttendanceMapTab from={FROM} to={TO} />);
    expect(await screen.findAllByTestId("pin")).toHaveLength(1);
    expect(attendanceMap).toHaveBeenCalledWith({ from: FROM, to: TO });
    expect(screen.getByTestId("fence")).toHaveTextContent("Bonabéri yard");
    expect(screen.getByRole("region", { name: "Map of clock-in locations" })).toBeInTheDocument();
  });

  it("says who, the exact times in Douala time, and how far, in km", async () => {
    attendanceMap.mockResolvedValue(
      mapPayload({
        punches: [
          pin({
            clock_in_at: "2026-12-04T07:47:00Z",
            clock_out_at: "2026-12-04T16:05:00Z",
            distance_m: 734426,
            within_geofence: false,
            location_status: "off_site",
            work_site_id: "s1",
          }),
        ],
      }),
    );
    renderScreen(<AttendanceMapTab from={FROM} to={TO} />);
    const p = await screen.findByTestId("pin");
    // 07:47 UTC is 08:47 in Douala.
    expect(p).toHaveTextContent("Ada Mbarga");
    expect(p).toHaveTextContent("04/12/2026");
    expect(p).toHaveTextContent("In 08:47");
    expect(p).toHaveTextContent("Out 17:05");
    expect(p).toHaveTextContent("734 km from Bonabéri yard");
    expect(p).not.toHaveTextContent("734426");
    expect(p).toHaveAttribute("data-tone", "bad");
    expect(screen.getByText(/Times in Douala time/)).toBeInTheDocument();
  });

  it("passes the server's tile URL through, and says when the street map is off", async () => {
    attendanceMap.mockResolvedValue(mapPayload({ tile_url: "/api/map-tiles/{z}/{x}/{y}{r}.png?t=abc", tiles: "geoapify" }));
    const first = renderScreen(<AttendanceMapTab from={FROM} to={TO} />);
    expect(await screen.findByRole("region")).toHaveAttribute("data-tiles", "/api/map-tiles/{z}/{x}/{y}{r}.png?t=abc");
    expect(screen.queryByText(/Street map off/)).not.toBeInTheDocument();
    first.unmount();

    attendanceMap.mockResolvedValue(mapPayload({ tile_url: null }));
    renderScreen(<AttendanceMapTab from={FROM} to={TO} />);
    expect(await screen.findByText(/The street map is not switched on/)).toBeInTheDocument();
  });

  it("counts the punches with no location instead of placing them", async () => {
    attendanceMap.mockResolvedValue(mapPayload({ no_gps_count: 3 }));
    renderScreen(<AttendanceMapTab from={FROM} to={TO} />);
    expect(await screen.findByText("3 punch(es) with no location")).toBeInTheDocument();
  });

  it("names a self-scoped map as the caller's own", async () => {
    attendanceMap.mockResolvedValue(mapPayload({ scope: "self", worksites: [] }));
    renderScreen(<AttendanceMapTab from={FROM} to={TO} />);
    expect(await screen.findByRole("region", { name: "Map of your clock-in locations" })).toBeInTheDocument();
  });

  it("explains an empty window rather than drawing an empty map", async () => {
    attendanceMap.mockResolvedValue(mapPayload({ punches: [], worksites: [] }));
    renderScreen(<AttendanceMapTab from={FROM} to={TO} />);
    expect(await screen.findByText("Nothing to map")).toBeInTheDocument();
    expect(geoMap).not.toHaveBeenCalled();
  });
});

/* ── My HR ────────────────────────────────────────────────────────────────── */

describe("MyAttendanceMap", () => {
  const row = (over: Partial<AttendanceRow> = {}): AttendanceRow => ({
    attendance_id: "r1",
    employee_id: "me",
    employee_name: "Me",
    clock_in_at: "2026-08-03T06:20:00Z",
    clock_out_at: null,
    latitude: 4.05,
    longitude: 9.7,
    location_status: "on_site",
    ...over,
  });

  it("reads the caller's own punches, never the team map", async () => {
    myPunches.mockResolvedValue([row()]);
    renderScreen(<MyAttendanceMap from={FROM} to={TO} timeZone="Africa/Douala" tileUrl="/t" />);
    expect(await screen.findAllByTestId("pin")).toHaveLength(1);
    expect(myPunches).toHaveBeenCalledWith({ from: FROM, to: TO });
    expect(attendanceMap).not.toHaveBeenCalled();
    expect(screen.getByRole("region")).toHaveAttribute("data-tiles", "/t");
  });

  it("never pins a punch that had no coordinates", async () => {
    myPunches.mockResolvedValue([row(), row({ attendance_id: "r2", latitude: null, longitude: null, location_status: "no_gps" })]);
    renderScreen(<MyAttendanceMap from={FROM} to={TO} />);
    expect(await screen.findAllByTestId("pin")).toHaveLength(1);
    expect(screen.getByText("1 punch(es) with no location")).toBeInTheDocument();
  });

  it("explains an empty map rather than showing a blank box", async () => {
    myPunches.mockResolvedValue([row({ latitude: null, longitude: null })]);
    renderScreen(<MyAttendanceMap from={FROM} to={TO} />);
    expect(await screen.findByText("Nothing to map")).toBeInTheDocument();
  });
});
