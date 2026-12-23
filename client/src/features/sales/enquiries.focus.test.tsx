/**
 * THE EMAIL ABOUT A WEBSITE MESSAGE OPENS THAT MESSAGE.
 *
 * Its button carries `?focus=<id>` (packages/shared/rules/entity-route.js). It
 * opened the list, with the reader left to find the row (owner, 23/12/2026).
 */
import { describe, it, expect, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { useLocation } from "react-router-dom";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

// Hoisted above every import below, which is why the screen is imported after.
vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { EnquiriesPage } from "./enquiries";

const row = (id: string, name: string) => ({
  contact_enquiry_id: id,
  public_ref: `MSG-${id}`,
  name,
  status: "NEW",
  enquiry_type: "GENERAL_ENQUIRY",
  message: "Two containers.",
  created_at: "2026-12-22T09:00:00Z",
});
const ROWS = [row("e-1", "Amina Bello"), row("e-2", "Paul Momo")];

const Where = () => <output data-testid="url">{useLocation().search}</output>;

const open = (path: string) =>
  renderScreen(<><EnquiriesPage /><Where /></>, {
    path,
    routes: {
      "/intake/enquiries": { rows: ROWS, total: 2, kpi: { TOTAL: 2, NEW: 2 } },
      "/intake/enquiries/e-2": ROWS[1],
    },
  });

describe("a link to one enquiry", () => {
  it("opens it, once, and leaves the plain list behind it", async () => {
    open("/sales/enquiries?focus=e-2");
    expect(await screen.findByRole("dialog")).toHaveTextContent("Paul Momo");
    // Closing it, or a reload, must not bring the reader back to it.
    await waitFor(() => expect(screen.getByTestId("url")).toBeEmptyDOMElement());
  });

  it("shows the list when the message is not in it", async () => {
    open("/sales/enquiries?focus=gone");
    expect(await screen.findByText(/Amina Bello/)).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
