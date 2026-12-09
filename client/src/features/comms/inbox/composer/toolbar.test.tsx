/**
 * The link tool (Smart Comms audit M18, M14).
 *
 * With nothing selected, `setLink` has no text to put the link on and added
 * nothing at all: the person typed an address, pressed Add, and the email was
 * unchanged. The address itself is now inserted as the link's text. The dialog
 * and its button share one name, **Add Link**.
 */
import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ComposerToolbar } from "./toolbar";
import type { Editor } from "./use-editor";

/** Just enough of a TipTap editor: a chain that records what it was asked. */
function fakeEditor(selectionEmpty: boolean) {
  const calls: { name: string; args: unknown[] }[] = [];
  const chain: Record<string, unknown> = {};
  for (const name of ["focus", "setLink", "unsetLink", "insertContent", "toggleBold", "toggleItalic", "toggleUnderline", "toggleBulletList", "toggleOrderedList"]) {
    chain[name] = (...args: unknown[]) => {
      calls.push({ name, args });
      return chain;
    };
  }
  chain.run = () => true;
  const editor = {
    isActive: () => false,
    chain: () => chain,
    on: vi.fn(),
    off: vi.fn(),
    state: { selection: { empty: selectionEmpty } },
  } as unknown as Editor;
  return { editor, calls };
}

async function addLink(url: string) {
  const tool = screen.getByRole("button", { name: "Link" });
  await userEvent.pointer({ keys: "[MouseLeft>]", target: tool });
  const dialog = await screen.findByRole("dialog", { name: "Add Link" });
  await userEvent.type(within(dialog).getByRole("textbox"), url);
  await userEvent.click(screen.getByRole("button", { name: "Add Link" }));
}

describe("the link tool", () => {
  it("WITH NOTHING SELECTED inserts the address as the link's text", async () => {
    const { editor, calls } = fakeEditor(true);
    render(<ComposerToolbar editor={editor} />);
    await addLink("https://maersk.com");
    const insert = calls.find((c) => c.name === "insertContent");
    expect(insert?.args[0]).toEqual({
      type: "text",
      text: "https://maersk.com",
      marks: [{ type: "link", attrs: { href: "https://maersk.com" } }],
    });
    expect(calls.some((c) => c.name === "setLink")).toBe(false);
  });

  it("with text selected, links that text", async () => {
    const { editor, calls } = fakeEditor(false);
    render(<ComposerToolbar editor={editor} />);
    await addLink("https://maersk.com");
    expect(calls.find((c) => c.name === "setLink")?.args[0]).toEqual({ href: "https://maersk.com" });
    expect(calls.some((c) => c.name === "insertContent")).toBe(false);
  });

  it("names the dialog and its button the same", async () => {
    const { editor } = fakeEditor(true);
    render(<ComposerToolbar editor={editor} />);
    await userEvent.pointer({ keys: "[MouseLeft>]", target: screen.getByRole("button", { name: "Link" }) });
    expect(await screen.findByRole("dialog", { name: "Add Link" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add Link" })).toBeInTheDocument();
  });
});
