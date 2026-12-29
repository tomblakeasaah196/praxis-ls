/**
 * The other three surfaces that were still offering the whole application.
 *
 * The ⌘K palette has its own file because it is the widest of them; these are
 * the rest of the sweep, and they are grouped because they are one bug in three
 * places: a hard-coded list of destinations written before the shell knew what
 * a grant was.
 *
 *   SETTINGS HUB      eight tabs since SET-01 (10/12/2026), each gated by the
 *                     module its route carries.
 *   APP LAUNCHER      twelve tiles on the landing screen, four of them Finance.
 *   QUICK ACTIONS     Messages, in the title bar, the icon rail AND the touch
 *                     cluster, so one unfiltered entry is three ways to a 403.
 *
 * Each one also gets the negative: nothing is filtered while the permissions
 * read is unresolved, because the empty starting value is indistinguishable
 * from a user who genuinely has nothing.
 */
import * as React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { axe } from "jest-axe";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { NavAccess } from "@/lib/nav-access";
import {
  ShellContext,
  type ShellContextValue,
} from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";

vi.mock("@/app/auth/auth-context", async () => {
  const actual = await vi.importActual<
    typeof import("@/app/auth/auth-context")
  >("@/app/auth/auth-context");
  return {
    ...actual,
    useAuth: () => ({
      user: { user_id: "u-1", ai_enabled: false },
      status: "authed" as const,
    }),
  };
});

// The eight tab pages each fetch their own data. Their contents are not this
// file's question, so each is a stub that draws the strip the way the real
// page does: <HubTabs /> under its own heading.
vi.mock("./appearance-page", () => ({ AppearancePage: () => stub("Appearance") }));
vi.mock("./login-editor", () => ({ LoginEditor: () => stub("Login Screen") }));
vi.mock("./pwa-page", () => ({ PwaPage: () => stub("App & PWA") }));
vi.mock("./website-pages", () => ({ WebsitePagesPage: () => stub("Website Pages") }));
vi.mock("./numbering", () => ({ NumberingPage: () => stub("Numbering & Signatures") }));
vi.mock("./document-templates-page", () => ({ TemplateStudioPage: () => stub("Document Templates") }));
vi.mock("./calls-page", () => ({ CallsPage: () => stub("Calls") }));
vi.mock("./catalogue-page", () => ({ ModuleCataloguePage: () => stub("Module Catalogue") }));
// The website package is OFF in every test here: Website Pages must not depend
// on it (WS-03). The page itself says "The public site is off".
vi.mock("@/lib/site-content-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/site-content-api")>("@/lib/site-content-api");
  return { ...actual, useWebsiteEnabled: () => false, loadSiteMeta: async () => ({ website_enabled: false }) };
});

function stub(title: string) {
  return (
    <main>
      <h1>{title}</h1>
      <HubTabs />
    </main>
  );
}

import { HubTabs } from "@/components/tabbed-hub";
import { SettingsHub } from "./settings-hub";
import { AppLauncher } from "@/features/dashboard/components/app-launcher";
import { useQuickActions } from "@/components/quick-actions";

function shell(modules: string[], resolved = true): ShellContextValue {
  const access: NavAccess = {
    modules,
    groups: [],
    byGroup: {},
    isCeo: false,
    version: "v",
  };
  return {
    access,
    ready: resolved,
    resolved,
    prefs: EMPTY_SHELL_PREFS,
    setPrefs: () => {},
    grantNotice: null,
    dismissGrantNotice: () => {},
  };
}

/** A launcher-shaped fixture — the launcher builds tiles through
 *  `buildRibbon(access)` and that reads `byGroup` for the module → verb map,
 *  so a launcher test needs both the module list AND the verb partition. */
function launcherShell(
  byGroup: Record<string, string[]>,
  resolved = true,
): ShellContextValue {
  const modules = Object.values(byGroup).flat().sort();
  const access: NavAccess = {
    modules,
    groups: Object.keys(byGroup),
    byGroup,
    isCeo: false,
    version: modules.join("|").slice(0, 12),
  };
  return {
    access,
    ready: resolved,
    resolved,
    prefs: EMPTY_SHELL_PREFS,
    setPrefs: () => {},
    grantNotice: null,
    dismissGrantNotice: () => {},
  };
}

function mount(ui: React.ReactElement, value: ShellContextValue) {
  return render(
    <MemoryRouter>
      <ShellContext.Provider value={value}>{ui}</ShellContext.Provider>
    </MemoryRouter>,
  );
}

/** The hub as app.tsx mounts it: `settings/:section`. */
function mountHub(value: ShellContextValue, at = "/settings/appearance") {
  return render(
    <MemoryRouter initialEntries={[at]}>
      <ShellContext.Provider value={value}>
        <Routes>
          <Route path="/settings/:section" element={<SettingsHub />} />
        </Routes>
      </ShellContext.Provider>
    </MemoryRouter>,
  );
}

const tabNames = () => screen.getAllByRole("tab").map((t) => t.textContent);

/** A warehouse role: no IAM (MOD-67), no settings (MOD-70), no finance. */
const WAREHOUSE = ["MOD-33", "MOD-34", "MOD-35", "MOD-36", "MOD-37", "MOD-38"];

describe("Settings & Admin is eight tabs, and offers only the ones you can open", () => {
  const EIGHT = [
    "Appearance",
    "Login Screen",
    "App & PWA",
    "Website Pages",
    "Numbering & Signatures",
    "Document Templates",
    "Calls",
    "Module Catalogue",
  ];

  it("draws the eight agreed tabs, in order, while access is unresolved", () => {
    // `canOpen` passes everything until the permissions read lands, so this is
    // the full list: nothing missing here is missing because of a grant.
    mountHub(shell([], false));
    expect(tabNames()).toEqual(EIGHT);
  });

  it("carries none of the cards that left Settings (SET-01)", () => {
    mountHub(shell([], false));
    for (const gone of [
      "IAM & Security",
      "Roles & Access",
      "Notifications",
      "Currencies & FX",
      "Tax Rates",
      "Bank Accounts",
      "Scheduled Reports",
      "API Keys",
      "Deliverability",
      "Portal Access",
      "Payment Gateways",
      "Custom Fields",
      "Business Policies",
      "Factory Languages",
    ])
      expect(screen.queryByRole("tab", { name: gone })).toBeNull();
  });

  it("drops a tab into a module the user lacks", () => {
    // MOD-70 alone: the Settings tabs, not the ones gated elsewhere.
    mountHub(shell(["MOD-70"]));
    const names = tabNames();
    expect(names).toContain("Appearance");
    expect(names.length).toBeLessThan(EIGHT.length);
  });

  it("opens the tab the address names", () => {
    mountHub(shell([], false), "/settings/calls");
    expect(screen.getByRole("heading", { level: 1, name: "Calls" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Calls" })).toHaveAttribute("aria-selected", "true");
  });

  it("is axe-clean", async () => {
    const { container } = mountHub(shell(["MOD-70"]));
    expect(await axe(container)).toHaveNoViolations();
  });

  it("keeps Website Pages with the website package off, and draws it at its own address (WS-03)", () => {
    // It used to drop the tab, and /settings/website then drew the FIRST tab
    // (Appearance, or Calls for a role without Settings) under that address.
    mountHub(shell(["MOD-70", "MOD-80"]), "/settings/website");
    expect(screen.getByRole("heading", { level: 1, name: "Website Pages" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Website Pages" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("heading", { level: 1, name: "Appearance" })).toBeNull();
  });

  it("offers Website Pages on the Website permission, not on Operations Files (D1, WS-01)", () => {
    mountHub(shell(["MOD-70", "MOD-29"]));
    expect(screen.queryByRole("tab", { name: "Website Pages" })).toBeNull();
  });
});

describe("the Control Tower launcher offers only the apps you can open", () => {
  it("drops the Finance tile from a warehouse-only role", () => {
    // A warehouse role gets the fulfill verb populated; Finance would need
    // transact modules and it has none, so Warehouse survives and Finance
    // is not offered as a tile at all.
    mount(
      <AppLauncher onBrowseAll={() => {}} />,
      launcherShell({ fulfill: WAREHOUSE }),
    );
    // Tile bodies are `<Link>` — the accessible name is the area's label.
    expect(screen.queryByRole("link", { name: "Billing" })).toBeNull();
    expect(screen.getByRole("link", { name: "Warehouse" })).toBeInTheDocument();
  });

  it("keeps Billing for a role that holds an invoices grant", () => {
    mount(
      <AppLauncher onBrowseAll={() => {}} />,
      launcherShell({ fulfill: WAREHOUSE, transact: ["MOD-51"] }),
    );
    expect(screen.getByRole("link", { name: "Billing" })).toBeInTheDocument();
  });

  it("filters nothing while the permissions read is unresolved", () => {
    // Same rule as `useCanOpenRoute`: an unresolved read looks like a user
    // with no access, and filtering against that would collapse the home
    // screen to a single "More" card on every first login. The launcher
    // falls through to the full area list while the shell settles.
    mount(<AppLauncher onBrowseAll={() => {}} />, shell([], false));
    // The first eleven areas of the map, gated ones included.
    expect(screen.getByRole("link", { name: "Fleet" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Costing" })).toBeInTheDocument();
  });
});

describe("quick actions", () => {
  function Probe() {
    const actions = useQuickActions();
    return (
      <ul>
        {actions.map((a) => (
          <li key={a.key}>{a.label}</li>
        ))}
      </ul>
    );
  }

  it("drops Messages when Smart Comms is not this user's", () => {
    mount(<Probe />, shell(WAREHOUSE));
    expect(screen.queryByText("Messages")).toBeNull();
  });

  it("keeps Help, which is ungated on purpose — the way out is not behind a grant", () => {
    mount(<Probe />, shell([]));
    expect(screen.getByText("Help")).toBeInTheDocument();
  });

  it("keeps Messages for a user who holds Smart Comms", () => {
    mount(<Probe />, shell(["MOD-64T"]));
    expect(screen.getByText("Messages")).toBeInTheDocument();
  });
});
