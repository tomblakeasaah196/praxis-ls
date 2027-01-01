/**
 * "Received by Email" on Client 360 › Documents, and Match (tenant test,
 * 31/12/2026).
 */
import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";

const H = vi.hoisted(() => ({
  match: vi.fn(async () => ({ document_id: "d1", document_name: "Licence", completed: true })),
  dismiss: vi.fn(async () => ({})),
}));
vi.mock("@/lib/api-client", async () => (await import("@/test/screen-harness")).apiClientMock());
vi.mock("@/lib/compliance-api", async (orig) => ({
  ...(await orig<typeof import("@/lib/compliance-api")>()),
  matchEmailPaper: H.match,
  dismissEmailPaper: H.dismiss,
}));

import { ClientEmailPapers } from "./client-email-papers";
import { AddDocumentModal } from "@/features/masterdata/party-360";
import type { EmailPaper } from "@/lib/compliance-api";

const LICENCE = "00000000-0000-4000-8000-0000000000a1";
const types = [{ value: LICENCE, label: "Business Licence" }];
const paper = (n: number, over: Partial<EmailPaper> = {}): EmailPaper => ({
  email_attachment_id: `a${n}`, filename: `paper ${n}.pdf`, content_type: "application/pdf", size_bytes: 2048,
  received_at: "2026-12-30T10:00:00Z", answers_request: false, suggested_document_type_id: null, email: null, ...over,
});
const as = (ui: React.ReactElement, held: string[], rows: EmailPaper[] = []) => {
  const actions = { "MOD-03": held, "MOD-72": ["view"] };
  return renderScreen(
    <ShellContext.Provider
      value={{
        access: { modules: Object.keys(actions), groups: [], byGroup: {}, isCeo: false, version: "v", actions },
        ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {},
      }}
    >
      {ui}
    </ShellContext.Provider>,
    { routes: { "/compliance/parties/client/c1/email-papers": rows } },
  );
};
const draw = async (rows: EmailPaper[], held = ["view", "create", "edit"]) => {
  const onMatch = vi.fn();
  as(<ClientEmailPapers clientId="c1" typeOptions={types} onMatch={onMatch} />, held, rows);
  if (rows.length) await screen.findByText("Received by Email");
  return onMatch;
};

beforeEach(() => {
  H.match.mockClear();
  H.dismiss.mockClear();
});

describe("Received by Email", () => {
  it("draws nothing when nothing waits", async () => {
    await draw([]);
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByText("Received by Email")).toBeNull();
  });

  it("says what each file is, and who wrote only when the server gave it", async () => {
    await draw([
      paper(1, { answers_request: true, suggested_document_type_id: LICENCE, email: { thread_id: "t1", from: "Awa Ngono", from_address: "awa@example.test", subject: "Our papers" } }),
      paper(2),
    ]);
    const [first, second] = screen.getAllByRole("listitem");
    expect(first).toHaveTextContent("Received 30 Dec 2026 · from Awa Ngono · 2 KB · Answers your request · Probably Business Licence");
    expect(within(first).getByRole("link", { name: "Open the Email" })).toHaveAttribute("href", "/comms/mail?thread=t1");
    expect(second).toHaveTextContent("Received 30 Dec 2026 · 2 KB");
    expect(within(second).queryByRole("link")).toBeNull();
  });

  it("shows five, then all of them", async () => {
    await draw([1, 2, 3, 4, 5, 6, 7].map((n) => paper(n)));
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    await userEvent.click(screen.getByRole("button", { name: "Show All 7" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(7);
  });

  it("a reader who may only view the client can open the file and nothing more", async () => {
    await draw([paper(1)], ["view"]);
    expect(screen.getByRole("button", { name: "View" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Match" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Not a Document" })).toBeNull();
  });

  it("Not a Document asks first; Match hands the file over", async () => {
    const onMatch = await draw([paper(1)]);
    await userEvent.click(screen.getByRole("button", { name: "Not a Document" }));
    expect(H.dismiss).not.toHaveBeenCalled();
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Not a Document" }));
    await waitFor(() => expect(H.dismiss).toHaveBeenCalledWith("c1", "a1"));
    await userEvent.click(screen.getByRole("button", { name: "Match" }));
    expect(onMatch).toHaveBeenCalledWith(paper(1), expect.any(Function));
  });
});

describe("Match, in the Add Document window", () => {
  it("has the file and its type in, asks for no upload, and saves without dates", async () => {
    const onAdded = vi.fn();
    const onClose = vi.fn();
    as(
      <AddDocumentModal kind="client" partyId="c1" partyName="Ama Trading" isClient typeOptions={types} canAttach received={paper(1)} initialTypeId={LICENCE} onClose={onClose} onAdded={onAdded} />,
      ["view", "create", "edit"],
    );
    const dialog = await screen.findByRole("dialog", { name: "Add Document for Ama Trading" });
    expect(within(dialog).getByText("paper 1.pdf")).toBeInTheDocument();
    expect(within(dialog).queryByText("Document File")).toBeNull();
    expect(within(dialog).queryByRole("button", { name: /Add Another/ })).toBeNull();
    await userEvent.click(within(dialog).getByRole("button", { name: "Match" }));
    await waitFor(() => expect(H.match).toHaveBeenCalledWith("c1", "a1", {
      document_type_id: LICENCE, issued_on: undefined, expires_on: undefined, physical_ref: undefined,
    }));
    expect(onAdded).toHaveBeenCalledWith(true);
    expect(onClose).toHaveBeenCalled();
  });

  it("a file nobody could guess the type of is not matched until somebody says", async () => {
    as(
      <AddDocumentModal kind="client" partyId="c1" partyName="Ama Trading" isClient typeOptions={types} canAttach received={paper(1)} onClose={vi.fn()} onAdded={vi.fn()} />,
      ["view", "create", "edit"],
    );
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Match" }));
    expect(H.match).not.toHaveBeenCalled();
    expect(within(dialog).getByText("Say which document this is.")).toBeInTheDocument();
  });
});
