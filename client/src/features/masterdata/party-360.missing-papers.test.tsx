/**
 * The client 360's header names a missing paper in amber (live QA 08/12/2026,
 * OUT-4b).
 *
 * A client activated before its tax certificate was uploaded showed a red
 * "Escalated" pill while the Compliance card listed nothing escalated. The
 * engine now rolls a live party's missing paper up to WARN; this pins what the
 * header says about it: "Documents Missing", amber, with the paper named, and
 * never "Escalated" or the bare enum "Warn".
 */
import { describe, it, expect, vi } from "vitest";
import { screen } from "@testing-library/react";

import {
  apiClientMock,
  authContextMock,
  renderScreen,
} from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { PartyDossier } from "./party-360";

/** Minimal client 360 — enough for the shell, the tab bar and each panel. */
const CLIENT_360 = {
  party: {
    client_id: "c1",
    name: "Bolloré Transport & Logistics",
    legal_name: "Bolloré Transport & Logistics SA",
    ref: "CLI-001",
    is_active: true,
    country_code: "CM",
    compliance_state: "OK",
    registration_status: "ACTIVE",
    verification_status: "VERIFIED",
    hard_blocked_at: null,
  },
  kpis: {
    outstanding: 0,
    overdue: 0,
    oldest_due_date: null,
    credit_limit: 5_000_000,
    credit_available: 5_000_000,
    ytd_revenue: 0,
    dossiers_in_progress: 0,
    aging: { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0 },
  },
  compliance: { compliance_state: "OK", can_verify: false, flags: [] },
  gl_parity: { ok: true, ledger: 0, subledger: 0, delta: 0 },
  contacts: [],
  addresses: [],
  banks: [],
  documents: [],
  registrations: [],
  beneficial_owners: [],
  dossiers: [],
  invoices: [],
  receipts: [],
  advances: [],
  aliases: [],
  duplicate_candidates: [],
  pending_changes: [],
};

const MISSING = {
  flag_id: "f1",
  rule_key: "party.doc_missing",
  severity: "WARN",
  onboarding: true,
  message: "Missing Attestation de conformité fiscale",
};

const mount = (compliance_state: string, flags: unknown[]) =>
  renderScreen(<PartyDossier kind="client" partyId="c1" onEdit={() => {}} />, {
    routes: {
      "/clients/c1/360": {
        ...CLIENT_360,
        party: { ...CLIENT_360.party, compliance_state, verification_status: null },
        compliance: { compliance_state, can_verify: false, flags },
      },
      "/party-document-types": [],
    },
  });

describe("PartyDossier header: a live client's missing paper", () => {
  it("reads Documents Missing, amber, and names the paper", async () => {
    mount("WARN", [MISSING]);
    const pill = await screen.findByText("Documents Missing");
    expect(pill.className).toMatch(/warn/);
    expect(
      screen.getByTitle("Missing Attestation de conformité fiscale"),
    ).toBeInTheDocument();
    expect(screen.queryByText("Escalated")).toBeNull();
    expect(screen.queryByText("Warn")).toBeNull();
  });

  it("keeps the ordinary label for a warning that is not a missing paper", async () => {
    mount("WARN", [
      { flag_id: "f2", rule_key: "party.doc_expiring", severity: "WARN", message: "ACF expires in 12d" },
    ]);
    expect((await screen.findAllByText("Warn")).length).toBeGreaterThan(0);
    expect(screen.queryByText("Documents Missing")).toBeNull();
  });
});

describe("PartyDossier header: a declared No NIU (OUT-4a)", () => {
  it("says No NIU where the NIU would be, so it reads as a choice", async () => {
    renderScreen(<PartyDossier kind="client" partyId="c1" onEdit={() => {}} />, {
      routes: {
        "/clients/c1/360": {
          ...CLIENT_360,
          party: { ...CLIENT_360.party, niu: null, no_niu: true },
        },
        "/party-document-types": [],
      },
    });
    expect(await screen.findByText(/CLI-001 · No NIU/)).toBeInTheDocument();
  });
});
