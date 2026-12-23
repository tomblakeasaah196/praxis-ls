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
  apiError,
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
    // No account opening is waiting here, so the queue opens on what clients sent.
    const dialog = await screen.findByRole("dialog", { name: /to review/i });
    expect(within(dialog).getByText(/sent through their portal/i)).toBeInTheDocument();
  });

  it("counts signed account opening forms in To Review and opens on them", async () => {
    const user = userEvent.setup();
    renderScreen(<ClientsPage />, {
      routes: {
        ...routes,
        "/client-applications/count": { open: 1 },
        "/client-applications": [
          {
            client_application_id: "a1", ref: "AO-2026-0001", status: "SUBMITTED", language: "fr",
            company_name: "Massomba Trading SAS", country_code: "FR", signatory_name: "T. Massomba",
            signatory_email: "t@example.com", entity_id: "e1", entity_name: "Smart LS UG", client_id: "c9",
            revision: 1, possible_matches: [], signed_at: "2026-12-18T09:00:00Z", submitted_at: "2026-12-18T09:00:00Z",
            returned_at: null, decided_at: null, created_at: "2026-12-18T08:50:00Z",
          },
        ],
      },
      path: "/master/clients",
    });

    const more = await screen.findByRole("button", { name: /more actions, 3 waiting/i });
    await user.click(more);
    const items = screen.getAllByRole("menuitem").map((i) => i.textContent);
    expect(items[0]).toMatch(/^To Review\s*3$/);
    expect(items).toContain("Account Opening Form");

    await user.click(screen.getByRole("menuitem", { name: /to review/i }));
    const dialog = await screen.findByRole("dialog", { name: /to review/i });
    expect(await within(dialog).findByText("Massomba Trading SAS")).toBeInTheDocument();
    expect(within(dialog).getByText("To Decide")).toBeInTheDocument();
  });

  it.each([
    ["on the account openings when nothing waits on either side", {}, /account opening forms companies signed/i],
    [
      "on what clients sent for someone who cannot open the account openings",
      { "/client-applications/count": apiError(403, "Not allowed") },
      /sent through their portal/i,
    ],
  ])("opens To Review %s", async (_when, more, words) => {
    const user = userEvent.setup();
    renderScreen(<ClientsPage />, {
      routes: { ...routes, "/portal/client-requests": [], ...more },
      path: "/master/clients",
    });
    await screen.findByText(CLIENT.name);
    await user.click(screen.getByRole("button", { name: "More Actions" }));
    await user.click(screen.getByRole("menuitem", { name: /to review/i }));
    const dialog = await screen.findByRole("dialog", { name: /to review/i });
    expect(within(dialog).getByText(words)).toBeInTheDocument();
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
