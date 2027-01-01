/**
 * The ribbon and the icon rail, against the four things that would make them
 * wrong in ways nobody notices in review.
 *
 *   1. A FAMILY WITH NOTHING IN IT. The spec is "hidden entirely — not empty,
 *      not locked". An empty tab is worse than a missing one: it tells a user
 *      there is something there and then refuses to say what.
 *   2. A CEO WITH NO GRANT ROWS. `rbac.js` lets the CEO through every module
 *      regardless of the permission table, so a shell resolved from grants
 *      alone shows an empty ribbon over an app that permits everything. This is
 *      the failure a test that only exercises a normal user cannot see.
 *   3. THE TWO-TAB CASE. Access is per-role, so the ribbon has to be a resolved
 *      object at two tabs and at six. Layout is not testable in jsdom, but the
 *      accessibility of both is, and a scan at each count is what stops the
 *      "minimal" case being the one nobody ever renders.
 *   4. AN EMPTY RAIL. A customisable strip that arrives empty teaches nobody
 *      that it is customisable, and the `+` at the bottom reads as breakage
 *      rather than as an invitation.
 *
 * Everything here drives the REAL components through the real
 * `/permissions/mine` shape. The only thing faked is the network.
 */
import * as React from "react";
import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { MemoryRouter } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import { makeQueryClient } from "@/lib/query-client";
import type { NavAccess } from "@/lib/nav-access";
import type { ShellPrefs } from "@/lib/preferences";

/** Captures what the shell PUTs, so a preference round-trip is a fact rather
 *  than an assumption about local state. */
const saved: Partial<ShellPrefs>[] = [];
const access = { current: null as NavAccess | null };
const stored = {
  current: {
    ribbonPinned: null,
    railPins: null,
    towerPins: null,
    kpiPins: null,
    railHintSeen: true,
    quotationView: null,
  } as ShellPrefs,
};
/** Make the preferences read fail, which is NOT the same as it returning
 *  nothing — see "a failed preferences read" below. */
const prefsFail = { current: false };
/** Hold the permissions read open, so the "still loading" state can be asserted
 *  as itself rather than inferred from a frame that happens to render first. */
const accessPending = { current: false };

vi.mock("@/lib/nav-access", async () => {
  const actual =
    await vi.importActual<typeof import("@/lib/nav-access")>(
      "@/lib/nav-access",
    );
  return {
    ...actual,
    fetchNavAccess: () =>
      accessPending.current
        ? new Promise<never>(() => {}) // never settles
        : Promise.resolve(access.current ?? actual.NO_ACCESS),
  };
});

vi.mock("@/lib/preferences", async () => {
  const actual =
    await vi.importActual<typeof import("@/lib/preferences")>(
      "@/lib/preferences",
    );
  return {
    ...actual,
    fetchShellPrefs: async () => {
      if (prefsFail.current) throw new Error("network");
      return stored.current;
    },
    saveShellPrefs: async (patch: Partial<ShellPrefs>) => {
      saved.push(patch);
      stored.current = { ...stored.current, ...patch };
      return stored.current;
    },
  };
});

// The rail's quick actions read the tenant's AI flag through useAuth.
vi.mock("@/app/auth/auth-context", async () => {
  const actual = await vi.importActual<
    typeof import("@/app/auth/auth-context")
  >("@/app/auth/auth-context");
  return {
    ...actual,
    useAuth: () => ({
      user: { user_id: "u1", ai_enabled: true },
      status: "authed" as const,
    }),
  };
});

import { ShellProvider, RibbonCommandsProvider } from "./shell-providers";
import { Ribbon } from "./ribbon";
import { IconRail } from "./icon-rail";
import { BottomNav } from "./mobile-nav";
import { useRibbonCommands } from "./ribbon-commands";

/** A permissions payload in the endpoint's real shape. `byGroup` is the
 *  server's partition of the visible modules; the client never invents it. */
function grant(byGroup: Record<string, string[]>, isCeo = false): NavAccess {
  const modules = Object.values(byGroup).flat().sort();
  return {
    modules,
    groups: Object.keys(byGroup),
    byGroup,
    isCeo,
    version: modules.join("|").slice(0, 12),
  };
}

/** Two tabs: warehouse work and the money behind it. */
const TWO_TABS = grant({
  fulfill: ["MOD-33", "MOD-34", "MOD-35", "MOD-36", "MOD-37", "MOD-38"],
  transact: [
    "MOD-51",
    "MOD-52",
    "MOD-56",
    "MOD-58",
    "MOD-59",
    "MOD-54",
    "MOD-53",
    "MOD-07",
    "MOD-05",
  ],
});

/** All six, as a CEO resolves. */
const SIX_TABS = grant(
  {
    monitor: ["MOD-00A", "MOD-64", "MOD-74", "MOD-78"],
    engage: [
      "MOD-20",
      "MOD-21",
      "MOD-22",
      "MOD-23",
      "MOD-24",
      "MOD-26",
      "MOD-27",
      "MOD-28",
      "MOD-60",
      "MOD-61",
      "MOD-62",
    ],
    fulfill: [
      "MOD-29",
      "MOD-30",
      "MOD-31",
      "MOD-32",
      "MOD-33",
      "MOD-34",
      "MOD-35",
      "MOD-36",
      "MOD-37",
      "MOD-38",
      "MOD-39",
      "MOD-40",
      "MOD-41",
      "MOD-42",
      "MOD-43",
      "MOD-44",
      "MOD-45",
      // ENG-03: Costing is filed under Fulfil.
      "MOD-46",
      "MOD-47",
    ],
    transact: [
      // Cash Requests and Régie stay in Transact for its Payments area
      // (TRANSACT_RESTRUCTURE_ENGINEERING_GUIDE.md).
      "MOD-49",
      "MOD-51",
      "MOD-52",
      "MOD-53",
      "MOD-54",
      "MOD-56",
      "MOD-58",
      "MOD-59",
    ],
    empower: [
      "MOD-02",
      "MOD-11",
      "MOD-12",
      "MOD-13",
      "MOD-14",
      "MOD-15",
      "MOD-16",
      "MOD-17",
      "MOD-18",
      "MOD-19",
      "MOD-71",
    ],
    configure: [
      "MOD-01",
      "MOD-03",
      "MOD-04",
      "MOD-05",
      "MOD-07",
      "MOD-08",
      "MOD-09",
      "MOD-10",
      "MOD-63",
      "MOD-65",
      "MOD-66",
      "MOD-67",
      "MOD-68",
      "MOD-70",
      "MOD-75",
    ],
  },
  true,
);

beforeAll(() => {
  // jsdom implements neither; the rail asks for the reduced-motion preference
  // and Radix's tooltip positioning asks for the second.
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }),
  });
  window.HTMLElement.prototype.scrollIntoView = () => {};
});

beforeEach(() => {
  saved.length = 0;
  prefsFail.current = false;
  accessPending.current = false;
  access.current = null;
  stored.current = {
    ribbonPinned: null,
    railPins: null,
    towerPins: null,
    kpiPins: null,
    railHintSeen: true,
    quotationView: null,
  };
  // THE SHELL NOW REMEMBERS. `lib/nav-access-cache` persists the last answer so
  // the ribbon paints before the network replies, which makes every test in
  // this file start from whatever the previous one left behind — and a fixture
  // with fewer modules than its predecessor reads as a REVOCATION, which
  // hard-refreshes the page in the middle of an assertion. Persistent state
  // needs an explicit reset; a suite that shares it is testing the order it
  // happens to run in.
  localStorage.clear();
});

/**
 * The shell's providers, in the order main.tsx nests them.
 *
 * The QueryClient is here because the rail's refresh cell reads the query cache
 * to draw its freshness dial (`nav-refresh.tsx`) — in the app it is the
 * outermost provider of all, so a test that renders the rail without one is
 * testing a tree that cannot exist.
 */
function chrome(ui: React.ReactElement, at: string) {
  return (
    <QueryClientProvider client={makeQueryClient()}>
      <TooltipProvider>
        <MemoryRouter initialEntries={[at]}>
          <ShellProvider>
            <RibbonCommandsProvider>{ui}</RibbonCommandsProvider>
          </ShellProvider>
        </MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>
  );
}

function renderChrome(ui: React.ReactElement, at = "/") {
  return render(chrome(ui, at));
}

const renderRibbon = (at = "/") => renderChrome(<Ribbon pathname={at} />, at);

/** The ribbon renders nothing until the permissions read settles. Row A is a
 *  nav of LINKS — see ribbon.tsx for why it does not claim `role="tab"`. */
const tabs = async () => {
  const track = await screen.findByRole("navigation", { name: "Workflow" });
  return within(track).getAllByRole("link");
};

describe("the ribbon's tabs are the user's, not the app's", () => {
  it("shows only the families this user has modules in", async () => {
    access.current = TWO_TABS;
    renderRibbon("/wms");
    expect((await tabs()).map((t) => t.textContent)).toEqual([
      "Fulfil",
      "Transact",
    ]);
  });

  it("does not render a family whose modules resolve to no screen", async () => {
    // A verb the server reports, whose only visible module has no area in this
    // client — a backend-only module, or one whose screen has not shipped. The
    // tab must be absent, not present-and-empty.
    access.current = grant({ fulfill: ["MOD-29"], empower: ["MOD-99"] });
    renderRibbon("/operations");
    expect((await tabs()).map((t) => t.textContent)).toEqual(["Fulfil"]);
  });

  it("marks the family you are in, since the row is links rather than tabs", async () => {
    access.current = TWO_TABS;
    renderRibbon("/billing/invoices");
    const current = (await tabs()).filter(
      (t) => t.getAttribute("aria-current") === "page",
    );
    expect(current.map((t) => t.textContent)).toEqual(["Transact"]);
  });

  it("gives a CEO with no grant rows every family", async () => {
    access.current = SIX_TABS;
    renderRibbon("/");
    expect(await tabs()).toHaveLength(6);
  });

  it("renders nothing at all when the permissions read fails", async () => {
    // Falling open would offer destinations that 403 on click, which reads as a
    // broken product rather than a restricted one.
    access.current = grant({});
    const { container } = renderRibbon("/");
    await waitFor(() => expect(container.querySelector(".ribbon")).toBeNull());
  });
});

describe("row B is the hub's tabs, in the chrome", () => {
  it("lists the active area's sections", async () => {
    access.current = TWO_TABS;
    renderRibbon("/wms/inventory");
    const sections = await screen.findByRole("navigation", {
      name: "Warehouse sections",
    });
    expect(
      within(sections)
        .getAllByRole("link")
        .map((l) => l.textContent),
    ).toEqual([
      "Locations",
      "Inventory",
      "Inbound / GRN",
      "Outbound",
      "Equipment",
      "Cycle Counts",
    ]);
  });

  it("hides a section this user cannot read, while keeping the rest", async () => {
    access.current = grant({ fulfill: ["MOD-33", "MOD-35"] }); // inbound + inventory only
    renderRibbon("/wms");
    const sections = await screen.findByRole("navigation", {
      name: "Warehouse sections",
    });
    expect(
      within(sections)
        .getAllByRole("link")
        .map((l) => l.textContent),
    ).toEqual(["Inventory", "Inbound / GRN"]);
  });

  it("keeps an area lit on the pages inside it, and the Control Tower on its own page only", async () => {
    // The Help Center's Videos and Smart Comms' Mail are pages of those areas:
    // until 22/12/2026 the row went dark on both.
    access.current = grant({ monitor: ["MOD-00A", "MOD-74"] });
    const lit = async (at: string) => {
      const { unmount } = renderRibbon(at);
      const areas = await screen.findByRole("navigation", { name: "Monitor areas" });
      const on = within(areas)
        .getAllByRole("link")
        .filter((l) => l.classList.contains("active"))
        .map((l) => l.textContent);
      unmount();
      return on;
    };
    expect(await lit("/")).toEqual(["Control Tower"]);
    expect(await lit("/help")).toEqual(["Help Center"]);
    expect(await lit("/help/videos")).toEqual(["Help Center"]);
    expect(await lit("/support/tickets/new")).toEqual(["Support & Feedback"]);
  });

  it("lists the family's areas when the area you are in has no sections of its own", async () => {
    // `monitor` is single-screen areas throughout. A row that insisted on
    // sections would be a lone dropdown with nothing beside it.
    //
    // MOD-00A carries two of them, the Control Tower and My workspace, which is
    // also the case that proves an area needs no module of its own to be filed
    // correctly, only a registry entry naming one. Praxis AI has its own line
    // in role permissions (MOD-78, monitor group) since 3 Dec 2026.
    access.current = grant({ monitor: ["MOD-00A", "MOD-74", "MOD-78"] });
    renderRibbon("/");
    const areas = await screen.findByRole("navigation", {
      name: "Monitor areas",
    });
    expect(
      within(areas)
        .getAllByRole("link")
        .map((l) => l.textContent),
    ).toEqual([
      "Control Tower",
      "My Workspace",
      "Praxis AI",
      "Support & Feedback",
      // Everyone may read the Help Center, so it needs no grant (SET-11).
      "Help Center",
      // Everyone reads its Learning tab, so it is here for a person with no Configure.
      "Library",
    ]);
  });

  it("offers the family's other areas without leaving the section row", async () => {
    access.current = SIX_TABS;
    renderRibbon("/operations/files");
    // Exactly "Operations" — the overflow trigger beside it is named "All
    // Operations destinations", and a loose matcher would pass on either.
    expect(
      await screen.findByRole("button", { name: "Operations" }),
    ).toBeInTheDocument();
  });
});

describe("the ribbon is accessible at every tab count", () => {
  it.each([
    ["two tabs", TWO_TABS, "/wms/inventory"],
    ["six tabs", SIX_TABS, "/billing/invoices"],
  ])("is axe-clean with %s", async (_label, payload, at) => {
    access.current = payload;
    const { container } = renderRibbon(at);
    await screen.findByRole("navigation", { name: "Workflow" });
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe("pinned / collapsed round-trips through the preference API", () => {
  it("defaults to pinned when the user has never chosen", async () => {
    access.current = TWO_TABS;
    renderRibbon("/wms");
    expect(
      await screen.findByRole("button", { name: "Collapse the ribbon" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      await screen.findByRole("navigation", { name: "Warehouse sections" }),
    ).toBeInTheDocument();
  });

  it("persists a collapse, and hides row B", async () => {
    access.current = TWO_TABS;
    renderRibbon("/wms");
    await userEvent.click(
      await screen.findByRole("button", { name: "Collapse the ribbon" }),
    );

    expect(saved).toEqual([{ ribbonPinned: false }]);
    expect(
      screen.queryByRole("navigation", { name: "Warehouse sections" }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "Keep the ribbon open" }),
    ).toHaveAttribute("aria-pressed", "false");
  });

  it("reads the saved state back on the next session", async () => {
    access.current = TWO_TABS;
    stored.current = {
      ribbonPinned: false,
      railPins: null,
      towerPins: null,
      kpiPins: null,
      railHintSeen: true,
      quotationView: null,
    };
    renderRibbon("/wms");
    await screen.findByRole("navigation", { name: "Workflow" });
    await waitFor(() =>
      expect(
        screen.queryByRole("navigation", { name: "Warehouse sections" }),
      ).toBeNull(),
    );
  });

  /** Unpinned is not "gone": clicking a family still summons row B, which is
   *  what makes collapsing safe to try. */
  it("summons row B from a family click while collapsed", async () => {
    access.current = TWO_TABS;
    stored.current = {
      ribbonPinned: false,
      railPins: null,
      towerPins: null,
      kpiPins: null,
      railHintSeen: true,
      quotationView: null,
    };
    renderRibbon("/wms");
    const [fulfil] = await tabs();
    await userEvent.click(fulfil);
    expect(
      await screen.findByRole("navigation", { name: /sections|areas/ }),
    ).toBeInTheDocument();
  });
});

describe("a screen's commands sit in row B, right-aligned", () => {
  function Publisher() {
    useRibbonCommands(
      React.useMemo(
        () => [{ key: "new", label: "New invoice", onSelect: () => {} }],
        [],
      ),
    );
    return null;
  }

  /**
   * Only one screen publishes today, so on an area's landing page and on the
   * five single-screen areas the cluster had no children and rendered an empty
   * box. A region reserved for something that never arrives reads as a missing
   * feature; a nav row with no commands beside it is just a nav row.
   */
  it("renders no cluster at all when the screen has nothing to offer", async () => {
    access.current = SIX_TABS;
    // The Control Tower: a single-screen area, so there is no "overview" link
    // to fall back on and nothing has been published.
    const { container } = renderRibbon("/");
    await screen.findByRole("navigation", { name: "Workflow" });

    const rowB = container.querySelectorAll(".ribbon-row")[1];
    expect(rowB).toBeTruthy();
    expect(rowB.children).toHaveLength(1); // the nav cluster, and nothing beside it
  });

  it("keeps the area overview within reach from a section, which is not nothing", async () => {
    access.current = TWO_TABS;
    renderRibbon("/wms/inventory");
    expect(
      await screen.findByRole("link", { name: /Warehouse Overview/ }),
    ).toBeInTheDocument();
  });

  it("shows what the mounted screen published, and drops it when the screen unmounts", async () => {
    access.current = TWO_TABS;
    const { rerender } = renderChrome(
      <>
        <Ribbon pathname="/billing" />
        <Publisher />
      </>,
      "/billing",
    );
    expect(
      await screen.findByRole("button", { name: "New invoice" }),
    ).toBeInTheDocument();

    rerender(chrome(<Ribbon pathname="/billing" />, "/billing"));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "New invoice" })).toBeNull(),
    );
  });
});

describe("the icon rail", () => {
  it("is never empty on a first login", async () => {
    access.current = SIX_TABS;
    stored.current = {
      ribbonPinned: null,
      railPins: null,
      towerPins: null,
      kpiPins: null,
      railHintSeen: null,
      quotationView: null,
    };
    renderChrome(<IconRail />, "/");

    const rail = await screen.findByRole("navigation", { name: "Shortcuts" });
    // The fixed pair plus a starter set — not "two icons and a plus".
    await waitFor(() =>
      expect(within(rail).getAllByRole("link").length).toBeGreaterThan(3),
    );
    expect(
      within(rail).getByRole("link", { name: "Control Tower" }),
    ).toBeInTheDocument();
    expect(
      within(rail).getByRole("button", { name: /Search/ }),
    ).toBeInTheDocument();
  });

  it("falls back to what this user CAN see when none of the defaults are visible", async () => {
    // A warehouse-only role sees none of Operations / Finance / Comms /
    // Workspace, which is exactly when a naive default set yields an empty rail.
    access.current = grant({ fulfill: ["MOD-33", "MOD-35"] });
    stored.current = {
      ribbonPinned: null,
      railPins: null,
      towerPins: null,
      kpiPins: null,
      railHintSeen: null,
      quotationView: null,
    };
    renderChrome(<IconRail />, "/wms");
    const rail = await screen.findByRole("navigation", { name: "Shortcuts" });
    await waitFor(() =>
      expect(
        within(rail).getByRole("link", { name: "Warehouse" }),
      ).toBeInTheDocument(),
    );
  });

  it("keeps a deliberately cleared rail cleared", async () => {
    access.current = SIX_TABS;
    stored.current = {
      ribbonPinned: null,
      railPins: [],
      towerPins: null,
      kpiPins: null,
      railHintSeen: true,
      quotationView: null,
    };
    renderChrome(<IconRail />, "/");
    const rail = await screen.findByRole("navigation", { name: "Shortcuts" });
    // Control Tower and the editor survive — "cleared" is not "empty".
    await waitFor(() =>
      expect(within(rail).queryByRole("link", { name: "Billing" })).toBeNull(),
    );
    expect(
      within(rail).getByRole("link", { name: "Control Tower" }),
    ).toBeInTheDocument();
    expect(
      within(rail).getByRole("link", { name: "Edit shortcuts" }),
    ).toBeInTheDocument();
  });

  it("drops a pin whose area the user can no longer reach", async () => {
    access.current = grant({ fulfill: ["MOD-33"] });
    stored.current = {
      ribbonPinned: null,
      railPins: ["wms", "finance"],
      towerPins: null,
      kpiPins: null,
      railHintSeen: true,
      quotationView: null,
    };
    renderChrome(<IconRail />, "/wms");
    const rail = await screen.findByRole("navigation", { name: "Shortcuts" });
    await waitFor(() =>
      expect(
        within(rail).getByRole("link", { name: "Warehouse" }),
      ).toBeInTheDocument(),
    );
    expect(within(rail).queryByRole("link", { name: "Billing" })).toBeNull();
  });

  it("nudges the edit affordance once, and records that it has", async () => {
    access.current = SIX_TABS;
    stored.current = {
      ribbonPinned: null,
      railPins: null,
      towerPins: null,
      kpiPins: null,
      railHintSeen: null,
      quotationView: null,
    };
    renderChrome(<IconRail />, "/");
    // The rail paints before the preferences land — the hint is decided once
    // BOTH reads settle, which is what stops it firing at a returning user on
    // the strength of the all-null starting state.
    await waitFor(() =>
      expect(
        screen.getByRole("link", { name: "Edit shortcuts" }).className,
      ).toContain("rail-jiggle"),
    );
    expect(saved).toEqual([{ railHintSeen: true }]);
  });

  it("does not nudge a user who has already seen it", async () => {
    access.current = SIX_TABS;
    stored.current = {
      ribbonPinned: null,
      railPins: null,
      towerPins: null,
      kpiPins: null,
      railHintSeen: true,
      quotationView: null,
    };
    renderChrome(<IconRail />, "/");
    const edit = await screen.findByRole("link", { name: "Edit shortcuts" });
    await waitFor(() => expect(edit.className).not.toContain("rail-jiggle"));
    expect(saved).toEqual([]);
  });

  /**
   * A FAILED READ IS NOT A FIRST LOGIN, and the two are indistinguishable from
   * the preference object alone: both leave every key null.
   *
   * Get this wrong and a returning user whose preferences read blipped — one
   * timeout, on a screen they were not looking at — loses the one-time hint
   * permanently, because the rail fires it and records it. This is the same
   * defect as the timing one `ready` fixes, reached by a different route: there
   * the answer had not arrived yet, here it never will.
   */
  it("does not spend the hint when the preferences read fails", async () => {
    access.current = SIX_TABS;
    prefsFail.current = true;
    renderChrome(<IconRail />, "/");

    const edit = await screen.findByRole("link", { name: "Edit shortcuts" });
    // The rail still works — the fixed entries do not depend on preferences.
    expect(
      await screen.findByRole("link", { name: "Control Tower" }),
    ).toBeInTheDocument();
    await waitFor(() => expect(edit.className).not.toContain("rail-jiggle"));
    // And nothing was written, so a real first login still gets its hint once
    // the read succeeds.
    expect(saved).toEqual([]);
  });

  it("falls back to the starter pins when the preferences read fails", async () => {
    // Suppressing the hint must not also empty the rail: `railPins` is still
    // null, which the rail answers with its starter set.
    access.current = SIX_TABS;
    prefsFail.current = true;
    renderChrome(<IconRail />, "/");
    const rail = await screen.findByRole("navigation", { name: "Shortcuts" });
    await waitFor(() =>
      expect(within(rail).getAllByRole("link").length).toBeGreaterThan(3),
    );
  });

  /**
   * ── THE UNREAD COUNT ON THE MESSAGES CELL ────────────────────────────────
   *
   * This is the assertion that migrated here when the title bar's quick-actions
   * trigger was removed, and it is the one that would have caught the original
   * defect: Smart Comms held unread chats and unread mail while the rail — the
   * only Messages affordance on a desktop screen — drew a bare speech bubble.
   * The count existed the whole time, on a burst icon that gave no hint it was
   * about messages.
   *
   * It is asserted through the ACCESSIBLE NAME rather than the digits, because
   * a badge is a picture: a rail of unlabelled icons is already the surface
   * where a screen reader user has the least to go on, and a count drawn but
   * not spoken is a count half of the users do not get.
   */
  it("badges the Messages cell with the unread count", async () => {
    access.current = SIX_TABS;
    renderChrome(<IconRail messageBadge={5} />, "/");
    const rail = await screen.findByRole("navigation", { name: "Shortcuts" });
    const msg = await within(rail).findByRole("button", {
      name: "Messages, 5 unread",
    });
    expect(msg.textContent).toContain("5");
  });

  it("caps the badge rather than widening the cell", async () => {
    // The rail is a fixed 36px column. Four digits would either overflow it or
    // reflow every table beside it, which is the one thing the rail promises
    // never to do.
    access.current = SIX_TABS;
    renderChrome(<IconRail messageBadge={1203} />, "/");
    const rail = await screen.findByRole("navigation", { name: "Shortcuts" });
    expect(
      within(rail).getByRole("button", { name: "Messages, 1203 unread" })
        .textContent,
    ).toContain("99+");
  });

  it("draws no badge at zero, and says nothing about it either", async () => {
    // A "0" badge is a notification that nothing happened.
    access.current = SIX_TABS;
    renderChrome(<IconRail />, "/");
    const rail = await screen.findByRole("navigation", { name: "Shortcuts" });
    const msg = await within(rail).findByRole("button", { name: "Messages" });
    expect(msg.querySelector(".rail-badge")).toBeNull();
  });

  it("is axe-clean", async () => {
    access.current = SIX_TABS;
    const { container } = renderChrome(<IconRail messageBadge={3} />, "/");
    await screen.findByRole("navigation", { name: "Shortcuts" });
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe("the phone gets the same families, not a scrolled ribbon", () => {
  it("puts every family in the bottom bar", async () => {
    access.current = SIX_TABS;
    renderChrome(<BottomNav />, "/");
    const bar = await screen.findByRole("navigation", { name: "Primary" });
    await waitFor(() =>
      expect(within(bar).getAllByRole("button")).toHaveLength(6),
    ); // six families, nothing else
  });

  /**
   * THE BAR IS THE FAMILIES AND NOTHING ELSE. Search used to be a seventh cell
   * here; the title bar's search button is unconditional now (it was `lg:flex`,
   * which left 768–1023px with no touch path at all), so this cell was a second
   * door to the same palette taking a seventh of the thumb width to be it.
   *
   * Pinned as a COUNT, because the regression is additive: the way this comes
   * back is somebody re-adding a cell here rather than editing the strip.
   */
  it("carries no Search cell — the title bar's button is the one search control", async () => {
    access.current = SIX_TABS;
    renderChrome(<BottomNav />, "/");
    const bar = await screen.findByRole("navigation", { name: "Primary" });
    await waitFor(() => expect(bar).not.toHaveAttribute("aria-busy"));
    expect(within(bar).queryByRole("button", { name: /search/i })).toBeNull();
  });

  /**
   * THE BAR MUST SAY WHICH OF THREE THINGS HAPPENED. It only read `access`, and
   * `buildRibbon(NO_ACCESS)` is empty — so "still loading", "the read failed"
   * and "you genuinely have nothing" looked identical. That was already the
   * worst thing to get wrong on a phone, where the bottom bar IS the
   * navigation; with the Search cell gone the empty case renders nothing at
   * all, so the three states carry the whole message.
   */
  it("reads as unfinished while the permissions read is in flight", async () => {
    access.current = SIX_TABS;
    accessPending.current = true;
    renderChrome(<BottomNav />, "/");

    const bar = await screen.findByRole("navigation", { name: "Primary" });
    expect(bar).toHaveAttribute("aria-busy", "true");
    // Nothing to press at all — and crucially the placeholders are not buttons,
    // so a thumb cannot land on a control that does nothing.
    expect(within(bar).queryAllByRole("button")).toHaveLength(0);
    expect(within(bar).getByText("Loading navigation…")).toBeInTheDocument();
  });

  it("offers the unfiltered drawer when the read comes back with nothing", async () => {
    // Whether that is a failure or an honest empty answer, stranding a phone
    // user with a blank bar is not an answer. The drawer lists every area in the
    // product and is not permission-filtered — which is why it is the branch
    // that had to survive Search leaving: it is the only route out of an empty
    // permissions read, and it is now the ONLY control in the bar when one
    // happens.
    const onMenu = vi.fn();
    access.current = grant({});
    renderChrome(<BottomNav onMenu={onMenu} />, "/");

    const bar = await screen.findByRole("navigation", { name: "Primary" });
    await waitFor(() => expect(bar).not.toHaveAttribute("aria-busy"));
    expect(within(bar).getAllByRole("button")).toHaveLength(1);
    await userEvent.click(
      within(bar).getByRole("button", { name: /All areas/ }),
    );
    expect(onMenu).toHaveBeenCalled();
  });

  it("shows the real bar once the read lands, with no placeholders left", async () => {
    access.current = TWO_TABS;
    renderChrome(<BottomNav />, "/");
    const bar = await screen.findByRole("navigation", { name: "Primary" });
    await waitFor(() =>
      expect(within(bar).getAllByRole("button")).toHaveLength(2),
    ); // two families
    expect(bar).not.toHaveAttribute("aria-busy");
    expect(within(bar).queryByText("Loading navigation…")).toBeNull();
  });

  it("opens a family into a sheet of its destinations", async () => {
    access.current = TWO_TABS;
    renderChrome(<BottomNav />, "/wms");
    const bar = await screen.findByRole("navigation", { name: "Primary" });
    // The SKELETON nav carries `aria-label="Primary"` too, so findByRole
    // resolves on the loading bar and a synchronous getByRole for a tab races
    // the access read. Every sibling test here waits first; this one did not,
    // which is why it passed locally and failed on a slow CI runner.
    await waitFor(() => expect(bar).not.toHaveAttribute("aria-busy"));
    await userEvent.click(within(bar).getByRole("button", { name: /Fulfil/ }));

    const sheet = await screen.findByRole("dialog");
    expect(
      within(sheet).getByRole("link", { name: "Warehouse" }),
    ).toBeInTheDocument();
    expect(
      within(sheet).getByRole("link", { name: "Cycle Counts" }),
    ).toBeInTheDocument();
  });
});

describe("the menu says which module and page are open (owner, 29/12/2026)", () => {
  const lit = () =>
    within(document.querySelector<HTMLElement>(".ribbon")!)
      .getAllByRole("link")
      .filter((a) => a.classList.contains("active") && a.classList.contains("ribbon-item"));

  // The menu opens a module at its own address, and no page was lit there.
  it.each([
    ["/operations", "Operations", "Files"],
    ["/operations/", "Operations", "Files"],
    ["/operations/milestones", "Operations", "Milestones"],
    ["/master", "Master Data", "Clients"],
  ])("at %s: %s, and its page %s", async (path, module, page) => {
    access.current = SIX_TABS;
    renderRibbon(path);
    const switcher = await screen.findByRole("button", { name: module });
    expect(switcher).toHaveClass("ribbon-area", "active");
    expect(switcher).toHaveAttribute("aria-current", "true");
    expect(lit().map((a) => a.textContent)).toEqual([page]);
    expect(lit()[0]).toHaveAttribute("aria-current", "page");
    expect(lit()[0]).not.toHaveClass("ribbon-module");
  });

  // Contracts is a view of Employees: their pages are not under its address.
  it.each([
    ["/hr/contracts/c-1", "Employees"],
    ["/hr/candidates/a-1", "Recruitment"],
  ])("at %s, a record kept by another section: %s", async (path, page) => {
    access.current = grant({ empower: ["MOD-02", "MOD-11", "MOD-12"] });
    renderRibbon(path);
    await screen.findByRole("link", { name: page });
    expect(lit().map((a) => a.textContent)).toEqual([page]);
  });

  it("marks the open one in a family whose row is its modules", async () => {
    access.current = SIX_TABS;
    renderRibbon("/");
    await screen.findByRole("navigation", { name: "Workflow" });
    await waitFor(() => expect(lit().map((a) => a.textContent)).toEqual(["Control Tower"]));
    expect(lit()[0]).toHaveClass("ribbon-module");
  });

  it("marks the open module in the switcher's own menu, and only that one", async () => {
    access.current = SIX_TABS;
    renderRibbon("/operations");
    await userEvent.click(await screen.findByRole("button", { name: "Operations" }));
    const items = await screen.findAllByRole("menuitem");
    expect(items.length).toBeGreaterThan(1);
    expect(items.filter((i) => i.hasAttribute("aria-current")).map((i) => i.textContent)).toEqual(["Operations"]);
  });

  it("marks nothing on a screen the menu does not hold", async () => {
    access.current = TWO_TABS;
    renderRibbon("/not-in-the-menu");
    const nav = await screen.findByRole("navigation", { name: "Workflow" });
    await waitFor(() => expect(within(nav).getAllByRole("link")).toHaveLength(2));
    expect(lit()).toEqual([]);
    expect(document.querySelector(".ribbon-area.active")).toBeNull();
  });
});

describe("the page you are on stays in the row (SUP-2)", () => {
  /** A row with room for five destinations of 100 and the menu, and every label 100 wide. */
  const lay = (row: number) =>
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const item = this.classList.contains("ribbon-item") ? (this.querySelector("svg") ? 36 : 100) : 0;
      const width = this.classList.contains("flex-1") ? row : item;
      return { width, height: 30, top: 0, left: 0, right: width, bottom: 30, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    });
  const shown = async () =>
    within(await screen.findByRole("navigation", { name: /My Workspace sections/ }))
      .getAllByRole("link")
      .filter((a) => !a.classList.contains("hidden"))
      .map((a) => a.textContent);

  it("takes the place of the last one that fits, and the menu still holds them all", async () => {
    const spy = lay(600);
    try {
      access.current = SIX_TABS;
      renderRibbon("/workspace/notifications");
      await waitFor(async () => expect(await shown()).toContain("Notifications"));
      const row = await shown();
      expect(row.at(-1)).toBe("Notifications");
      expect(row).toContain("Today");
      expect(row).not.toContain("My Appearance");
      expect(screen.getByRole("button", { name: /All My Workspace destinations/ })).not.toHaveClass("hidden");
    } finally {
      spy.mockRestore();
    }
  });
});
