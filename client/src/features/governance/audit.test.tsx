/**
 * Audit Log (Control audit of 15/12/2026).
 *   L-01 the TEST log says that people and access are logged in LIVE;
 *   L-02 Security Events and the Restore Queue read in words, not keys, and the
 *        Restore Queue's rule is behind the ⓘ rather than printed.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { tokenStore } from "@/lib/token-store";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { AuditPage } from "./audit";

const EVENTS = [
  {
    security_event_id: "e1",
    event_type_key: "app_user.role_changed",
    priority: "HIGH",
    module_key: "MOD-67",
    entity_ref: "app_user:0b6f1c1e-1111-4222-8333-944455556666",
    created_at: "2026-12-15T09:00:00Z",
  },
];
const ROUTES = { "/audit/events": EVENTS, "/audit/soft-deletes": [], "/audit/reviews": [], "/audit": [] };

afterEach(() => tokenStore.setEnv("live"));

describe("Audit Log", () => {
  it("names the module and the record on a security event, never their keys (L-02)", async () => {
    const user = userEvent.setup();
    renderScreen(<AuditPage />, { path: "/control/audit", routes: ROUTES });
    await user.click(await screen.findByRole("radio", { name: "Security Events" }));
    expect((await screen.findAllByText("High")).length).toBeGreaterThan(0);
    expect(screen.queryByText("MOD-67")).not.toBeInTheDocument();
    expect(screen.queryByText(/app_user:0b6f1c1e/)).not.toBeInTheDocument();
  });

  it("keeps the Restore Queue's rule behind the ⓘ (L-02)", async () => {
    const user = userEvent.setup();
    renderScreen(<AuditPage />, { path: "/control/audit", routes: ROUTES });
    await user.click(await screen.findByRole("radio", { name: "Restore Queue" }));
    expect(await screen.findByRole("button", { name: /About the Restore Queue/ })).toBeInTheDocument();
  });

  it("says on the TEST log that people and access are in the LIVE log (L-01)", async () => {
    tokenStore.setEnv("sandbox");
    renderScreen(<AuditPage />, { path: "/control/audit", routes: ROUTES });
    expect(await screen.findByText("This is the TEST log.")).toBeInTheDocument();
  });

  it("says nothing of the kind in LIVE", async () => {
    renderScreen(<AuditPage />, { path: "/control/audit", routes: ROUTES });
    await screen.findAllByText("Audit Log");
    expect(screen.queryByText("This is the TEST log.")).not.toBeInTheDocument();
  });
});
