/** The report of a file (OPS-3), what View opens on it: for us or for the client, read and downloaded. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

const fetched = vi.hoisted(() => vi.fn());
const saved = vi.hoisted(() => vi.fn());
const may = vi.hoisted(() => ({ modules: [] as string[] }));
vi.mock("@/lib/api-client", async () => ({ ...(await apiClientMock()), tenantBlob: fetched }));
vi.mock("@/lib/save-blob", async (real) => ({ ...(await real<object>()), saveBlob: saved }));
// The pages themselves are pdf.js's work.
vi.mock("@/components/pdf-pages", () => ({ PdfPages: () => null }));
vi.mock("@/app/auth/auth-context", async () => authContextMock());
vi.mock("@/lib/route-access", async (real) => ({
  ...(await real<typeof import("@/lib/route-access")>()),
  useCanUseModule: (module: string) => may.modules.includes(module),
}));

import { ApiError } from "@/lib/api-client";
import { FileReportWindow } from "./file-report-window";
import { isOver } from "./use-file-moves";

const FILE = { dossier_id: "d-1", ref: "OPS-2026-0001", client_id: "cl-1" };

beforeEach(() => {
  fetched.mockReset().mockResolvedValue(new Blob(["%PDF"]));
  saved.mockReset();
  may.modules = ["MOD-31", "MOD-64C"];
});

describe("the report of a file", () => {
  it("opens ours first, and the client's when asked: ours says so in its name", async () => {
    const user = userEvent.setup();
    renderScreen(<FileReportWindow file={FILE} onClose={() => {}} />);
    expect(await screen.findByRole("dialog", { name: "Report of OPS-2026-0001" })).toBeInTheDocument();
    expect(fetched).toHaveBeenLastCalledWith("/operations/d-1/report?for=us&lang=en", expect.anything());
    expect(screen.getByText(/Everything, with our internal notes/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Download" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Download" }));
    expect(saved).toHaveBeenLastCalledWith(expect.any(Blob), "OPS-2026-0001-report-internal.pdf");

    await user.click(screen.getByRole("radio", { name: "For the Client" }));
    expect(fetched).toHaveBeenLastCalledWith("/operations/d-1/report?for=client&lang=en", expect.anything());
    expect(screen.getByText(/Only what the client may see/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Download" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Download" }));
    expect(saved).toHaveBeenLastCalledWith(expect.any(Blob), "OPS-2026-0001-report.pdf");
  });

  it("offers nothing for the client on a file that has none, and says what is missing from it", async () => {
    may.modules = ["MOD-31"];
    renderScreen(<FileReportWindow file={{ ...FILE, client_id: null }} onClose={() => {}} />);
    await screen.findByRole("dialog");
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.getByText(/Without the Client Inbox messages/)).toBeInTheDocument();
  });

  it("says why when it could not be made", async () => {
    fetched.mockRejectedValue(new ApiError("NO_CLIENT", "This file has no client yet.", 422));
    renderScreen(<FileReportWindow file={FILE} onClose={() => {}} />);
    expect(await screen.findByText("This file has no client yet.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Download" })).toBeDisabled();
  });

  it("comes at the end of a file: closed, or every milestone done", () => {
    expect(isOver({ status: "COMPLETED" })).toBe(true);
    expect(isOver({ status: "CANCELLED", milestone_done: 1, milestone_total: 9 })).toBe(true);
    expect(isOver({ status: "IN_PROGRESS", milestone_done: 9, milestone_total: 9 })).toBe(true);
    expect(isOver({ status: "IN_PROGRESS", milestone_done: 8, milestone_total: 9 })).toBe(false);
    expect(isOver({ status: "OPEN", milestone_done: 0, milestone_total: 0 })).toBe(false);
  });
});
