/**
 * THE DOCUMENT'S SIGNATURES OFFER REVOKE ONLY TO A ROLE THAT HOLDS IT.
 *
 * The Signatures tab went in the Configure round (CFG-03, 10/12/2026): its
 * lookup by reference is the library's own search, and what it showed is now
 * beside the open document. Its one write there, Revoke, is
 * `POST /signatures/:id/revoke`, requirePermission("MOD-64", "approve").
 * Signing and the external chain stay on the record's own screen.
 */
import { describe, it, expect, vi } from "vitest";
import { screen } from "@testing-library/react";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import type { NavAccess } from "@/lib/nav-access";
import type { LibraryRow } from "@/lib/document-library-api";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { DocumentSignatures } from "./document-panel";

const ROW = {
  doc_id: "doc-1",
  entity_ref: "final_invoice:11111111-1111-4111-8111-111111111111",
  signed: true,
} as unknown as LibraryRow;

const SIGNATURE = {
  signature_id: "sig-1",
  document_vault_id: "doc-1",
  signer_name: "Ada Mbarga",
  signer_role: "Finance Manager",
  status: "VALID",
  signed_at: "2026-11-02T09:00:00Z",
  verify_code: "ABCD-1234",
  assurance_words: "Signed in the app",
  revoked_at: null,
};
const OTHER_VERSION = { ...SIGNATURE, signature_id: "sig-2", document_vault_id: "doc-0", signer_name: "Old Signer" };

async function open(access: Partial<NavAccess>) {
  renderScreen(
    <ShellContext.Provider
      value={{
        access: { modules: ["MOD-64"], groups: [], byGroup: {}, isCeo: false, version: "v", ...access },
        ready: true,
        resolved: true,
        prefs: EMPTY_SHELL_PREFS,
        setPrefs: () => {},
        grantNotice: null,
        dismissGrantNotice: () => {},
      }}
    >
      <DocumentSignatures row={ROW} />
    </ShellContext.Provider>,
    { path: "/library/documents", routes: { "/signatures": [SIGNATURE, OTHER_VERSION] } },
  );
  await screen.findByText("Ada Mbarga");
}

const revoke = () => screen.queryByRole("button", { name: "Revoke" });

describe("a document's signatures", () => {
  it("shows who signed, and not a signature on another version of the file", async () => {
    await open({ actions: {} });
    expect(screen.getByText("ABCD-1234")).toBeInTheDocument();
    expect(screen.queryByText("Old Signer")).not.toBeInTheDocument();
  });

  it("offers no Revoke to a role that can only read", async () => {
    await open({ actions: {} });
    expect(revoke()).not.toBeInTheDocument();
  });

  it("offers Revoke for `approve` on the vault", async () => {
    await open({ actions: { "MOD-64": ["approve"] } });
    expect(revoke()).toBeInTheDocument();
  });

  it("is not satisfied by the same action on a different module", async () => {
    await open({ actions: { "MOD-63": ["approve"] } });
    expect(revoke()).not.toBeInTheDocument();
  });
});
