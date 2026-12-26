/**
 * Activate's refusal does not outlive the record it described (filming 15/12/2026).
 *
 * Activate on a draft refuses and names what is missing above the page. The operator then fixes
 * each item: a legal name through Edit, a paper on Documents. Both reload the record, and the
 * refusal stayed printed above it, still saying "Legal name not set" after the name was saved.
 * Only the next button pressed in the panel cleared it. A refusal now goes once the record
 * it was about is read again.
 */
import { describe, it, expect, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import {
  apiClientMock,
  authContextMock,
  renderScreen,
} from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import * as apiClient from "@/lib/api-client";
import { useReadAgain } from "@/lib/use-resource";
import { PartyDossier } from "./party-360";

const DRAFT_360 = {
  party: {
    client_id: "c1",
    name: "Mbanga Fruits",
    legal_name: null,
    ref: "CLI-007",
    is_active: false,
    country_code: "CM",
    compliance_state: "OK",
    registration_status: "DRAFT",
    verification_status: null,
    hard_blocked_at: null,
  },
  kpis: {
    outstanding: 0, overdue: 0, oldest_due_date: null, credit_limit: 0, credit_available: 0,
    ytd_revenue: 0, dossiers_in_progress: 0,
    aging: { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0 },
  },
  compliance: { compliance_state: "OK", can_verify: false, flags: [] },
  gl_parity: { ok: true, ledger: 0, subledger: 0, delta: 0 },
  contacts: [], addresses: [], banks: [], documents: [], registrations: [], beneficial_owners: [],
  dossiers: [], invoices: [], receipts: [], advances: [], aliases: [], duplicate_candidates: [],
  pending_changes: [],
};

const REFUSAL = "Cannot activate: Legal name not set.";

/** The page around the dossier: saving an edit reads everything on screen again. */
function Page() {
  const readAgain = useReadAgain();
  return (
    <>
      <button type="button" onClick={() => void readAgain()}>Saved elsewhere</button>
      <PartyDossier kind="client" partyId="c1" onEdit={() => {}} />
    </>
  );
}

describe("PartyDossier: Activate's refusal", () => {
  it("is shown when Activate refuses, and gone once the record is read again", async () => {
    const user = userEvent.setup();
    const readThrough = apiClient.tenant;
    let legalName: string | null = null;
    vi.spyOn(apiClient, "tenant").mockImplementation((async (path: string, init?: { method?: string }) => {
      if (path === "/clients/c1/360" && legalName) return { ...DRAFT_360, party: { ...DRAFT_360.party, legal_name: legalName } };
      if (init?.method && init.method !== "GET") throw new apiClient.ApiError("CLIENT_NOT_READY", REFUSAL, 422);
      return readThrough(path, init as never);
    }) as typeof apiClient.tenant);

    renderScreen(<Page />, {
      routes: { "/clients/c1/360": DRAFT_360, "/party-document-types": [] },
    });

    await user.click(await screen.findByRole("button", { name: "Client Actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Activate" }));
    expect(await screen.findByText(REFUSAL)).toBeInTheDocument();

    legalName = "Mbanga Fruits SARL";
    await user.click(screen.getByRole("button", { name: "Saved elsewhere" }));
    await waitFor(() => expect(screen.queryByText(REFUSAL)).toBeNull());
  });
});
