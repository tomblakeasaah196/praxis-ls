/**
 * Removing the document that is open (PPL-09).
 *
 * The one just removed was opened again: the pane was emptied, and the next
 * moment the page picked "the first of the list" from rows read before the
 * removal, which still began with it. The operator read a document they had
 * just put in the Trash.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => (await import("@/test/screen-harness")).apiClientMock());
vi.mock("@/app/auth/auth-context", async () => (await import("@/test/screen-harness")).authContextMock());

const { compact, removed } = vi.hoisted(() => ({ compact: { on: false }, removed: vi.fn() }));
vi.mock("@/lib/use-media-query", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/use-media-query")>()),
  useIsCompact: () => compact.on,
  isDesktopNow: () => !compact.on,
}));
vi.mock("@/lib/document-library-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/document-library-api")>()),
  removeDocuments: (ids: string[]) => removed(ids),
}));
vi.mock("./document-panel", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./document-panel")>()),
  DocumentPanel: ({ row, readAt, onRemove }: { row: { name: string }; readAt?: number | null; onRemove: (r: unknown) => void }) => (
    <section aria-label="Open Document">
      <h2>{row.name}</h2>
      {readAt ? <p>Read at page {readAt}</p> : null}
      <button type="button" onClick={() => onRemove(row)}>
        Remove
      </button>
    </section>
  ),
}));

import { DocumentsPage } from "./documents";

const row = (id: string) => ({
  doc_id: id, name: `Paper ${id}`, type_label: "Document", category: "business", created_at: "2026-12-01", removable: true,
});
/** The server keeps answering the old list, as the browser's own copy does until it is read again. */
const open = (...ids: string[]) =>
  renderScreen(<DocumentsPage />, {
    path: "/library/documents",
    routes: { "/documents": ids.map(row), "/documents/tiles": { all: ids.length }, "/documents/types": [] },
  });
const pane = () => screen.findByRole("region", { name: "Open Document" });

async function removeOpen(user: ReturnType<typeof userEvent.setup>) {
  await user.click(within(await pane()).getByRole("button", { name: "Remove" }));
  await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Remove" }));
  await waitFor(() => expect(removed).toHaveBeenCalled());
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
}

beforeEach(() => {
  compact.on = false;
  removed.mockReset().mockImplementation(async (ids: string[]) => ({ removed: ids.map((id) => ({ id })), refused: [] }));
});

describe("a link to a page of a document", () => {
  it("opens that document at that page, and only that one", async () => {
    renderScreen(<DocumentsPage />, {
      path: "/library/documents?focus=b&page=9",
      routes: { "/documents": [row("a"), row("b")], "/documents/tiles": { all: 2 }, "/documents/types": [], "/documents/b": row("b") },
    });
    await waitFor(async () => expect(within(await pane()).getByRole("heading")).toHaveTextContent("Paper b"));
    expect(screen.getByText("Read at page 9")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /^Paper a/ }));
    await waitFor(async () => expect(within(await pane()).getByRole("heading")).toHaveTextContent("Paper a"));
    expect(screen.queryByText("Read at page 9")).toBeNull();
  });
});

describe("removing the document that is open (PPL-09)", () => {
  it("opens the next one, and the removed one leaves the list at once", async () => {
    const user = userEvent.setup();
    open("a", "b", "c");
    expect(within(await pane()).getByRole("heading")).toHaveTextContent("Paper a");
    await removeOpen(user);
    await waitFor(async () => expect(within(await pane()).getByRole("heading")).toHaveTextContent("Paper b"));
    expect(screen.queryByText("Paper a")).toBeNull();
  });

  it("opens the one above when it was the last of the page", async () => {
    const user = userEvent.setup();
    open("a", "b", "c");
    await pane();
    await user.click(screen.getByText("Paper c"));
    await removeOpen(user);
    await waitFor(async () => expect(within(await pane()).getByRole("heading")).toHaveTextContent("Paper b"));
  });

  it("is empty when none is left", async () => {
    const user = userEvent.setup();
    open("a");
    await removeOpen(user);
    expect(await screen.findByText("No document open")).toBeInTheDocument();
    expect(screen.queryByText("Paper a")).toBeNull();
  });

  it("stays on the document the server refused to remove", async () => {
    const user = userEvent.setup();
    removed.mockImplementation(async (ids: string[]) => ({ removed: [], refused: ids.map((id) => ({ id, message: "It is on a filed return." })) }));
    open("a", "b");
    await removeOpen(user);
    expect(within(await pane()).getByRole("heading")).toHaveTextContent("Paper a");
  });

  it("goes back to the list on a phone", async () => {
    compact.on = true;
    const user = userEvent.setup();
    open("a", "b");
    await user.click(await screen.findByText("Paper a"));
    await removeOpen(user);
    await waitFor(() => expect(screen.queryByRole("region", { name: "Open Document" })).toBeNull());
    expect(await screen.findByText("Paper b")).toBeInTheDocument();
  });
});
