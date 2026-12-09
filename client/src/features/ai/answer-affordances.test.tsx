/**
 * Listen-aloud and open-in-canvas → Markdown (audit G3).
 *
 * WHY THESE TWO SPECIFICALLY. G3 asks for regression cover on the three
 * affordances the review singled out as already good — listen-aloud, the canvas
 * download and table → xlsx — "so a refactor cannot silently break them". The
 * xlsx half already has `tests/unit/ai-export.test.js`, which is the one with a
 * server to test against. These two are browser-only and had none, and they are
 * the two that break QUIETLY: a voice that reads "asterisk asterisk Total" and
 * a download that saves the wrong extension both look fine in a screenshot, in
 * code review, and in every existing test.
 *
 * Both APIs are absent in jsdom, which is the point of stubbing them rather
 * than skipping: what is being asserted is the CALL the component makes, not
 * whether a browser can speak.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ToastProvider } from "@/components/ui/toast";
import { ApiError } from "@/lib/api-client";
import { useSpeech } from "@/components/ai/speech";
import { AiRightPane, EMPTY_PANE, type PaneState } from "./right-pane";

const { downloadAiDocument } = vi.hoisted(() => ({ downloadAiDocument: vi.fn() }));
vi.mock("@/lib/ai-api", async (original) => ({
  ...(await original<typeof import("@/lib/ai-api")>()),
  downloadAiDocument,
}));

/* ───────────────────────────── listen aloud ───────────────────────────── */

class FakeUtterance {
  text: string;
  rate = 1;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(text: string) {
    this.text = text;
  }
}

function stubSpeech() {
  const spoken: FakeUtterance[] = [];
  const synth = {
    cancel: vi.fn(),
    speak: vi.fn((u: FakeUtterance) => spoken.push(u)),
  };
  vi.stubGlobal("speechSynthesis", synth);
  vi.stubGlobal("SpeechSynthesisUtterance", FakeUtterance);
  return { synth, spoken };
}

/**
 * A one-button harness over the hook — the toolbar's contract, without it.
 *
 * Each test passes its OWN id. `speaking` is module-level on purpose (one
 * utterance app-wide, across two subtrees that both render answers), so it
 * survives a test's unmount; reusing one id would make each test start in the
 * state the previous one left, which is the module's design working, not a bug.
 */
function Speaker({ id, text }: { id: string; text: string }) {
  const { supported, speakingId, toggle } = useSpeech();
  if (!supported) return <p>unsupported</p>;
  return (
    <button type="button" onClick={() => toggle(id, text)}>
      {speakingId === id ? "Stop" : "Listen"}
    </button>
  );
}

describe("listen-aloud reads prose, not markup (G3)", () => {
  // UNMOUNT BEFORE UNSTUBBING. `useSpeech` cancels any utterance on the last
  // subscriber's unmount, so testing-library's automatic cleanup — which runs
  // in its own afterEach — would otherwise reach a `speechSynthesis` this hook
  // had already removed, and every test in this block would die in the commit
  // phase for a reason that has nothing to do with what it asserts.
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("strips the markdown a voice would otherwise pronounce", async () => {
    const { spoken } = stubSpeech();
    const user = userEvent.setup();
    render(
      <Speaker
        id="t1"
        text="**Total revenue** is | 5,940,000 XAF | — see [SBX-2026-0001](/files/1)."
      />,
    );
    await user.click(screen.getByRole("button", { name: "Listen" }));

    const said = spoken[0].text;
    // The failure this guards is a voice saying "asterisk asterisk Total".
    expect(said).not.toMatch(/[*_`#>|]/);
    // A link reads as its label, not its URL.
    expect(said).toContain("SBX-2026-0001");
    expect(said).not.toContain("/files/1");
    // The figure survives intact — it is the thing being read out.
    expect(said).toContain("5,940,000 XAF");
  });

  it("does not read a code block aloud", async () => {
    const { spoken } = stubSpeech();
    const user = userEvent.setup();
    render(<Speaker id="code" text={"Here:\n```sql\nSELECT 1;\n```\nthat is all."} />);
    await user.click(screen.getByRole("button", { name: "Listen" }));
    expect(spoken[0].text).toContain("code omitted");
    expect(spoken[0].text).not.toContain("SELECT");
  });

  it("cancels the previous utterance before starting — never two at once", async () => {
    const { synth } = stubSpeech();
    const user = userEvent.setup();
    render(<Speaker id="cancel" text="first" />);
    await user.click(screen.getByRole("button", { name: "Listen" }));
    expect(synth.cancel).toHaveBeenCalled();
    expect(synth.speak).toHaveBeenCalledTimes(1);
  });

  it("toggles off without speaking again", async () => {
    const { synth } = stubSpeech();
    const user = userEvent.setup();
    render(<Speaker id="toggle" text="hello" />);
    await user.click(screen.getByRole("button", { name: "Listen" }));
    await user.click(await screen.findByRole("button", { name: "Stop" }));
    expect(synth.speak).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Listen" })).toBeTruthy();
  });

  it("renders nothing rather than a dead control where the API is absent", () => {
    // Firefox has no speech synthesis. A button that does nothing when pressed
    // is worse than an absent one: the user spends a try finding out.
    //
    // The key is DELETED rather than stubbed to undefined, because the real
    // check is `"speechSynthesis" in window` — stubbing it undefined leaves the
    // key present, reports supported, and then crashes on `.cancel`, which is
    // the opposite of what this asserts.
    const original = Object.getOwnPropertyDescriptor(window, "speechSynthesis");
    delete (window as unknown as Record<string, unknown>).speechSynthesis;
    try {
        render(<Speaker id="unsupported" text="hi" />);
      expect(screen.getByText("unsupported")).toBeTruthy();
    } finally {
      if (original) Object.defineProperty(window, "speechSynthesis", original);
    }
  });
});

/* ────────────────────── open in canvas → Word ────────────────────── */

const paneWith = (artifact: { title: string; text: string }): PaneState => ({
  ...EMPTY_PANE,
  tab: "canvas",
  output: { tables: [], artifact },
});

function mountPane(state: PaneState) {
  return render(
    <MemoryRouter>
      <ToastProvider>
        <TooltipProvider>
          <AiRightPane state={state} onChange={() => {}} onClose={() => {}} />
        </TooltipProvider>
      </ToastProvider>
    </MemoryRouter>,
  );
}

// The Canvas used to save a .md file, which nobody this product serves opens.
// It now asks the server for a Word document in the company's look (audit A21,
// owner's decision 09/12/2026); the server side is tests/unit/ai-canvas-docx.
describe("open-in-canvas downloads a Word document (A21)", () => {
  // Braces, not an arrow returning the mock: Vitest runs a function returned
  // from beforeEach as the test's cleanup, which would call the download again.
  beforeEach(() => {
    downloadAiDocument.mockReset().mockResolvedValue(undefined);
  });

  it("sends the draft's own text, not the rendered HTML, and names the file after it", async () => {
    const user = userEvent.setup();
    const text = "# Reminder\n\n| Invoice | Amount |\n| --- | --- |\n| SBX-1 | 100 |";
    mountPane(paneWith({ title: "Reminder SBX-2026-0001", text }));
    await user.click(screen.getByRole("button", { name: /download the draft as a word document/i }));
    expect(downloadAiDocument).toHaveBeenCalledWith(
      "Reminder SBX-2026-0001",
      text,
      "reminder-sbx-2026-0001.docx",
    );
  });

  it("falls back to a usable filename when the title has nothing to slug", async () => {
    const user = userEvent.setup();
    mountPane(paneWith({ title: "!!", text: "body" }));
    await user.click(screen.getByRole("button", { name: /word document/i }));
    expect(downloadAiDocument.mock.calls[0][2]).toBe("draft.docx");
  });

  it("says so when the document cannot be prepared, rather than doing nothing", async () => {
    downloadAiDocument.mockImplementation(async () => {
      throw new ApiError("BAD_GATEWAY", "The server is not answering.", 502);
    });
    const user = userEvent.setup();
    mountPane(paneWith({ title: "Memo", text: "body" }));
    await user.click(screen.getByRole("button", { name: /word document/i }));
    expect(
      await screen.findByText(/^Could not prepare the Word document\. The server is not answering\./),
    ).toBeInTheDocument();
  });
});
