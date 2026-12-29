/**
 * Create Client lands on the client just created.
 *
 * Live QA, 08/12/2026 (OUT-6): after Create Client the page stayed on the
 * client that had been open before, so the operator had to find the new one in
 * the list to add its papers and activate it. The owner's decision: open the
 * new client's 360 straight away.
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

const OLD = { client_id: "c-old", name: "Older Client SARL", registration_status: "ACTIVE" };
const NEW = { client_id: "c-new", name: "New Client SA", registration_status: "DRAFT" };

const server = vi.hoisted(() => ({ clients: [] as unknown[], posted: 0 }));

vi.mock("@/lib/api-client", async () => {
  const base = await apiClientMock();
  return {
    ...base,
    tenant: async (path: string, opts?: { method?: string; body?: unknown }) => {
      if (path === "/clients" && opts?.method === "POST") {
        server.posted += 1;
        server.clients = [...server.clients, NEW];
        return NEW;
      }
      if (path === "/clients") return server.clients;
      // A focused client that is not on the page is fetched on its own (X-01).
      const one = path.match(/^\/clients\/([^/?]+)$/);
      if (one) return (server.clients as { client_id: string }[]).find((c) => c.client_id === one[1]);
      return base.tenant(path);
    },
    // The list pages from the server (X-01).
    tenantPaged: async (path: string) =>
      path.startsWith("/clients?")
        ? { data: server.clients, total: server.clients.length }
        : base.tenantPaged(path),
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());
// The 360 itself is not under test: a stub that names which client it shows.
vi.mock("./party-360", () => ({
  PartyDossier: ({ partyId }: { partyId: string }) => (
    <p data-testid="dossier">{partyId}</p>
  ),
}));

import { ClientsPage } from "./client-360";

function LocationProbe() {
  const loc = useLocation();
  return <output data-testid="loc">{loc.pathname + loc.search}</output>;
}

beforeEach(() => {
  server.clients = [OLD];
  server.posted = 0;
});

describe("Create Client", () => {
  it("opens the new client instead of staying on the one open before", async () => {
    const user = userEvent.setup();
    renderScreen(
      <>
        <ClientsPage />
        <LocationProbe />
      </>,
      { path: `/master/clients?focus=${OLD.client_id}` },
    );

    await user.click(await screen.findByRole("button", { name: /new client/i }));
    await user.type(await screen.findByPlaceholderText("Acme SA"), NEW.name);
    // The seeded policy requires the company phone (13900); the form now says
    // so at the box before it submits (F-01).
    await user.type(screen.getByLabelText(/^Phone/), "+237690000000");
    await user.click(screen.getByRole("button", { name: /create client/i }));

    await waitFor(() => expect(server.posted).toBe(1));
    await waitFor(() =>
      expect(screen.getByTestId("loc")).toHaveTextContent(`focus=${NEW.client_id}`),
    );
    await waitFor(() =>
      expect(screen.getByTestId("dossier")).toHaveTextContent(NEW.client_id),
    );
  });

  it("says at its own box what is wrong with the first contact, before anything is sent (PPL-23)", async () => {
    const user = userEvent.setup();
    renderScreen(<ClientsPage />, { path: "/master/clients" });
    await user.click(await screen.findByRole("button", { name: /new client/i }));
    await user.type(await screen.findByPlaceholderText("Acme SA"), NEW.name);
    await user.type(screen.getByLabelText(/^Phone/), "+237690000000");
    await user.type(screen.getByLabelText(/^Contact Name/), "Awa Njoya");
    const email = screen.getByLabelText(/^Contact Email/);
    await user.type(email, "awa@client");
    await user.click(screen.getByRole("button", { name: /create client/i }));
    await waitFor(() => expect(email).toHaveAccessibleDescription("Enter a valid email address."));
    // The form is long and the button at its foot: the mistake comes to the person.
    await waitFor(() => expect(email).toHaveFocus());
    expect(server.posted).toBe(0);

    await user.type(email, ".cm");
    await user.click(screen.getByRole("button", { name: /create client/i }));
    await waitFor(() => expect(server.posted).toBe(1));
  });
});
