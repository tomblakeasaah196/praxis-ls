/**
 * A procedure's text is never lost by a button (Empower QA HIR-04), is edited
 * as text and not as code (HIR-49), and its details can be put right (HIR-22).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { SopDocumentModal } from "./sops";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

const m = vi.hoisted(() => ({ get: vi.fn(), draft: vi.fn(), update: vi.fn(), archive: vi.fn(), render: vi.fn() }));
vi.mock("@/lib/hr-api", async (orig) => ({
  ...(await orig<typeof import("@/lib/hr-api")>()),
  getSop: m.get,
  draftSop: m.draft,
  updateSop: m.update,
  archiveSop: m.archive,
  renderSopPdf: m.render,
}));

const SOP = {
  sop_document_id: "s1",
  title: "Receiving a Container",
  version_no: 1,
  scope: "COMPANY",
  is_active: true,
  body_md: "## Purpose\nEvery container is checked.",
  summary: "Check containers",
  ai_generated: true,
  ai_model: "claude-something",
};
const open = () => renderScreen(<SopDocumentModal sopId="s1" onClose={() => undefined} />, {});

beforeEach(() => {
  Object.values(m).forEach((f) => f.mockReset().mockResolvedValue(SOP));
});

describe("the text of a procedure", () => {
  it("asks before a redraft replaces it, and sends nothing when the answer is no", async () => {
    open();
    await userEvent.click(await screen.findByRole("button", { name: "Redraft with AI" }));
    await userEvent.click(await screen.findByRole("button", { name: "Redraft with AI" }));
    const ask = await screen.findByRole("alertdialog").catch(() => screen.findByText("Replace the text with a new draft?"));
    expect(ask).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Keep My Text" }));
    expect(m.draft).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Redraft with AI" }));
    await userEvent.click(await screen.findByRole("button", { name: "Replace the Text" }));
    await waitFor(() => expect(m.draft).toHaveBeenCalledWith("s1", expect.objectContaining({ replace: true })));
  });

  it("opens the text in force each time, not the one it first loaded", async () => {
    open();
    await userEvent.click(await screen.findByRole("button", { name: "Edit Text" }));
    const box = await screen.findByRole("textbox", { name: "Procedure text" });
    expect(within(box).getByText("Every container is checked.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    // A redraft lands: the box used to open on the old text, and saving it put
    // the old text back over the new.
    m.get.mockResolvedValue({ ...SOP, body_md: "## Purpose\nThe new draft." });
    await userEvent.click(await screen.findByRole("button", { name: "Redraft with AI" }));
    await userEvent.click(await screen.findByRole("button", { name: "Redraft with AI" }));
    await userEvent.click(await screen.findByRole("button", { name: "Replace the Text" }));
    expect(await screen.findByText("The new draft.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Edit Text" }));
    const again = await screen.findByRole("textbox", { name: "Procedure text" });
    expect(within(again).getByText("The new draft.")).toBeInTheDocument();
    expect(within(again).queryByText("Every container is checked.")).not.toBeInTheDocument();
  });

  it("shows headings as headings, with no signs to learn", async () => {
    open();
    await userEvent.click(await screen.findByRole("button", { name: "Edit Text" }));
    const box = await screen.findByRole("textbox", { name: "Procedure text" });
    expect(within(box).getByRole("heading", { name: "Purpose" })).toBeInTheDocument();
    expect(box.textContent).not.toContain("##");
    expect(screen.queryByText(/Markdown/)).not.toBeInTheDocument();
  });

  it("names Praxis AI, never the company behind the model", async () => {
    open();
    expect(await screen.findByText("Drafted by Praxis AI")).toBeInTheDocument();
    expect(screen.queryByText(/claude/i)).not.toBeInTheDocument();
  });
});

describe("the rest of a procedure", () => {
  it("can be renamed", async () => {
    open();
    await userEvent.click(await screen.findByRole("button", { name: "Edit Details" }));
    const title = await screen.findByLabelText(/^Title/);
    await userEvent.clear(title);
    await userEvent.type(title, "Receiving at the Gate");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(m.update).toHaveBeenCalledWith("s1", expect.objectContaining({ title: "Receiving at the Gate" })));
  });

  it("can be archived after asking", async () => {
    open();
    await userEvent.click(await screen.findByRole("button", { name: "Archive" }));
    expect(m.archive).not.toHaveBeenCalled();
    const buttons = await screen.findAllByRole("button", { name: "Archive" });
    await userEvent.click(buttons[buttons.length - 1]);
    await waitFor(() => expect(m.archive).toHaveBeenCalledWith("s1"));
  });

  it("offers to make the PDF again when the text is newer", async () => {
    m.get.mockResolvedValue({ ...SOP, pdf_vault_id: "d1", pdf_is_stale: true });
    open();
    await userEvent.click(await screen.findByRole("button", { name: "Make It Again" }));
    await waitFor(() => expect(m.render).toHaveBeenCalledWith("s1"));
  });
});
