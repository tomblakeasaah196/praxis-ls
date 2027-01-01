/**
 * The Library Trash (DOC-15, owner answer 6): Restore is offered for a kind of
 * document the reader may remove, Delete for Good only with Full on the vault,
 * and Delete for Good asks first.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  return apiClientMock();
});

const { granted } = vi.hoisted(() => ({ granted: new Set<string>() }));
vi.mock("@/lib/route-access", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/route-access")>();
  return {
    ...actual,
    useCan: (moduleKey: string) => (action: string, other?: string) =>
      granted.has(`${other || moduleKey}:${action}`),
    useCanOpenRoute: () => () => true,
  };
});

import { TrashPage } from "./trash";
import { rowOffers } from "@/test/register-row";

const removed = new Date().toISOString();
const ROWS = [
  {
    doc_id: "v-1",
    name: "Trade Register RC-123",
    belongs_to: "Client: Harbour Freight",
    trashed_at: removed,
    trashed_by_name: "Ada Mbeki",
    trash_kind: "client",
    trash_days_left: 30,
  },
  {
    doc_id: "v-2",
    name: "Tax Card NIU-9",
    belongs_to: "Supplier: Coastal Haulage",
    trashed_at: new Date(Date.now() - 28 * 86400000 - 60000).toISOString(),
    trashed_by_name: "Ada Mbeki",
    trash_kind: "supplier",
    trash_days_left: 2,
  },
];

const routes = { "/documents": ROWS };

function rowOf(name: string) {
  const cell = screen.getAllByText(name)[0];
  return cell.closest("tr") ?? cell.closest("li") ?? cell.parentElement!;
}

describe("Library Trash", () => {
  beforeEach(() => granted.clear());

  it("offers Restore only for a kind the reader may remove, and no Delete for Good without Full", async () => {
    granted.add("MOD-03:delete");
    renderScreen(<TrashPage />, { routes });
    await screen.findAllByText("Trade Register RC-123");
    expect(within(rowOf("Trade Register RC-123") as HTMLElement).queryByRole("button", { name: "Restore" })).not.toBeNull();
    expect(within(rowOf("Tax Card NIU-9") as HTMLElement).queryByRole("button", { name: "Restore" })).toBeNull();
    expect((await rowOffers("Trade Register RC-123")).buttons).toEqual(["Restore"]);
  });

  it("offers Restore on a removed Learning document only to who may change it", async () => {
    granted.add("MOD-64:create");
    const gone = (id: string, name: string, can: boolean) => ({
      document_id: id, scope: "own", title_en: name, title_fr: null, topic: "customs", region: "CM", edition: null, draft: null, earlier: [],
      removed_at: removed, removed_by_name: "Ada Mbeki", days_left: 30, can_change: can,
    });
    renderScreen(<TrashPage />, { routes: { ...routes, "/reference/own/removed": [gone("d-1", "Port Guide", true), gone("d-2", "Yard Guide", false)] } });
    await screen.findAllByText("Port Guide");
    expect(within(rowOf("Port Guide") as HTMLElement).queryByRole("button", { name: "Restore" })).not.toBeNull();
    expect(within(rowOf("Yard Guide") as HTMLElement).queryByRole("button", { name: "Restore" })).toBeNull();
  });

  it("shows the days each document has left", async () => {
    granted.add("MOD-03:delete");
    renderScreen(<TrashPage />, { routes });
    expect((await screen.findAllByText("30 days")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("2 days").length).toBeGreaterThan(0);
  });

  it("Delete for Good names the document and asks before anything is deleted", async () => {
    granted.add("MOD-64:delete");
    renderScreen(<TrashPage />, { routes });
    await screen.findAllByText("Trade Register RC-123");
    const user = userEvent.setup();
    // Restore is the one button of the row; this is behind the dots.
    expect((await rowOffers("Trade Register RC-123")).buttons).toEqual(["Restore", "Actions for Trade Register RC-123"]);
    await user.click(within(rowOf("Trade Register RC-123") as HTMLElement).getByRole("button", { name: "Actions for Trade Register RC-123" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete for Good" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete this document for good?" });
    expect(within(dialog).getByRole("button", { name: "Delete for Good" })).toBeTruthy();
    // Named in the body, whole: a long name in the title was cut short with the question it asked
    // (found filming the Library video, 15/12/2026).
    expect(within(dialog).getByText("Trade Register RC-123")).toBeTruthy();
  });
});
