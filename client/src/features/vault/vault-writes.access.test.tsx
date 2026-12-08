/**
 * THE SIGNATURES SCREEN OFFERS A WRITE ONLY TO A ROLE THAT HOLDS IT.
 *
 * One real screen, end to end: Vault › Signatures, looked up on a document that
 * carries one signature and one open external chain. Every write on it is a
 * different grant on MOD-64, because the routes are:
 *
 *   Sign               POST /signatures/internal              requirePermission("MOD-64", "approve")
 *   Revoke             POST /signatures/:id/revoke            requirePermission("MOD-64", "approve")
 *   Send next link     POST /signature-requests/:id/dispatch  requirePermission("MOD-64", "create")
 *   Void               POST /signature-requests/:id/void      requirePermission("MOD-64", "delete")
 *
 * Reading the screen needs `view`, and the reads on it (Verifications, the
 * certificate) stay for everyone who can open it.
 */
import { describe, it, expect, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import type { NavAccess } from "@/lib/nav-access";

// Hoisted above every import below, which is why the screen is imported after.
vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { SignaturesPage } from "./signatures";

const SIGNATURE = {
  signature_id: "sig-1",
  signer_name: "Ada Mbarga",
  signer_role: "Finance Manager",
  status: "VALID",
  signed_at: "2026-11-02T09:00:00Z",
  verify_code: "ABCD-1234",
  assurance_words: "Signed in the app",
  revoked_at: null,
};
const CHAIN = {
  request_id: "req-1",
  status: "SENT",
  signed_count: 1,
  party_count: 2,
  created_at: "2026-11-01T09:00:00Z",
  expires_at: "2026-11-15T09:00:00Z",
};

async function open(access: Partial<NavAccess>, resolved = true) {
  renderScreen(
    <ShellContext.Provider
      value={{
        access: {
          modules: ["MOD-64"],
          groups: [],
          byGroup: {},
          isCeo: false,
          version: "v",
          ...access,
        },
        ready: true,
        resolved,
        prefs: EMPTY_SHELL_PREFS,
        setPrefs: () => {},
        grantNotice: null,
        dismissGrantNotice: () => {},
      }}
    >
      <SignaturesPage />
    </ShellContext.Provider>,
    {
      path: "/vault/signatures",
      routes: {
        "/signatures": [SIGNATURE],
        "/signature-requests": [CHAIN],
      },
    },
  );
  await userEvent.type(screen.getByLabelText("Document Reference"), "invoice:FCT-2026-0001");
  await userEvent.type(screen.getByLabelText("Document Type"), "FINAL_INVOICE");
  await userEvent.click(screen.getByRole("button", { name: "Look up" }));
  // The signature row and the chain are both on screen before anything is asked.
  await screen.findByText("Ada Mbarga");
  await screen.findByRole("heading", { name: "Signature requests" });
}

const button = (name: string) => screen.queryByRole("button", { name });

describe("Signatures: each write follows its own grant on MOD-64", () => {
  it("DRAWS NONE OF THEM for a role that can only read signatures", async () => {
    await open({ actions: {} });
    expect(button("Sign")).not.toBeInTheDocument();
    expect(button("Revoke")).not.toBeInTheDocument();
    expect(button("Send next link")).not.toBeInTheDocument();
    expect(button("Void")).not.toBeInTheDocument();
    // The reads stay.
    expect(button("Verifications")).toBeInTheDocument();
  });

  it("draws Sign and Revoke for `approve`, and not the chain's writes", async () => {
    await open({ actions: { "MOD-64": ["approve"] } });
    expect(button("Sign")).toBeInTheDocument();
    expect(button("Revoke")).toBeInTheDocument();
    expect(button("Send next link")).not.toBeInTheDocument();
    expect(button("Void")).not.toBeInTheDocument();
  });

  it("draws Send next link for `create` and Void for `delete`", async () => {
    await open({ actions: { "MOD-64": ["create", "delete"] } });
    expect(button("Send next link")).toBeInTheDocument();
    expect(button("Void")).toBeInTheDocument();
    expect(button("Sign")).not.toBeInTheDocument();
    expect(button("Revoke")).not.toBeInTheDocument();
  });

  it("is not satisfied by the same actions on a different module", async () => {
    await open({ actions: { "MOD-63": ["create", "delete", "approve"] } });
    expect(button("Sign")).not.toBeInTheDocument();
    expect(button("Void")).not.toBeInTheDocument();
  });

  it("draws them all for the CEO", async () => {
    await open({ isCeo: true, actions: {} });
    expect(button("Sign")).toBeInTheDocument();
    expect(button("Revoke")).toBeInTheDocument();
    expect(button("Send next link")).toBeInTheDocument();
    expect(button("Void")).toBeInTheDocument();
  });
});
