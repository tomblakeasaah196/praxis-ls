/**
 * Login Screen, after the Settings & Admin audit (15/12/2026): Split by default
 * (LS-01), a failed read that blocks Save (LS-02), an Accent Override that shows
 * the inherited primary and is not sent until changed (LS-03), Save only for
 * Settings edit (LS-04), placeholders that are the real defaults (LS-05), no raw
 * storage path (LS-06), Appearance's save pattern (LS-07) and the sign-in page's
 * accent override deriving its text colour.
 */
import * as React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import type { LoginConfig } from "@/lib/branding";

const state: { config: Partial<LoginConfig> | null; fail: boolean; canEdit: boolean } = {
  config: null,
  fail: false,
  canEdit: true,
};
const mockSave = vi.fn(async (patch: Partial<LoginConfig>) => ({ ...(state.config || {}), ...patch }) as LoginConfig);

vi.mock("@/lib/branding", async () => {
  const actual = await vi.importActual<typeof import("@/lib/branding")>("@/lib/branding");
  return {
    ...actual,
    fetchLogin: vi.fn(async () => {
      if (state.fail) throw new Error("offline");
      return { backgroundUrl: null, headline: null, subtext: null, layout: null, showLogo: null, accentOverride: null, ...(state.config || {}) };
    }),
    saveLogin: (p: Partial<LoginConfig>) => mockSave(p),
  };
});
vi.mock("@/app/branding/branding-context", () => ({
  useBranding: () => ({ branding: { name: "Acme Freight", primary: "#112233", primaryForeground: null, logoUrl: null } }),
}));
vi.mock("@/lib/route-access", async () => {
  const actual = await vi.importActual<typeof import("@/lib/route-access")>("@/lib/route-access");
  return { ...actual, useCan: () => () => state.canEdit };
});
vi.mock("@/components/tabbed-hub", () => ({ HubCrumb: () => null, HubTabs: () => null }));

import { LoginEditor } from "./login-editor";
import { accentOverrideStyle, LOGIN_LAYOUT_DEFAULT } from "@/lib/login-defaults";

const renderPage = () =>
  render(
    <MemoryRouter>
      <LoginEditor />
    </MemoryRouter>,
  );

beforeEach(() => {
  state.config = null;
  state.fail = false;
  state.canEdit = true;
  mockSave.mockClear();
});

describe("LoginEditor", () => {
  it("shows Split with nothing saved, as the sign-in page draws it", async () => {
    renderPage();
    expect(await screen.findByRole("button", { name: "Split" })).toHaveAttribute("aria-pressed", "true");
    expect(LOGIN_LAYOUT_DEFAULT).toBe("split");
  });

  it("uses the sign-in page's real defaults as placeholders", async () => {
    renderPage();
    expect(await screen.findByLabelText("Headline")).toHaveAttribute(
      "placeholder",
      "Everything Acme Freight runs, in one workspace.",
    );
    expect(screen.getByLabelText("Subtext")).toHaveAttribute(
      "placeholder",
      "Sign in to manage operations end to end, from the floor to global dispatch.",
    );
  });

  it("blocks Save and says so when the read failed", async () => {
    state.fail = true;
    renderPage();
    expect(await screen.findByText("The saved sign-in screen did not load.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save Changes" })).toBeDisabled();
    expect(screen.queryByLabelText("Headline")).not.toBeInTheDocument();
  });

  it("shows the inherited primary for an unset accent, and sends only what changed", async () => {
    const user = userEvent.setup();
    renderPage();
    const accent = await screen.findByLabelText("Accent Override", { selector: "input:not([type=color])" });
    expect(accent).toHaveValue("");
    expect(accent).toHaveAttribute("placeholder", "#112233");
    expect(screen.getByRole("button", { name: "Save Changes" })).toBeDisabled();
    await user.type(screen.getByLabelText("Headline"), "Welcome");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(mockSave).toHaveBeenCalled());
    expect(mockSave.mock.calls[0][0]).toEqual({ headline: "Welcome" });
  });

  it("refuses an accent that is not a colour", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.type(await screen.findByLabelText("Accent Override", { selector: "input:not([type=color])" }), "black");
    expect(screen.getByText("Use a hex colour with its #, like #F5821F.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save Changes" })).toBeDisabled();
  });

  it("offers no Save to a role without Settings edit", async () => {
    state.canEdit = false;
    renderPage();
    expect(await screen.findByLabelText("Headline")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Save Changes" })).not.toBeInTheDocument();
  });

  it("does not print the background's storage path", async () => {
    state.config = { backgroundUrl: "/media/tenant_acme/login/bg_1.webp" };
    renderPage();
    await screen.findByLabelText("Headline");
    expect(screen.queryByDisplayValue("/media/tenant_acme/login/bg_1.webp")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Clear" })).toBeInTheDocument();
  });

  it("says it is the same in Test and Live", async () => {
    renderPage();
    expect(await screen.findByText("Same in Test and Live.")).toBeInTheDocument();
  });
});

describe("accentOverrideStyle (the sign-in page)", () => {
  it("sets the fill and works out a readable text colour", () => {
    expect(accentOverrideStyle("#0B1F3A")).toEqual({
      "--primary": "#0B1F3A",
      "--ring": "#0B1F3A",
      "--primary-foreground": "rgb(255 255 255)",
    });
    expect(accentOverrideStyle("#FFE600")?.["--primary-foreground"]).toBe("rgb(10 10 10)");
  });

  it("ignores an empty or broken value", () => {
    expect(accentOverrideStyle(null)).toBeUndefined();
    expect(accentOverrideStyle("#000")).toBeDefined();
    expect(accentOverrideStyle("black")).toBeUndefined();
  });
});
