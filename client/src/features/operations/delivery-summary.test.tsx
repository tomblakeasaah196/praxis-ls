/**
 * The Delivery Summary on the file's Documents tab (DEL-10): there once every
 * container is signed for, with the signed notes folded inside it and no longer
 * listed a second time under it.
 */
import { describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import type { DossierOverview } from "@/lib/operations-api";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { FileDocumentsTab } from "./file-documents-tab";

const note = (id: string, status: string) => ({ delivery_note_id: id, ref: `DN-${id}`, status, consignee: "Acme" });
const OVERVIEW = {
  dossier: { dossier_id: "f-1", status: "IN_PROGRESS" },
  documents: { transit_orders: 0, delivery_notes: 3, invoices: 0, vault: 0 },
  procurement: { po_count: 0, po_total: 0, unconverted: null },
  document_rows: { invoices: [], transit: [], vault: [], delivery: [note("1", "DELIVERED"), note("2", "DELIVERED"), note("3", "CANCELLED")] },
} as unknown as DossierOverview;

const SUMMARY = {
  total: 2,
  delivered: 2,
  notes: [
    {
      delivery_note_id: "1", number: "DN-1", received_at: "2026-12-10", received_by_name: "Awa N.", reservations: "One dent on the door",
      containers: [{ container_no: "BOX1", seal_no: "S1", container_type: "40'HC", qty: 1, redelivery_reason: null }], lines: [],
    },
    {
      delivery_note_id: "2", number: "DN-2", received_at: "2026-12-18", received_by_name: "Paul T.", reservations: null,
      containers: [{ container_no: "BOX2", seal_no: null, container_type: "40'HC", qty: 1, redelivery_reason: null }], lines: [],
    },
  ],
};

const show = (summary: unknown) =>
  renderScreen(<FileDocumentsTab d={OVERVIEW} onChanged={() => {}} />, { routes: { "/delivery-notes/file-summary": summary } });

describe("Delivery Summary on the file", () => {
  it("folds the signed notes inside it, and each opens on what it carried", async () => {
    show(SUMMARY);
    expect(await screen.findByText("Delivery Summary")).toBeInTheDocument();
    expect(screen.getByText("The client has signed for every container: 2 of 2.")).toBeInTheDocument();
    // Once each: inside the summary, not under it as well. The cancelled one keeps its row.
    expect(screen.getAllByText("DN-1")).toHaveLength(1);
    expect(screen.getByText("DN-3")).toBeInTheDocument();

    const line = screen.getByText("BOX1 · 40'HC · S1");
    expect(line).not.toBeVisible();
    await userEvent.click(screen.getByText("DN-1"));
    expect(line).toBeVisible();
    expect(screen.getByText("One dent on the door")).toBeVisible();
  });

  it("is not there while a container is left", async () => {
    show(null);
    expect(await screen.findByText("DN-1")).toBeInTheDocument();
    expect(screen.getByText("DN-2")).toBeInTheDocument();
    expect(screen.queryByText("Delivery Summary")).not.toBeInTheDocument();
  });
});
