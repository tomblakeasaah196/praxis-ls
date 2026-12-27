import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { ApprovePurge } from "./ApprovePurge";

/**
 * The CEO's approval page (PRG-04): opened from the emailed link with no
 * console session, it shows what would happen and sends the signed answer.
 * Only the network is replaced.
 */
const VIEW = {
  ref: "PG-261210-ABC123",
  status: "awaiting_ceo",
  kind: "record",
  organisation: "Smart LS",
  record: "Costing CST-0001",
  reason: "Entered on the wrong file.",
  asked_by: "Ada Admin",
  asked_at: "2026-12-10T09:00:00Z",
  ceo_name: "Kofi Ceo",
  expires_at: "2026-12-13T09:00:00Z",
  counts: { costing: 1, quotation: 1 },
  summary: "1 costing, 1 quotation",
  documents: [{ what: "Costing", number: "CST-0001", status: "DRAFT" }, { what: "Quotation", number: "DEV-2026-0007", status: "CONVERTED" }],
  categories: [],
  journal_entries: 0,
  numbers: [{ number: "DEV-2026-0007", outcome: "freed" }],
  warnings: ["Quotation DEV-2026-0007 was emailed to the client on 03/12/2026."],
};

const fetchMock = vi.fn();
const json = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));

function open() {
  return render(
    <MemoryRouter initialEntries={["/purge/approve/tok_abcdefghijklmnopqrstuvwxyz"]}>
      <Routes>
        <Route path="/purge/approve/:token" element={<ApprovePurge />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the CEO's approval page", () => {
  it("shows what would be deleted, with the numbers and the warning, and no sign-in", async () => {
    fetchMock.mockReturnValueOnce(json(200, { data: VIEW }));
    open();
    expect(await screen.findByRole("heading", { name: "Delete Costing CST-0001 for good?" })).toBeTruthy();
    expect(screen.getByText(/DEV-2026-0007: becomes free/)).toBeTruthy();
    expect(screen.getByText(/emailed to the client/)).toBeTruthy();
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toMatch(/\/purge-approval\/tok_abcdefghijklmnopqrstuvwxyz$/);
    expect((init as RequestInit).headers).not.toHaveProperty("Authorization");
  });

  it("says what stays, apart from the warnings", async () => {
    fetchMock.mockReturnValueOnce(json(200, { data: { ...VIEW, warnings: [], notes: ["Chat Group Launch rehearsal disappears from the app. The sealed copy of what was written in it stays, like the audit trail."] } }));
    open();
    expect(await screen.findByText("Good to know")).toBeTruthy();
    expect(screen.getByText(/The sealed copy of what was written in it stays/)).toBeTruthy();
    expect(screen.queryByText("Already sent, received or signed")).toBeNull();
  });

  it("approves with the typed name", async () => {
    fetchMock.mockReturnValueOnce(json(200, { data: VIEW })).mockReturnValueOnce(json(200, { data: { status: "approved", ref: VIEW.ref } }));
    open();
    const approve = await screen.findByRole("button", { name: "Approve the Deletion" });
    await userEvent.click(approve);
    expect(await screen.findByText(/Approved\. Praxis LS will run it/)).toBeTruthy();
    const [, init] = fetchMock.mock.calls[1];
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({ decision: "approve", name: "Kofi Ceo" });
  });

  it("lists each record of a request of several, and says what happens to their emails", async () => {
    const several = {
      ...VIEW,
      record: "2 clients and 1 lead",
      documents: [],
      numbers: [],
      warnings: [],
      summary: "2 clients, 1 lead, 14 more records",
      items: ["Client Testing Freight SARL: 1 client, 9 more records.", "Client Other Testing SARL: 1 client, 3 more records.", "Lead Testing Prospect: removed with Client Testing Freight SARL."],
      mail: { choice: "unlink", threads: 2, messages: 5, attachments: 1, sentence: "Their emails are kept: 2 email conversations (5 emails, 1 attachment) stay in the mailbox, no longer linked to anything deleted." },
    };
    fetchMock.mockReturnValueOnce(json(200, { data: several }));
    open();
    expect(await screen.findByRole("heading", { name: "Delete 2 clients and 1 lead for good?" })).toBeTruthy();
    expect(screen.getByText("Client Testing Freight SARL: 1 client, 9 more records.")).toBeTruthy();
    expect(screen.getByText(/removed with Client Testing Freight SARL/)).toBeTruthy();
    expect(screen.getByText("Emails")).toBeTruthy();
    expect(screen.getByText(/Their emails are kept: 2 email conversations/)).toBeTruthy();
  });

  it("says when the link was already used", async () => {
    fetchMock.mockReturnValueOnce(json(404, { error: { code: "PURGE_LINK_INVALID", message: "This link is not valid, or a newer one was sent." } }));
    open();
    expect(await screen.findByText("This link is not valid, or a newer one was sent.")).toBeTruthy();
  });
});
