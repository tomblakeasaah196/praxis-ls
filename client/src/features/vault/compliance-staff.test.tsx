/**
 * Compliance Flags: the Staff tab and what Run Checks says it did (owner,
 * 15/12/2026). Run Checks now rechecks every client, supplier and employee,
 * and its toast says how many, so "0 flags" can be told apart from "nothing
 * was looked at". The Staff tab is drawn only for a reader the server says
 * may open Employees.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock({ is_ceo: true }));

import { ComplianceFlagsPage } from "./compliance-flags";

const board = (over: Record<string, unknown> = {}) => ({
  cards: [],
  total: 0,
  counts: { all: 3, documents: 0, parties: 0, staff: 3, finance: 0, signatures: 0 },
  can_see_staff: true,
  document_types: [],
  ...over,
});

beforeEach(() => vi.clearAllMocks());

describe("the Staff tab", () => {
  it("is offered with its count to a reader who may open Employees", async () => {
    renderScreen(<ComplianceFlagsPage />, { routes: { "/compliance/board": board() } });
    const chip = await screen.findByRole("radio", { name: /Staff/ });
    await waitFor(() => expect(chip).toHaveTextContent("3"));
  });

  it("is not drawn when the server hides staff flags from this reader", async () => {
    renderScreen(<ComplianceFlagsPage />, {
      routes: { "/compliance/board": board({ can_see_staff: false, counts: { all: 0, documents: 0, parties: 0, finance: 0, signatures: 0 } }) },
    });
    expect(await screen.findByRole("radio", { name: /Documents/ })).toBeInTheDocument();
    // Offered while access is unknown, gone once the board answers.
    await waitFor(() => expect(screen.queryByRole("radio", { name: /Staff/ })).toBeNull());
  });
});

describe("Run Checks", () => {
  it("says how many clients, suppliers and employees it went through", async () => {
    renderScreen(<ComplianceFlagsPage />, {
      routes: {
        "/compliance/board": board(),
        "/compliance/run": { flags: [], rechecked: { parties: 42, party_failures: 0, employees: 18 } },
      },
    });
    await userEvent.click(await screen.findByRole("button", { name: "Run Checks" }));
    expect(await screen.findByText("Checks finished: 42 clients and suppliers, 18 employees.")).toBeInTheDocument();
  });

  it("says so when some records could not be checked", async () => {
    renderScreen(<ComplianceFlagsPage />, {
      routes: {
        "/compliance/board": board(),
        "/compliance/run": { flags: [], rechecked: { parties: 40, party_failures: 2, employees: 18 } },
      },
    });
    await userEvent.click(await screen.findByRole("button", { name: "Run Checks" }));
    expect(await screen.findByText("Checks finished, but 2 clients or suppliers could not be checked. Try again, or report it.")).toBeInTheDocument();
  });
});
