/**
 * The list of journal entries (INV-60): an entry already reversed says by which
 * one and is not offered to be reversed again, and the paper behind an entry
 * goes by its number.
 */
import { describe, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { JournalsPage } from "./journals";

const entry = (entry_no: number, over: object = {}) => ({
  entry_id: `e-${entry_no}`, entry_no, entry_date: "2026-12-10", description: `Entry number ${entry_no}`, status: "validated",
  source_doc_ref: "invoice:7a41c2d0-1111-4222-8333-444455556666", source_paper: null, corrects_entry_id: null,
  reversed_by_entry_no: null, reverses_entry_no: null, ...over,
});
const show = (rows: object[]) => renderScreen(<JournalsPage />, { routes: { "/journal-entries": rows } });
/** The table's row: a phone shows the same entry as a card, which is drawn too. */
const rowOf = async (text: string) =>
  (await screen.findAllByText(text)).map((el) => el.closest("tr")).find(Boolean) as HTMLElement;

describe("Accounting, Journals", () => {
  it("names the entry that reversed this one, and offers Reverse only where it can be done", async () => {
    show([
      entry(7, { reversed_by_entry_no: 9 }),
      entry(8),
      entry(9, { corrects_entry_id: "e-7", reverses_entry_no: 7 }),
    ]);
    const reversed = within(await rowOf("Entry number 7"));
    expect(reversed.getByText("Reversed by #9")).toBeInTheDocument();
    expect(reversed.queryByRole("button", { name: "Reverse" })).toBeNull();
    expect(within(await rowOf("Entry number 8")).getByRole("button", { name: "Reverse" })).toBeInTheDocument();
    const reversal = within(await rowOf("Entry number 9"));
    expect(reversal.getByText("Reversal of #7")).toBeInTheDocument();
    expect(reversal.queryByRole("button", { name: "Reverse" })).toBeNull();
  });

  it("shows the number of the paper behind an entry, never its id", async () => {
    show([
      entry(1, { source_paper: "invoice:INV-2026-0012" }),
      entry(2, { source_paper: "supplier_invoice:SI-2026-0003", source_doc_ref: "approval:7a41c2d0-1111-4222-8333-444455556666" }),
      entry(3),
      entry(4, { source_doc_ref: "RECEIPT 4471" }),
      entry(6, { source_doc_ref: "STMT-7a41c2d0-1111-4222-8333-444455556666" }),
      entry(5, { source_doc_ref: "approval:7a41c2d0-1111-4222-8333-444455556666" }),
    ]);
    expect(within(await rowOf("Entry number 1")).getByText("Invoice INV-2026-0012")).toBeInTheDocument();
    expect(within(await rowOf("Entry number 2")).getByText("Supplier invoice SI-2026-0003")).toBeInTheDocument();
    expect(within(await rowOf("Entry number 3")).getByText("Invoice")).toBeInTheDocument();
    expect(within(await rowOf("Entry number 4")).getByText("RECEIPT 4471")).toBeInTheDocument();
    expect(within(await rowOf("Entry number 6")).getByText("Bank statement")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/7a41c2d0/);
  });
});
