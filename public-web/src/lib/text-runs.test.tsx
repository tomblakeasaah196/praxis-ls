/**
 * The website's shared pieces that put something in FRONT of words, or take
 * words away, under a page translator (lib/text-runs.tsx).
 */
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { Markdown } from "@/components/ui/markdown";
import { PlaceInput } from "@/components/ui/place-input";
import { UploadList } from "@/components/ui/upload-list";
import { Busy } from "@/features/portal/ui/kit";
import type { Upload } from "@/lib/use-upload";
import { describeTranslated, translatePage } from "@/test/page-translator";
import { textRuns } from "./text-runs";

const french = () => translatePage(document.body, () => "Traduit");

describeTranslated("a website button on a translated page", () => {
  it("shows its spinner and takes it away again", () => {
    const { rerender } = render(<Button>Send</Button>);
    expect(translatePage()).toBe(1);

    rerender(<Button loading>Send</Button>);
    const button = screen.getByRole("button", { name: "Send" });
    expect(button).toBeDisabled();
    expect(button.querySelector(".animate-spin")).not.toBeNull();

    rerender(<Button>Send</Button>);
    expect(button).toBeEnabled();
    expect(button.querySelector(".animate-spin")).toBeNull();
  });

  it("shows its new words when they change, not the old translation", () => {
    const { rerender } = render(<Button>Send</Button>);
    french();
    rerender(<Button loading>Sending…</Button>);
    expect(screen.getByRole("button")).toHaveTextContent(/^Sending…$/);
  });

  it("keeps a label and its number as one run, so no gap opens inside the label", () => {
    const n = 3;
    render(<Button>Send {n} Files</Button>);
    expect(screen.getByRole("button", { name: "Send 3 Files" }).children).toHaveLength(1);
  });
});

describeTranslated("a portal button on a translated page", () => {
  it("shows its spinner in front of the words when it had no icon", () => {
    const draw = (busy: boolean) => <button type="button"><Busy busy={busy} />Sign in</button>;
    const { rerender } = render(draw(false));
    expect(translatePage()).toBe(1);
    rerender(draw(true));
    const button = screen.getByRole("button", { name: "Sign in" });
    expect(button.querySelector(".pt-spinner")).not.toBeNull();
    rerender(draw(false));
    expect(button.querySelector(".pt-spinner")).toBeNull();
  });

  it("swaps its words for the spinner when the words are what it holds", () => {
    const draw = (busy: boolean) => <button type="button"><Busy busy={busy}><i />Load more</Busy></button>;
    const { rerender } = render(draw(false));
    translatePage();
    rerender(draw(true));
    expect(screen.getByRole("button")).toHaveTextContent(/^$/);
    rerender(draw(false));
    expect(screen.getByRole("button")).toHaveTextContent(/^Load more$/);
  });
});

describeTranslated("the other shared parts on a translated page", () => {
  it("a field changes its label and becomes required", () => {
    const draw = (label: string, required: boolean) => (
      <>
        <Input id="weight" label={label} required={required} />
        <PlaceInput id="place" label={label} required={required} value="" onChange={() => {}} onPick={() => {}} />
      </>
    );
    const { rerender } = render(draw("Origin", false));
    french();
    rerender(draw("Origin or port", true));
    const labels = [...document.querySelectorAll("label")].map((l) => l.textContent);
    expect(labels).toEqual(["Origin or port*", "Origin or port*"]);
  });

  it("an upload counts up to 100% and finishes", () => {
    const upload = (state: "uploading" | "done", percent: number) =>
      ({ items: [{ id: "a", name: "bill.pdf", bytes: 2048, previewUrl: null, state, percent }], note: null, remove: () => {} }) as unknown as Upload;
    const { rerender } = render(<UploadList upload={upload("uploading", 40)} />);
    french();
    rerender(<UploadList upload={upload("uploading", 70)} />);
    expect(screen.getByText("70%")).toBeInTheDocument();
    french();
    rerender(<UploadList upload={upload("done", 100)} />);
    expect(screen.getByText("100%")).toBeInTheDocument();
  });

  it("a paragraph is drawn again with other words in bold", () => {
    const { rerender, container } = render(<Markdown text="Duties change on **1 March** for most goods." />);
    french();
    rerender(<Markdown text="Les droits changent." />);
    expect(container).toHaveTextContent(/^Les droits changent\.$/);
    french();
    rerender(<Markdown text="**Attention** : les droits changent." />);
    expect(container).toHaveTextContent(/^Attention : les droits changent\.$/);
  });
});

describe("textRuns", () => {
  it("wraps words, leaves elements and lone spaces as they are, and looks inside a fragment", () => {
    const { container } = render(<div>{textRuns(<><i>a</i> <b>b</b> words {1}</>)}</div>);
    expect(container.innerHTML).toBe("<div><i>a</i> <b>b</b><span> words 1</span></div>");
  });

  it("draws nothing for nothing", () => {
    const { container } = render(<div>{textRuns([null, false, ""])}</div>);
    expect(container.innerHTML).toBe("<div></div>");
  });
});
