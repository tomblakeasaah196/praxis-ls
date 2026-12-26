/**
 * Audit Log (Control audit of 15/12/2026).
 *   L-01 the TEST log says that people and access are logged in LIVE;
 *   L-02 Security Events and the Restore Queue read in words, not keys, and the
 *        Restore Queue's rule is behind the ⓘ rather than printed;
 *   L-03 an access review names each person's roles and its decisions in words,
 *        and says that a decision changes nobody's access (S-08 is the owner's).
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
  {
    security_event_id: "e2",
    event_type_key: "role.changed",
    priority: "HIGH",
    module_key: "MOD-67",
    entity_ref: "iam_role:1b6f1c1e-1111-4222-8333-944455556666",
    entity_label: "Customs Declarant",
    created_at: "2026-12-16T09:00:00Z",
  },
  {
    security_event_id: "e3",
    event_type_key: "role.changed",
    priority: "HIGH",
    module_key: "MOD-67",
    entity_ref: "user_capability:2b6f1c1e-1111-4222-8333-944455556666",
    created_at: "2026-12-16T09:05:00Z",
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

  // Found filming Control (16/12/2026): the Event column read "role.changed"
  // and the Record column "Iam role" and "User capability".
  it("says a security event in words, and names its record", async () => {
    const user = userEvent.setup();
    renderScreen(<AuditPage />, { path: "/control/audit", routes: ROUTES });
    await user.click(await screen.findByRole("radio", { name: "Security Events" }));
    expect((await screen.findAllByText("Changed a role")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Customs Declarant").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Person's access").length).toBeGreaterThan(0);
    expect(screen.queryByText("role.changed")).not.toBeInTheDocument();
    expect(screen.queryByText("Iam role")).not.toBeInTheDocument();
    expect(screen.queryByText("User capability")).not.toBeInTheDocument();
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

  it("names roles and decisions in a review, and says a decision is a record (L-03)", async () => {
    const user = userEvent.setup();
    const REVIEW = { review_id: "rv1", name: "Year-End Access Review 2026", created_by: "u1", created_at: "2026-12-15T09:00:00Z", completed_at: null };
    renderScreen(<AuditPage />, {
      path: "/control/audit",
      routes: {
        ...ROUTES,
        "/audit/reviews/rv1": {
          ...REVIEW,
          entries: [
            { entry_id: "e1", user_id: "u2", roles_snapshot: [{ role_id: "r-fin", code: "FINANCE" }], decision: null },
            { entry_id: "e2", user_id: "u3", roles_snapshot: [{ role_id: "r-ops", code: "OPERATIONS" }], decision: "revoked" },
            { entry_id: "e3", user_id: "u4", roles_snapshot: [{ role_id: "r-own", code: "PERSONAL_7B5AFD1F28DF496D" }], decision: null },
          ],
        },
        "/audit/reviews": [REVIEW],
        "/roles": [{ role_id: "r-fin", code: "FINANCE", name: "Finance / Treasury" }],
      },
    });
    await user.click(await screen.findByRole("radio", { name: "Access Reviews" }));
    await user.click((await screen.findAllByText("Year-End Access Review 2026"))[0]);
    expect(await screen.findByText("Finance / Treasury")).toBeInTheDocument();
    expect(screen.getByText("Operations")).toBeInTheDocument();
    // What one person was given alone, never its code.
    expect(screen.getByText("Extra Access")).toBeInTheDocument();
    expect(screen.queryByText(/7b5afd/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/object Object/)).not.toBeInTheDocument();
    expect(screen.getByText("Marked to Remove")).toBeInTheDocument();
    expect(screen.queryByText("revoked")).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Keep" })).toHaveLength(2);
    // No check mark on Mark to Remove: it would read as already done.
    expect(screen.getAllByRole("button", { name: "Mark to Remove" })[0].querySelector("svg")).toBeNull();
    expect(screen.getByRole("button", { name: "Complete Review" })).toBeInTheDocument();
  });
});
