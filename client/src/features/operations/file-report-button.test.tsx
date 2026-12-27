/**
 * "Download Report" (OPS-3): at the end of a file, for us or for the client, and
 * only for somebody who may read what is printed on it.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

const download = vi.fn();
const may = vi.hoisted(() => ({ modules: [] as string[] }));
vi.mock("@/lib/api-client", async () => ({ ...(await apiClientMock()), tenantDownload: (...a: unknown[]) => download(...a) }));
vi.mock("@/app/auth/auth-context", async () => authContextMock());
vi.mock("@/lib/route-access", async (real) => ({
  ...(await real<typeof import("@/lib/route-access")>()),
  useCanUseModule: (module: string) => may.modules.includes(module),
}));

import { ApiError } from "@/lib/api-client";
import { FileReportButton } from "./file-report-button";
import { isOver } from "./use-file-moves";

const FILE = { dossier_id: "d-1", ref: "OPS-2026-0001", client_id: "cl-1" };

beforeEach(() => {
  download.mockReset().mockResolvedValue(undefined);
  may.modules = ["MOD-31", "MOD-64C"];
});

describe("the report of a file", () => {
  it("asks who will read it, and downloads that one: ours says so in its name", async () => {
    const user = userEvent.setup();
    renderScreen(<FileReportButton file={FILE} />);
    await user.click(screen.getByRole("button", { name: "Download Report" }));
    await user.click(await screen.findByRole("menuitem", { name: /^For Us/ }));
    expect(download).toHaveBeenLastCalledWith("/operations/d-1/report?for=us&lang=en", "OPS-2026-0001-report-internal.pdf");
    await user.click(await screen.findByRole("button", { name: "Download Report" }));
    await user.click(await screen.findByRole("menuitem", { name: /^For the Client/ }));
    expect(download).toHaveBeenLastCalledWith("/operations/d-1/report?for=client&lang=en", "OPS-2026-0001-report.pdf");
  });

  it("offers nothing for the client on a file that has none, and says what is missing from it", async () => {
    may.modules = ["MOD-31"];
    const user = userEvent.setup();
    renderScreen(<FileReportButton file={{ ...FILE, client_id: null }} />);
    await user.click(screen.getByRole("button", { name: "Download Report" }));
    expect(await screen.findAllByRole("menuitem")).toHaveLength(1);
    expect(screen.getByText(/Without the Client Inbox messages/)).toBeInTheDocument();
  });

  it("is not offered to somebody who may not read the milestones", () => {
    may.modules = ["MOD-64C"];
    renderScreen(<FileReportButton file={FILE} />);
    expect(screen.queryByRole("button", { name: "Download Report" })).toBeNull();
  });

  it("says why when it could not be made", async () => {
    download.mockRejectedValue(new ApiError("NO_CLIENT", "This file has no client yet.", 422));
    const user = userEvent.setup();
    renderScreen(<FileReportButton file={FILE} />);
    await user.click(screen.getByRole("button", { name: "Download Report" }));
    await user.click(await screen.findByRole("menuitem", { name: /^For Us/ }));
    expect(await screen.findByText("This file has no client yet.")).toBeInTheDocument();
  });

  it("comes at the end of a file: closed, or every milestone done", () => {
    expect(isOver({ status: "COMPLETED" })).toBe(true);
    expect(isOver({ status: "CANCELLED", milestone_done: 1, milestone_total: 9 })).toBe(true);
    expect(isOver({ status: "IN_PROGRESS", milestone_done: 9, milestone_total: 9 })).toBe(true);
    expect(isOver({ status: "IN_PROGRESS", milestone_done: 8, milestone_total: 9 })).toBe(false);
    expect(isOver({ status: "OPEN", milestone_done: 0, milestone_total: 0 })).toBe(false);
  });
});
