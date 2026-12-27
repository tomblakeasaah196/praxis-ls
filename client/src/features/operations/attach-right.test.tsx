/**
 * Who is offered to attach a document (E2E-105): whoever may add to the vault,
 * and whoever may work on the file the document goes to. The server asks the
 * same question (src/modules/vault/document_vault/document_vault.filing.js).
 */
import { describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import type { NavAccess } from "@/lib/nav-access";
import type { MilestoneInstance } from "@/lib/operations-api";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { DossierDocuments } from "./dossier-documents";
import { MilestoneDocumentDialog } from "./milestone-document";

const FILE = "d-1";
const milestone = {
  milestone_instance_id: "m-1", dossier_id: FILE, status: "IN_PROGRESS", label_en: "Documents Received", label_fr: "Documents reçus",
  required_document: { ref_id: "t-1", code: "BL", name_en: "Bill of Lading", name_fr: "Connaissement" },
} as unknown as MilestoneInstance;

/** What each person holds, as the app tells the screens. */
const PEOPLE: [string, Record<string, string[]>, boolean][] = [
  ["an Operations Officer, who works on files and only reads the vault", { "MOD-29": ["read", "edit"], "MOD-64": ["read"] }, true],
  ["somebody who adds to the vault", { "MOD-29": ["read"], "MOD-64": ["read", "create"] }, true],
  ["somebody who only reads", { "MOD-29": ["read"], "MOD-64": ["read"] }, false],
];

function openAs(actions: Record<string, string[]>, ui: React.ReactElement) {
  const access = { modules: Object.keys(actions), groups: [], byGroup: {}, isCeo: false, version: "v", actions } as unknown as NavAccess;
  return renderScreen(
    <ShellContext.Provider value={{ access, ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {} }}>{ui}</ShellContext.Provider>,
    { routes: {} },
  );
}

describe.each(PEOPLE)("%s", (_who, actions, offered) => {
  it(offered ? "may attach a document while the file is opened" : "is not offered to attach a document to the file", async () => {
    openAs(actions, <DossierDocuments dossierId={FILE} attached={[{ doc_id: "x", name: "packing-list.pdf", type: "Packing List" }]} onAttached={() => {}} />);
    await screen.findByText("packing-list.pdf");
    expect(Boolean(screen.queryByText("Document Type"))).toBe(offered);
  });

  it(offered ? "may add the document a milestone asks for" : "may only say why the milestone's document is missing", async () => {
    openAs(actions, <MilestoneDocumentDialog milestone={milestone} next={null} onClose={() => {}} onDone={() => {}} />);
    await screen.findByRole("button", { name: offered ? "Complete" : "Complete Without It" });
    expect(Boolean(screen.queryByRole("radio", { name: "Add It" }))).toBe(offered);
  });
});
