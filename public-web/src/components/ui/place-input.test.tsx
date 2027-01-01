/** On the portal a client's own places are offered before any search; the website has none to offer. */
import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@/lib/i18n";

const searchPlaces = vi.hoisted(() => vi.fn());
vi.mock("@/lib/places-api", async () => ({ ...(await vi.importActual<typeof import("@/lib/places-api")>("@/lib/places-api")), searchPlaces }));
import type { KnownPlace } from "@/lib/places-api";
import { PlaceInput } from "./place-input";

const OWN: KnownPlace[] = [{ name: "Parc à bois", formatted: "Ndobo, Douala" }, { name: "Entrepôt Bassa" }];
const onPick = vi.fn();
function Field({ known }: { known?: KnownPlace[] }) {
  const [v, set] = React.useState("");
  return <PlaceInput id="q" label="Delivery address" value={v} onChange={set} onPick={onPick} known={known} />;
}
const box = () => screen.getByRole("combobox", { name: "Delivery address" });

beforeEach(() => {
  onPick.mockClear();
  searchPlaces.mockReset().mockResolvedValue({ status: "OK", results: [{ provider_place_id: "g-1", name: "Bassa", formatted: "Bassa, Douala", country: "CM", latitude: 4, longitude: 9.7, kind: "ADDRESS" }] });
});

describe("a place of collection or delivery", () => {
  it("offers their own places before a letter is typed, and sends one by its name", async () => {
    const user = userEvent.setup();
    render(<Field known={OWN} />);
    await user.click(box());
    await user.click(screen.getByRole("option", { name: /Parc à bois/ }));
    expect(box()).toHaveValue("Parc à bois");
    expect(onPick).toHaveBeenLastCalledWith(null);
    expect(searchPlaces).not.toHaveBeenCalled();
  });

  it("puts what the map knows after them, and the keyboard walks both", async () => {
    const user = userEvent.setup();
    render(<Field known={OWN} />);
    await user.type(box(), "bassa");
    await screen.findByRole("option", { name: /^Bassa/ });
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Entrepôt Bassa", "BassaBassa, Douala"]);
    await user.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    expect(onPick).toHaveBeenLastCalledWith(expect.objectContaining({ provider_place_id: "g-1" }));
  });

  it("shows nothing on focus where nobody is known", async () => {
    const user = userEvent.setup();
    render(<Field />);
    await user.click(box());
    expect(screen.queryByRole("listbox")).toBeNull();
  });
});
