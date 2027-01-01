/**
 * A window never throws away what was typed in it (meeting of 31/12/2026,
 * APP-46). An outside press, Escape and the X ask first when something typed
 * would go; Cancel and Save close directly; an untouched window closes at once.
 */
import * as React from "react";
import { describe, it, expect, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { ConfirmDialog, Dialog } from "@/components/ui/dialog";
import { FileDrop } from "@/components/ui/file-drop";
import { UploadList } from "@/components/ui/image-upload";
import { noteSave } from "@/lib/typed-window";
import type { UploadItem } from "@/lib/use-upload";

const QUESTION = "Close without saving?";
const question = () => screen.queryByRole("dialog", { name: QUESTION });

/** Radix starts listening for outside presses one tick after a window opens. */
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
async function pressOutside() {
  await settle();
  fireEvent.pointerDown(document.body, { button: 0 });
  fireEvent.click(document.body);
}
async function pressEscape() {
  await userEvent.keyboard("{Escape}");
}
async function pressX(name = "New Client") {
  await userEvent.click(within(screen.getByRole("dialog", { name })).getByRole("button", { name: "Close" }));
}
const WAYS: [string, () => Promise<void>][] = [
  ["an outside press", pressOutside],
  ["Escape", pressEscape],
  ["the X", () => pressX()],
];

function Form({ onClose, children, ...rest }: { onClose: () => void; children?: React.ReactNode } & Partial<React.ComponentProps<typeof Dialog>>) {
  const [name, setName] = React.useState("");
  return (
    <Dialog
      open
      onClose={onClose}
      title="New Client"
      footer={<button type="button" onClick={onClose}>Cancel</button>}
      {...rest}
    >
      <input aria-label="Name" value={name} onChange={(e) => setName(e.target.value)} />
      {children}
    </Dialog>
  );
}

describe("a window with nothing typed", () => {
  it.each(WAYS)("closes at once on %s", async (_way, leave) => {
    const onClose = vi.fn();
    render(<Form onClose={onClose} />);
    await leave();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(question()).toBeNull();
  });

  it("closes at once when what was typed was erased again", async () => {
    const onClose = vi.fn();
    render(<Form onClose={onClose} />);
    await userEvent.type(screen.getByLabelText("Name"), "Ab");
    await userEvent.clear(screen.getByLabelText("Name"));
    await pressEscape();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes at once when only a list of choices was touched", async () => {
    const onClose = vi.fn();
    render(
      <Form onClose={onClose}>
        <input type="search" aria-label="Search" />
        <input role="combobox" aria-label="Country" aria-expanded="false" aria-controls="none" />
        <label><input type="checkbox" />Active</label>
        <div data-not-typed><input aria-label="Page" /></div>
        <input type="password" aria-label="Your password" />
        <input autoComplete="one-time-code" aria-label="Code" />
      </Form>,
    );
    for (const label of ["Search", "Country", "Page", "Your password", "Code"]) await userEvent.type(screen.getByLabelText(label), "ab");
    await userEvent.click(screen.getByLabelText("Active"));
    await pressEscape();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("a window with something typed", () => {
  it.each(WAYS)("asks on %s, and keeps the text when told to", async (_way, leave) => {
    const onClose = vi.fn();
    render(<Form onClose={onClose} />);
    await userEvent.type(screen.getByLabelText("Name"), "Port agent");
    await leave();
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.click(within(question()!).getByRole("button", { name: "Keep Editing" }));
    expect(question()).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Name")).toHaveValue("Port agent");
    await waitFor(() => expect(screen.getByRole("dialog", { name: "New Client" })).toContainElement(document.activeElement as HTMLElement));
  });

  it.each(WAYS)("closes after %s once the answer is yes, and only once", async (_way, leave) => {
    const onClose = vi.fn();
    render(<Form onClose={onClose} />);
    await userEvent.type(screen.getByLabelText("Name"), "P");
    await leave();
    await userEvent.click(within(question()!).getByRole("button", { name: "Close Without Saving" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes directly on Cancel", async () => {
    const onClose = vi.fn();
    render(<Form onClose={onClose} />);
    await userEvent.type(screen.getByLabelText("Name"), "P");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(question()).toBeNull();
  });

  it("asks about an answer changed in a filled form, a long text and a formatted text", async () => {
    for (const box of [
      <input key="i" aria-label="Box" defaultValue="Douala" />,
      <textarea key="t" aria-label="Box" defaultValue="Douala" />,
      <div key="d" contentEditable suppressContentEditableWarning role="textbox" aria-label="Box" tabIndex={0}>Douala</div>,
    ]) {
      const onClose = vi.fn();
      const { unmount } = render(<Dialog open onClose={onClose} title="New Client">{box}</Dialog>);
      await userEvent.click(screen.getByLabelText("Box"));
      await userEvent.keyboard("x");
      await pressEscape();
      expect(question()).not.toBeNull();
      expect(onClose).not.toHaveBeenCalled();
      unmount();
    }
  });

  it("goes back to the box after a press on the grey around the window", async () => {
    render(<Form onClose={() => undefined} />);
    await userEvent.type(screen.getByLabelText("Name"), "P");
    await settle();
    // A real press, with the focus change a browser makes on the way.
    await userEvent.click(document.querySelector(".bg-black\\/40") as HTMLElement);
    await userEvent.click(within(question()!).getByRole("button", { name: "Keep Editing" }));
    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveFocus());
  });

  it("a second Escape does not answer the question", async () => {
    const onClose = vi.fn();
    render(<Form onClose={onClose} />);
    await userEvent.type(screen.getByLabelText("Name"), "P");
    await pressEscape();
    await pressEscape();
    expect(onClose).not.toHaveBeenCalled();
    expect(question()).not.toBeNull();
  });

  it("starts afresh when it opens again", async () => {
    function Twice() {
      const [open, setOpen] = React.useState(true);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>Open</button>
          <Dialog open={open} onClose={() => setOpen(false)} title="New Client"><input aria-label="Name" /></Dialog>
        </>
      );
    }
    render(<Twice />);
    await userEvent.type(screen.getByLabelText("Name"), "P");
    await pressEscape();
    await userEvent.click(screen.getByRole("button", { name: "Close Without Saving" }));
    await userEvent.click(screen.getByRole("button", { name: "Open" }));
    await pressEscape();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("the question goes with a window that a save under way has closed", async () => {
    function Saved() {
      const [open, setOpen] = React.useState(true);
      return (
        <>
          <Dialog open={open} onClose={() => setOpen(false)} title="New Client"><input aria-label="Name" /></Dialog>
          <button type="button" data-testid="done" onClick={() => setOpen(false)}>Saved</button>
          <button type="button" data-testid="again" onClick={() => setOpen(true)}>Open</button>
        </>
      );
    }
    render(<Saved />);
    await userEvent.type(screen.getByLabelText("Name"), "P");
    await pressEscape();
    fireEvent.click(screen.getByTestId("done"));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByTestId("again"));
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(question()).toBeNull();
  });

  it("the question has no axe violations", async () => {
    render(<Form onClose={() => undefined} />);
    await userEvent.type(screen.getByLabelText("Name"), "P");
    await pressEscape();
    expect(await axe(question()!)).toHaveNoViolations();
  });
});

describe("steps, tabs and what was saved in between", () => {
  function Steps({ onClose, sends }: { onClose: () => void; sends: boolean }) {
    const [step, setStep] = React.useState(1);
    const next = () => { if (sends) noteSave(); setStep(2); };
    return (
      <Dialog open onClose={onClose} title="New Client">
        {step === 1 ? <input aria-label="Name" /> : <p>Second part</p>}
        <button type="button" onClick={next}>Next</button>
      </Dialog>
    );
  }

  it("text typed on an earlier step still counts", async () => {
    const onClose = vi.fn();
    render(<Steps onClose={onClose} sends={false} />);
    await userEvent.type(screen.getByLabelText("Name"), "P");
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    await pressEscape();
    expect(question()).not.toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("text that left the window with a save does not: it says nothing false", async () => {
    const onClose = vi.fn();
    render(<Steps onClose={onClose} sends />);
    await userEvent.type(screen.getByLabelText("Name"), "P");
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    await pressEscape();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("text still in its box counts, whatever else was saved meanwhile", async () => {
    const onClose = vi.fn();
    render(<Form onClose={onClose} />);
    await userEvent.type(screen.getByLabelText("Name"), "P");
    noteSave();
    await pressEscape();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("a field that is saved without closing the window", () => {
  it("asks until it is saved, and no longer after", async () => {
    const onClose = vi.fn();
    render(<Form onClose={onClose}><div data-saved-in-place><input aria-label="Cap" /></div></Form>);
    await userEvent.type(screen.getByLabelText("Cap"), "5");
    await pressEscape();
    await userEvent.click(screen.getByRole("button", { name: "Keep Editing" }));
    noteSave();
    await pressEscape();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("asks again about what is typed after the save", async () => {
    const onClose = vi.fn();
    render(<Form onClose={onClose}><div data-saved-in-place><input aria-label="Cap" /></div></Form>);
    await userEvent.type(screen.getByLabelText("Cap"), "5");
    noteSave();
    await userEvent.type(screen.getByLabelText("Cap"), "0");
    await pressEscape();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("what the window's own form says", () => {
  it("dirty asks although nothing was typed", async () => {
    const onClose = vi.fn();
    render(<Form onClose={onClose} dirty />);
    await pressEscape();
    expect(question()).not.toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("dirty={false} never asks", async () => {
    const onClose = vi.fn();
    render(<Form onClose={onClose} dirty={false} />);
    await userEvent.type(screen.getByLabelText("Name"), "P");
    await pressEscape();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("a window that takes no outside press still asks on the X", async () => {
    const onClose = vi.fn();
    render(<Form onClose={onClose} dismissible={false} />);
    await userEvent.type(screen.getByLabelText("Name"), "P");
    await pressOutside();
    await pressEscape();
    expect(question()).toBeNull();
    await pressX();
    expect(question()).not.toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("a reason typed in a question is kept too", async () => {
    const onClose = vi.fn();
    render(<ConfirmDialog open onClose={onClose} onConfirm={() => undefined} title="New Client" body={<textarea aria-label="Reason" />} />);
    await userEvent.type(screen.getByLabelText("Reason"), "Late");
    await pressEscape();
    expect(question()).not.toBeNull();
    await userEvent.click(within(question()!).getByRole("button", { name: "Keep Editing" }));
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("a window opened from a window", () => {
  function Two({ onOuter, onInner }: { onOuter: () => void; onInner: () => void }) {
    const [inner, setInner] = React.useState(true);
    return (
      <Form onClose={onOuter}>
        <Dialog open={inner} onClose={() => { onInner(); setInner(false); }} title="New Port"><input aria-label="Port" /></Dialog>
      </Form>
    );
  }

  it("what was typed in the inner one is asked once, by the inner one", async () => {
    const onOuter = vi.fn();
    const onInner = vi.fn();
    render(<Two onOuter={onOuter} onInner={onInner} />);
    await userEvent.type(screen.getByLabelText("Port"), "K");
    await pressEscape();
    expect(screen.getAllByRole("dialog", { name: QUESTION })).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: "Close Without Saving" }));
    expect(onInner).toHaveBeenCalledTimes(1);
    expect(onOuter).not.toHaveBeenCalled();
    // Nothing was typed in the outer one, so it goes at once.
    await pressEscape();
    expect(onOuter).toHaveBeenCalledTimes(1);
  });
});

describe("a file chosen and not sent", () => {
  const file = new File(["x"], "receipt.pdf", { type: "application/pdf" });
  const item = (state: UploadItem["state"]): UploadItem => ({
    id: "1", file, prepared: file, previewUrl: null, state, percent: 0, error: null, errorCause: null, result: null, originalBytes: 1, bytes: 1,
  });
  const drop = (sent: boolean) => <FileDrop file={file} onPick={() => undefined} accept=".pdf" label="Scan" uploadProgress={sent ? 100 : null} uploadSuccess={sent} />;
  const list = (state: UploadItem["state"]) => <UploadList items={[item(state)]} onRemove={() => undefined} onRetry={() => undefined} />;

  it.each([
    ["waiting in a list", list("idle"), true],
    ["refused by the server", list("error"), true],
    ["already sent", list("success"), false],
    ["in a drop box", drop(false), true],
    ["in a drop box, already sent", drop(true), false],
  ])("%s", async (_what, body, asks) => {
    const onClose = vi.fn();
    render(<Form onClose={onClose}>{body}</Form>);
    await pressEscape();
    expect(Boolean(question())).toBe(asks);
    expect(onClose).toHaveBeenCalledTimes(asks ? 0 : 1);
  });
});
