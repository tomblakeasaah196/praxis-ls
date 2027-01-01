/**
 * Library, Learning (doc/DOCUMENT_LIBRARY.md §12), the screen half: who is
 * offered what, the reader's own language, and what a reader is told. Who may
 * do it is the server's (tests/integration/reference-library.test.js).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { renderScreen } from "@/test/screen-harness";
import { referenceApi, type ReferenceDocument, type ReferenceEdition, type ReferenceFile } from "@/lib/reference-api";
import { dateFmt } from "@/lib/format";
import { nextWeek, readingAsksApi, type Askable, type Asked, type ToRead } from "@/lib/reading-asks-api";

vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  return apiClientMock();
});
const { granted } = vi.hoisted(() => ({ granted: new Set<string>() }));
vi.mock("@/lib/route-access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/route-access")>()),
  useCan: (moduleKey: string) => (action: string) => granted.has(`${moduleKey}:${action}`),
  useCanOpenRoute: () => () => true,
}));

const { reader } = vi.hoisted(() => ({ reader: vi.fn() }));
vi.mock("@/components/reader/reader", () => ({
  Reader: (p: { title: string; onClose: () => void; languages?: React.ReactNode; mark?: React.ReactNode; notice?: React.ReactNode }) => {
    reader(p);
    return <section aria-label="Reader">{p.languages}{p.mark}{p.notice}<button type="button" onClick={p.onClose}>Leave</button></section>;
  },
}));

import { ReferencePage } from "./page";

const file = (over: Partial<ReferenceFile> = {}): ReferenceFile => ({
  file_id: "f-fr", live: true, file_name: "code.pdf", bytes: 2048, pages: 210, language: "fr", language_found: "fr",
  source_name: "Official Gazette", source_url: null, right_to_share: "official", permission_note: null, words_state: "ready", scan: null, ...over,
});
const edition = (over: Partial<ReferenceEdition> = {}): ReferenceEdition => ({
  edition_id: "e-1", label: "2019", text_date: "2019-04-08", state: "published", published_at: "2026-12-29T08:00:00Z", replaced_at: null, files: [file()], ...over,
});
const doc = (over: Partial<ReferenceDocument> = {}): ReferenceDocument => ({
  document_id: "d-1", scope: "included", title_en: "Customs Code", title_fr: "Code des douanes", topic: "customs", region: "CEMAC",
  edition: edition(), draft: null, earlier: [], ...over,
});
const guide = doc({ document_id: "d-2", scope: "own", can_change: true, title_en: "Warehouse Rules", title_fr: null, topic: "other", region: "CM", edition: edition({ edition_id: "e-2", label: null, text_date: null, files: [file({ file_id: "f-en", language: "en", source_name: "Our company" })] }) });

const open = (documents: ReferenceDocument[], more: Record<string, unknown> = {}, path = "/library/learning", routes: Record<string, unknown> = {}) =>
  renderScreen(<ReferencePage />, { routes: { "/reference": { documents, ...more }, "/reference/asks": [], "/reference/own": { people: 0 }, ...routes }, path });

beforeEach(() => {
  granted.clear();
  reader.mockClear();
});

describe("full screen", () => {
  const shown = () => reader.mock.lastCall![0];
  const both = doc({ edition: edition({ files: [file(), file({ file_id: "f-en", language: "en" })] }) });

  it("opens the text read, changes its language, and closes on the document", async () => {
    open([both]);
    await userEvent.click(await screen.findByRole("button", { name: "Read" }));
    const full = within(await screen.findByRole("region", { name: "Reader" }));
    expect(shown()).toMatchObject({ id: "f-en", place: { shelf: "included", id: "f-en" }, page: null, noSearch: null });
    await userEvent.click(full.getByRole("radio", { name: "FR" }));
    expect(shown()).toMatchObject({ id: "f-fr" });
    expect(shown().linkTo(12)).toBe("/library/learning?focus=d-1&read=f-fr&page=12");
    await userEvent.click(full.getByRole("button", { name: "Leave" }));
    expect(screen.queryByRole("region", { name: "Reader" })).toBeNull();
    expect(screen.getByRole("button", { name: "Read" })).toBeInTheDocument();
  });

  it("opens the page of a link, in the file it names", async () => {
    open([both], {}, "/library/learning?focus=d-1&read=f-fr&page=12");
    await screen.findByRole("region", { name: "Reader" });
    expect(shown()).toMatchObject({ id: "f-fr", page: 12, words: null });
  });

  it("shows the sentence of a link on its page, once", async () => {
    open([both], {}, "/library/learning?focus=d-1&read=f-fr&page=12&find=La%20d%C3%A9claration");
    await screen.findByRole("region", { name: "Reader" });
    expect(shown()).toMatchObject({ page: 12, words: "La déclaration" });
    await userEvent.click(screen.getByRole("button", { name: "Leave" }));
    await userEvent.click(await screen.findByRole("button", { name: "Read" }));
    expect(shown()).toMatchObject({ page: null, words: null });
  });

  it("reads an earlier edition marked Replaced, and says why a scan is not searched", async () => {
    const old = edition({ edition_id: "e-0", label: "2010", state: "replaced", files: [file({ file_id: "f-old", words_state: "scan" })] });
    open([doc({ earlier: [old] })], {}, "/library/learning?focus=d-1&read=f-old");
    expect(within(await screen.findByRole("region", { name: "Reader" })).getByText("Replaced")).toBeInTheDocument();
    expect(shown().noSearch).toMatch(/scan/);
  });

  it("says so when the text of a link was taken away", async () => {
    open([both], {}, "/library/learning?focus=d-1&read=f-gone&page=3");
    expect(await screen.findByText(/no longer in Learning/)).toBeInTheDocument();
    expect(reader).not.toHaveBeenCalled();
  });
});

describe("a scan being made searchable", () => {
  const scan = (over: Record<string, unknown> = {}) =>
    file({ words_state: "scan", pages: 100, scan: { state: "reading", total: 100, done: 2, hard: 0, left_ms: 10 * 60_000, ...over } } as Partial<ReferenceFile>);
  const own = (f: ReferenceFile) => doc({ document_id: "d-3", scope: "own", can_change: true, edition: null, draft: edition({ state: "draft", files: [{ ...f, live: false }] }) });

  it("tells whoever added it how long it takes, that they may leave, and lets them skip it", async () => {
    granted.add("MOD-64:create");
    open([own(scan())], {}, "/library/learning?focus=d-3&edit=1");
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText("This is a scan of 100 pages. Making it searchable takes about 10 minutes. You can leave this page. We will notify you when it is ready.")).toBeInTheDocument();
    expect(dialog.getByRole("progressbar", { name: "Making It Searchable" })).toHaveAttribute("aria-valuenow", "2");
    const skip = vi.spyOn(referenceApi, "setScan").mockResolvedValue(own(scan({ state: "skipped" })));
    await userEvent.click(dialog.getByRole("button", { name: "Skip" }));
    expect(skip).toHaveBeenCalledWith("f-fr", false);
    expect(await dialog.findByRole("button", { name: "Make It Searchable" })).toBeInTheDocument();
    skip.mockRestore();
  });

  it("says what is left once it is under way", async () => {
    granted.add("MOD-64:create");
    open([own(scan({ done: 60, left_ms: 4 * 60_000 }))], {}, "/library/learning?focus=d-3&edit=1");
    expect(await screen.findByText(/Making it searchable: about 4 minutes left\./)).toBeInTheDocument();
  });

  it("promises no time before the first page is done, and says which pages were hard to read", async () => {
    granted.add("MOD-64:create");
    const { unmount } = open([own(scan({ done: 0, left_ms: null }))], {}, "/library/learning?focus=d-3&edit=1");
    expect(await screen.findByText(/shows after the first page/)).toBeInTheDocument();
    unmount();
    open([own({ ...scan({ state: "ready", hard: 3 }), words_state: "ready" })], {}, "/library/learning?focus=d-3&edit=1");
    expect(await screen.findByText("3 pages of this scan were hard to read. A search may miss words on them.")).toBeInTheDocument();
  });

  it("opens for everybody meanwhile, and says search is on its way", async () => {
    open([doc({ edition: edition({ files: [scan()] }) })]);
    expect(await screen.findByText("Search Being Prepared")).toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", { name: "Read" }));
    await screen.findByRole("region", { name: "Reader" });
    expect(reader.mock.lastCall![0].noSearch).toBe("Search is being prepared, about 10 minutes left. You can read in the meantime.");
    expect(reader.mock.lastCall![0].scanWords).toBeTypeOf("function");
  });
});

describe("reading", () => {
  it("lists both kinds by topic, each marked, and offers a reader nothing but reading", async () => {
    const { container } = open([guide, doc()]);
    const row = await screen.findByRole("button", { name: /Customs Code/ });
    expect(within(row).getByText("Included")).toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "Other Texts" })).getByText("Added by Us")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Read" })).toBeInTheDocument();
    for (const name of ["Add a Document", "Edit", "New Edition", "Remove", "Unpublish"]) expect(screen.queryByRole("button", { name })).toBeNull();
    expect(await axe(container)).toHaveNoViolations();
  });

  it("says when a document has one language only, and offers the switch when it has two", async () => {
    open([doc()]);
    expect(await screen.findByText("French Only")).toBeInTheDocument();
    expect(screen.queryByRole("radiogroup", { name: "Language" })).toBeNull();
  });

  it("opens the reader's own language of two, and names that file's own source", async () => {
    open([doc({ edition: edition({ files: [file(), file({ file_id: "f-en", language: "en", source_name: "English Gazette" })] }) })]);
    expect(await screen.findByText("English Gazette")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: "FR" }));
    expect(screen.getByText("Official Gazette")).toBeInTheDocument();
  });

  it("finds a document by its other name, its region or its source", async () => {
    open([guide, doc()]);
    await screen.findByRole("button", { name: /Customs Code/ });
    await userEvent.type(screen.getByRole("textbox", { name: "Search name, region or source" }), "douanes cemac");
    expect(screen.queryByRole("button", { name: /Warehouse Rules/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Customs Code/ })).toBeInTheDocument();
  });

  it("keeps an earlier edition, marked Replaced", async () => {
    open([doc({ earlier: [edition({ edition_id: "e-0", label: "2010", state: "replaced" })] })]);
    const line = await screen.findByRole("button", { name: /2010 Edition/ });
    expect(within(line).getByText("Replaced")).toBeInTheDocument();
  });

  it("says when the included ones could not be read, and when a link leads to nothing", async () => {
    open([guide], { incomplete: true }, "/library/learning?focus=gone");
    expect(await screen.findByText(/included documents cannot be read just now/)).toBeInTheDocument();
    expect(screen.getByText("That document is no longer in Learning.")).toBeInTheDocument();
  });
});

describe("the company's own, for whoever may add documents", () => {
  beforeEach(() => granted.add("MOD-64:create"));

  it("offers changes on its own document and none on an included one", async () => {
    open([guide, doc()], {}, "/library/learning?focus=d-2");
    expect(await screen.findByRole("button", { name: "New Edition" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Customs Code/ }));
    expect(screen.queryByRole("button", { name: "New Edition" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
  });

  it("offers no change on what a colleague added, and still lets them add their own", async () => {
    open([{ ...guide, can_change: false }], {}, "/library/learning?focus=d-2&edit=1");
    expect(await screen.findByRole("heading", { name: "Warehouse Rules" })).toBeInTheDocument();
    for (const name of ["Edit", "New Edition", "Unpublish", "Remove"]) expect(screen.queryByRole("button", { name })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "Add a Document" })).toBeInTheDocument();
  });

  it("opens the draft made by Move to Learning, and holds Publish until the source is given", async () => {
    const draft = doc({ document_id: "d-3", scope: "own", can_change: true, edition: null, moved_from_doc_id: "v-1", draft: edition({ state: "draft", files: [file({ live: false, source_name: null })] }) });
    open([draft], {}, "/library/learning?focus=d-3&edit=1");
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Where each file comes from")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Publish" })).toBeDisabled();
    expect(within(dialog).getByText(/the document it came from goes to the Trash/)).toBeInTheDocument();
  });
});

describe("Ask to Read", () => {
  const both = doc({ edition: edition({ files: [file(), file({ file_id: "f-en", language: "en" })] }) });
  const ask = (over: Partial<ToRead> = {}): ToRead => ({
    request_id: "r-1", scope: "included", document_id: "d-1", file_id: null, page_from: null, page_to: null, due_on: "2099-01-05", note: null, again: false, asked_by_name: "Awa Fouda", ...over,
  });
  const asked = (over: Partial<Asked> = {}): Asked => ({
    ...ask(), title_en: "Customs Code", title_fr: "Code des douanes", created_at: "2026-12-29T08:00:00Z", replaced_at: null,
    people: [{ user_id: "u-1", name: "Brice Ngono", read_at: null }, { user_id: "u-2", name: "Chloe Mbarga", read_at: "2026-12-29T09:00:00Z" }], ...over,
  });
  const team: Askable = {
    all: false, no_login: 1,
    people: [
      { user_id: "u-1", name: "Brice Ngono", job_title: "Declarant", department: "Customs" },
      { user_id: "u-2", name: "Chloe Mbarga", job_title: "Accountant", department: "Finance" },
      { user_id: "u-3", name: "Djamila Oumarou", job_title: "Declarant", department: "Customs" },
    ],
    departments: [{ scope_id: "s-1", name: "Customs", user_ids: ["u-1", "u-3"], no_login: 0 }],
  };

  it("lists what someone was asked to read, opens its page, and takes Mark as Read", async () => {
    open([both], {}, "/library/learning", { "/reference/asks/to-read": [ask({ file_id: "f-fr", page_from: 12, page_to: 15, note: "Before the audit." })] });
    const list = within(await screen.findByRole("region", { name: "To Read" }));
    expect(list.getByText(`Pages 12 to 15 · By ${dateFmt("2099-01-05")} · Awa Fouda`)).toBeInTheDocument();
    await userEvent.click(list.getByRole("button", { name: "Read Customs Code" }));
    const full = within(await screen.findByRole("region", { name: "Reader" }));
    expect(reader.mock.lastCall![0]).toMatchObject({ id: "f-fr", page: 12 });
    expect(full.getByText(`Awa Fouda asks you to read pages 12 to 15 by ${dateFmt("2099-01-05")}.`)).toBeInTheDocument();
    expect(full.getByText("Before the audit.")).toBeInTheDocument();
    const read = vi.spyOn(readingAsksApi, "read").mockResolvedValue({});
    const left = vi.spyOn(readingAsksApi, "toRead").mockResolvedValue([]);
    await userEvent.click(full.getByRole("button", { name: "Mark as Read" }));
    expect(read).toHaveBeenCalledWith("r-1");
    await waitFor(() => expect(screen.queryByRole("button", { name: "Mark as Read" })).toBeNull());
    read.mockRestore();
    left.mockRestore();
  });

  it("offers nobody to ask to somebody who manages nobody", async () => {
    open([both]);
    await screen.findByRole("button", { name: "Read" });
    for (const name of ["Ask to Read", "Who Has Read"]) expect(screen.queryByRole("button", { name })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Read" }));
    expect(reader.mock.lastCall![0].onAsk).toBeUndefined();
  });

  it("asks a department for some pages, by a date", async () => {
    open([both], { may_ask: true }, "/library/learning", { "/reference/asks/people": team });
    await userEvent.click(await screen.findByRole("button", { name: "Ask to Read" }));
    const box = within(await screen.findByRole("dialog"));
    expect(await box.findByText("1 person has no login, so cannot be asked.")).toBeInTheDocument();
    const send = vi.spyOn(readingAsksApi, "ask").mockResolvedValue({ request_id: "r-9", asked: 2, already: 0 });
    await userEvent.click(box.getByRole("button", { name: "Ask to Read" }));
    expect(box.getByText("Choose who should read it.")).toBeInTheDocument();
    await userEvent.type(box.getByRole("searchbox", { name: "Search a name or a job" }), "declarant");
    await userEvent.click(box.getByRole("checkbox", { name: "Everyone Found (2)" }));
    await userEvent.click(box.getByRole("radio", { name: "Some Pages" }));
    const [from, to] = [box.getByLabelText("From Page"), box.getByLabelText("To Page")];
    await userEvent.clear(from);
    await userEvent.type(from, "12");
    await userEvent.click(box.getByRole("button", { name: "Ask 2 People" }));
    expect(box.getByText("The last page comes after the first.")).toBeInTheDocument();
    expect(send).not.toHaveBeenCalled();
    await userEvent.clear(to);
    await userEvent.type(to, "15");
    await userEvent.click(box.getByRole("button", { name: "Ask 2 People" }));
    expect(send).toHaveBeenCalledWith({ scope: "included", document_id: "d-1", user_ids: ["u-1", "u-3"], due_on: nextWeek(), file_id: "f-en", page_from: 12, page_to: 15 });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    send.mockRestore();
  });

  it("shows whoever asked who has read it, from the link of the alert", async () => {
    const { container } = open([both], { may_ask: true }, "/library/learning?ask=r-1", {
      "/reference/asks/r-1": { request_id: "r-1", scope: "included", document_id: "d-1", file_id: null, page_from: null, page_to: null, asked: false, read_at: null, over: false, manages: true },
      "/reference/asks": [asked()],
    });
    const box = within(await screen.findByRole("dialog"));
    expect(await box.findByRole("button", { name: "1 of 2 have read it" })).toHaveAttribute("aria-expanded", "true");
    expect(within(box.getByText("Brice Ngono").closest("li")!).getByText("Not Read Yet")).toBeInTheDocument();
    expect(within(box.getByText("Chloe Mbarga").closest("li")!).getByText(`Read ${dateFmt("2026-12-29T09:00:00Z")}`)).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it("opens the text from the link of the task, and says when it is no longer asked", async () => {
    const one = { request_id: "r-1", scope: "included", document_id: "d-1", file_id: "f-fr", page_from: 7, page_to: 7, asked: true, read_at: null, over: true, manages: false };
    open([both], {}, "/library/learning?ask=r-1", { "/reference/asks/r-1": one });
    await screen.findByRole("region", { name: "Reader" });
    expect(reader.mock.lastCall![0]).toMatchObject({ id: "f-fr", page: 7 });
    expect(screen.getByText(/You are no longer asked to read this/)).toBeInTheDocument();
  });

  it("asks again for a new edition only when it is ticked", async () => {
    granted.add("MOD-64:create");
    const own = doc({ scope: "own", can_change: true, draft: edition({ edition_id: "e-9", label: "2027", state: "draft", files: [file({ file_id: "f-9", live: false })] }) });
    open([own], {}, "/library/learning?focus=d-1&edit=1", { "/reference/own/d-1/asked": { people: 4 } });
    const box = within(await screen.findByRole("dialog"));
    const publish = vi.spyOn(referenceApi, "publish").mockResolvedValue(own);
    const tick = await box.findByRole("checkbox", { name: "Ask the 4 people who had to read it to read the new edition" });
    expect(tick).not.toBeChecked();
    await userEvent.click(tick);
    await userEvent.click(box.getByRole("button", { name: "Publish and Replace" }));
    expect(publish).toHaveBeenCalledWith("e-9", nextWeek());
    publish.mockRestore();
  });
});
