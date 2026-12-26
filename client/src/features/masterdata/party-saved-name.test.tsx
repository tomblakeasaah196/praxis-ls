/**
 * The name is there when the message appears (PPL-08).
 *
 * The register said "Client saved" as soon as the server answered, and read the
 * list and the open 360 again only after that. For a moment the message stood
 * over the old name, and people saved a second time. Here the second read is
 * held back: nothing may be said until it has landed, on the edit form and on
 * the 360's own buttons.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

const server = vi.hoisted(() => ({
  name: "Old Name SARL",
  hold: null as Promise<void> | null,
}));

vi.mock("@/lib/api-client", async () => {
  const base = await apiClientMock();
  const row = () => ({
    client_id: "c1",
    name: server.name,
    legal_name: server.name,
    country_code: "CM",
    client_type: "COMPANY",
    registration_status: "ACTIVE",
    is_active: true,
  });
  return {
    ...base,
    tenant: async (path: string, opts?: { method?: string; body?: { legal_name?: string } }) => {
      if (path === "/clients/c1" && opts?.method === "PATCH") {
        server.name = opts.body?.legal_name ?? server.name;
        return row();
      }
      if (path === "/clients/c1") return row();
      return base.tenant(path);
    },
    tenantPaged: async (path: string) => {
      if (!path.startsWith("/clients?")) return base.tenantPaged(path);
      const now = row();
      // A read that starts after the save waits until the test lets it go.
      if (server.name !== "Old Name SARL") await server.hold;
      return { data: [now], total: 1 };
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());
vi.mock("./party-360", async () => {
  const React = await vi.importActual<typeof import("react")>("react");
  return {
    PartyDossier: ({ onEdit }: { onEdit: () => void }) =>
      React.createElement("button", { type: "button", onClick: onEdit }, "Edit This Client"),
  };
});

import { ClientsPage } from "./client-360";

beforeEach(() => {
  server.name = "Old Name SARL";
});

describe("saving a client's name", () => {
  it("shows the new name first, then says it is saved", async () => {
    const user = userEvent.setup();
    let letGo = () => {};
    server.hold = new Promise<void>((resolve) => {
      letGo = resolve;
    });
    renderScreen(<ClientsPage />, { path: "/master/clients?focus=c1" });

    await user.click(await screen.findByRole("button", { name: "Edit This Client" }));
    const dialog = await screen.findByRole("dialog");
    const box = within(dialog).getByDisplayValue("Old Name SARL");
    await user.clear(box);
    await user.type(box, "New Name SARL");
    await user.click(within(dialog).getByRole("button", { name: /save/i }));

    await waitFor(() => expect(server.name).toBe("New Name SARL"));
    expect(screen.queryByText("Client saved")).toBeNull();

    letGo();
    expect(await screen.findByText("Client saved")).toBeInTheDocument();
    expect(screen.getAllByText("New Name SARL").length).toBeGreaterThan(0);
    expect(screen.queryByText("Old Name SARL")).toBeNull();
  });
});
