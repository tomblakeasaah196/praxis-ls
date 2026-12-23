/**
 * The two shared pieces that put something in FRONT of words, under a page
 * translator: the button's spinner and the upload's tick (lib/text-runs.tsx).
 */
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { Button } from "@/components/ui/button";
import { UploadProgress } from "@/components/ui/upload-progress";
import { SendIcon } from "@/components/ui/icons";
import { describeTranslated, translatePage } from "@/test/page-translator";
import { textRuns } from "./text-runs";

describeTranslated("a button on a translated page", () => {
  it("shows its spinner and takes it away again", () => {
    const { rerender } = render(<Button icon={<SendIcon />}>Send</Button>);
    expect(translatePage()).toBe(1);

    rerender(<Button icon={<SendIcon />} loading>Send</Button>);
    const button = screen.getByRole("button", { name: "Send" });
    expect(button).toBeDisabled();
    expect(button.querySelector(".animate-spin")).not.toBeNull();

    rerender(<Button icon={<SendIcon />}>Send</Button>);
    expect(button).toBeEnabled();
    expect(button.querySelector(".animate-spin")).toBeNull();
  });

  it("shows its new words when they change, not the old translation", () => {
    const { rerender } = render(<Button>Save</Button>);
    translatePage(document.body, () => "Enregistrer");
    rerender(<Button loading>Saving…</Button>);
    expect(screen.getByRole("button")).toHaveTextContent("Saving…");
    expect(screen.getByRole("button")).not.toHaveTextContent("Enregistrer");
  });

  it("keeps a label and its number as one run, so no gap opens inside the label", () => {
    const n = 3;
    render(<Button icon={null}>Delete {n} Conversations</Button>);
    const button = screen.getByRole("button", { name: "Delete 3 Conversations" });
    expect(button.children).toHaveLength(1);
  });
});

describeTranslated("an upload on a translated page", () => {
  it("finishes: the tick arrives with the words it stands before", () => {
    const { rerender } = render(<UploadProgress state="uploading" percent={40} />);
    translatePage();
    rerender(<UploadProgress state="success" percent={100} />);
    expect(screen.getByText("✓ Upload complete")).toBeInTheDocument();
    expect(screen.getByText("100%")).toBeInTheDocument();
  });
});

describe("textRuns", () => {
  it("wraps words, leaves elements and lone spaces as they are, and looks inside a fragment", () => {
    const { container } = render(
      <div>{textRuns(<><i>a</i> <b>b</b> words {1}</>)}</div>,
    );
    expect(container.innerHTML).toBe("<div><i>a</i> <b>b</b><span> words 1</span></div>");
  });

  it("draws nothing for nothing", () => {
    const { container } = render(<div>{textRuns([null, false, ""])}</div>);
    expect(container.innerHTML).toBe("<div></div>");
  });
});
