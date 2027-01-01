/**
 * A colleague named with an @ in a note (owner, 25/12/2026): the list the box
 * opens, what picking somebody writes, and the names as a note is read.
 */
import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { authContextMock, renderScreen } from "@/test/screen-harness";
import * as apiClient from "@/lib/api-client";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/modal";
import { NoteBox, NoteText, type NoteBoxProps } from "./note-box";

vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  const mod = await apiClientMock();
  return { ...mod, tenant: vi.fn(mod.tenant) };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

const PEOPLE = [
  { user_id: "u-aline", name: "Aline Mbarga", avatar_ref: null },
  { user_id: "u-bruno", name: "Bruno Nkolo", avatar_ref: null },
  { user_id: "u-test", name: "Test Operator", avatar_ref: null },
];
const routes = { "/notifications/note-people": PEOPLE };
const asked = () => vi.mocked(apiClient.tenant).mock.calls.map((c) => c[0]).filter((p) => String(p).startsWith("/notifications/note-people"));

const saved = vi.fn();
function Note({ on = "lead", ...rest }: Partial<NoteBoxProps>) {
  const [value, setValue] = React.useState("");
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        saved(value);
      }}
    >
      <Field label="Note">
        <NoteBox on={on} value={value} onValueChange={setValue} {...rest} />
      </Field>
    </form>
  );
}
const box = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Note" });
const offered = () => screen.queryAllByRole("option").map((o) => o.textContent?.replace(/^[A-Z]{2}/, ""));
/** The people have been read: the box says an @ works. */
const ready = () => screen.findByPlaceholderText("Add a note. Type @ to mention a colleague.");

beforeEach(() => {
  vi.mocked(apiClient.tenant).mockClear();
  saved.mockClear();
});

describe("the box", () => {
  it.each([["one line", false], ["several lines", true]])("offers the colleagues who can open the record, never the reader: %s", async (_, multiline) => {
    const user = userEvent.setup();
    const { container } = renderScreen(<Note multiline={multiline} />, { routes });
    await ready();
    await user.type(box(), "Ask @");
    expect(offered()).toEqual(["Aline Mbarga", "Bruno Nkolo"]);
    expect(box()).toHaveAttribute("aria-activedescendant", screen.getAllByRole("option")[0].id);
    expect((await axe(container)).violations).toEqual([]);
    await user.type(box(), "bru{Enter}");
    expect(box()).toHaveValue("Ask @Bruno Nkolo ");
    expect(offered()).toEqual([]);
    // Enter chose the name. It did not save the note under it.
    expect(saved).not.toHaveBeenCalled();
  });

  it("puts a name into the middle of what is written, with the caret after it", async () => {
    const user = userEvent.setup();
    renderScreen(<Note />, { routes });
    await ready();
    await user.type(box(), "Ask  about the rate");
    box().setSelectionRange(4, 4);
    await user.type(box(), "@al", { initialSelectionStart: 4, initialSelectionEnd: 4 });
    await user.click(screen.getByRole("option", { name: /Aline/ }));
    expect(box()).toHaveValue("Ask @Aline Mbarga about the rate");
    expect(box()).toHaveFocus();
    expect(box().selectionStart).toBe("Ask @Aline Mbarga ".length);
  });

  it("moves with the arrows, and an address is not a name", async () => {
    const user = userEvent.setup();
    renderScreen(<Note />, { routes });
    await ready();
    await user.type(box(), "a.b@");
    expect(offered()).toEqual([]);
    await user.clear(box());
    await user.type(box(), "@{ArrowDown}{Enter}");
    expect(box()).toHaveValue("@Bruno Nkolo ");
  });

  it("closes the list with Esc and leaves the dialog open, with what was typed", async () => {
    const user = userEvent.setup();
    const close = vi.fn();
    renderScreen(<Dialog open onClose={close} title="Meeting"><Note /></Dialog>, { routes });
    await ready();
    await user.type(box(), "@");
    expect(offered()).toHaveLength(2);
    await user.keyboard("{Escape}");
    expect(offered()).toEqual([]);
    expect(close).not.toHaveBeenCalled();
    expect(box()).toHaveValue("@");
    // The list is gone, so the next one is for the window, which asks first.
    await user.keyboard("{Escape}");
    expect(close).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Close without saving?" })).toBeInTheDocument();
  });

  it("goes when the box is left", async () => {
    const user = userEvent.setup();
    renderScreen(<Note />, { routes });
    await ready();
    await user.type(box(), "@");
    fireEvent.blur(box());
    expect(offered()).toEqual([]);
  });

  it("is an ordinary box where nobody can be named, and asks for nobody", async () => {
    const user = userEvent.setup();
    renderScreen(<Note on={null} />, { routes });
    await user.type(box(), "@al");
    expect(offered()).toEqual([]);
    expect(box()).toHaveAttribute("placeholder", "Add a note");
    expect(asked()).toEqual([]);
  });
});

describe("a note as it is read", () => {
  it("draws the names in it, the reader's own apart, and leaves @all as words", async () => {
    const { container } = renderScreen(<p><NoteText on="lead" text="@Aline Mbarga and @Test Operator, not @all or @Nobody Here" /></p>, { routes });
    await waitFor(() => expect(container.querySelectorAll("[data-mention]")).toHaveLength(2));
    expect([...container.querySelectorAll("[data-mention]")].map((n) => [n.textContent, n.getAttribute("data-mention-me")])).toEqual([
      ["@Aline Mbarga", null], ["@Test Operator", "true"],
    ]);
    expect(container.querySelector("p")?.textContent).toBe("@Aline Mbarga and @Test Operator, not @all or @Nobody Here");
  });

  it("asks for nobody when the note names nobody", () => {
    renderScreen(<p><NoteText on="lead" text="Called them back" /></p>, { routes });
    expect(screen.getByText("Called them back")).toBeInTheDocument();
    expect(asked()).toEqual([]);
  });
});
