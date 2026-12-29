/**
 * The Library's preview window (DOC-05). The server says how a file is shown
 * (`X-Praxis-Preview`); this pins that the screen does what it says: a
 * converted Office file is drawn as the pages of the PDF it now is, the light HTML preview
 * goes into a frame with an EMPTY sandbox (no scripts, no same-origin), and a
 * file with nothing to show says why in one sentence pointing at Download.
 */
import { Blob as NodeBlob } from "node:buffer";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { VaultPreviewBody } from "./vault-preview-dialog";
import { findSheet } from "@/test/pdf-pages";

vi.mock("@/lib/pdfjs", async () => (await import("@/test/pdf-pages")).pdfjsMock());

const { reader } = vi.hoisted(() => ({ reader: vi.fn() }));
vi.mock("@/components/reader/reader", () => ({ Reader: (p: unknown) => { reader(p); return null; } }));

function answer(kind: string, body: BodyInit, type: string, status = 200) {
  return new Response(body, { status, headers: { "X-Praxis-Preview": kind, "Content-Type": type } });
}

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  URL.createObjectURL = vi.fn(() => "blob:preview");
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => vi.unstubAllGlobals());

describe("VaultPreviewBody", () => {
  it("asks the preview route, and draws a converted Word file as a PDF", async () => {
    fetchMock.mockResolvedValue(answer("pdf", "%PDF-1.7", "application/pdf"));
    const { container } = render(<VaultPreviewBody docId="doc-1" title="Contract" />);
    expect(await findSheet({ name: "Contract, Page 1 of 1" })).toBeTruthy();
    expect(fetchMock.mock.calls[0][0]).toBe("/api/tenant/documents/doc-1/preview");
    expect(container.querySelector("iframe")).toBeNull();
  });

  it("opens a PDF over the whole screen, with its place kept and a link to its pages, and nothing else that way", async () => {
    fetchMock.mockImplementation(async () => answer("pdf", "%PDF-1.7", "application/pdf"));
    const { unmount } = render(<VaultPreviewBody docId="doc-1" title="Contract" filename="contract.pdf" linkTo={(n) => `/library/documents?focus=doc-1&page=${n}`} />);
    await userEvent.click(await screen.findByRole("button", { name: "Full Screen" }));
    expect(reader).toHaveBeenLastCalledWith(expect.objectContaining({ title: "Contract", place: { shelf: "vault", id: "doc-1" } }));
    expect(reader.mock.lastCall?.[0].linkTo(4)).toBe("/library/documents?focus=doc-1&page=4");
    unmount();

    render(<VaultPreviewBody docId="doc-1" title="Contract" readAt={3} />);
    await waitFor(() => expect(reader).toHaveBeenLastCalledWith(expect.objectContaining({ page: 3 })));
  });

  // A fetched file is not always the page's own kind of Blob: Node 20, which CI
  // runs, answers with its own, and FileReader refuses it.
  it("draws a fetched file whatever kind of blob it comes as", async () => {
    const fetched = new NodeBlob(["%PDF-1.7"], { type: "application/pdf" }) as unknown as Blob;
    fetchMock.mockResolvedValue(Object.assign(answer("pdf", "", "application/pdf"), { blob: async () => fetched }));
    render(<VaultPreviewBody docId="doc-1" title="Contract" />);
    expect(await findSheet({ name: "Contract, Page 1 of 1" })).toBeTruthy();
  });

  it("puts the light preview in a frame with an empty sandbox, and says the layout is approximate", async () => {
    fetchMock.mockResolvedValue(
      answer("html", JSON.stringify({ data: { kind: "html", html: "<p>Delivery terms</p>", truncated: false } }), "application/json"),
    );
    const { container } = render(<VaultPreviewBody docId="doc-2" title="Terms" />);
    await waitFor(() => expect(container.querySelector("iframe")).not.toBeNull());
    const frame = container.querySelector("iframe") as HTMLIFrameElement;
    expect(frame.getAttribute("sandbox")).toBe("");
    expect(frame.getAttribute("srcdoc")).toContain("<p>Delivery terms</p>");
    expect(screen.getByText("Layout is approximate here. Download for the original.")).toBeTruthy();
  });

  it("says a busy server is busy, and points at Download", async () => {
    fetchMock.mockResolvedValue(
      answer("download", JSON.stringify({ data: { kind: "download", reason: "busy" } }), "application/json"),
    );
    render(<VaultPreviewBody docId="doc-3" title="Deck" />);
    expect(await screen.findByText("The preview is busy. Try again in a minute, or use Download.")).toBeTruthy();
  });

  it("shows the server's one sentence for a file nothing can read", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: { code: "PREVIEW_UNREADABLE", message: "This file could not be read." } }), {
        status: 422,
        headers: { "Content-Type": "application/json" },
      }),
    );
    render(<VaultPreviewBody docId="doc-4" title="Broken" />);
    expect(await screen.findByText("This file could not be read.")).toBeTruthy();
  });
});
