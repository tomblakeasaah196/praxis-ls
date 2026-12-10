/**
 * An avatar on the Organisation chart: one surface at a time.
 *
 * WHAT THIS PINS. The avatar's tooltip (name, post, Head) and its card (opened
 * by a tap or click) hang off the same button, and on a phone they opened
 * together: the card, and the name on top of it (5 Dec 2026, "the hover
 * overlaps with the click"). The tooltip must never open where there is no
 * hover, never while the card is open, and not straight after the card closes,
 * when Radix hands focus back to the avatar.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import type { OrgPerson } from "@/lib/org-chart-api";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());
// The card's own read stays in flight: these tests are about the tooltip and the ring.
vi.mock("@/lib/org-chart-api", async () => ({
  ...(await vi.importActual<typeof import("@/lib/org-chart-api")>("@/lib/org-chart-api")),
  fetchOrgPersonCard: () => new Promise(() => {}),
}));

import { OrgAvatar } from "./org-avatar";

const PERSON: OrgPerson = {
  employee_id: "p-1",
  full_name: "Amina Ndongo",
  job_title: "Managing Director",
  staff_no: "SL-001",
  status: "ACTIVE",
  has_account: true,
  scope_id: null,
  reports_to: null,
};

/** A device with no hover: a phone or a tablet. */
function stubNoHover() {
  vi.stubGlobal(
    "matchMedia",
    (query: string): MediaQueryList =>
      ({
        matches: query.includes("hover: none"),
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
        onchange: null,
      }) as MediaQueryList,
  );
}

afterEach(() => vi.unstubAllGlobals());

const avatar = () => screen.getByRole("button", { name: "Amina Ndongo, Managing Director" });

describe("OrgAvatar tooltip and card", () => {
  it("opens the card alone on a device with no hover", async () => {
    stubNoHover();
    const user = userEvent.setup();
    renderScreen(<OrgAvatar person={PERSON} isHead />);
    await user.click(avatar());
    expect(await screen.findByRole("dialog", { name: "Amina Ndongo" })).toBeInTheDocument();
    // Give the tooltip's own timers every chance to fire.
    await new Promise((r) => setTimeout(r, 450));
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("names the person on hover with a mouse", async () => {
    const user = userEvent.setup();
    renderScreen(<OrgAvatar person={PERSON} isHead />);
    await user.hover(avatar());
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Managing Director");
  });

  it("closes the tooltip when the card opens, and keeps it shut while the card is open", async () => {
    const user = userEvent.setup();
    renderScreen(<OrgAvatar person={PERSON} />);
    await user.hover(avatar());
    await screen.findByRole("tooltip");
    await user.click(avatar());
    expect(await screen.findByRole("dialog", { name: "Amina Ndongo" })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("tooltip")).not.toBeInTheDocument());
    // The card is a modal dialog since 10 Dec 2026: the avatar is behind it and
    // cannot be pointed at, so nothing can reopen the name over the card.
    expect(screen.queryByRole("button", { name: "Amina Ndongo, Managing Director" })).not.toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 450));
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("does not reopen the tooltip when the card closes and focus returns to the avatar", async () => {
    const user = userEvent.setup();
    renderScreen(<OrgAvatar person={PERSON} />);
    await user.click(avatar());
    await screen.findByRole("dialog", { name: "Amina Ndongo" });
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });
});

describe("OrgAvatar ring", () => {
  /** The disc or photo inside the avatar's button: the element that wears the ring. */
  const disc = () => avatar().firstElementChild as HTMLElement;

  it("rings a department head in the tenant's own colour, and a larger disc", () => {
    renderScreen(<OrgAvatar person={PERSON} isHead />);
    expect(disc()).toHaveClass("ring-2", "ring-primary", "h-10", "w-10");
    expect(disc()).not.toHaveClass("ring-brand-blue");
  });

  it("rings everyone else in blue", () => {
    renderScreen(<OrgAvatar person={PERSON} />);
    expect(disc()).toHaveClass("ring-2", "ring-brand-blue", "h-9", "w-9");
    expect(disc()).not.toHaveClass("ring-primary");
  });

  it("rings a photo the same way as initials", () => {
    renderScreen(<OrgAvatar person={{ ...PERSON, avatar_ref: "/media/amina.jpg" }} />);
    expect(disc().tagName).toBe("IMG");
    expect(disc()).toHaveClass("ring-2", "ring-brand-blue");
  });
});
