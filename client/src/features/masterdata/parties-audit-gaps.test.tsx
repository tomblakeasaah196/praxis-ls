/**
 * Rows of the parties audit (14/12/2026) that had a fix and no test.
 *
 *   L-02  an empty register and a search that matched nothing say different
 *         things.
 *   F-02  a button inside a form does not submit it unless it asks to.
 *   F-09  Credit Limit names the company's own currency, not a fixed XAF.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import {
  apiClientMock,
  authContextMock,
  renderScreen,
} from "@/test/screen-harness";
import { Button } from "@/components/ui/button";

const server = vi.hoisted(() => ({ clients: [] as unknown[], base: "XAF" }));

vi.mock("@/lib/api-client", async () => {
  const base = await apiClientMock();
  return {
    ...base,
    tenant: async (path: string) => {
      if (path === "/currencies") return [{ code: server.base, is_base: true }];
      if (path === "/clients") return server.clients;
      return base.tenant(path);
    },
    tenantPaged: async (path: string) =>
      path.startsWith("/clients?")
        ? { data: server.clients, total: server.clients.length }
        : base.tenantPaged(path),
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());
vi.mock("./party-360", () => ({
  PartyDossier: ({ partyId }: { partyId: string }) => <p>{partyId}</p>,
}));

import { ClientsPage } from "./client-360";
import { ClientForm } from "./clients";

beforeEach(() => {
  server.clients = [];
  server.base = "XAF";
});

describe("L-02 empty register versus empty search", () => {
  it("an empty company reads No clients yet; a search that matched nothing names the search", async () => {
    const user = userEvent.setup();
    renderScreen(<ClientsPage />, { path: "/master/clients" });
    expect(await screen.findByText("No clients yet")).toBeInTheDocument();
    await user.type(
      screen.getByRole("searchbox", { name: "Search Clients" }),
      "Kribi",
    );
    expect(
      await screen.findByText(
        "No client matches “Kribi”.",
        {},
        { timeout: 3000 },
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("No clients yet")).toBeNull();
  });
});

describe("F-02 a button in a form is not a submit", () => {
  it("pressing a plain Button inside a form submits nothing", () => {
    const submitted = vi.fn((e: { preventDefault: () => void }) =>
      e.preventDefault(),
    );
    render(
      <form onSubmit={submitted}>
        <Button>Change</Button>
        <Button type="submit">Save</Button>
      </form>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    expect(submitted).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(submitted).toHaveBeenCalledTimes(1);
  });
});

describe("F-09 Credit Limit is in the company's currency", () => {
  it("names the base currency the company set", async () => {
    server.base = "XOF";
    renderScreen(
      <ClientForm row={null} onClose={() => {}} onSaved={() => {}} />,
    );
    expect(
      await screen.findByText(/Credit Limit \(XOF\)/, {}, { timeout: 3000 }),
    ).toBeInTheDocument();
  });
});
