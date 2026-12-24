/**
 * The half-written message, through the REAL editor.
 *
 * The composer's other suite stands a textarea in for the editor, and that hid
 * a fault for months: the editor reported an update when it was only being made
 * editable, so opening a conversation counted as typing. The saved words were
 * never put back, and were deleted a moment later.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import type { Editor } from "@tiptap/react";
import * as api from "@/lib/smartcomm-api";
import { Composer } from "./composer";

vi.mock("@/lib/use-upload", () => ({
  useUpload: () => ({ busy: false, items: [], pick: vi.fn(), reset: vi.fn(), remove: vi.fn(), retry: vi.fn() }),
}));
vi.mock("@/lib/fab-floor", () => ({ useFabFloor: vi.fn() }));
vi.mock("@/lib/smartcomm-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/smartcomm-api")>()),
  getChannelDraft: vi.fn(),
  clearChannelDraft: vi.fn(),
  saveChannelDraft: vi.fn(),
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

/** The server's one row per conversation. */
let stored: string | null = null;
const words = () => screen.getByRole("textbox", { name: "Write a message" });
const editor = () => (words() as unknown as { editor: Editor }).editor;

beforeEach(() => {
  stored = null;
  vi.mocked(api.getChannelDraft).mockImplementation(async () => (stored ? ({ body: stored } as never) : null));
  vi.mocked(api.saveChannelDraft).mockImplementation(async (_id, body) => {
    stored = body;
    return undefined as never;
  });
  vi.mocked(api.clearChannelDraft).mockImplementation(async () => {
    stored = null;
    return undefined as never;
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("a half-written message", () => {
  it("comes back when the conversation is opened again, and stays saved", async () => {
    stored = "Half a sentence about the Kribi file";
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const onTyping = vi.fn();
    render(<Composer channelId="g-1" onSent={vi.fn()} onTyping={onTyping} />);
    await waitFor(() => expect(words()).toHaveTextContent("Half a sentence about the Kribi file"));
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(stored).toBe("Half a sentence about the Kribi file");
    expect(api.clearChannelDraft).not.toHaveBeenCalled();
    // Opening a conversation is not typing in it.
    expect(onTyping).not.toHaveBeenCalled();
  });

  it("survives closing and reopening before the save has landed", async () => {
    let land = () => {};
    vi.mocked(api.saveChannelDraft).mockImplementation(
      (_id, body) =>
        new Promise((done) => {
          land = () => {
            stored = body;
            done(undefined as never);
          };
        }),
    );
    const first = render(<Composer channelId="g-2" onSent={vi.fn()} />);
    await waitFor(() => expect(api.getChannelDraft).toHaveBeenCalledTimes(1));
    await act(async () => {
      editor().commands.insertContent("The last words");
    });
    first.unmount();
    render(<Composer channelId="g-2" onSent={vi.fn()} />);
    await waitFor(() => expect(api.saveChannelDraft).toHaveBeenCalledWith("g-2", "The last words"));
    expect(api.getChannelDraft).toHaveBeenCalledTimes(1);
    await act(async () => land());
    await waitFor(() => expect(words()).toHaveTextContent("The last words"));
  });

  it("is forgotten once its words are deleted", async () => {
    stored = "Never mind";
    render(<Composer channelId="g-3" onSent={vi.fn()} />);
    await waitFor(() => expect(words()).toHaveTextContent("Never mind"));
    await act(async () => {
      editor().commands.clearContent(true);
    });
    await waitFor(() => expect(stored).toBeNull(), { timeout: 2000 });
  });
});
