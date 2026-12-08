/**
 * My Security (My Workspace audit, items 66 to 68).
 *
 *   - A failed read of the authenticator, the Quick PIN or the passkeys is an
 *     error with a Retry, never the "off" state it used to be drawn as.
 *   - My Sessions marks the session in use as "This Device", offers no Revoke
 *     on it, names the device, and prints the time as well as the day.
 *   - The revoke confirmations are questions, so sentence case.
 */
import { describe, it, expect, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, apiError, authContextMock, renderScreen } from "@/test/screen-harness";
import { MySecurityPage } from "./my-security";
import { MySessions } from "./sessions";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

const SESSIONS = [
  {
    session_id: "s-here",
    ip: "10.0.0.1",
    user_agent: "Mozilla/5.0 (Windows NT 10.0) Chrome/120",
    device: "Chrome on Windows",
    created_at: "2026-12-08T09:05:00Z",
    last_seen_at: "2026-12-08T14:10:00Z",
    killed_at: null,
    expired: false,
    current: true,
  },
  {
    session_id: "s-phone",
    ip: "10.0.0.2",
    user_agent: "Mozilla/5.0 (iPhone)",
    device: "Safari on iPhone",
    device_label: "Work phone",
    created_at: "2026-12-07T08:00:00Z",
    last_seen_at: "2026-12-07T08:30:00Z",
    killed_at: null,
    expired: false,
    current: false,
  },
];

describe("My Security", () => {
  it("shows a failed read as an error with Retry, not as switched off", async () => {
    renderScreen(<MySecurityPage />, {
      routes: {
        "/auth/2fa": apiError(500, "The authenticator could not be read."),
        "/auth/pin": apiError(500, "The Quick PIN could not be read."),
        "/auth/passkey/credentials": apiError(500, "Your passkeys could not be read."),
        "/sessions/mine": [],
      },
    });
    expect(await screen.findByText("The authenticator could not be read.")).toBeInTheDocument();
    expect(await screen.findByText("The Quick PIN could not be read.")).toBeInTheDocument();
    expect(await screen.findByText("Your passkeys could not be read.")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Retry" })).toHaveLength(3);
    // Not the "off" state: no offer to set up what may well be on.
    expect(screen.queryByRole("button", { name: "Set Up" })).not.toBeInTheDocument();
    expect(screen.queryByText("No passkeys yet.")).not.toBeInTheDocument();
  });

  it("sits under My Workspace with its tabs, like the other sections", async () => {
    renderScreen(<MySecurityPage />, { routes: { "/sessions/mine": [] } });
    expect((await screen.findByRole("banner")).textContent).toMatch(/Hub › My Workspace/);
  });
});

describe("My Sessions", () => {
  it("marks this device, offers no Revoke on it, and names each device", async () => {
    renderScreen(<MySessions />, { routes: { "/sessions/mine": SESSIONS } });
    // DataList draws a table and the phone cards; read the table.
    const table = await screen.findByRole("table");
    const [, here, phone] = within(table).getAllByRole("row");
    expect(within(here).getByText("This Device")).toBeInTheDocument();
    expect(within(here).getByText("Chrome on Windows")).toBeInTheDocument();
    expect(within(here).queryByRole("button", { name: "Revoke" })).not.toBeInTheDocument();
    expect(within(phone).getByText("Work phone")).toBeInTheDocument();
    expect(within(phone).queryByText("This Device")).not.toBeInTheDocument();
    expect(within(phone).getByRole("button", { name: "Revoke" })).toBeInTheDocument();
    // The time, not only the day.
    expect(within(phone).getAllByText(/07 Dec 2026.*\d{2}:\d{2}/).length).toBeGreaterThan(0);
  });

  it("asks before revoking, in sentence case", async () => {
    const user = userEvent.setup();
    renderScreen(<MySessions />, { routes: { "/sessions/mine": SESSIONS } });
    const table = await screen.findByRole("table");
    await user.click(within(table).getByRole("button", { name: "Revoke" }));
    expect(await screen.findByRole("dialog", { name: "Revoke this session?" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Revoke All Others" }));
    expect(await screen.findByRole("dialog", { name: "Revoke all other sessions?" })).toBeInTheDocument();
  });
});
