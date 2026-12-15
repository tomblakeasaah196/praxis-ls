/**
 * Discarding a draft client or supplier (meeting 6, 3.6; audit A-06).
 *
 *   · A DRAFT with no history offers Discard Draft; the confirm is
 *     destructive, names the outcome, and only its own button deletes.
 *   · A DRAFT with history offers Deactivate instead, never a delete.
 *   · Without the register's `delete` right (403), nothing is offered.
 *   · A supplier draft is discarded the same way (A-06: it had no path).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { apiClientMock, authContextMock, fixtures, renderScreen } from "@/test/screen-harness";

const deletes: string[] = [];
vi.mock("@/lib/api-client", async () => {
  const base = await apiClientMock();
  return {
    ...base,
    tenant: (path: string, init?: { method?: string }) => {
      if (init?.method === "DELETE") {
        deletes.push(path);
        return Promise.resolve({ discarded: true, removed: {} });
      }
      return base.tenant(path);
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { useDiscardDraft } from "./party-discard";
import type * as api from "@/lib/masterdata-api";

function Probe({ kind, name }: { kind: api.PartyKind; name: string }) {
  const d = useDiscardDraft({ kind, id: "p1", name, enabled: true });
  return (
    <div>
      {d.offer === "discard" && <button onClick={() => void d.run()}>Discard Draft</button>}
      {d.offer === "deactivate" && <button title={d.history}>Deactivate Instead</button>}
      {d.dialog}
    </div>
  );
}

const CHECK = { registration_status: "DRAFT", can_discard: true, reason: null, history: [] };

beforeEach(() => {
  deletes.length = 0;
  fixtures.current = {};
});

describe("Discard a draft", () => {
  it("a client draft with no history is discarded after a destructive confirm", async () => {
    const user = userEvent.setup();
    renderScreen(<Probe kind="client" name="CINECAM" />, {
      routes: { "/clients/p1/discard-check": { ...CHECK, client_id: "p1" } },
    });
    await user.click(await screen.findByRole("button", { name: "Discard Draft" }));
    expect(await screen.findByText("Discard this draft client?")).toBeInTheDocument();
    expect(screen.getByText(/“CINECAM” and its contacts, addresses, registrations, documents and portal access are deleted/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Keep It" }));
    expect(deletes).toEqual([]);

    await user.click(screen.getByRole("button", { name: "Discard Draft" }));
    await user.click(await screen.findByRole("button", { name: "Discard Draft Client" }));
    await vi.waitFor(() => expect(deletes).toEqual(["/clients/p1"]));
  });

  it("a supplier draft is discarded on its own register", async () => {
    const user = userEvent.setup();
    renderScreen(<Probe kind="supplier" name="Kribi Fuel" />, {
      routes: { "/suppliers/p1/discard-check": { ...CHECK, supplier_id: "p1" } },
    });
    await user.click(await screen.findByRole("button", { name: "Discard Draft" }));
    expect(await screen.findByText("Discard this draft supplier?")).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Discard Draft Supplier" }));
    await vi.waitFor(() => expect(deletes).toEqual(["/suppliers/p1"]));
  });

  it("a draft with history offers Deactivate instead, never a delete", async () => {
    renderScreen(<Probe kind="client" name="Has a file" />, {
      routes: {
        "/clients/p1/discard-check": {
          ...CHECK,
          can_discard: false,
          reason: "HAS_HISTORY",
          history: [{ key: "operations_files", count: 1, label: "operations files" }],
        },
      },
    });
    const btn = await screen.findByRole("button", { name: "Deactivate Instead" });
    expect(btn).toHaveAttribute("title", "1 operations files");
    expect(screen.queryByRole("button", { name: "Discard Draft" })).not.toBeInTheDocument();
  });

  it("offers nothing without the delete right", async () => {
    renderScreen(<Probe kind="client" name="X" />, {
      routes: { "/clients/p1/discard-check": { __error: { status: 403, message: "Forbidden", code: "FORBIDDEN" } } },
    });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
