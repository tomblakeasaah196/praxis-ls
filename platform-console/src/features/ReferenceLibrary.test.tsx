import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "@/components/Toast";
import { referenceLibrary, type ReferenceDocument, type ReferenceFile } from "@/lib/api";
import { ReferenceLibrary } from "./ReferenceLibrary";

/**
 * The Learning page (doc/DOCUMENT_LIBRARY.md §12): what a document still
 * needs is said before Publish can be pressed, a new edition says what it
 * replaces, and nothing is offered to who may only look. Only the network is replaced.
 */
const mockCan = vi.hoisted(() => ({ write: true }));
vi.mock("@/lib/api", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/api")>();
  const fake = Object.fromEntries(Object.keys(real.referenceLibrary).map((k) => [k, vi.fn()]));
  return { ...real, referenceLibrary: fake, can: () => mockCan.write };
});
const api = vi.mocked(referenceLibrary);

const file = (over: Partial<ReferenceFile> = {}): ReferenceFile => ({
  file_id: "f1", live: false, file_name: "Code.pdf", bytes: 3 * 1024 * 1024, pages: 212, language: "fr", language_found: "fr",
  source_name: "Official Bulletin", source_url: null, right_to_share: "official", permission_note: null, words_state: "ready", scan: null, ...over,
});
const doc = (over: Partial<ReferenceDocument> = {}): ReferenceDocument => ({
  document_id: "d1", title_en: "Customs Code", title_fr: "Code des douanes", topic: "customs", region: "CEMAC",
  edition: { edition_id: "e1", label: "2019", text_date: "2019-04-08", state: "published", files: [file({ live: true })] },
  draft: null, earlier: [], missing: [], ...over,
});
const draft = (files: ReferenceFile[], label: string | null = "2026") => ({ edition_id: "e2", label, text_date: "2026-01-12", state: "draft" as const, files });

const show = async (documents: ReferenceDocument[]) => {
  api.list.mockResolvedValue({
    documents, max_bytes: 50 * 1024 * 1024, topics: [{ key: "customs", name: "Customs" }], regions: [{ code: "CEMAC", name: "CEMAC", group: "Regions" }],
  });
  render(<ToastProvider><ReferenceLibrary /></ToastProvider>);
  await screen.findByRole("heading", { name: /^Learning/ });
};

afterEach(cleanup);
beforeEach(() => {
  mockCan.write = true;
  Object.values(api).forEach((f) => (f as unknown as ReturnType<typeof vi.fn>).mockReset());
});

describe("Learning", () => {
  it("lists each text with its edition, languages and state, and filters by state", async () => {
    const user = userEvent.setup();
    await show([doc(), doc({ document_id: "d2", title_en: "Highway Code", edition: null, draft: draft([]), missing: ["file"] })]);
    const row = screen.getByRole("row", { name: /Customs Code/ });
    expect(within(row).getByText("2019 Edition")).toBeTruthy();
    expect(within(row).getByText("French Only")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Draft 1" }));
    expect(screen.queryByText("Customs Code")).toBeNull();
    expect(screen.getByText("Highway Code")).toBeTruthy();
  });

  it("says what is missing, and Publish waits for it", async () => {
    const user = userEvent.setup();
    const waiting = doc({ edition: null, draft: draft([file({ source_name: null })]), missing: ["source"] });
    await show([waiting]);
    await user.click(screen.getByRole("button", { name: "Customs Code" }));
    const panel = screen.getByRole("dialog");
    expect(within(panel).getByText("Where each file comes from")).toBeTruthy();
    const publish = within(panel).getByRole("button", { name: "Publish" }) as HTMLButtonElement;
    expect(publish.disabled).toBe(true);
    api.changeFile.mockResolvedValue({ ...waiting, draft: draft([file()]), missing: [] });
    await user.type(within(panel).getByRole("textbox", { name: "Source" }), "Official Bulletin");
    await user.tab();
    expect(api.changeFile).toHaveBeenCalledWith("f1", { source_name: "Official Bulletin" });
    await waitFor(() => expect(publish.disabled).toBe(false));
  });

  it("shows how far a scan is, and lets it be skipped", async () => {
    const user = userEvent.setup();
    const scan = (state: "reading" | "skipped") => doc({ edition: null, draft: draft([file({ words_state: "scan", pages: 100, scan: { state, total: 100, done: 2, hard: 0, left_ms: 600_000 } })]), missing: ["source"] });
    await show([scan("reading")]);
    await user.click(screen.getByRole("button", { name: "Customs Code" }));
    expect(screen.getByText(/This is a scan of 100 pages\. Making it searchable takes about 10 minutes\. You can leave this page\./)).toBeTruthy();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("2");
    api.setScan.mockResolvedValue(scan("skipped"));
    await user.click(screen.getByRole("button", { name: "Skip" }));
    expect(api.setScan).toHaveBeenCalledWith("f1", false);
    expect(await screen.findByRole("button", { name: "Make It Searchable" })).toBeTruthy();
  });

  it("asks before a document is unpublished", async () => {
    const user = userEvent.setup();
    await show([doc()]);
    await user.click(screen.getByRole("button", { name: "Unpublish" }));
    expect(screen.getByText(/No company can read it from this moment/)).toBeTruthy();
    expect(api.unpublish).not.toHaveBeenCalled();
  });

  it("says which edition a new one replaces, and keeps Unpublish away meanwhile", async () => {
    const user = userEvent.setup();
    await show([doc({ draft: draft([file()]) })]);
    expect(screen.queryByRole("button", { name: "Unpublish" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Customs Code" }));
    expect(screen.getByText(/Publishing replaces 2019 Edition for every company at once/)).toBeTruthy();
    api.publish.mockResolvedValue(doc());
    await user.click(screen.getByRole("button", { name: "Publish and Replace" }));
    expect(api.publish).toHaveBeenCalledWith("e2", null);
  });

  it("asks everyone who had to read it again only when that is ticked, by a day", async () => {
    const user = userEvent.setup();
    await show([doc({ draft: draft([file()]) })]);
    await user.click(screen.getByRole("button", { name: "Customs Code" }));
    await user.click(screen.getByRole("checkbox", { name: /Ask everyone who had to read it/ }));
    api.publish.mockResolvedValue(doc());
    await user.click(screen.getByRole("button", { name: "Publish and Replace" }));
    expect(api.publish).toHaveBeenCalledWith("e2", expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/));
  });

  it("offers nothing to change to someone who may only look", async () => {
    const user = userEvent.setup();
    mockCan.write = false;
    await show([doc()]);
    for (const name of ["Add a Document", "New Edition", "Unpublish"]) expect(screen.queryByRole("button", { name })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Customs Code" }));
    expect(screen.queryByRole("button", { name: "Remove File" })).toBeNull();
    expect((screen.getByRole("textbox", { name: "Source" }) as HTMLInputElement).disabled || screen.getByRole("textbox", { name: "Source" }).closest("fieldset")?.disabled).toBe(true);
  });
});
