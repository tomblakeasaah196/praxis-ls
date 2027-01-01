/**
 * Attach Record (owner, 31/12/2026): "a dropdown with almost everything", where
 * five buttons were. The server says which kinds this reader may open.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, renderScreen } from "@/test/screen-harness";
import { choose, optionsOf } from "@/test/choose";
import type { ErpCard } from "@/lib/smartcomm-api";

vi.mock("@/lib/api-client", async () => apiClientMock());

import { ErpPicker } from "./erp-picker";

const COSTING: ErpCard = {
  kind: "COSTING", id: "k-1", ref: null, title: "Draft costing for Example Imports", subtitle: "Example Imports", status: "DRAFT",
  amount: 5000, currency: "XAF", date: null, url: "/costing/costing/k-1", redacted: false,
};
const asked: string[] = [];
const onPick = vi.fn();

const show = () =>
  renderScreen(<ErpPicker embedded open onClose={() => {}} onPick={onPick} />, {
    routes: {
      "/smartcomm/erp/kinds": [
        { kind: "INVOICE", label: { en: "Invoices", fr: "Factures" } },
        { kind: "COSTING", label: { en: "Costings", fr: "Chiffrages" } },
      ],
      "/smartcomm/erp/search": (path: string) => (asked.push(path), [COSTING]),
    },
  });

beforeEach(() => {
  asked.length = 0;
  onPick.mockReset();
});

describe("Attach Record", () => {
  it("lists every kind the reader may open, by name", async () => {
    const user = userEvent.setup();
    show();
    const kinds = screen.getByRole("combobox", { name: "Kind of Record" });
    await waitFor(async () => expect(await optionsOf(kinds)).toEqual(["Every Kind of Record", "Costings", "Invoices"]));
    await user.keyboard("{Escape}");
  });

  it("searches them all, or the one chosen, and says what each record is", async () => {
    const user = userEvent.setup();
    show();
    await user.type(screen.getByRole("searchbox", { name: "Search records" }), "exam");
    const found = await screen.findByRole("button", { name: /Draft costing for Example Imports/ });
    expect(found).toHaveTextContent("Costing · Example Imports · Draft");
    expect(asked.at(-1)).not.toContain("kinds=");
    await choose(screen.getByRole("combobox", { name: "Kind of Record" }), "Costings");
    await waitFor(() => expect(asked.at(-1)).toContain("kinds=COSTING"));
    await user.click(await screen.findByRole("button", { name: /Draft costing for Example Imports/ }));
    expect(onPick).toHaveBeenCalledWith(COSTING);
  });

  it("says where a record stands as its register does, never by its code", async () => {
    const user = userEvent.setup();
    renderScreen(<ErpPicker embedded open onClose={() => {}} onPick={onPick} />, {
      routes: { "/smartcomm/erp/kinds": [], "/smartcomm/erp/search": [{ ...COSTING, title: "SLS-CST-2027-0001", status: "APPROVED_LOCKED" }] },
    });
    await user.type(screen.getByRole("searchbox", { name: "Search records" }), "sls");
    expect(await screen.findByRole("button", { name: /SLS-CST-2027-0001/ })).toHaveTextContent("Costing · Example Imports · Approved");
    expect(screen.queryByText(/locked/i)).toBeNull();
  });
});
