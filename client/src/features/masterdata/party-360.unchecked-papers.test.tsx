/**
 * A client whose required papers nobody has checked (owner, 31/12/2026, D16, PPL-29).
 *
 * Its page says so, live or not, and Activate answers with the list of what to
 * put right, each paper a link to the Documents tab where it is verified.
 */
import { describe, it, expect, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import * as apiClient from "@/lib/api-client";
import { PartyDossier } from "./party-360";

const RCCM = "Business Licence / RCCM not checked yet";
const UNCHECKED = { flag_id: "f1", rule_key: "party.doc_unchecked", severity: "WARN", onboarding: true, message: RCCM };

const dossier = (registration_status: string, compliance_state: string, flags: unknown[]) => ({
  party: {
    client_id: "c1", name: "Example Services", legal_name: "Example Services SA", ref: "CLI-001", is_active: true,
    country_code: "CM", compliance_state, registration_status, verification_status: null, hard_blocked_at: null,
  },
  kpis: {
    outstanding: 0, overdue: 0, oldest_due_date: null, credit_limit: 0, credit_available: 0, ytd_revenue: 0, dossiers_in_progress: 0,
    aging: { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0 },
  },
  compliance: { compliance_state, can_verify: false, flags },
  gl_parity: { ok: true, ledger: 0, subledger: 0, delta: 0 },
  contacts: [], addresses: [], banks: [], documents: [], registrations: [], beneficial_owners: [], dossiers: [],
  invoices: [], receipts: [], advances: [], aliases: [], duplicate_candidates: [], pending_changes: [],
});

const mount = (status: string, state: string, flags: unknown[]) =>
  renderScreen(<PartyDossier kind="client" partyId="c1" onEdit={() => {}} />, {
    routes: { "/clients/c1/360": dossier(status, state, flags), "/party-document-types": [] },
  });

const documentsOpen = async () => expect(await screen.findByText("KYC / Compliance Documents")).toBeInTheDocument();

describe("a client whose papers nobody has checked", () => {
  it.each([["DRAFT", "ONBOARDING"], ["ACTIVE", "WARN"]])("%s: says Papers Not Checked Yet, names them, and opens Documents", async (status, state) => {
    const user = userEvent.setup();
    mount(status, state, [UNCHECKED]);
    const pill = await screen.findByRole("button", { name: "Papers Not Checked Yet" });
    expect(pill).toHaveAttribute("title", RCCM);
    expect(screen.queryByText("Warn")).toBeNull();
    await user.click(pill);
    await documentsOpen();
  });

  it("says nothing once they are checked", async () => {
    mount("ACTIVE", "OK", []);
    await screen.findAllByText("Example Services SA");
    expect(screen.queryByText("Papers Not Checked Yet")).toBeNull();
  });
});

describe("Activate refused", () => {
  it("lists what to put right, each paper a link to Documents, the rest in words", async () => {
    const user = userEvent.setup();
    const read = apiClient.tenant;
    vi.spyOn(apiClient, "tenant").mockImplementation((async (path: string, init?: { method?: string }) => {
      if (init?.method && init.method !== "GET")
        throw new apiClient.ApiError("ACTIVATION_REQUIREMENTS_MISSING", "Cannot activate this client yet.", 422, {
          registration_status: ["Legal name not set", RCCM, "Tax Certificate expired"],
          papers: [{ message: RCCM, reason: "unchecked" }, { message: "Tax Certificate expired", reason: "expired" }],
        } as never);
      return read(path, init as never);
    }) as typeof apiClient.tenant);
    mount("DRAFT", "ONBOARDING", []);

    await user.click(await screen.findByRole("button", { name: "Client Actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Activate" }));

    const refusal = await screen.findByRole("alert");
    expect(refusal).toHaveTextContent("This client cannot be activated yet. Put these right first:");
    expect(within(refusal).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Legal name not set", RCCM, "Tax Certificate expired"]);
    expect(within(refusal).getAllByRole("button").map((b) => b.textContent)).toEqual([RCCM, "Tax Certificate expired"]);

    await user.click(within(refusal).getByRole("button", { name: RCCM }));
    await documentsOpen();
  });
});
