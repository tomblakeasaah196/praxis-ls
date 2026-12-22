/**
 * The one preview every screen uses (owner, 22/12/2026: a preview is the page
 * as it prints): the PDF's own sheets, kept on screen while a newer printing
 * is on its way, and the values an editor prints as links opening their field.
 */
import { describe, it, expect, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { pdfOf, pdfRefused, pdfSlow } from "@/test/pdf-pages";

vi.mock("@/lib/pdfjs", async () =>
  (await import("@/test/pdf-pages")).pdfjsMock(1, ["https://field.invalid/job_title", "https://example.test/elsewhere"]),
);

import { ApiError } from "@/lib/api-client";
import { DocumentPreview } from "./document-preview";
import { PdfPages } from "./pdf-pages";

const sheet = (n: number, of: number) => ({ name: `Quotation, Page ${n} of ${of}` });

describe("DocumentPreview", () => {
  it("shows every page of the PDF, and page arrows only when there is more than one", async () => {
    const { rerender, container } = render(<DocumentPreview title="Quotation" stamp="a" load={async () => pdfOf(1)} />);
    expect(await screen.findByRole("group", sheet(1, 1))).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Next Page" })).toBeNull();
    expect(container.querySelector("iframe")).toBeNull();

    rerender(<DocumentPreview title="Quotation" stamp="b" load={async () => pdfOf(3)} />);
    expect(await screen.findByRole("group", sheet(3, 3))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next Page" })).toBeEnabled();
    expect(await axe(container)).toHaveNoViolations();
  });

  it("keeps the pages on screen until the new ones are ready, and says so", async () => {
    let arrive: (b: Blob) => void = () => {};
    const { rerender } = render(<DocumentPreview title="Quotation" stamp={1} load={async () => pdfOf(1)} />);
    await screen.findByRole("group", sheet(1, 1));

    rerender(<DocumentPreview title="Quotation" stamp={2} load={() => new Promise((r) => { arrive = r; })} />);
    expect(await screen.findByText("Updating…")).toBeInTheDocument();
    expect(screen.getByRole("group", sheet(1, 1))).toBeInTheDocument();

    await waitFor(() => expect(arrive).not.toBe(undefined));
    await act(async () => arrive(pdfOf(2)));
    expect(await screen.findByRole("group", sheet(2, 2))).toBeInTheDocument();
    expect(screen.queryByText("Updating…")).toBeNull();
  });

  it("keeps them when the new printing fails, and Try Again fetches it", async () => {
    let fail = true;
    const load = vi.fn(async () => {
      if (fail) throw new Error("The document is taking too long to print.");
      return pdfOf(2);
    });
    const { rerender } = render(<DocumentPreview title="Quotation" stamp={1} load={async () => pdfOf(1)} />);
    await screen.findByRole("group", sheet(1, 1));
    rerender(<DocumentPreview title="Quotation" stamp={2} load={load} />);
    expect(await screen.findByText("Preview could not update")).toBeInTheDocument();
    expect(screen.getByRole("group", sheet(1, 1))).toBeInTheDocument();

    fail = false;
    await userEvent.click(screen.getByRole("button", { name: "Try Again" }));
    expect(await screen.findByRole("group", sheet(2, 2))).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("says why when there is nothing to show yet", async () => {
    render(<DocumentPreview title="Quotation" stamp={1} load={async () => { throw new ApiError("FORBIDDEN", "You cannot open this document.", 403); }} />);
    expect(await screen.findByText(/You cannot open this document/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try Again" })).toBeInTheDocument();
  });

  it("makes a printed value a button to its field, and leaves every other link alone", async () => {
    const onOpen = vi.fn();
    render(
      <DocumentPreview
        title="Quotation"
        stamp={1}
        load={async () => pdfOf(1)}
        links={{ prefix: "https://field.invalid/", label: "Edit This Value", onOpen, active: null }}
      />,
    );
    const values = await screen.findAllByRole("button", { name: /Edit This Value/ });
    expect(values).toHaveLength(1);
    await userEvent.click(values[0]);
    expect(onOpen).toHaveBeenCalledWith("job_title");
  });
});

describe("a PDF that cannot be shown", () => {
  it.each([
    ["PasswordException", "This PDF is locked with a password. Download it to open it."],
    ["InvalidPDFException", "This file is damaged or is not a PDF, so its pages cannot be shown."],
    ["UnknownErrorException", "This document could not be shown."],
  ])("says why in words a reader can act on (%s), never the reader's own error", async (error, said) => {
    render(<PdfPages blob={pdfRefused(error)} title="Scan" />);
    expect(await screen.findByText(said)).toBeInTheDocument();
    expect(screen.queryByText(/Invalid PDF structure/)).toBeNull();
    // A document the app printed has its own Download beside it: none is added.
    expect(screen.queryByRole("button", { name: "Download" })).toBeNull();
  });

  it("offers a stored file as it is: to open, by the screen's own words, or to save", async () => {
    const open = vi.fn();
    vi.stubGlobal("open", open);
    URL.createObjectURL = vi.fn(() => "blob:cv");
    render(<PdfPages blob={pdfRefused("InvalidPDFException")} title="CV" file={{ name: "CV Awa Ndiaye", openLabel: "Open the CV" }} />);
    await userEvent.click(await screen.findByRole("button", { name: "Open the CV" }));
    expect(open).toHaveBeenCalledWith("blob:cv", "_blank", "noopener");
    let saved = "";
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { saved = this.download; });
    await userEvent.click(screen.getByRole("button", { name: "Download" }));
    expect(saved).toBe("CV Awa Ndiaye.pdf");
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("says so when the pages take too long, instead of preparing for ever (REC-02)", async () => {
    render(<PdfPages blob={pdfSlow()} title="CV" file={{ name: "cv.pdf" }} lateMs={30} />);
    expect(screen.getByText("Preparing the document…")).toBeInTheDocument();
    expect(await screen.findByText("The preview is taking too long.")).toBeInTheDocument();
    expect(screen.queryByText("Preparing the document…")).toBeNull();
    expect(screen.getByRole("button", { name: "Open in a New Tab" })).toBeInTheDocument();
  });
});
