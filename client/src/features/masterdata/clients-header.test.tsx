/**
 * The Clients and Suppliers headers: one main button, the settings gear, and a
 * `⋮` for the rest.
 *
 * THE DEFECT (14 Dec 2026). The Clients header held To review, Import, Settings
 * and New client in one row. On a 390px phone they overflowed the right edge.
 * Now the row is the main button, an icon-only gear and a `⋮` holding To review
 * and Import. What must not be lost on the way is the thing To review is FOR: a
 * count of client uploads waiting for staff. It stays visible on the `⋮` itself.
 */
import { describe, it, expect, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import {
  apiClientMock,
  authContextMock,
  renderScreen,
} from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());
// The 360 is not under test.
vi.mock("./party-360", () => ({ PartyDossier: () => <p /> }));

import { ClientsPage } from "./client-360";
import { SuppliersPage } from "./suppliers";

const CLIENT = { client_id: "c1", name: "Older Client SARL", registration_status: "ACTIVE" };
const UPLOAD = (id: string) => ({
  client_request_id: id,
  client_id: "c1",
  client_name: CLIENT.name,
  dossier_id: null,
  dossier_ref: null,
  source: "CLIENT",
  kind: "DOCUMENT",
  doc_type_code: "NIU",
  doc_type_en: "Tax certificate",
  doc_type_fr: "Attestation fiscale",
  title: null,
  note: null,
  due_on: null,
  status: "SUBMITTED",
  answer_text: null,
  answer_doc_id: null,
  answer_doc_name: null,
  answered_at: null,
  review_note: null,
  created_at: "2026-12-10T09:00:00Z",
});

const routes = {
  "/clients": [CLIENT],
  "/suppliers": [{ supplier_id: "s1", name: "Total Energies", is_active: true }],
  "/portal/client-requests": [UPLOAD("r1"), UPLOAD("r2")],
};

describe("Clients header", () => {
  it("is the main button, the gear and one ⋮, and nothing else", async () => {
    renderScreen(<ClientsPage />, { routes, path: "/master/clients" });
    await screen.findByText(CLIENT.name);

    const header = screen
      .getByRole("heading", { name: "Clients", level: 1 })
      .closest("header") as HTMLElement;
    const buttons = within(header)
      .getAllByRole("button")
      .map((b) => b.getAttribute("aria-label") ?? b.textContent?.trim());

    // The info button beside the title is not an action. The other three are.
    expect(buttons.filter((n) => n && !/about this page/i.test(n))).toEqual([
      "New Client",
      "Settings",
      "More Actions, 2 waiting",
    ]);
  });

  it("keeps the review queue's count on the ⋮ and opens the queue from the menu", async () => {
    const user = userEvent.setup();
    renderScreen(<ClientsPage />, { routes, path: "/master/clients" });

    const more = await screen.findByRole("button", { name: /more actions, 2 waiting/i });
    expect(more).toHaveTextContent("2");

    await user.click(more);
    const items = screen.getAllByRole("menuitem").map((i) => i.textContent);
    expect(items[0]).toMatch(/^To Review\s*2$/);
    expect(items).toContain("Import");

    await user.click(screen.getByRole("menuitem", { name: /to review/i }));
    expect(await screen.findByRole("dialog", { name: /sent by clients/i })).toBeInTheDocument();
  });

  it("opens Settings from the gear, which has no visible word on it", async () => {
    const user = userEvent.setup();
    renderScreen(<ClientsPage />, { routes, path: "/master/clients" });

    const gear = await screen.findByRole("button", { name: "Settings" });
    expect(gear).toHaveTextContent("");
    await user.click(gear);
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });
});

describe("Suppliers header", () => {
  it("is the main button, the gear and a ⋮ holding Import", async () => {
    const user = userEvent.setup();
    renderScreen(<SuppliersPage />, { routes, path: "/master/suppliers" });

    expect(await screen.findByRole("button", { name: "New Supplier" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Settings" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "More Actions" }));
    expect(screen.getByRole("menuitem", { name: "Import" })).toBeInTheDocument();
    // Suppliers have no portal queue, so no count and no badge.
    expect(screen.queryByRole("menuitem", { name: /to review/i })).toBeNull();
  });
});
