/**
 * The Supporting Documents tab of a file (BIL-04): every proof of a cost under
 * its cost line, one press for all of them, and only the count of the documents
 * this person may not open.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import * as operationsApi from "@/lib/operations-api";
import { FileSupportingDocuments } from "./file-supporting-documents";

const proof = (id: string, over: object = {}) => ({
  doc_id: id, name: `${id}.pdf`, original_name: `${id}.pdf`, doc_type: "COST_PROOF", source: "SHEET", paper: null,
  added_at: "2026-12-10", added_by_name: "Awa N.", ...over,
});
const VIEW = {
  count: 3,
  closed_to_reader: 1,
  groups: [
    { label: "Port Dues", documents: [proof("port", { source: "REQUEST", paper: "DF-12" })] },
    { label: null, documents: [proof("fuel", { name: "Fuel for the truck", source: "ADVANCE", paper: "RG-3" })] },
  ],
};
const show = (view: unknown) =>
  renderScreen(<FileSupportingDocuments file={{ dossier_id: "f-1", ref: "SBX-2026-0001" }} />, {
    routes: { "/operations/f-1/supporting-documents": view },
  });

describe("Supporting Documents of a file", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("lists each proof under its cost line, with where it came from", async () => {
    show(VIEW);
    const port = await screen.findByRole("region", { name: "Port Dues" });
    expect(within(port).getByText("port.pdf")).toBeInTheDocument();
    expect(within(port).getByText(/Payment request DF-12/)).toBeInTheDocument();
    const none = screen.getByRole("region", { name: "Not on a budget line" });
    expect(within(none).getByText("Fuel for the truck")).toBeInTheDocument();
    expect(within(none).getByText(/Cash advance RG-3/)).toBeInTheDocument();
  });

  it("says how many documents this person may not open, and that the download leaves them out", async () => {
    show(VIEW);
    expect(await screen.findByText("1 document is not open to you, so your download will not hold it.")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Preview/ })).toHaveLength(2);
  });

  it("downloads them all in one press", async () => {
    const download = vi.spyOn(operationsApi, "downloadSupportingDocuments").mockResolvedValue(undefined);
    show(VIEW);
    await userEvent.click(await screen.findByRole("button", { name: "Download All" }));
    expect(download).toHaveBeenCalledTimes(1);
    expect(download).toHaveBeenCalledWith({ dossier_id: "f-1", ref: "SBX-2026-0001" });
  });

  it("offers no download when this person may open none of them", async () => {
    show({ count: 1, closed_to_reader: 1, groups: [] });
    expect(await screen.findByText("1 document is not open to you.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Download All" })).not.toBeInTheDocument();
  });

  it("says so when the file has none yet", async () => {
    show({ count: 0, closed_to_reader: 0, groups: [] });
    expect(await screen.findByText("No supporting document on this file yet")).toBeInTheDocument();
  });
});
