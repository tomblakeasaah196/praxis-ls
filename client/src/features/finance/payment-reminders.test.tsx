/** Payment reminders on Ageing (SIG-08): who is late, and the letter that says so. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import type { CompanyLetter, ReminderLetter, ReminderPlan } from "@/lib/finance-api";

const grants = vi.hoisted(() => ({ create: true }));
const write = vi.hoisted(() => vi.fn());
vi.mock("@/lib/route-access", async (real) => ({ ...(await real<object>()), useCan: () => () => grants.create, useCanOpenRoute: () => () => true }));
vi.mock("@/lib/finance-api", async (real) => ({ ...(await real<object>()), writeReminder: write }));

import { ApiError } from "@/lib/api-client";
import { ToastProvider } from "@/components/ui/toast";
import { PaymentReminders } from "./payment-reminders";

const letter = (status: CompanyLetter["status"]): CompanyLetter => ({ letter_id: "l-1", status, doc_number: null, written_on: "2026-12-12" });
const late = (n: number, over: Partial<ReminderLetter> = {}): ReminderLetter => ({
  client_id: `c-${n}`, client_name: `Example Client ${n}`, entity_id: "e-1", currency: "XAF", days_late: 40 - n, total: 59625, letter: null,
  invoices: [{ invoice_id: `i-${n}`, doc_number: `FAC-2026-000${n}`, days_late: 40 - n, amount: 59625 }], ...over,
});
const changed = vi.fn();
const Where = () => <output aria-label="page">{useLocation().pathname}</output>;
const show = (letters: ReminderLetter[]) => render(
  <MemoryRouter>
    <ToastProvider>
      <PaymentReminders plan={{ as_of: "2026-12-29", count: letters.length, reminders: [], letters } as ReminderPlan} onChanged={changed} />
      <Where />
    </ToastProvider>
  </MemoryRouter>,
);
const row = (n: number) => within(screen.getByText(`Example Client ${n}`).closest("li")!);

beforeEach(() => {
  grants.create = true;
  vi.clearAllMocks();
});

describe("payment reminders", () => {
  it("shows nothing when nobody is late", () => {
    show([]);
    expect(screen.queryByText("Payment Reminders")).toBeNull();
  });

  it("writes a letter to one client, from the company that invoiced them, and opens it", async () => {
    write.mockResolvedValue({ letter_id: "l-9", status: "SUBMITTED_FOR_APPROVAL" });
    const user = userEvent.setup();
    show([late(1)]);
    await user.click(row(1).getByRole("button", { name: "Write Reminder" }));
    const window = within(await screen.findByRole("dialog"));
    expect(window.getByText("FAC-2026-0001")).toBeInTheDocument();
    await user.type(window.getByRole("textbox"), "Please call us.");
    await user.click(window.getByRole("button", { name: "Create Letter" }));
    await waitFor(() => expect(screen.getByLabelText("page")).toHaveTextContent("/documents/DUNNING_LETTER/l-9"));
    expect(write).toHaveBeenCalledWith({ client_id: "c-1", entity_id: "e-1", currency: "XAF", message: "Please call us." });
    expect(await screen.findByText("Reminder sent for approval")).toBeInTheDocument();
  });

  it("does not offer a second one while the first waits, and says when the last one was", async () => {
    show([late(1, { letter: letter("SUBMITTED_FOR_APPROVAL") }), late(2, { letter: letter("APPROVED") }), late(3, { letter: letter("REJECTED") })]);
    expect(row(1).getByText("Waiting for Approval")).toBeInTheDocument();
    expect(row(1).queryByRole("button", { name: "Write Reminder" })).toBeNull();
    expect(row(1).getByRole("button", { name: "Open Reminder" })).toBeInTheDocument();
    expect(row(2).getByRole("link", { name: /Last reminder on/ })).toHaveAttribute("href", "/documents/DUNNING_LETTER/l-1");
    expect(row(2).getByRole("button", { name: "Write Reminder" })).toBeInTheDocument();
    expect(row(3).getByText("Not Approved")).toBeInTheDocument();
    expect(row(3).getByRole("button", { name: "Write Reminder" })).toBeInTheDocument();
  });

  it("offers nobody who may only read a letter to write", () => {
    grants.create = false;
    show([late(1)]);
    expect(row(1).queryByRole("button")).toBeNull();
  });

  it("shows the first five, then all of them", async () => {
    show([1, 2, 3, 4, 5, 6].map((n) => late(n)));
    expect(screen.queryByText("Example Client 6")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Show All" }));
    expect(screen.getByText("Example Client 6")).toBeInTheDocument();
  });

  it("keeps the window and says why when the server refuses", async () => {
    write.mockRejectedValue(new ApiError("NOTHING_LATE", "This client has no late invoice, so there is nothing to remind them of.", 409));
    show([late(1)]);
    await userEvent.click(row(1).getByRole("button", { name: "Write Reminder" }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Create Letter" }));
    expect(await screen.findByText(/nothing to remind them of/)).toBeInTheDocument();
    expect(changed).toHaveBeenCalled();
  });
});
