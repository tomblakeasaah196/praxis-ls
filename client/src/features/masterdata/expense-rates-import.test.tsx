/**
 * Import Expense Rates (services audit D7, ER-03): the template, then a check
 * that writes nothing, then a load of the valid rows only. The file goes
 * through the upload engine, and a rejected row carries its reason.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, fireEvent, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

const template = vi.fn();
const commit = vi.fn();
vi.mock("@/lib/masterdata-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/masterdata-api")>()),
  downloadRateImportTemplate: (...a: unknown[]) => template(...a),
  commitRateImport: (...a: unknown[]) => commit(...a),
}));

import { ExpenseRateImportModal } from "./expense-rates-import";

const CHECKED = {
  sheet: "Rates",
  parsed: 2,
  valid: [
    {
      row: 2,
      raw: { dictionary_item: "#D001", rate_provider: "MAERSK", rate: 1250, effective_from: "2026-09-01T00:00:00.000Z" },
      data: { dictionary_item_id: "d-1" },
    },
  ],
  rejected: [
    { row: 3, raw: { dictionary_item: "Nope", rate: 5, effective_from: "01/09/2026" }, reasons: ['Unknown dictionary item "Nope".'] },
  ],
  summary: { total: 2, valid: 1, rejected: 1 },
};

beforeEach(() => {
  template.mockReset().mockResolvedValue(undefined);
  commit.mockReset().mockResolvedValue({
    created: [{ row: 2, expense_rate_id: "r-1", dictionary_item_id: "d-1", rate: 1250 }],
    rejected: [],
    summary: { attempted: 1, created: 1, rejected: 0 },
  });
});

async function upload(onImported = vi.fn()) {
  renderScreen(<ExpenseRateImportModal open onClose={() => {}} onImported={onImported} />, {
    routes: { "/expense-rates/import/validate": CHECKED },
  });
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  const file = new File(["PK"], "rates.xlsx", {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  fireEvent.change(input, { target: { files: [file] } });
  await screen.findByRole("button", { name: "Load 1 Valid Row" });
  return onImported;
}

describe("Import Expense Rates", () => {
  it("opens on the template and the upload, with nothing to load yet", async () => {
    const user = userEvent.setup();
    renderScreen(<ExpenseRateImportModal open onClose={() => {}} onImported={() => {}} />);
    expect(screen.getByRole("dialog", { name: "Import Expense Rates" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Load 0 Valid Rows" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Download Template" }));
    expect(template).toHaveBeenCalledTimes(1);
  });

  it("shows each row's state, the reason a row is refused, and the date day-first", async () => {
    await upload();
    expect(screen.getByText("1 valid")).toBeInTheDocument();
    expect(screen.getByText("1 rejected")).toBeInTheDocument();
    expect(screen.getByText('Unknown dictionary item "Nope".')).toBeInTheDocument();
    expect(screen.getByText("01 Sept 2026")).toBeInTheDocument();
  });

  it("loads the valid rows only, and tells the screen behind at once", async () => {
    const user = userEvent.setup();
    const onImported = await upload();
    await user.click(screen.getByRole("button", { name: "Load 1 Valid Row" }));
    await waitFor(() => expect(commit).toHaveBeenCalledTimes(1));
    expect(commit.mock.calls[0][0]).toEqual([CHECKED.valid[0]]);
    expect(onImported).toHaveBeenCalled();
    expect(await screen.findByText("Import Complete")).toBeInTheDocument();
  });
});
