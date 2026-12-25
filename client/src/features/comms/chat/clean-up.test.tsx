/**
 * Clean Up and Send (owner decisions, 24 and 25 Dec 2026), through the REAL
 * editor: the button is there only while there are words, asks before it acts
 * and allows one press per message. A correction is sent, or it waits in the
 * box with what to look at; it is never lost, and never sent in doubt.
 */
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { act, createEvent, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Editor } from "@tiptap/react";
import { ApiError } from "@/lib/api-client";
import type { CommMessage } from "@/lib/smartcomm-api";
import { Composer } from "./composer";

const mocks = vi.hoisted(() => ({
  cleanUpMessage: vi.fn(),
  editMessage: vi.fn(),
  getChannelDraft: vi.fn(),
  saveChannelDraft: vi.fn(),
  clearChannelDraft: vi.fn(),
  toastError: vi.fn(),
  toastInfo: vi.fn(),
  upload: { busy: false, items: [] as unknown[] },
}));

vi.mock("@/lib/use-upload", () => ({
  useUpload: () => ({ ...mocks.upload, pick: vi.fn(), reset: vi.fn(), remove: vi.fn(), retry: vi.fn() }),
}));
vi.mock("@/lib/fab-floor", () => ({ useFabFloor: vi.fn() }));
vi.mock("@/lib/fault-capture", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/fault-capture")>()),
  reportFailure: vi.fn(),
}));
vi.mock("@/lib/smartcomm-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/smartcomm-api")>()),
  getChannelDraft: mocks.getChannelDraft,
  clearChannelDraft: mocks.clearChannelDraft,
  saveChannelDraft: mocks.saveChannelDraft,
  previewLink: vi.fn().mockResolvedValue({ card: null }),
  cleanUpMessage: mocks.cleanUpMessage,
  editMessage: mocks.editMessage,
}));
vi.mock("@/components/ui/toast", () => ({
  useToast: () => ({ success: vi.fn(), error: mocks.toastError, info: mocks.toastInfo }),
}));
vi.mock("./composer-actions", () => ({ ComposerActions: () => null }));
vi.mock("./voice-recorder", () => ({ VoiceRecorder: () => null }));

const editorOf = () =>
  (screen.getByRole("textbox", { name: "Write a message" }) as unknown as { editor: Editor }).editor;
/* Not `.focus()` as well: the editor takes focus a frame later, which would
 * close a question opened in between. A person's caret is already in the box. */
const type = (text: string) =>
  act(() => {
    editorOf().commands.setContent(text ? `<p>${text}</p>` : "", true);
  });
const pencil = (name = "Clean Up and Send") => screen.queryByRole("button", { name });
/** Press the pencil, then the button of the question it asks. */
async function confirmCleanUp(name = "Clean Up and Send") {
  fireEvent.click(pencil(name) as HTMLElement);
  const question = await screen.findByRole("dialog", { name: "Finished writing?" });
  fireEvent.click(within(question).getByRole("button", { name }));
}

let queue: ReturnType<typeof vi.fn>;
function open(props: Partial<React.ComponentProps<typeof Composer>> = {}) {
  queue = vi.fn();
  return render(<Composer channelId="g-1" cleanUp onSent={vi.fn()} onQueue={queue} {...props} />);
}

beforeEach(() => {
  mocks.cleanUpMessage.mockReset().mockResolvedValue({ text: "Je vous envoie le document demain après-midi.", changed: true });
  mocks.editMessage.mockReset().mockResolvedValue({});
  mocks.saveChannelDraft.mockReset().mockResolvedValue(undefined);
  mocks.getChannelDraft.mockReset().mockResolvedValue(null);
  mocks.clearChannelDraft.mockReset().mockResolvedValue(undefined);
  mocks.toastError.mockReset();
  mocks.toastInfo.mockReset();
  mocks.upload = { busy: false, items: [] };
});
afterEach(() => vi.useRealTimers());

describe("when the button is there", () => {
  it("only while there are words in the box", async () => {
    open();
    await act(async () => {});
    expect(pencil()).toBeNull();
    type("bonjour");
    expect(pencil()).not.toBeNull();
    type("👍");
    expect(pencil()).toBeNull();
    type("");
    expect(pencil()).toBeNull();
  });

  it("never when Praxis AI is off for the company", async () => {
    open({ cleanUp: false });
    await act(async () => {});
    type("bonjour");
    expect(pencil()).toBeNull();
  });

  it("not while a file is still uploading: the message cannot go yet", async () => {
    mocks.upload = { busy: true, items: [] };
    open();
    await act(async () => {});
    type("bonjour");
    expect(pencil()).toBeNull();
  });
});

describe("it asks first", () => {
  it("Keep Typing changes nothing, and the button stays", async () => {
    open();
    type("je vous envoi");
    fireEvent.click(pencil() as HTMLElement);
    fireEvent.click(await screen.findByRole("button", { name: "Keep Typing" }));
    await waitFor(() => expect(screen.queryByText("Finished writing?")).toBeNull());
    expect(mocks.cleanUpMessage).not.toHaveBeenCalled();
    expect(queue).not.toHaveBeenCalled();
    expect(pencil()).not.toBeNull();
    await waitFor(() => expect(editorOf().view.dom).toHaveFocus());
  });

  it("typing on is an answer too: the question goes away and the caret stays in the box", async () => {
    open();
    type("je vous envoi");
    act(() => editorOf().view.dom.focus());
    // By touch, the caret never left the box, so the phone's keyboard is still up.
    // (jsdom has no PointerEvent, so the finger is put on the event by hand.)
    const down = createEvent.pointerDown(pencil() as HTMLElement);
    Object.defineProperty(down, "pointerType", { value: "touch" });
    fireEvent(pencil() as HTMLElement, down);
    fireEvent.click(pencil() as HTMLElement);
    await screen.findByText("Finished writing?");
    expect(editorOf().view.dom).toHaveFocus();
    type("je vous envoi le document");
    await waitFor(() => expect(screen.queryByText("Finished writing?")).toBeNull());
    await act(() => new Promise((resolve) => setTimeout(resolve, 30)));
    expect(editorOf().view.dom).toHaveFocus();
    expect(mocks.cleanUpMessage).not.toHaveBeenCalled();
  });
});

describe("one press corrects the message and sends it", () => {
  it("sends the corrected words through the ordinary send, reply included, and empties the box", async () => {
    const onCancelReply = vi.fn();
    open({ replyTo: { message_id: "m-9", body: "Quand ?" }, onCancelReply });
    type("je vous envoi le document demain apres midi");
    await confirmCleanUp();
    await waitFor(() => expect(queue).toHaveBeenCalledTimes(1));
    expect(mocks.cleanUpMessage).toHaveBeenCalledWith("g-1", "je vous envoi le document demain apres midi");
    expect(queue.mock.calls[0][0]).toMatchObject({
      body: "Je vous envoie le document demain après-midi.",
      reply_to: "m-9",
    });
    expect(editorOf().getText()).toBe("");
    expect(onCancelReply).toHaveBeenCalled();
    // The next message has its own.
    type("merci bcp");
    expect(pencil()).not.toBeNull();
  });

  it("is gone the moment it is confirmed, and the box is closed until the answer", async () => {
    let answer: (v: { text: string; changed: boolean }) => void = () => {};
    mocks.cleanUpMessage.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    open();
    type("je vous envoi");
    await confirmCleanUp();
    expect(pencil()).toBeNull();
    expect(await screen.findByText("Cleaning up your message…")).toBeInTheDocument();
    expect(editorOf().isEditable).toBe(false);
    // Kept, in case the person leaves before the answer comes.
    await waitFor(() => expect(mocks.saveChannelDraft).toHaveBeenCalledWith("g-1", "je vous envoi"));
    await act(async () => answer({ text: "Je vous envoie", changed: true }));
    expect(queue).toHaveBeenCalledTimes(1);
    expect(editorOf().isEditable).toBe(true);
  });

  it("is still sent when the person opens another conversation meanwhile", async () => {
    let answer: (v: { text: string; changed: boolean }) => void = () => {};
    mocks.cleanUpMessage.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const { unmount } = open();
    type("je vous envoi");
    await confirmCleanUp();
    unmount();
    await act(async () => answer({ text: "Je vous envoie", changed: true }));
    expect(queue).toHaveBeenCalledTimes(1);
    expect(queue.mock.calls[0][0].body).toBe("Je vous envoie");
  });

  it("does not bring the old words back to a person who returns before it is sent", async () => {
    let answer: (v: { text: string; changed: boolean }) => void = () => {};
    mocks.cleanUpMessage.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    // The server's copy of the draft, as the writes leave it.
    let draft: string | null = null;
    mocks.saveChannelDraft.mockImplementation(async (_id: string, body: string) => { draft = body; });
    mocks.clearChannelDraft.mockImplementation(async () => { draft = null; });
    mocks.getChannelDraft.mockImplementation(async () => ({ body: draft }));
    const { unmount } = open();
    const sent = queue;
    await act(async () => {});
    type("je vous envoi");
    await confirmCleanUp();
    unmount();
    open();
    await act(async () => {});
    expect(draft).toBe("je vous envoi");
    expect(editorOf().getText()).toBe("");
    await act(async () => answer({ text: "Je vous envoie", changed: true }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
    expect(sent).toHaveBeenCalledTimes(1);
    expect(draft).toBeNull();
    expect(editorOf().getText()).toBe("");
  });

  it("saves an edit instead of sending it again", async () => {
    const onCancelEdit = vi.fn();
    open({ editingMessage: { message_id: "m-1", body: "je vous envoi" } as CommMessage, onCancelEdit });
    // Editing puts the caret in the box, a frame later.
    await waitFor(() => expect(editorOf().view.dom).toHaveFocus());
    await confirmCleanUp("Clean Up and Save");
    await waitFor(() =>
      expect(mocks.editMessage).toHaveBeenCalledWith("m-1", "Je vous envoie le document demain après-midi."),
    );
    expect(queue).not.toHaveBeenCalled();
    expect(onCancelEdit).toHaveBeenCalled();
  });
});

describe("a correction that needs a look waits in the box", () => {
  const typed = "il reste 2 conteneurs et 3 camions, voir jbspraxis";
  const corrected = "Il reste 2 conteneurs et des camions, voir JBS Praxis.";
  const doubtful = { text: null, draft: corrected, changed: true, check: [{ kind: "number", value: "3" }] };
  const putBack = () => screen.queryByRole("button", { name: "Put Back My Words" });
  beforeEach(() => mocks.cleanUpMessage.mockResolvedValue(doubtful));

  it("shows the corrected message and what to check, and sends nothing by itself", async () => {
    open();
    type(typed);
    await confirmCleanUp();
    const note = await screen.findByRole("alert");
    expect(note).toHaveTextContent("Corrected, but not sent yet. Check the number: 3.");
    expect(editorOf().getText()).toBe(corrected);
    expect(queue).not.toHaveBeenCalled();
    // Paid for once: it is not offered a second time on the same message.
    expect(pencil()).toBeNull();
    // Kept as the draft, like anything else in the box.
    await waitFor(() => expect(mocks.saveChannelDraft).toHaveBeenLastCalledWith("g-1", corrected));
    // The note stays while it is being put right, and goes with the message.
    type("Il reste 2 conteneurs et 3 camions.");
    expect(screen.getByRole("alert")).toHaveTextContent("Check the number: 3.");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(queue.mock.calls[0][0].body).toBe("Il reste 2 conteneurs et 3 camions.");
    expect(screen.queryByRole("alert")).toBeNull();
    type("merci");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(pencil()).not.toBeNull();
  });

  it("Put Back My Words brings back exactly what was typed", async () => {
    open();
    type(typed);
    await confirmCleanUp();
    await waitFor(() => expect(putBack()).not.toBeNull());
    fireEvent.click(putBack() as HTMLElement);
    expect(editorOf().getText()).toBe(typed);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(queue).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(queue.mock.calls[0][0].body).toBe(typed);
  });

  it("clearing the box drops it", async () => {
    open();
    type(typed);
    await confirmCleanUp();
    await waitFor(() => expect(putBack()).not.toBeNull());
    type("");
    expect(putBack()).toBeNull();
    type("autre chose");
    expect(putBack()).toBeNull();
  });

  it("says what to look at for each kind, and says to read it again when there are many", async () => {
    mocks.cleanUpMessage.mockResolvedValue({
      ...doubtful,
      check: [{ kind: "link", value: "https://jbspraxis.com" }, { kind: "name", value: "Daniel" }, { kind: "reference", value: "FOB" }],
    });
    const { unmount } = open();
    type(typed);
    await confirmCleanUp();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Check the link: https://jbspraxis.com Check the name: Daniel. Check the reference: FOB.",
    );
    type("");
    unmount();
    mocks.cleanUpMessage.mockResolvedValue({ ...doubtful, check: ["1", "2", "3", "4"].map((value) => ({ kind: "number", value })) });
    open();
    type(typed);
    await confirmCleanUp();
    expect(await screen.findByRole("alert")).toHaveTextContent("Corrected, but not sent yet. Read it again: the wording changed a lot.");
    type("");
  });

  it("is still there, note and all, for a person who left before it came", async () => {
    let answer: (v: typeof doubtful) => void = () => {};
    mocks.cleanUpMessage.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    let draft: string | null = null;
    mocks.saveChannelDraft.mockImplementation(async (_id: string, body: string) => { draft = body; });
    mocks.getChannelDraft.mockImplementation(async () => ({ body: draft }));
    const first = open();
    await act(async () => {});
    type(typed);
    await confirmCleanUp();
    first.unmount();
    await act(async () => answer(doubtful));
    // They believe it sent, so they are told.
    expect(mocks.toastInfo).toHaveBeenCalledTimes(1);
    expect(mocks.toastInfo.mock.calls[0][0]).toMatch(/corrected but not sent/);
    await waitFor(() => expect(draft).toBe(corrected));
    const second = open();
    await waitFor(() => expect(editorOf().getText()).toBe(corrected));
    expect(screen.getByRole("alert")).toHaveTextContent("Check the number: 3.");
    // Put right a little, left, and come back to: the same.
    type("Il reste 2 conteneurs et 3 cam");
    second.unmount();
    await act(async () => {});
    open();
    await waitFor(() => expect(editorOf().getText()).toBe("Il reste 2 conteneurs et 3 cam"));
    fireEvent.click(putBack() as HTMLElement);
    expect(editorOf().getText()).toBe(typed);
    type("");
  });

  it("is not shown over a draft that is not that message", async () => {
    const first = open();
    type(typed);
    await confirmCleanUp();
    await waitFor(() => expect(putBack()).not.toBeNull());
    first.unmount();
    mocks.getChannelDraft.mockResolvedValue({ body: "un autre brouillon" });
    open();
    await waitFor(() => expect(editorOf().getText()).toBe("un autre brouillon"));
    expect(putBack()).toBeNull();
  });

  it("an edit is not saved until it has been looked at", async () => {
    const onCancelEdit = vi.fn();
    open({ editingMessage: { message_id: "m-1", body: typed } as CommMessage, onCancelEdit });
    await waitFor(() => expect(editorOf().view.dom).toHaveFocus());
    await confirmCleanUp("Clean Up and Save");
    expect(await screen.findByRole("alert")).toHaveTextContent("Corrected, but not saved yet. Check the number: 3.");
    expect(mocks.editMessage).not.toHaveBeenCalled();
    expect(editorOf().getText()).toBe(corrected);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mocks.editMessage).toHaveBeenCalledWith("m-1", corrected));
    expect(onCancelEdit).toHaveBeenCalled();
  });

  it("an edit left before the answer is there when the message is edited again", async () => {
    let answer: (v: typeof doubtful) => void = () => {};
    mocks.cleanUpMessage.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const editingMessage = { message_id: "m-2", body: typed } as CommMessage;
    const { unmount } = open({ editingMessage });
    await waitFor(() => expect(editorOf().view.dom).toHaveFocus());
    await confirmCleanUp("Clean Up and Save");
    unmount();
    await act(async () => answer(doubtful));
    expect(mocks.toastInfo.mock.calls[0][0]).toMatch(/corrected but not saved/);
    expect(mocks.saveChannelDraft).not.toHaveBeenCalled();
    open({ editingMessage });
    await waitFor(() => expect(editorOf().getText()).toBe(corrected));
    fireEvent.click(putBack() as HTMLElement);
    expect(editorOf().getText()).toBe(typed);
  });
});

describe("when the clean-up fails", () => {
  it.each([
    ["CLEAN_UP_FAILED", 422, /did not work/],
    ["AI_BUDGET_USED_UP", 403, /AI budget is used up/],
    ["RATE_LIMITED", 429, /many messages in the last minute/],
    ["AI_UNAVAILABLE", 503, /did not work/],
  ])("%s: nothing is sent, the words stay, and it can be asked for again", async (code, status, said) => {
    mocks.cleanUpMessage.mockRejectedValue(new ApiError(code, "no", status));
    open();
    type("je vous envoi 15000");
    await confirmCleanUp();
    const note = await screen.findByRole("alert");
    expect(note).toHaveTextContent(said);
    expect(note).toHaveTextContent(/Nothing was sent/);
    // Beside Send, not a toast drawn over it.
    expect(mocks.toastError).not.toHaveBeenCalled();
    expect(queue).not.toHaveBeenCalled();
    expect(editorOf().getText()).toBe("je vous envoi 15000");
    // Nothing was delivered, so the message still has its clean-up.
    expect(pencil()).not.toBeNull();
    // Send still works, with the words as typed.
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(queue.mock.calls[0][0].body).toBe("je vous envoi 15000");
    // And the next message has its own clean-up, with nothing left of this one.
    type("merci");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(pencil()).not.toBeNull();
  });

  it("is said in a toast when the person has opened another conversation", async () => {
    let fail: (e: unknown) => void = () => {};
    mocks.cleanUpMessage.mockReturnValue(new Promise((_resolve, reject) => { fail = reject; }));
    const { unmount } = open();
    type("je vous envoi");
    await confirmCleanUp();
    unmount();
    await act(async () => fail(new ApiError("AI_UNAVAILABLE", "no", 503)));
    expect(mocks.toastError).toHaveBeenCalledTimes(1);
    expect(queue).not.toHaveBeenCalled();
  });
});
