/**
 * Import Clients / Import Suppliers: the preview is what the reviewer decides
 * on, so it is what this pins. A match shows only the empty fields it fills
 * and what it keeps as recorded, a likeness asks which record it is instead of
 * guessing, and the page is axe-clean in the preview.
 */
import { describe, it, expect, vi } from "vitest";
import { screen, fireEvent, waitFor } from "@testing-library/react";
import { choose } from "@/test/choose";
import { axe } from "jest-axe";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { ImportClientsPage, ImportSuppliersPage } from "./import-parties";
import type { PartyImportPreview } from "@/lib/party-import-api";

const PREVIEW: PartyImportPreview = {
  summary: { total: 3, create: 1, fill: 1, unchanged: 0, review: 1, skip: 0, blocked: 0, fields_filled: 1 },
  unknown_headers: [],
  rows: [
    {
      row: 2, action: "fill", party_id: "c-1", name: "ACME SHIPPING SARL", ref: "SLAS-CL-0001",
      changes: [{ key: "phone", column: "Phone", before: null, after: "+237 677 00 00 00" }],
      kept: [{ key: "email", column: "Email", recorded: "accounts@acme.example", file: "new@acme.example" }],
      errors: [], warnings: [], candidates: [],
    },
    {
      row: 3, action: "create", party_id: null, name: "Nouvelle Societe SA", ref: null,
      changes: [{ key: "legal_name", column: "Legal name", before: null, after: "Nouvelle Societe SA" }],
      kept: [], errors: [], warnings: ["No RCCM: the record will list it as missing"], candidates: [],
    },
    {
      row: 4, action: "review", party_id: null, name: "Bolo Transit Cameroun", ref: null,
      changes: [], kept: [], errors: [],
      warnings: ["This looks like BOLO TRANSIT CAMEROUN SARL (similar name (75%), same email). Pick one, or create a new client"],
      candidates: [
        { id: "c-2", name: "BOLO TRANSIT CAMEROUN SARL", ref: "SLAS-CL-0002", status: "ACTIVE", score: 55, reasons: ["Similar name (75%)", "Same email"] },
      ],
    },
  ],
};

async function uploadFile() {
  const view = renderScreen(<ImportClientsPage />, {
    routes: { "/clients/import/preview": PREVIEW },
  });
  const input = view.container.querySelector('input[type="file"]') as HTMLInputElement;
  const file = new File(["PK"], "clients.xlsx", {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  fireEvent.change(input, { target: { files: [file] } });
  await screen.findByRole("button", { name: /^Load \d+ Rows$/ });
  return view;
}

describe("Import Clients", () => {
  it("opens on the template and the upload, with nothing to load yet", () => {
    renderScreen(<ImportClientsPage />);
    expect(screen.getByRole("heading", { level: 1, name: /Import Clients/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Download Template" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Load / })).toBeNull();
  });

  it("shows a match as the empty field it fills, and what it keeps as recorded", async () => {
    await uploadFile();
    // A likeness exists, so the page opens filtered to it; widen to All.
    fireEvent.click(screen.getByRole("radio", { name: "All" }));
    expect(await screen.findByText("Phone")).toBeInTheDocument();
    expect(screen.getByText("+237 677 00 00 00")).toBeInTheDocument();
    expect(screen.getByText("1 kept as recorded")).toBeInTheDocument();
    expect(screen.getByText("accounts@acme.example")).toBeInTheDocument();
  });

  it("asks which record a likeness is, and counts it once chosen", async () => {
    await uploadFile();
    const pick = await screen.findByRole("combobox", { name: "Which record is row 4" });
    expect(screen.getByRole("button", { name: "Load 2 Rows" })).toBeInTheDocument();
    choose(pick, "c-2");
    await waitFor(() => expect(screen.getByRole("button", { name: "Load 3 Rows" })).toBeInTheDocument());
  });

  it("has no accessibility violations in the preview", async () => {
    const { container } = await uploadFile();
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe("Import Suppliers", () => {
  it("speaks of suppliers", () => {
    renderScreen(<ImportSuppliersPage />);
    expect(screen.getByRole("heading", { level: 1, name: /Import Suppliers/ })).toBeInTheDocument();
  });
});
