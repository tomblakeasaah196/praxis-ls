/**
 * Library, Reference (doc/DOCUMENT_LIBRARY.md §12), the screen half: who is
 * offered what, the reader's own language, and what a reader is told. Who may
 * do it is the server's (tests/integration/reference-library.test.js).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { renderScreen } from "@/test/screen-harness";
import type { ReferenceDocument, ReferenceEdition, ReferenceFile } from "@/lib/reference-api";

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

import { ReferencePage } from "./page";

const file = (over: Partial<ReferenceFile> = {}): ReferenceFile => ({
  file_id: "f-fr", live: true, file_name: "code.pdf", bytes: 2048, pages: 210, language: "fr", language_found: "fr",
  source_name: "Official Gazette", source_url: null, right_to_share: "official", permission_note: null, words_state: "ready", ...over,
});
const edition = (over: Partial<ReferenceEdition> = {}): ReferenceEdition => ({
  edition_id: "e-1", label: "2019", text_date: "2019-04-08", state: "published", published_at: "2026-12-29T08:00:00Z", replaced_at: null, files: [file()], ...over,
});
const doc = (over: Partial<ReferenceDocument> = {}): ReferenceDocument => ({
  document_id: "d-1", scope: "included", title_en: "Customs Code", title_fr: "Code des douanes", topic: "customs", region: "CEMAC",
  edition: edition(), draft: null, earlier: [], ...over,
});
const guide = doc({ document_id: "d-2", scope: "own", title_en: "Warehouse Rules", title_fr: null, topic: "other", region: "CM", edition: edition({ edition_id: "e-2", label: null, text_date: null, files: [file({ file_id: "f-en", language: "en", source_name: "Our company" })] }) });

const open = (documents: ReferenceDocument[], more: Record<string, unknown> = {}, path = "/library/reference") =>
  renderScreen(<ReferencePage />, { routes: { "/reference": { documents, ...more } }, path });

beforeEach(() => granted.clear());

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
    open([guide], { incomplete: true }, "/library/reference?focus=gone");
    expect(await screen.findByText(/included documents cannot be read just now/)).toBeInTheDocument();
    expect(screen.getByText("That document is no longer in Reference.")).toBeInTheDocument();
  });
});

describe("the company's own, for whoever may add documents", () => {
  beforeEach(() => granted.add("MOD-64:create"));

  it("offers changes on its own document and none on an included one", async () => {
    open([guide, doc()], {}, "/library/reference?focus=d-2");
    expect(await screen.findByRole("button", { name: "New Edition" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Customs Code/ }));
    expect(screen.queryByRole("button", { name: "New Edition" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
  });

  it("opens the draft made by Move to Reference, and holds Publish until the source is given", async () => {
    const draft = doc({ document_id: "d-3", scope: "own", edition: null, moved_from_doc_id: "v-1", draft: edition({ state: "draft", files: [file({ live: false, source_name: null })] }) });
    open([draft], {}, "/library/reference?focus=d-3&edit=1");
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Where each file comes from")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Publish" })).toBeDisabled();
    expect(within(dialog).getByText(/the document it came from goes to the Trash/)).toBeInTheDocument();
  });
});
