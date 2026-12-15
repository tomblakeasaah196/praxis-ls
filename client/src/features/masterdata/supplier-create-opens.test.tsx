/**
 * L-03 (parties audit, 14/12/2026): Create Supplier left the page on the
 * supplier that was open before; Clients already opened the new record
 * (OUT-6). Suppliers now does the same.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLocation } from "react-router-dom";

import {
  apiClientMock,
  authContextMock,
  renderScreen,
} from "@/test/screen-harness";

const OLD = { supplier_id: "s-old", name: "Older Supplier SARL", is_active: true, registration_status: "ACTIVE" };
const NEW = { supplier_id: "s-new", name: "New Supplier SA", is_active: false, registration_status: "DRAFT" };

const server = vi.hoisted(() => ({ suppliers: [] as unknown[], posted: 0 }));

vi.mock("@/lib/api-client", async () => {
  const base = await apiClientMock();
  return {
    ...base,
    tenant: async (path: string, opts?: { method?: string; body?: unknown }) => {
      if (path === "/suppliers" && opts?.method === "POST") {
        server.posted += 1;
        server.suppliers = [...server.suppliers, NEW];
        return NEW;
      }
      if (path === "/suppliers") return server.suppliers;
      const one = path.match(/^\/suppliers\/([^/?]+)$/);
      if (one) return (server.suppliers as { supplier_id: string }[]).find((s) => s.supplier_id === one[1]);
      return base.tenant(path);
    },
    tenantPaged: async (path: string) =>
      path.startsWith("/suppliers?")
        ? { data: server.suppliers, total: server.suppliers.length }
        : base.tenantPaged(path),
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());
vi.mock("./party-360", () => ({
  PartyDossier: ({ partyId }: { partyId: string }) => <p data-testid="dossier">{partyId}</p>,
}));

import { SuppliersPage } from "./suppliers";

function LocationProbe() {
  const loc = useLocation();
  return <output data-testid="loc">{loc.pathname + loc.search}</output>;
}

beforeEach(() => {
  server.suppliers = [OLD];
  server.posted = 0;
});

describe("Create Supplier", () => {
  it("opens the new supplier instead of staying on the one open before", async () => {
    const user = userEvent.setup();
    renderScreen(
      <>
        <SuppliersPage />
        <LocationProbe />
      </>,
      { path: `/master/suppliers?focus=${OLD.supplier_id}` },
    );
    await user.click(await screen.findByRole("button", { name: /new supplier/i }));
    await user.type(await screen.findByPlaceholderText("Bolloré Transport SA"), NEW.name);
    await user.click(screen.getByRole("button", { name: /create supplier/i }));
    await waitFor(() => expect(server.posted).toBe(1), { timeout: 5000 });
    await waitFor(() => expect(screen.getByTestId("loc")).toHaveTextContent(`${NEW.supplier_id}`));
    await waitFor(() => expect(screen.getByTestId("dossier")).toHaveTextContent(NEW.supplier_id));
  });
});
