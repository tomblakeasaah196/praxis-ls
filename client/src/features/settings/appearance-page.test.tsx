/**
 * Appearance, after the Settings & Admin audit (15/12/2026): checked colours
 * (AP-02), Save and uploads only for Settings edit (AP-03), names a person reads
 * (AP-04), Discard Changes (AP-06), a failed read that blocks Save (AP-07), the
 * slug never saved back as the name (AP-11), and "Same in Test and Live" (X-02).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import type { Branding } from "@/lib/branding";

const state: { branding: Branding; failed: boolean; canEdit: boolean } = {
  branding: { name: "Acme", nameIsSet: true, primary: "#112233", primaryForeground: null, logoUrl: null },
  failed: false,
  canEdit: true,
};
const mockSave = vi.fn(async (patch: Partial<Branding>) => ({ ...state.branding, ...patch }) as Branding);
const mockSetBranding = vi.fn();

vi.mock("@/lib/branding", async () => {
  const actual = await vi.importActual<typeof import("@/lib/branding")>("@/lib/branding");
  return { ...actual, saveBranding: (p: Partial<Branding>) => mockSave(p) };
});
vi.mock("@/app/branding/branding-context", () => ({
  useBranding: () => ({
    branding: state.branding,
    setBranding: mockSetBranding,
    ready: true,
    brandingFailed: state.failed,
    reload: vi.fn(async () => {}),
  }),
}));
vi.mock("@/lib/route-access", async () => {
  const actual = await vi.importActual<typeof import("@/lib/route-access")>("@/lib/route-access");
  return { ...actual, useCan: () => () => state.canEdit };
});
// "Which Logo Prints" asks for the companies; their answer is its own test (printed-logo.test.tsx).
vi.mock("@/lib/use-resource", async () => {
  const actual = await vi.importActual<typeof import("@/lib/use-resource")>("@/lib/use-resource");
  return { ...actual, useList: () => ({ rows: [], error: null, loading: false, reload: vi.fn() }) };
});
// The hub chrome reads the shell's areas; not what these tests are about.
vi.mock("@/components/tabbed-hub", () => ({
  HubCrumb: () => null,
  HubTabs: () => null,
}));

import { AppearancePage, formFrom } from "./appearance-page";

const renderPage = () =>
  render(
    <MemoryRouter>
      <AppearancePage />
    </MemoryRouter>,
  );

beforeEach(() => {
  state.branding = { name: "Acme", nameIsSet: true, primary: "#112233", primaryForeground: null, logoUrl: null };
  state.failed = false;
  state.canEdit = true;
  mockSave.mockClear();
});

describe("AppearancePage", () => {
  it("says the look is the same in Test and Live", () => {
    renderPage();
    expect(screen.getByText("Same in Test and Live.")).toBeInTheDocument();
  });

  it("labels colours with names a person reads, not token names", () => {
    renderPage();
    for (const name of ["Primary", "Text on Primary", "Accent Glow", "Warning", "Danger"]) {
      expect(screen.getByLabelText(name, { selector: "input:not([type=color])" })).toBeInTheDocument();
    }
    expect(screen.queryByText("primary-fg")).not.toBeInTheDocument();
  });

  it("says the size a favicon needs, and that the one there is too small", async () => {
    // jsdom loads no picture: this one is loaded at once, 500 pixels a side.
    class FiveHundred {
      naturalWidth = 500;
      naturalHeight = 500;
      onload: (() => void) | null = null;
      set src(_address: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal("Image", FiveHundred);
    try {
      state.branding = { ...state.branding, faviconUrl: "/files/icon.png" };
      const { unmount } = renderPage();
      expect(await screen.findByText("Too small: this picture is 500 by 500 pixels. Load a larger one.")).toBeInTheDocument();
      expect(screen.getByText("At least 512 by 512 pixels.")).toBeInTheDocument();
      unmount();
      // A drawing has no pixels to run out of.
      state.branding = { ...state.branding, faviconUrl: "/files/icon.svg" };
      renderPage();
      await new Promise((r) => setTimeout(r));
      expect(screen.queryByText(/Too small/)).not.toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("shows an inline error for a bad colour and will not save it", async () => {
    const user = userEvent.setup();
    renderPage();
    const primary = screen.getByLabelText("Primary", { selector: "input:not([type=color])" });
    await user.clear(primary);
    await user.type(primary, "#F5821");
    expect(screen.getByText("Use a hex colour with its #, like #F5821F.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save Changes" })).toBeDisabled();
    await user.type(primary, "F");
    expect(screen.getByRole("button", { name: "Save Changes" })).toBeEnabled();
  });

  it("refuses a radius that is not a length", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByLabelText("Corner Radius"), "12");
    expect(screen.getByText("Use a length like 12px or 0.75rem.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save Changes" })).toBeDisabled();
  });

  it("offers no Save, Discard or upload to a role without Settings edit, and locks the fields", () => {
    state.canEdit = false;
    renderPage();
    expect(screen.queryByRole("button", { name: "Save Changes" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Display Name")).toBeDisabled();
    expect(screen.getByLabelText("Primary", { selector: "input:not([type=color])" })).toBeDisabled();
    for (const b of screen.queryAllByRole("button", { name: /upload|Replace/i })) expect(b).toBeDisabled();
  });

  it("blocks Save and says so when the saved look did not load", async () => {
    const user = userEvent.setup();
    state.failed = true;
    renderPage();
    expect(screen.getByText("The saved look did not load.")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Display Name"), " Freight");
    expect(screen.getByRole("button", { name: "Save Changes" })).toBeDisabled();
  });

  it("goes back to the saved values with Discard Changes", async () => {
    const user = userEvent.setup();
    renderPage();
    const name = screen.getByLabelText("Display Name");
    await user.type(name, " Freight");
    await user.click(screen.getByRole("button", { name: "Discard Changes" }));
    expect(name).toHaveValue("Acme");
    expect(screen.queryByRole("button", { name: "Discard Changes" })).not.toBeInTheDocument();
  });

  it("never fills the name with the slug, so it cannot be saved back", async () => {
    state.branding = { ...state.branding, name: "acme", nameIsSet: false };
    expect(formFrom(state.branding).name).toBe("");
    renderPage();
    expect(screen.getByLabelText("Display Name")).toHaveValue("");
    expect(screen.getByLabelText("Display Name")).toHaveAttribute("placeholder", "Your Company");
  });

  it("saves the changed look and says when other people see it", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByLabelText("Display Name"), " Freight");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(mockSave).toHaveBeenCalled());
    expect(mockSave.mock.calls[0][0]).toMatchObject({ name: "Acme Freight", primary: "#112233", secondary: null });
    expect(await screen.findByText("Saved. Other people see it the next time they open the app.")).toBeInTheDocument();
  });

  it("shows the three styles of email subject with an example, and saves the one picked (LAN-04)", async () => {
    const user = userEvent.setup();
    renderPage();
    for (const example of [
      "Transit order // ABC-TRO-2027-0001 // Signature required",
      "Transit order ABC-TRO-2027-0001: signature required",
      "[Signature required] Transit order ABC-TRO-2027-0001",
    ]) expect(screen.getByText(example)).toBeInTheDocument();
    // Nobody has picked: slashes, and nothing to save.
    expect(screen.getByRole("radio", { name: "Slashes" })).toBeChecked();
    expect(screen.getByRole("button", { name: "Save Changes" })).toBeDisabled();
    await user.click(screen.getByRole("radio", { name: "Action First" }));
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(mockSave).toHaveBeenCalledWith(expect.objectContaining({ emailSubjectStyle: "ACTION_FIRST" })));
  });

  it("shows the style to a reader who may not change it", () => {
    state.canEdit = false;
    state.branding = { ...state.branding, emailSubjectStyle: "SENTENCE" };
    renderPage();
    expect(screen.getByRole("radio", { name: "Sentence" })).toBeChecked();
    for (const r of screen.getAllByRole("radio", { name: /Slashes|Sentence|Action First/ })) expect(r).toBeDisabled();
  });
});
