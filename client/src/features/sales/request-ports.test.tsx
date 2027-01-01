/**
 * A port to confirm (PRT-05): what Sales read on a request whose port was typed,
 * how they confirm it, and the request form's own port fields.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

const sent = vi.hoisted(() => [] as { path: string; method?: string; body?: Record<string, unknown> }[]);
const asked = vi.hoisted(() => [] as string[]);
vi.mock("@/lib/api-client", async () => {
  const mock = await apiClientMock();
  return {
    ...mock,
    tenant: (path: string, opts?: { method?: string; body?: Record<string, unknown> }) => {
      if (opts?.method && opts.method !== "GET") sent.push({ path, method: opts.method, body: opts.body });
      else asked.push(path);
      return mock.tenant(path);
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { forgetStarterPlaces, type GeoPlace } from "@/lib/operations-api";
import type { RequestRow } from "@/lib/lead-api";
import { PortsToConfirm } from "./request-ports";
import { QuoteRequestForm } from "./quote-request-forms";

const PORT_ID = "0f0e1d2c-3b4a-4958-8776-655443322110";
const SEA_ID = "11111111-1111-4111-8111-111111111111";
const ROAD_ID = "22222222-2222-4222-8222-222222222222";
const DOUALA: GeoPlace = {
  geo_place_id: PORT_ID,
  name: "Douala",
  city: "Douala",
  country: "CM",
  kind: "SEAPORT",
  unlocode: "CMDLA",
  latitude: "4.05",
  longitude: "9.7",
  verified_at: "2026-12-23T00:00:00Z",
};
const DOUALA_AIRPORT: GeoPlace = { ...DOUALA, geo_place_id: "0f0e1d2c-3b4a-4958-8776-655443322111", name: "Douala Airport", kind: "AIRPORT", unlocode: null, iata: "DLA" };
const routes = {
  "/geo-places/starter": [DOUALA],
  "/geo-places/search": { places: [DOUALA], has_exact: true, provider: { requested: false, status: "NOT_REQUESTED", message: null, results: [] } },
};
const request = (over: Partial<RequestRow> = {}): RequestRow => ({
  quote_request_id: "qr-1",
  port_kind: "SEAPORT",
  ports_to_confirm: ["destination"],
  origin_location: "Shanghai",
  destination_location: "Port de Nulle Part",
  ...over,
});

beforeEach(() => {
  sent.length = 0;
  asked.length = 0;
  forgetStarterPlaces();
});

const pickDouala = async (user: ReturnType<typeof userEvent.setup>, label: string) => {
  await user.click(screen.getByRole("button", { name: label }));
  await user.type(screen.getByRole("combobox", { name: label }), "doua");
  await user.click(await screen.findByRole("option", { name: /Douala/ }));
};

describe("the request panel", () => {
  it("shows what was typed and links the port Sales pick", async () => {
    const user = userEvent.setup();
    const onChanged = vi.fn();
    const { container } = renderScreen(<PortsToConfirm request={request()} canEdit onChanged={onChanged} />, { routes });
    expect(screen.getByText("Port to Confirm")).toBeInTheDocument();
    expect(screen.getByText("The request says “Port de Nulle Part”.")).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
    await pickDouala(user, "Port of Discharge");
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(sent).toEqual([{ path: "/quote-requests/qr-1", method: "PATCH", body: { destination_place: { geo_place_id: PORT_ID } } }]);
  });

  it("names both ends of an air request", () => {
    renderScreen(
      <PortsToConfirm request={request({ port_kind: "AIRPORT", ports_to_confirm: ["origin", "destination"] })} canEdit onChanged={vi.fn()} />,
      { routes },
    );
    expect(screen.getByText("Airports to Confirm")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Departure Airport" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Arrival Airport" })).toBeInTheDocument();
  });

  it("tells a reader who may not edit, without a field they cannot use", () => {
    renderScreen(<PortsToConfirm request={request()} canEdit={false} onChanged={vi.fn()} />, { routes });
    expect(screen.getByText("Port to Confirm")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Port of Discharge" })).not.toBeInTheDocument();
  });

  it("is absent when nothing is to confirm", () => {
    renderScreen(<PortsToConfirm request={request({ ports_to_confirm: [] })} canEdit onChanged={vi.fn()} />, { routes });
    expect(screen.queryByText(/to Confirm/)).not.toBeInTheDocument();
  });
});

describe("the request form", () => {
  const service = (id: string, card: string) => ({
    service_type_id: id, name_en: `${card} service`, name_fr: `${card} service`, card, flow: "IMPORT", enquiry_shape: "ROUTE", incoterms: [], is_active: true,
  });
  const editing = {
    quote_request_id: "qr-1",
    service_type_id: SEA_ID,
    incoterm: "TBD",
    origin_location: "Port of Nowhere",
    origin_place_id: null,
    origin_place: null,
    destination_location: "Douala",
    destination_place_id: PORT_ID,
    destination_place: DOUALA,
  };
  const open = (over: Record<string, unknown> = {}) =>
    renderScreen(<QuoteRequestForm open editing={{ ...editing, ...over }} onClose={vi.fn()} onSaved={vi.fn()} />, {
      routes: { ...routes, "/quote-requests/services": [service(SEA_ID, "SEA"), service(ROAD_ID, "ROAD")] },
    });

  it("asks a sea request for its ports, and saves only the one that changed", async () => {
    const user = userEvent.setup();
    open();
    await screen.findByRole("button", { name: "Port of Loading" });
    await pickDouala(user, "Port of Loading");
    await user.click(screen.getByRole("button", { name: /^Save/ }));
    await waitFor(() => expect(sent.some((s) => s.method === "PATCH")).toBe(true));
    const body = sent.find((s) => s.method === "PATCH")!.body!;
    expect(body).toMatchObject({ origin_location: "Douala", origin_place: { geo_place_id: PORT_ID } });
    expect(body).not.toHaveProperty("destination_place");
  });

  it("searches ports and airports together while no service is chosen, in a new request too", async () => {
    const user = userEvent.setup();
    renderScreen(<QuoteRequestForm open editing={null} onClose={vi.fn()} onSaved={vi.fn()} />, {
      routes: {
        ...routes,
        "/geo-places/starter": [DOUALA, DOUALA_AIRPORT],
        "/geo-places/search": { ...routes["/geo-places/search"], places: [DOUALA, DOUALA_AIRPORT] },
        "/quote-requests/services": [service(SEA_ID, "SEA"), service(ROAD_ID, "ROAD")],
      },
    });
    await user.click(await screen.findByRole("button", { name: "Origin" }));
    await user.type(screen.getByRole("combobox", { name: "Origin" }), "doua");
    expect(await screen.findByRole("option", { name: /Douala Airport/ })).toBeInTheDocument();
    expect(screen.getAllByRole("option").length).toBeGreaterThan(1);
    const search = await waitFor(() => {
      const path = asked.find((p) => p.startsWith("/geo-places/search") && p.includes("doua"));
      expect(path).toBeTruthy();
      return decodeURIComponent(path!);
    });
    expect(search).toMatch(/SEAPORT/);
    expect(search).toMatch(/AIRPORT/);
  });

  it("keeps a town written in on a road request", async () => {
    open({ service_type_id: ROAD_ID, destination_place_id: null, destination_place: null });
    expect(await screen.findByRole("button", { name: "Origin" })).toHaveTextContent("Port of Nowhere");
    expect(screen.queryByRole("button", { name: "Port of Loading" })).not.toBeInTheDocument();
  });
});
