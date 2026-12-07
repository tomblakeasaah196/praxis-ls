/**
 * The Help Center's client pieces (doc/HELP_CENTER.md §3, §4).
 *
 * What the server decides (which steps a reader receives, their numbers) is
 * pinned in `tests/unit/guide-engine.test.js` and `help-routes.test.js`. What is
 * pinned here is what only the browser can get wrong:
 *
 *   - a step is drawn with the number the server gave it, never recounted;
 *   - a screen link is a link only for a reader who can open the screen, and
 *     following one leaves the way back to the step;
 *   - the panel opens from `praxis:open-help`, sits BESIDE the screen (no scrim,
 *     a click on the screen neither closes it nor is swallowed), and closes on
 *     Escape, on ✕ and when Praxis AI opens;
 *   - Back to Help · Step N shows on the screen the link opened, and returns.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import * as React from "react";
import type { NavAccess } from "@/lib/nav-access";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import type { HelpBlock, HelpForScreen } from "./help-api";

vi.mock("./help-api", async (orig) => {
  const real = await orig<typeof import("./help-api")>();
  return {
    ...real,
    getContents: vi.fn(async () => ({ chapters: [], videos: [], ask: false, meaning: false })),
    getChapter: vi.fn(),
    getForScreen: vi.fn(),
    searchHelp: vi.fn(),
  };
});

import * as api from "./help-api";
import { GuideBody } from "./guide-body";
import { HelpPanel } from "./help-panel";
import { BackToHelp } from "./back-to-help";
import { announceDrawer, openHelp, readWayBack, rememberWayBack } from "./help-bus";

const access = (modules: string[]): NavAccess => ({ modules, groups: [], byGroup: {}, isCeo: false, version: modules.join("|") });

function Where() {
  const l = useLocation();
  return <output data-testid="where">{`${l.pathname}${l.search}`}</output>;
}

function As({ modules, at = "/", children }: { modules: string[]; at?: string; children: React.ReactNode }) {
  return (
    <MemoryRouter initialEntries={[at]}>
      <ShellContext.Provider
        value={{
          access: access(modules),
          ready: true,
          resolved: true,
          prefs: EMPTY_SHELL_PREFS,
          setPrefs: () => {},
          grantNotice: null,
          dismissGrantNotice: () => {},
        }}
      >
        <Routes>
          <Route path="*" element={<>{children}<Where /></>} />
        </Routes>
      </ShellContext.Provider>
    </MemoryRouter>
  );
}

/** Step 3 of the reader's own count: the server dropped a step they cannot take. */
const STEPS: HelpBlock[] = [
  {
    kind: "steps",
    items: [
      { n: 1, inlines: [{ t: "text", v: "Sign in." }], blocks: [] },
      {
        n: 2,
        inlines: [
          { t: "text", v: "Open " },
          { t: "link", to: "/finance/invoices", text: [{ t: "b", v: "Invoices" }] },
          { t: "text", v: "." },
        ],
        blocks: [],
      },
      { n: 3, inlines: [{ t: "text", v: "Press " }, { t: "b", v: "Save" }, { t: "text", v: "." }], blocks: [] },
    ],
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  window.sessionStorage.clear();
});

describe("GuideBody", () => {
  it("draws each step with the number the server gave it", () => {
    render(
      <As modules={["MOD-51"]}>
        <GuideBody blocks={STEPS} chapter="getting-started" from="page" holder="send-invoice" />
      </As>,
    );
    const items = screen.getAllByRole("listitem");
    expect(items.map((li) => li.id)).toEqual(["send-invoice-step-1", "send-invoice-step-2", "send-invoice-step-3"]);
    expect(screen.getByText("Save").tagName).toBe("STRONG");
  });

  it("marks the step the reader was sent to", () => {
    render(
      <As modules={["MOD-51"]}>
        <GuideBody blocks={STEPS} chapter="c" from="page" holder="send-invoice" focus={{ id: "send-invoice", step: 2 }} />
      </As>,
    );
    expect(document.getElementById("send-invoice-step-2")).toHaveAttribute("aria-current", "step");
    expect(document.getElementById("send-invoice-step-1")).not.toHaveAttribute("aria-current");
  });

  it("draws a screen link only for a reader who can open it, and leaves the way back when followed", async () => {
    const { unmount } = render(
      <As modules={[]}>
        <GuideBody blocks={STEPS} chapter="c" from="page" holder="send-invoice" />
      </As>,
    );
    // The words stay, the link goes.
    expect(screen.getByText("Invoices")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Invoices" })).toBeNull();
    unmount();

    render(
      <As modules={["MOD-51"]}>
        <GuideBody blocks={STEPS} chapter="c" from="page" holder="send-invoice" />
      </As>,
    );
    await userEvent.click(screen.getByRole("link", { name: "Invoices" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/finance/invoices");
    expect(readWayBack()).toEqual({ from: "page", id: "send-invoice", step: 2, to: "/finance/invoices" });
  });
});

const FOR_INVOICES: HelpForScreen = {
  route: "/finance/invoices",
  sections: [
    {
      chapter: "finance",
      chapterTitle: "Finance",
      id: "invoices",
      title: "Invoices",
      lead: [{ t: "text", v: "Every invoice you raise." }],
      tasks: [
        { id: "send-invoice", title: "Send an invoice" },
        { id: "credit-invoice", title: "Credit an invoice" },
      ],
      steps: { task: "send-invoice", items: [{ n: 1, inlines: [{ t: "text", v: "Press New Invoice." }] }], more: true },
    },
  ],
  moments: [],
};

describe("the Help panel", () => {
  it("opens beside the screen at the screen in view, and the screen stays usable", async () => {
    vi.mocked(api.getForScreen).mockResolvedValue(FOR_INVOICES);
    const onScreen = vi.fn();
    render(
      <As modules={["MOD-51"]} at="/finance/invoices">
        <button type="button" onClick={onScreen}>
          New Invoice
        </button>
        <HelpPanel />
      </As>,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    act(() => openHelp());
    const panel = await screen.findByRole("dialog", { name: "Help" });
    expect(api.getForScreen).toHaveBeenCalledWith("/finance/invoices", expect.anything());
    expect(await screen.findByText("Every invoice you raise.")).toBeInTheDocument();
    // Steps borrowed from a task are headed by it, and that task is not listed a second time.
    expect(screen.getByRole("heading", { level: 4, name: "Send an invoice" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Send an invoice" })).toBeNull();
    expect(screen.getByRole("link", { name: "Credit an invoice" })).toHaveAttribute("href", "/help?id=credit-invoice");
    expect(screen.getByRole("link", { name: "Open in Help Center" })).toHaveAttribute("href", "/help?id=send-invoice");
    // Side by side: no modal, and a click on the screen lands and leaves Help open.
    expect(panel).not.toHaveAttribute("aria-modal", "true");
    await userEvent.click(screen.getByRole("button", { name: "New Invoice" }));
    expect(onScreen).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("dialog", { name: "Help" })).toBeInTheDocument();
  });

  it("closes on ✕, on Escape and when Praxis AI opens", async () => {
    vi.mocked(api.getForScreen).mockResolvedValue({ route: "/", sections: [], moments: [] });
    render(
      <As modules={[]}>
        <HelpPanel />
      </As>,
    );
    act(() => openHelp());
    await userEvent.click(await screen.findByRole("button", { name: "Close Help" }));
    expect(screen.queryByRole("dialog")).toBeNull();

    act(() => openHelp());
    await screen.findByRole("dialog");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    act(() => openHelp());
    await screen.findByRole("dialog");
    act(() => announceDrawer("ai"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe("Back to Help", () => {
  it("shows on the screen the link opened, with the step, and returns to it", async () => {
    rememberWayBack({ from: "page", id: "send-invoice", step: 4, to: "/finance/invoices" });
    render(
      <As modules={["MOD-51"]} at="/finance/invoices">
        <BackToHelp />
      </As>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Back to Help · Step 4" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/help?id=send-invoice&step=4");
    expect(readWayBack()).toBeNull();
  });

  it("is not shown on another screen, and can be dismissed", async () => {
    rememberWayBack({ from: "panel", id: "send-invoice", step: null, to: "/finance/invoices" });
    const { unmount } = render(
      <As modules={["MOD-51"]} at="/operations/files">
        <BackToHelp />
      </As>,
    );
    expect(screen.queryByRole("button", { name: /Back to Help/ })).toBeNull();
    unmount();

    render(
      <As modules={["MOD-51"]} at="/finance/invoices/8f2c">
        <BackToHelp />
      </As>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Dismiss Back to Help" }));
    expect(screen.queryByRole("button", { name: /Back to Help/ })).toBeNull();
  });
});
