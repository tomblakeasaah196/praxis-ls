/**
 * A module switched off for the company disappears everywhere (decision D3,
 * audit MC-01, 15/12/2026).
 *
 * With Fleet off, /fleet opened with "New vehicle" above "This is switched off
 * for your company", the Control Tower kept its Fleet card and ⌘K offered
 * Vehicles. The server now lists the off modules in `off` and leaves them out
 * of `modules`; this pins the client half: the CEO's bypass does not bring
 * them back, no write button is offered, and the address shows a switched-off
 * page instead of a request for access.
 */
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { coerceNavAccess, withSwitchedOff, type NavAccess } from "@/lib/nav-access";
import { canDo, canOpenRoute, isSwitchedOffPath } from "@/lib/route-access";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import { ShellContext } from "./shell-context";
import { RouteAccessGate } from "./route-access-gate";
import { buildRibbon } from "./ribbon-model";

const FLEET = ["MOD-39", "MOD-40", "MOD-41", "MOD-42", "MOD-43", "MOD-44", "MOD-45"];

const access = (extra: Partial<NavAccess> = {}): NavAccess => ({
  modules: ["MOD-29", "MOD-51"],
  groups: ["fulfill", "transact"],
  byGroup: { fulfill: ["MOD-29"], transact: ["MOD-51"] },
  isCeo: false,
  version: "v",
  ...extra,
});

const ceoFleetOff = access({ isCeo: true, off: FLEET });

function Gate({ value, path }: { value: NavAccess; path: string }) {
  return (
    <MemoryRouter initialEntries={[path]}>
      <ShellContext.Provider
        value={{
          access: value,
          ready: true,
          resolved: true,
          prefs: EMPTY_SHELL_PREFS,
          setPrefs: () => {},
          grantNotice: null,
          dismissGrantNotice: () => {},
        }}
      >
        <RouteAccessGate pathname={path}>
          <button type="button">New Vehicle</button>
        </RouteAccessGate>
      </ShellContext.Provider>
    </MemoryRouter>
  );
}

describe("the company's off modules", () => {
  it("survive coercion from the API answer, upper-cased", () => {
    const out = coerceNavAccess({ modules: [], groups: [], byGroup: {}, isCeo: true, version: "x", off: ["mod-39"] });
    expect(out.off).toEqual(["MOD-39"]);
    expect(coerceNavAccess({ modules: [] }).off).toBeUndefined();
  });

  it("close their screens and their hub to the CEO too", () => {
    expect(canOpenRoute(ceoFleetOff, "/fleet/vehicles")).toBe(false);
    expect(canOpenRoute(ceoFleetOff, "/fleet")).toBe(false);
    expect(canOpenRoute(ceoFleetOff, "/billing/invoices")).toBe(true);
  });

  it("offer no write button, whoever holds the grant", () => {
    expect(canDo(ceoFleetOff, "MOD-39", "create")).toBe(false);
    expect(canDo(access({ off: ["MOD-39"], actions: { "MOD-39": ["create"] } }), "MOD-39", "create")).toBe(false);
    expect(canDo(ceoFleetOff, "MOD-51", "create")).toBe(true);
  });

  it("tell an off address from one the role lacks", () => {
    expect(isSwitchedOffPath(ceoFleetOff, "/fleet/vehicles/42")).toBe(true);
    expect(isSwitchedOffPath(access(), "/fleet/vehicles")).toBe(false);
  });

  it("show the switched-off page, with no screen and no request for access", () => {
    render(<Gate value={ceoFleetOff} path="/fleet/vehicles" />);
    expect(screen.getByRole("heading", { name: "Fleet is switched off for your company" })).toBeInTheDocument();
    expect(screen.queryByText("New Vehicle")).toBeNull();
    expect(screen.queryByText("Request Access")).toBeNull();
  });

  it("leave the refusal page for a module the role simply lacks", () => {
    render(<Gate value={access()} path="/fleet/vehicles" />);
    expect(screen.getByText(/is not part of your access/)).toBeInTheDocument();
  });

  it("are not on the ribbon, so the Control Tower has no card for them", () => {
    // The shell applies `off` over whatever it was given, so even an answer
    // that still lists Fleet (an older cache) draws no Fleet tab or card.
    const withFleet = access({ isCeo: true, modules: ["MOD-29", ...FLEET], byGroup: { fulfill: ["MOD-29", ...FLEET] } });
    const areasOf = (a: NavAccess) => buildRibbon(a).flatMap((f) => f.areas.map((x) => x.area.key));
    expect(areasOf(withFleet)).toContain("fleet");
    expect(areasOf(withSwitchedOff(withFleet, FLEET))).not.toContain("fleet");
  });
});
