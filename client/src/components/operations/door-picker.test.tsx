/**
 * Where goods are collected and delivered. What each test holds is what the owner
 * asked for on 31/12/2026: the client's places first, the map next, no port ever,
 * and an answer for a place no map knows.
 */
import { beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import * as React from "react";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());
// Leaflet measures a real box. What matters here is what the map is told.
vi.mock("@/components/geo-map/pin-map", () => ({
  PinMap: ({ onMove, label }: { onMove?: (s: { lat: number; lng: number }) => void; label: string }) =>
    onMove ? (
      <button type="button" aria-label={label} onClick={() => onMove({ lat: 4.1, lng: 9.6 })}>
        map
      </button>
    ) : (
      <div role="region" aria-label={label} />
    ),
}));

import * as api from "@/lib/door-places-api";
import { DoorContactFields } from "./door-contact";
import { useDoorContacts } from "./use-door-places";
import { DoorPicker } from "./door-picker";

const C = "3f0d7f2e-0d55-4b53-9a3e-6f2b6f0a9c11";
const point = (over = {}) => ({
  geo_place_id: "gp-1", formatted: "Ndobo, Douala, Cameroon", region: "Littoral", country: "CM", kind: "ADDRESS", source: "MANUAL", latitude: 4.1, longitude: 9.63, ...over,
});
const NOBODY = { contact_name: null, contact_phone: null, gate_note: null };
const YARD: api.KnownDoor = { key: "parc a bois", name: "Parc à bois", point: point(), contact: { contact_name: "Paul", contact_phone: "+237 6", gate_note: "Blue gate" } };
const KEPT: api.KnownDoor = { key: "chez maman rose", name: "Chez Maman Rose", point: null, contact: NOBODY };
const KNOWN: api.KnownDoors = { client_id: C, places: [YARD, KEPT], file_contacts: {}, tile_url: "/tiles/{z}/{x}/{y}" };
const BONABERI: api.DoorCandidate = { provider_place_id: "g-1", name: "Bonabéri, Douala", formatted: "Bonabéri, Douala, Cameroon", country: "CM", latitude: 4.08, longitude: 9.66 };
const answer = (results: api.DoorCandidate[], more: Partial<api.DoorSearch["map"]> = {}): api.DoorSearch => ({
  places: [], tile_url: "/tiles/{z}/{x}/{y}", map: { status: "OK", message: null, results, ...more },
});

let search: MockInstance<typeof api.searchDoors>;
const picked = vi.fn();

function Field(props: Partial<React.ComponentProps<typeof DoorPicker>>) {
  const [value, setValue] = React.useState<string | null>(props.value ?? null);
  return (
    <>
      <DoorPicker
        label="Place of Delivery"
        clientId={C}
        {...props}
        value={value}
        onSelect={(d) => {
          picked(d);
          setValue(d.name);
        }}
        onClear={() => setValue(null)}
      />
      <button type="button">elsewhere</button>
    </>
  );
}
const open = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole("button", { name: "Place of Delivery" }));
  return screen.getByRole("combobox", { name: "Place of Delivery" });
};

beforeEach(() => {
  api.forgetDoors();
  picked.mockClear();
  vi.restoreAllMocks();
  vi.spyOn(api, "knownDoors").mockResolvedValue(KNOWN);
  search = vi.spyOn(api, "searchDoors").mockImplementation(async (_q, { map }) => answer(map ? [BONABERI] : []));
});

describe("the list under the field", () => {
  it("opens on the client's places, before anything is typed", async () => {
    const user = userEvent.setup();
    renderScreen(<Field />);
    await open(user);
    expect(await screen.findByRole("option", { name: /Parc à bois/ })).toBeTruthy();
    expect(screen.getByText("This client's places")).toBeTruthy();
    expect(search).not.toHaveBeenCalled();
    await user.click(screen.getByRole("option", { name: /Parc à bois/ }));
    expect(picked).toHaveBeenCalledWith(YARD);
    expect(await screen.findByRole("region", { name: "Map of Parc à bois" })).toBeTruthy();
  });

  it("finds Bonabéri on the map, asked once the typing rests", async () => {
    const user = userEvent.setup();
    const confirm = vi.spyOn(api, "confirmDoor").mockResolvedValue({ key: "bonaberi douala", name: "Bonabéri, Douala", point: point({ geo_place_id: "gp-2" }) });
    renderScreen(<Field />);
    await user.type(await open(user), "bonaberi");
    const row = await screen.findByRole("option", { name: /Bonabéri, Douala/ });
    expect(screen.getByText("On the map")).toBeTruthy();
    expect(search.mock.calls.filter(([, o]) => o.map)).toHaveLength(1);
    await user.click(row);
    await waitFor(() => expect(confirm).toHaveBeenCalledWith({ query: "bonaberi", provider_place_id: "g-1" }));
    expect(screen.getByRole("button", { name: "Place of Delivery" }).textContent).toContain("Bonabéri, Douala");
  });

  it("keeps the words typed, and marks nothing", async () => {
    const user = userEvent.setup();
    search.mockResolvedValue(answer([]));
    renderScreen(<Field />);
    await user.type(await open(user), "Derrière le marché");
    await user.click(await screen.findByRole("button", { name: /Keep the text/ }));
    expect(picked).toHaveBeenCalledWith({ key: "derriere le marche", name: "Derrière le marché", point: null });
    expect(screen.queryByText(/not on the map|no place record|confirm/i)).toBeNull();
  });

  it("keeps the words of somebody who types and moves on", async () => {
    const user = userEvent.setup();
    renderScreen(<Field />);
    await user.type(await open(user), "Rue Joss");
    await user.click(screen.getByRole("button", { name: "elsewhere" }));
    expect(picked).toHaveBeenCalledWith(expect.objectContaining({ name: "Rue Joss" }));
  });

  it("still answers when the map does not", async () => {
    const user = userEvent.setup();
    search.mockResolvedValue(answer([], { status: "TIMEOUT", message: "The worldwide search took too long. Try again." }));
    renderScreen(<Field />);
    await user.type(await open(user), "parc");
    expect(await screen.findByText(/took too long/)).toBeTruthy();
    expect(screen.getByRole("option", { name: /Parc à bois/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Keep the text/ })).toBeTruthy();
  });

  it("is walked with the keyboard, and Escape leaves what was there", async () => {
    const user = userEvent.setup();
    renderScreen(<Field value="Chez Maman Rose" />);
    const box = await open(user);
    await screen.findByRole("option", { name: /Parc à bois/ });
    await user.keyboard("{ArrowDown}");
    expect(box.getAttribute("aria-activedescendant")).toMatch(/opt-0$/);
    await user.keyboard("{Escape}");
    expect(picked).not.toHaveBeenCalled();
    await open(user);
    await user.keyboard("{ArrowDown}{Enter}");
    expect(picked).toHaveBeenCalledWith(YARD);
  });

  it("has no accessibility fault, open or closed", async () => {
    const user = userEvent.setup();
    const { container } = renderScreen(<Field value="Parc à bois" />);
    expect(await axe(container)).toHaveNoViolations();
    await open(user);
    await screen.findByRole("option", { name: /Parc à bois/ });
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe("a place the map does not know", () => {
  it("is pinned by hand, and kept for the client", async () => {
    const user = userEvent.setup();
    const pin = vi.spyOn(api, "pinDoor").mockResolvedValue({ key: "scierie", name: "Scierie", point: point() });
    renderScreen(<Field />);
    await user.type(await open(user), "Scierie");
    await user.click(screen.getByRole("button", { name: "Place on the map" }));
    const window_ = await screen.findByRole("dialog", { name: "Place on the Map" });
    await user.click(within(window_).getByRole("button", { name: "Save This Place" }));
    expect(within(window_).getByText("Click the map where the place is.")).toBeTruthy();
    await user.click(within(window_).getByRole("button", { name: "Map to place the pin on" }));
    await user.click(within(window_).getByRole("button", { name: "Save This Place" }));
    await waitFor(() => expect(pin).toHaveBeenCalledWith({ name: "Scierie", latitude: 4.1, longitude: 9.6, client_id: C, moves: null }));
    expect(picked).toHaveBeenCalledWith(expect.objectContaining({ name: "Scierie" }));
  });
});

describe("who the driver asks for", () => {
  function Form({ save }: { save?: (c: ReturnType<typeof useDoorContacts>) => void }) {
    const contacts = useDoorContacts({ clientId: C, dossierId: "d-1" });
    return (
      <>
        <DoorContactFields name="Parc à bois" contacts={contacts} />
        <button type="button" onClick={() => save?.(contacts)}>
          save
        </button>
      </>
    );
  }

  it("is filled in from last time, and a change stays on this file unless asked", async () => {
    const user = userEvent.setup();
    const sent = vi.spyOn(api, "saveFileContacts").mockResolvedValue({ file_contacts: {} });
    renderScreen(<Form save={(c) => void c.save("d-1", ["Parc à bois"])} />);
    const who = screen.getByRole("textbox", { name: "Contact" }) as HTMLInputElement;
    await waitFor(() => expect(who.value).toBe("Paul"));
    await user.click(screen.getByRole("button", { name: "save" }));
    expect(sent).not.toHaveBeenCalled();

    await user.clear(who);
    await user.type(who, "Marie");
    await user.click(screen.getByRole("button", { name: "save" }));
    expect(sent).toHaveBeenLastCalledWith("d-1", [{ name: "Parc à bois", contact_name: "Marie", contact_phone: "+237 6", gate_note: "Blue gate" }]);

    await user.click(screen.getByRole("checkbox", { name: /next files/ }));
    await user.click(screen.getByRole("button", { name: "save" }));
    expect(sent).toHaveBeenLastCalledWith("d-1", [expect.objectContaining({ contact_name: "Marie", save_for_client: true })]);
  });
});
