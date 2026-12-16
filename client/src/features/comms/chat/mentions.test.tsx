/**
 * @mentions in the chat (owner request, 16 Dec 2026): the picker the composer
 * opens on `@`, driven through the REAL editor, and the chips a bubble draws.
 */
import { describe, it, expect, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { Editor } from "@tiptap/react";
import { Composer } from "./composer";
import { MessageText } from "./message-text";
import { JumpToMention, MentionProvider, type MentionPerson } from "./mentions";
import { mentionOptions } from "./mention-model";

vi.mock("@/lib/use-upload", () => ({
  useUpload: () => ({ busy: false, items: [], pick: vi.fn(), reset: vi.fn(), remove: vi.fn(), retry: vi.fn() }),
}));
vi.mock("@/lib/fab-floor", () => ({ useFabFloor: vi.fn() }));
vi.mock("@/lib/smartcomm-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/smartcomm-api")>()),
  getChannelDraft: vi.fn().mockResolvedValue(null),
  clearChannelDraft: vi.fn().mockResolvedValue(undefined),
  saveChannelDraft: vi.fn().mockResolvedValue(undefined),
  previewLink: vi.fn().mockResolvedValue({ card: null }),
}));
vi.mock("@/components/ui/toast", () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }),
}));
vi.mock("./composer-actions", () => ({ ComposerActions: () => null }));
vi.mock("./voice-recorder", () => ({ VoiceRecorder: () => null }));
vi.mock("@/lib/route-access", () => ({
  useCanOpenRoute: () => () => true,
  useCan: () => () => true,
}));

const people: MentionPerson[] = [
  { user_id: "u-tim", name: "Timothee Massomba" },
  { user_id: "u-yh", name: "YANKAM HAPPY LINE AUDREY" },
  { user_id: "u-joel", name: "Joël Efala" },
];

function editorOf(): Editor {
  const box = screen.getByRole("textbox", { name: "Write a message" });
  return (box as unknown as { editor: Editor }).editor;
}

function renderComposer(onQueue = vi.fn()) {
  render(
    <Composer channelId="g-1" onSent={vi.fn()} onQueue={onQueue} mentionPeople={people} allowMentionAll />,
  );
  return onQueue;
}

describe("mentionOptions", () => {
  it("matches the start of the name or of any word in it, accents ignored", () => {
    const names = (q: string) =>
      mentionOptions(people, q).map((o) => (o.kind === "all" ? "@all" : o.person.name));
    expect(names("tim")).toEqual(["Timothee Massomba"]);
    expect(names("mass")).toEqual(["Timothee Massomba"]);
    expect(names("joel")).toEqual(["Joël Efala"]);
    expect(names("al")).toEqual(["@all"]);
    expect(names("")).toHaveLength(4);
  });

  it("matches nobody once a whole name and a space have been typed, which closes the list", () => {
    expect(mentionOptions(people, "Timothee Massomba ")).toEqual([]);
    expect(mentionOptions(people, "Timothee ").map((o) => o.kind)).toEqual(["person"]);
  });

  it("offers @all only where it is allowed", () => {
    expect(mentionOptions(people, "", { allowAll: false }).some((o) => o.kind === "all")).toBe(false);
  });
});

describe("the composer's @ picker", () => {
  it("opens on @, filters as the name is typed, and Enter writes the name", async () => {
    const onQueue = renderComposer();
    const editor = editorOf();
    act(() => {
      editor.commands.focus("end");
      editor.commands.insertContent("Hello @");
    });
    const list = await screen.findByRole("listbox", { name: "Mention Someone" });
    expect(list.querySelectorAll("[role=option]")).toHaveLength(4);

    act(() => {
      editor.commands.insertContent("yan");
    });
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(1));
    // The editor points a screen reader at the list and the choice.
    expect(editor.view.dom.getAttribute("aria-controls")).toBe(list.id);
    expect(editor.view.dom.getAttribute("aria-activedescendant")).toBe(`${list.id}-0`);

    // Enter TAKES the name; it does not send the message.
    fireEvent.keyDown(editor.view.dom, { key: "Enter" });
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    expect(editor.getText()).toBe("Hello @YANKAM HAPPY LINE AUDREY ");
    expect(onQueue).not.toHaveBeenCalled();
    // And the name is drawn as a chip while it is still a draft.
    expect(editor.view.dom.querySelector(".chat-mention")?.textContent).toBe("@YANKAM HAPPY LINE AUDREY");
  });

  it("moves the choice with the arrows and takes a row on click", async () => {
    renderComposer();
    const editor = editorOf();
    act(() => {
      editor.commands.focus("end");
      editor.commands.insertContent("@");
    });
    await screen.findByRole("listbox");
    fireEvent.keyDown(editor.view.dom, { key: "ArrowDown" });
    await waitFor(() => expect(screen.getAllByRole("option")[1]).toHaveAttribute("aria-selected", "true"));
    fireEvent.click(screen.getByRole("option", { name: /@all/ }));
    await waitFor(() => expect(editor.getText()).toBe("@all "));
  });

  it("Esc closes the list for that @ only, and the next Enter sends", async () => {
    const onQueue = renderComposer();
    const editor = editorOf();
    act(() => {
      editor.commands.focus("end");
      editor.commands.insertContent("ping @");
    });
    await screen.findByRole("listbox");
    fireEvent.keyDown(editor.view.dom, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    fireEvent.keyDown(editor.view.dom, { key: "Enter" });
    await waitFor(() => expect(onQueue).toHaveBeenCalledWith(expect.objectContaining({ body: "ping @" })));
  });

  it("does nothing on @ in an email address", async () => {
    renderComposer();
    const editor = editorOf();
    act(() => {
      editor.commands.focus("end");
      editor.commands.insertContent("write to tim@");
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(screen.queryByRole("listbox")).toBeNull();
  });
});

describe("a bubble's mentions", () => {
  const show = (body: string, onOpenPerson = vi.fn()) =>
    render(
      <MemoryRouter>
        <MentionProvider value={{ people, meId: "u-joel", onOpenPerson }}>
          <MessageText body={body} />
        </MentionProvider>
      </MemoryRouter>,
    );

  it("draws a name as a chip that opens the person's card", () => {
    const onOpen = vi.fn();
    show("@Timothee Massomba can you check?", onOpen);
    const chip = screen.getByRole("button", { name: "@Timothee Massomba" });
    expect(chip).toHaveAttribute("data-mention", "u-tim");
    expect(chip).not.toHaveAttribute("data-mention-me");
    fireEvent.click(chip);
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ user_id: "u-tim" }));
  });

  it("marks the reader's own name, and not @all, as theirs", () => {
    const { container } = show("@Joël Efala and @all");
    const mine = container.querySelectorAll("[data-mention-me=true]");
    expect([...mine].map((n) => n.textContent)).toEqual(["@Joël Efala"]);
    expect(container.querySelector("[data-mention=all]")).not.toBeNull();
  });

  it("keeps links working between chips, and never reads an email as a mention", () => {
    const { container } = show("@Timothee Massomba see https://maersk.com and mail tim@praxis.cm");
    expect(container.querySelectorAll("[data-mention]")).toHaveLength(1);
    expect(screen.getByRole("link", { name: "https://maersk.com" })).toBeInTheDocument();
  });

  it("is plain text without members (a direct conversation)", () => {
    render(<MessageText body="@Timothee Massomba hi" />);
    expect(document.querySelector("[data-mention]")).toBeNull();
  });
});

describe("JumpToMention", () => {
  it("says how many mentions are waiting and is gone when there are none", () => {
    const onJump = vi.fn();
    const { rerender } = render(<JumpToMention count={2} stacked={false} onJump={onJump} />);
    fireEvent.click(screen.getByRole("button", { name: "2 mentions of you, jump to the first" }));
    expect(onJump).toHaveBeenCalled();
    rerender(<JumpToMention count={0} stacked={false} onJump={onJump} />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
