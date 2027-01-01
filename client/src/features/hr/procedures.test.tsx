/**
 * A procedure's text is never lost by a button (Empower QA HIR-04), is edited
 * as text and not as code (HIR-49), and its details can be put right (HIR-22).
 * The row opens the procedure and carries no button; everything is on its page,
 * for the same people as before (APP-51).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, pageOf } from "@/test/screen-harness";
import { menuOf, showAs, where } from "@/test/record-page";
import { rowOffers } from "@/test/register-row";
import { ProcedurePage } from "./procedure-page";
import { SopsPage } from "./sops";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

const m = vi.hoisted(() => ({ get: vi.fn(), draft: vi.fn(), update: vi.fn(), archive: vi.fn(), render: vi.fn(), version: vi.fn() }));
vi.mock("@/lib/hr-api", async (orig) => ({
  ...(await orig<typeof import("@/lib/hr-api")>()),
  getSop: m.get,
  draftSop: m.draft,
  updateSop: m.update,
  archiveSop: m.archive,
  renderSopPdf: m.render,
  startSopVersion: m.version,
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
const SCREENS = { "/hr/training": <SopsPage view="procedures" />, "/hr/training/procedures/:procedureId": <ProcedurePage /> };
const LIST = {
  "/sops": pageOf([SOP], { all: 3, active: 2, archived: 1, unwritten: 1 }),
  "/sops/summary": { total: 3, active: 2, drafted: 2, categories: ["Customs"] },
};
const EVERYTHING = ["create", "edit", "approve", "delete"];
const open = (actions = EVERYTHING, path = "/hr/training/procedures/s1") => showAs({ actions: { "MOD-16": actions } }, path, LIST, SCREENS);
const page = () => screen.findByRole("heading", { level: 1, name: SOP.title });
/** An act behind the three dots. */
async function choose(name: string) {
  await page();
  await menuOf("Procedure actions");
  await userEvent.click(screen.getByRole("menuitem", { name }));
}

beforeEach(() => {
  Object.values(m).forEach((f) => f.mockReset().mockResolvedValue(SOP));
});

describe("the text of a procedure", () => {
  it("asks before a redraft replaces it, and sends nothing when the answer is no", async () => {
    open();
    await choose("Redraft with AI");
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
    await choose("Redraft with AI");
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

describe("the versions of a procedure", () => {
  const V = (n: number, active: boolean) => ({ sop_document_id: `s${n}`, version_no: n, is_active: active, effective_on: null, pdf_vault_id: null });

  it("starts the next one and opens it", async () => {
    const two = { ...SOP, sop_document_id: "s2", version_no: 2, versions: [V(2, true), V(1, false)] };
    m.version.mockResolvedValue(two);
    m.get.mockImplementation(async (id: string) => (id === "s2" ? two : { ...SOP, versions: [V(1, true)] }));
    open();
    await choose("New Version");
    expect(screen.queryByRole("group", { name: "Versions" })).not.toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", { name: "Start Version 2" }));
    await waitFor(() => expect(m.version).toHaveBeenCalledWith("s1", { effective_on: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) }));
    const all = await screen.findByRole("group", { name: "Versions" });
    expect(where()).toBe("/hr/training/procedures/s2");
    expect(within(all).getByRole("button", { name: /Version 2.*In Force/ })).toHaveAttribute("aria-pressed", "true");
  });

  it("reads an older one, which offers no new version", async () => {
    const list = [V(2, true), V(1, false)];
    m.get.mockImplementation(async (id: string) =>
      id === "s1"
        ? { ...SOP, version_no: 2, sop_document_id: "s1", versions: [{ ...list[0], sop_document_id: "s1" }, { ...list[1], sop_document_id: "s0" }] }
        : { ...SOP, sop_document_id: "s0", is_active: false, body_md: "The old words.", versions: [{ ...list[0], sop_document_id: "s1" }, { ...list[1], sop_document_id: "s0" }] });
    open();
    await userEvent.click(await screen.findByRole("button", { name: "Version 1" }));
    expect(await screen.findByText("The old words.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Restore" })).toBeInTheDocument();
    expect(await menuOf("Procedure actions")).toEqual(["Make PDF"]);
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
    await choose("Archive");
    expect(m.archive).not.toHaveBeenCalled();
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Archive" }));
    await waitFor(() => expect(m.archive).toHaveBeenCalledWith("s1"));
  });

  it("offers to make the PDF again when the text is newer", async () => {
    m.get.mockResolvedValue({ ...SOP, pdf_vault_id: "d1", pdf_is_stale: true });
    open();
    await userEvent.click(await screen.findByRole("button", { name: "Make It Again" }));
    await waitFor(() => expect(m.render).toHaveBeenCalledWith("s1"));
  });
});

describe("the register of procedures", () => {
  it("opens the procedure from its row, which carries no button", async () => {
    open([], "/hr/training?view=procedures");
    const row = await rowOffers(SOP.title);
    expect(row.buttons).toEqual([]);
    await userEvent.click(row.open);
    expect(await page()).toBeInTheDocument();
    expect(where()).toBe("/hr/training/procedures/s1");
    expect(screen.getByText("Every container is checked.")).toBeInTheDocument();
  });

  it("counts what is active, archived and not written yet", async () => {
    open([], "/hr/training?view=procedures");
    for (const total of ["Procedures: 3", "Active: 2", "Not Written Yet: 1", "Archived: 1"])
      expect(await screen.findByRole("button", { name: total })).toBeInTheDocument();
  });
});

describe("who is offered what on the page", () => {
  const unwritten = { body_md: null };
  const filed = { pdf_vault_id: "d1" };
  const archived = { is_active: false };
  it.each([
    ["a reader", {}, [], [], []],
    ["edit", {}, ["edit"], ["Edit Details", "Edit Text"], ["New Version", "Redraft with AI"]],
    ["edit, signed", { signed: true }, ["edit"], ["Edit Details"], ["New Version"]],
    ["edit, not written yet", unwritten, ["edit"], ["Draft with AI", "Edit Details"], ["Write Text"]],
    ["approve", {}, ["approve"], ["Make PDF"], []],
    ["approve, already filed", filed, ["approve"], ["View"], ["Print"]],
    ["delete", {}, ["delete"], [], ["Archive"]],
    ["edit, archived", archived, ["edit"], ["Restore"], []],
    ["a reader, archived and filed", { ...archived, ...filed }, [], ["View"], ["Print"]],
  ])("%s", async (_what, over, actions, shown, dots) => {
    m.get.mockResolvedValue({ ...SOP, ...over });
    open(actions);
    await page();
    const all = ["Draft with AI", "Make PDF", "Restore", "View", "Edit Details", "Edit Text"];
    expect(all.filter((name) => screen.queryByRole("button", { name }))).toEqual(shown);
    expect(await menuOf("Procedure actions")).toEqual(dots);
  });
});
