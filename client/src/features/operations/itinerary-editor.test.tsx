/**
 * The itinerary: the file's route, and the legs added to it.
 *
 * WHAT THESE PIN (08/12/2026). Adding a delivery leg to a file whose route was
 * only ever drawn from its POL/POD replaced the itinerary with that one leg, and
 * the main carriage vanished from the Control Tower. So:
 *
 *   · the route from the file is shown, locked, and has no edit or remove;
 *   · adding a leg is ONE request for ONE leg (never a whole-list save), with the
 *     end that joins the route pre-filled: after the route it starts where the
 *     route ends, before it it ends where the route starts;
 *   · an added leg opens to change its status and dates, and is removed only
 *     after a confirm that names it;
 *   · the server's field errors land on the field they are about.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { choose } from "@/test/choose";
import { axe } from "jest-axe";

import {
  apiClientMock,
  authContextMock,
  fixtures,
  renderScreen,
} from "@/test/screen-harness";

const calls = vi.hoisted(
  () => [] as { path: string; method: string; body: unknown }[],
);

vi.mock("@/lib/api-client", async () => {
  const mock = await apiClientMock();
  return {
    ...mock,
    tenant: (path: string, opts?: { method?: string; body?: unknown }) => {
      calls.push({ path, method: opts?.method || "GET", body: opts?.body });
      return mock.tenant(path);
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());
// Operations: everything on a file, and not the carriers register (MOD-84).
vi.mock("@/lib/route-access", async () => ({
  ...(await vi.importActual<typeof import("@/lib/route-access")>("@/lib/route-access")),
  useCan: (module: string) => () => module !== "MOD-84",
}));

import { forgetDoors } from "@/lib/door-places-api";
import { ItineraryEditor } from "./itinerary-editor";

const place = (id: string, name: string) => ({
  geo_place_id: id,
  name,
  country: "CM",
  kind: "CITY",
  unlocode: null,
  latitude: "4.0",
  longitude: "9.7",
  source: "CATALOGUE",
  verified_at: "2026-01-01T00:00:00.000Z",
});

const search = {
  places: [place("gp-bertoua", "Bertoua"), place("gp-ningbo", "Ningbo")],
  has_exact: false,
  provider: {
    requested: false,
    status: "NOT_REQUESTED",
    message: null,
    results: [],
  },
};

/** Where goods were delivered for this client before, and who was there. */
const BERTOUA = {
  key: "bertoua", name: "Bertoua",
  point: { geo_place_id: "gp-bertoua", formatted: null, region: null, country: "CM", kind: "CITY", source: "CATALOGUE", latitude: 4.5, longitude: 13.6 },
  contact: { contact_name: "Paul", contact_phone: null, gate_note: null },
};

const leg = (over: Record<string, unknown> = {}) => ({
  itinerary_leg_id: "leg-1",
  seq: 1,
  leg_type: "MAIN_CARRIAGE",
  mode: "SEA",
  status: "PLANNED",
  is_optional: false,
  source: "TEMPLATE",
  origin: "Nhava Sheva",
  destination: "Douala",
  origin_place_id: "gp-nhava",
  destination_place_id: "gp-douala",
  planned_departure: null,
  planned_arrival: null,
  actual_departure: null,
  actual_arrival: null,
  provider_id: null,
  provider_name: null,
  notes: null,
  ...over,
});

const added = (over: Record<string, unknown> = {}) =>
  leg({
    itinerary_leg_id: "leg-2",
    seq: 2,
    leg_type: "FINAL_DELIVERY",
    mode: "LAND",
    source: "MANUAL",
    origin: "Douala",
    destination: "Garoua-Boulaï",
    origin_place_id: "gp-douala",
    destination_place_id: "gp-garoua",
    ...over,
  });

function renderEditor(legs: unknown[] = [leg()], closed = false) {
  fixtures.current = {
    routes: {
      "/operations/d-1/itinerary": legs,
      "/geo-places": search,
      "/door-places": { client_id: "c-1", places: [BERTOUA], file_contacts: {}, tile_url: null },
      "/door-places/search": { places: [{ key: "ningbo", name: "Ningbo", point: null }], tile_url: null, map: { status: "NOT_REQUESTED", message: null, results: [] } },
      "/door-places/files/d-1": { file_contacts: {} },
      "/rate-providers": [],
    },
  };
  return renderScreen(<ItineraryEditor dossierId="d-1" closed={closed} />, {
    routes: fixtures.current.routes,
  });
}

const writes = () => calls.filter((c) => c.method !== "GET");

async function pick(user: ReturnType<typeof userEvent.setup>, field: string, term: string, name: RegExp) {
  await user.click(screen.getByRole("button", { name: field }));
  await user.type(screen.getByRole("combobox", { name: field }), term);
  await user.click(await screen.findByRole("option", { name }));
}

beforeEach(() => {
  calls.length = 0;
  forgetDoors();
});

describe("the route from the file", () => {
  it("is shown, and is locked", async () => {
    renderEditor([leg(), added()]);
    expect(await screen.findByText("Nhava Sheva → Douala")).toBeInTheDocument();
    expect(screen.getByText("From the File")).toBeInTheDocument();
    // Only the added leg can be opened.
    expect(screen.getAllByRole("button", { name: /^Edit/ })).toHaveLength(1);
    expect(
      screen.getByRole("button", { name: /Edit Final delivery: Douala → Garoua-Boulaï/ }),
    ).toBeInTheDocument();
  });

  it("on a closed file, is only read", async () => {
    renderEditor([leg(), added()], true);
    expect(await screen.findByText("Nhava Sheva → Douala")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^(Edit|Add Leg)/ })).toBeNull();
  });

  it("says what to do when there is no route to draw", async () => {
    // No places, or the same one twice: the words are true of both.
    renderEditor([]);
    expect(await screen.findByText(/^No route yet\. It is drawn once the file names two different places/)).toBeInTheDocument();
  });
});

describe("adding a leg", () => {
  it("after the route, starts where the route ends and sends one leg", async () => {
    const user = userEvent.setup();
    renderEditor([leg(), added()]);
    await screen.findByText("Nhava Sheva → Douala");
    await user.click(screen.getByRole("button", { name: "Add Leg" }));

    // Douala → Garoua-Boulaï is the last leg, so the next one starts there.
    expect(screen.getByRole("button", { name: "From" })).toHaveTextContent("Garoua-Boulaï");
    await pick(user, "To", "ber", /Bertoua/);

    fixtures.current.routes!["/operations/d-1/itinerary/legs"] = [
      leg(),
      added(),
      added({ itinerary_leg_id: "leg-3", origin: "Garoua-Boulaï", destination: "Bertoua" }),
    ];
    await user.click(screen.getByRole("button", { name: "Add Leg" }));

    expect(await screen.findByText("Garoua-Boulaï → Bertoua")).toBeInTheDocument();
    expect(await screen.findByText("Leg added")).toBeInTheDocument();
    // ONE leg, appended. Never the whole list: a whole-list save is what wiped
    // the main carriage.
    expect(writes()).toEqual([
      {
        path: "/operations/d-1/itinerary/legs",
        method: "POST",
        body: expect.objectContaining({
          position: "after",
          origin: "Garoua-Boulaï",
          origin_place_id: "gp-garoua",
          destination: "Bertoua",
          destination_place_id: "gp-bertoua",
          mode: "LAND",
        }),
      },
    ]);
  });

  it("before the route, ends where the route starts", async () => {
    const user = userEvent.setup();
    renderEditor([leg()]);
    await screen.findByText("Nhava Sheva → Douala");
    await user.click(screen.getByRole("button", { name: "Add Leg" }));
    await user.click(screen.getByRole("radio", { name: "Before the Route" }));

    expect(screen.getByRole("button", { name: "To" })).toHaveTextContent("Nhava Sheva");
    await pick(user, "From", "nin", /Ningbo/);
    fixtures.current.routes!["/operations/d-1/itinerary/legs"] = [leg()];
    await user.click(screen.getByRole("button", { name: "Add Leg" }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0].body).toMatchObject({
      position: "before",
      origin: "Ningbo",
      destination: "Nhava Sheva",
    });
  });

  it("says who the driver asks for where the goods go, and saves it with the leg", async () => {
    const user = userEvent.setup();
    renderEditor([leg()]);
    await screen.findByText("Nhava Sheva → Douala");
    await user.click(screen.getByRole("button", { name: "Add Leg" }));
    await pick(user, "To", "ber", /Bertoua/);
    const who = await screen.findByRole("textbox", { name: "Contact" });
    expect(who).toHaveValue("Paul");
    await user.type(screen.getByRole("textbox", { name: "Gate or Landmark" }), "Blue gate");
    fixtures.current.routes!["/operations/d-1/itinerary/legs"] = [leg()];
    await user.click(screen.getByRole("button", { name: "Add Leg" }));
    await waitFor(() => expect(writes()).toHaveLength(2));
    expect(writes()[1]).toEqual({
      path: "/door-places/files/d-1", method: "PUT",
      body: { places: [{ name: "Bertoua", contact_name: "Paul", contact_phone: null, gate_note: "Blue gate" }] },
    });
  });

  it("asks for the missing end before sending anything", async () => {
    const user = userEvent.setup();
    renderEditor([leg()]);
    await screen.findByText("Nhava Sheva → Douala");
    await user.click(screen.getByRole("button", { name: "Add Leg" }));
    await user.click(screen.getByRole("button", { name: "Add Leg" }));
    expect(await screen.findByText("Pick where this leg ends.")).toBeInTheDocument();
    expect(writes()).toEqual([]);
  });

  it("puts the server's refusal on the field it is about", async () => {
    const user = userEvent.setup();
    renderEditor([leg()]);
    await screen.findByText("Nhava Sheva → Douala");
    await user.click(screen.getByRole("button", { name: "Add Leg" }));
    await pick(user, "To", "ber", /Bertoua/);
    fixtures.current.routes!["/operations/d-1/itinerary/legs"] = {
      __error: {
        status: 422,
        code: "ITINERARY_INVALID",
        message: "One field needs attention before this leg can be saved.",
        fields: { destination: ["A leg goes somewhere: pick a different place from where it starts."] },
      },
    };
    await user.click(screen.getByRole("button", { name: "Add Leg" }));
    expect((await screen.findAllByText(/pick a different place/)).length).toBeGreaterThan(0);
  });
});

describe("an added leg", () => {
  it("opens to change its status, and saves only that leg", async () => {
    const user = userEvent.setup();
    renderEditor([leg(), added()]);
    await user.click(await screen.findByRole("button", { name: /^Edit Final delivery/ }));
    choose(screen.getByLabelText("Status"), "IN_PROGRESS");
    fixtures.current.routes!["/operations/d-1/itinerary/legs"] = [
      leg(),
      added({ status: "IN_PROGRESS" }),
    ];
    await user.click(screen.getByRole("button", { name: "Save Leg" }));
    expect(await screen.findByText("Leg saved")).toBeInTheDocument();
    expect(writes()[0]).toMatchObject({
      path: "/operations/d-1/itinerary/legs/leg-2",
      method: "PATCH",
      body: expect.objectContaining({ status: "IN_PROGRESS" }),
    });
  });

  it("records dates day-first", async () => {
    const user = userEvent.setup();
    renderEditor([leg(), added()]);
    await user.click(await screen.findByRole("button", { name: /^Edit Final delivery/ }));
    const actual = screen.getByLabelText(/^Actual Departure/);
    await user.type(actual, "04072026");
    expect(actual).toHaveValue("04/07/2026");
  });

  it("takes a carrier of any mode, and never an authority", async () => {
    const user = userEvent.setup();
    renderEditor([leg(), added()]);
    await user.click(await screen.findByRole("button", { name: /Edit Final delivery/ }));
    await user.click(screen.getByRole("button", { name: "Carrier" }));
    await waitFor(() => expect(calls.some((c) => c.path.startsWith("/rate-providers"))).toBe(true));
    const asked = new URLSearchParams(calls.find((c) => c.path.startsWith("/rate-providers"))!.path.split("?")[1]);
    expect(asked.get("kind")).toBe("SHIPPING_LINE,AIRLINE,TRUCKING,RAIL,BARGE,COURIER,OTHER");
    // Fifty, and the next one to know whether to offer Load More: the hauliers come last in the register.
    expect(asked.get("limit")).toBe("51");
  });

  it("takes one that is not in the list yet, by its name and its kind", async () => {
    const user = userEvent.setup();
    renderEditor([leg(), added()]);
    fixtures.current.routes!["/rate-providers/from-file"] = { rate_provider_id: "rp-new", name: "Transports du Sahel" };
    await user.click(await screen.findByRole("button", { name: /Edit Final delivery/ }));
    await user.click(screen.getByRole("button", { name: "Carrier" }));
    await user.type(screen.getByRole("combobox", { name: "Carrier" }), "Transports du Sahel");
    await user.click(await screen.findByRole("button", { name: /Add carrier/ }, { timeout: 3000 }));
    const box = await screen.findByRole("dialog", { name: "New Carrier" });
    choose(within(box).getByLabelText(/^Kind/), "TRUCKING");
    await user.click(within(box).getByRole("button", { name: "Add Carrier" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Carrier" })).toHaveTextContent("Transports du Sahel"));
    await user.click(screen.getByRole("button", { name: "Save Leg" }));
    await waitFor(() => expect(writes().at(-1)?.body).toMatchObject({ provider_id: "rp-new" }));
    expect(writes()[0]).toMatchObject({ path: "/rate-providers/from-file", body: { name: "Transports du Sahel", kind: "TRUCKING" } });
  });

  it("lets a carrier chosen by mistake be taken off", async () => {
    const user = userEvent.setup();
    renderEditor([leg(), added({ provider_id: "rp-1", provider_name: "Sotramaf" })]);
    await user.click(await screen.findByRole("button", { name: /Edit Final delivery/ }));
    await user.click(screen.getByRole("button", { name: "Clear Carrier" }));
    await user.click(screen.getByRole("button", { name: "Save Leg" }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0].body).toMatchObject({ provider_id: null });
  });

  it("is removed only after a confirm that names it", async () => {
    const user = userEvent.setup();
    renderEditor([leg(), added()]);
    await user.click(await screen.findByRole("button", { name: /^Edit Final delivery/ }));
    await user.click(screen.getByRole("button", { name: "Remove Leg" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Douala → Garoua-Boulaï/)).toBeInTheDocument();
    expect(writes()).toEqual([]);

    fixtures.current.routes!["/operations/d-1/itinerary/legs"] = [leg()];
    await user.click(within(dialog).getByRole("button", { name: "Remove Leg" }));
    await waitFor(() =>
      expect(writes()[0]).toMatchObject({ path: "/operations/d-1/itinerary/legs/leg-2", method: "DELETE" }),
    );
    await waitFor(() =>
      expect(screen.queryByText("Douala → Garoua-Boulaï")).not.toBeInTheDocument(),
    );
  });
});

describe("accessibility", () => {
  it("has no violations, open or closed", async () => {
    const user = userEvent.setup();
    const { container } = renderEditor([
      leg(),
      leg({ itinerary_leg_id: "leg-c", leg_type: "CUSTOMS", mode: "OTHER", origin: "Douala", destination: null }),
      added(),
    ]);
    await screen.findByText("Nhava Sheva → Douala");
    expect(await axe(container)).toHaveNoViolations();
    await user.click(screen.getByRole("button", { name: /^Edit Final delivery/ }));
    await user.click(screen.getByRole("button", { name: "Add Leg" }));
    expect(await axe(container)).toHaveNoViolations();
  });
});
