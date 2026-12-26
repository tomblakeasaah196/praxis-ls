/**
 * LAN-05: both screens say which logo prints, with a button to use the main one.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import type { Entity } from "@/lib/masterdata-api";

const state = { canEdit: true, canOpen: true, rows: [] as Partial<Entity>[], error: null as string | null };
const mockUpdate = vi.fn(async (id: string, body: object) => ({ entity_id: id, ...body }) as Entity);
const mockReload = vi.fn();
const mockPaths: (string | null)[] = [];

vi.mock("@/lib/masterdata-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/masterdata-api")>("@/lib/masterdata-api");
  return { ...actual, updateEntity: (id: string, body: object) => mockUpdate(id, body) };
});
vi.mock("@/lib/route-access", async () => {
  const actual = await vi.importActual<typeof import("@/lib/route-access")>("@/lib/route-access");
  return { ...actual, useCan: () => () => state.canEdit, useCanOpenRoute: () => () => state.canOpen };
});
vi.mock("@/lib/use-resource", async () => {
  const actual = await vi.importActual<typeof import("@/lib/use-resource")>("@/lib/use-resource");
  return {
    ...actual,
    useList: (path: string | null) => {
      mockPaths.push(path);
      return { rows: path ? state.rows : null, error: state.error, loading: false, reload: mockReload };
    },
  };
});

import { ToastProvider } from "@/components/ui/toast";
import { PrintedLogo, PrintedLogoList } from "./printed-logo";

const MAIN = "/media/main.png";
const OWN = "/media/own.png";
const wrap = (node: React.ReactNode) =>
  render(
    <MemoryRouter>
      <ToastProvider>{node}</ToastProvider>
    </MemoryRouter>,
  );
const one = (logo: string | null, main: string | null, canEdit = true, onChanged = vi.fn()) => {
  const view = wrap(
    <PrintedLogo
      entity={{ entity_id: "e1", legal_name: "Acme Transit", logo_light_ref: logo }}
      mainLogo={main}
      canEdit={canEdit}
      onChanged={onChanged}
    />,
  );
  return { ...view, onChanged };
};

beforeEach(() => {
  Object.assign(state, { canEdit: true, canOpen: true, rows: [], error: null });
  mockUpdate.mockClear();
  mockReload.mockClear();
  mockPaths.length = 0;
});

describe("the company's own record", () => {
  it("shows its own logo, says it is the one that prints, and goes back to the main one when asked", async () => {
    const { container, onChanged } = one(OWN, MAIN);
    expect(container.querySelector("img")?.getAttribute("src")).toBe(OWN);
    expect(screen.getByText("Papers print this company's own logo.")).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "Use the Main Logo" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Print the main logo for Acme Transit?")).toBeTruthy();
    expect(mockUpdate).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole("button", { name: "Use the Main Logo" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(mockUpdate).toHaveBeenCalledWith("e1", { logo_light_ref: null, logo_dark_ref: null });
  });

  it("changes nothing when the question is refused", async () => {
    one(OWN, MAIN);
    await userEvent.click(screen.getByRole("button", { name: "Use the Main Logo" }));
    await userEvent.click(await screen.findByRole("button", { name: "Keep Its Own" }));
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it("shows the main logo and where it is set, with nothing to press, when the record has none", () => {
    const { container } = one(null, MAIN);
    expect(container.querySelector("img")?.getAttribute("src")).toBe(MAIN);
    expect(container.textContent).toContain("Papers print the main logo, from Appearance.");
    expect(screen.queryByRole("button", { name: "Use the Main Logo" })).toBeNull();
  });

  it("says the name prints when there is no logo anywhere", () => {
    one(null, null);
    expect(screen.getByText("There is no logo yet, so papers print the company's name.")).toBeTruthy();
  });

  it("offers no button without a main logo to go to, nor to a reader who cannot edit the record", () => {
    one(OWN, null).unmount();
    one(OWN, MAIN, false);
    expect(screen.queryByRole("button", { name: "Use the Main Logo" })).toBeNull();
  });
});

describe("Appearance", () => {
  it("names each company that prints its own logo instead, and says the rest print this one", async () => {
    state.rows = [
      { entity_id: "e1", legal_name: "Acme Transit", logo_light_ref: OWN, is_active: true },
      { entity_id: "e2", legal_name: "Acme Port", logo_light_ref: null, is_active: true },
      { entity_id: "e3", legal_name: "Acme Closed", logo_light_ref: OWN, is_active: false },
    ];
    wrap(<PrintedLogoList mainLogo={MAIN} />);
    expect(screen.getByText("Acme Transit prints its own logo.")).toBeTruthy();
    expect(screen.queryByText(/Acme Port|Acme Closed/)).toBeNull();
    expect(screen.getByText("Every other company prints the main logo.")).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "Use the Main Logo" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Use the Main Logo" }));
    await waitFor(() => expect(mockReload).toHaveBeenCalled());
    expect(mockUpdate).toHaveBeenCalledWith("e1", { logo_light_ref: null, logo_dark_ref: null });
  });

  it("says every company prints it when none has its own", () => {
    state.rows = [{ entity_id: "e2", legal_name: "Acme Port", logo_light_ref: null, is_active: true }];
    wrap(<PrintedLogoList mainLogo={MAIN} />);
    expect(screen.getByText("Every company prints the main logo.")).toBeTruthy();
  });

  it("gives the rule, and asks for no company, to a reader who cannot open Corporate Entities", () => {
    state.canOpen = false;
    wrap(<PrintedLogoList mainLogo={MAIN} />);
    expect(mockPaths.every((p) => p === null)).toBe(true);
    expect(
      screen.getByText("A company with its own logo prints that one. Every other company prints the main logo."),
    ).toBeTruthy();
  });
});
