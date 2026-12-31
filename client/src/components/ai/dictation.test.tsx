/**
 * The microphone and Listen, and the language each is told to use.
 *
 * The fault these guard against makes no error: a recogniser told "en" while
 * somebody speaks French writes fluent nonsense, and an English voice reads a
 * French answer without complaint. So what is asserted is the language handed to
 * the browser, not only that something started.
 */
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ToastProvider } from "@/components/ui/toast";
import i18n from "@/lib/i18n";
import { AiComposer, type ComposerValue } from "./composer";
import { useSpeech } from "./speech";

/* ───────────────────────────── the microphone ───────────────────────────── */

type Result = { 0: { transcript: string }; length: 1; isFinal: boolean };

class FakeRecognition {
  static made: FakeRecognition[] = [];
  lang = "";
  continuous = false;
  interimResults = false;
  start = vi.fn();
  stop = vi.fn();
  abort = vi.fn();
  onresult: ((e: { resultIndex: number; results: Result[] }) => void) | null = null;
  onend: (() => void) | null = null;
  onerror: ((e: { error?: string }) => void) | null = null;
  constructor() {
    FakeRecognition.made.push(this);
  }
  hear(transcript: string) {
    act(() =>
      this.onresult?.({ resultIndex: 0, results: [{ 0: { transcript }, length: 1, isFinal: true }] }),
    );
  }
}

const onSend = vi.fn();

function Composer() {
  const [value, setValue] = React.useState<ComposerValue>({ scope: "all", mode: "ask" });
  return (
    <MemoryRouter>
      <ToastProvider>
        <TooltipProvider>
          <AiComposer value={value} onValueChange={setValue} onSend={onSend} />
        </TooltipProvider>
      </ToastProvider>
    </MemoryRouter>
  );
}

const mic = () => screen.getByRole("button", { name: "Dictate a question" });
const box = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Ask Praxis" });

async function dictateIn(user: ReturnType<typeof userEvent.setup>, language: string) {
  await user.click(mic());
  await user.click(await screen.findByRole("menuitem", { name: language }));
  return FakeRecognition.made[FakeRecognition.made.length - 1];
}

describe("dictating a question", () => {
  beforeEach(() => {
    FakeRecognition.made = [];
    onSend.mockClear();
    vi.stubGlobal("SpeechRecognition", FakeRecognition);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("asks which language first, and does not listen until one is picked", async () => {
    const user = userEvent.setup();
    render(<Composer />);
    await user.click(mic());
    const offered = await screen.findAllByRole("menuitem");
    expect(offered.map((o) => o.textContent)).toEqual(["English", "Français"]);
    expect(FakeRecognition.made).toHaveLength(0);
  });

  it.each([
    ["Français", "fr-FR"],
    ["English", "en-GB"],
  ])("listens for %s when it is picked, whatever the page says", async (label, lang) => {
    document.documentElement.lang = "en";
    const user = userEvent.setup();
    render(<Composer />);
    const rec = await dictateIn(user, label);
    expect(rec.lang).toBe(lang);
    expect(rec.start).toHaveBeenCalledTimes(1);
  });

  it("stops on the next press, without asking again", async () => {
    const user = userEvent.setup();
    render(<Composer />);
    const rec = await dictateIn(user, "Français");
    const stop = screen.getByRole("button", { name: "Stop dictating" });
    expect(stop.getAttribute("aria-haspopup")).toBeNull();
    await user.click(stop);
    expect(rec.stop).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menuitem")).toBeNull();
    expect(mic()).toBeTruthy();
  });

  it("works from the keyboard, and leaves the focus on the button that stops it", async () => {
    const user = userEvent.setup();
    render(<Composer />);
    act(() => mic().focus());
    await user.keyboard("{Enter}");
    await screen.findAllByRole("menuitem");
    await user.keyboard("{ArrowDown}{Enter}");
    const rec = FakeRecognition.made[0];
    expect(rec.lang).toBe("fr-FR");
    const stop = await screen.findByRole("button", { name: "Stop dictating" });
    await vi.waitFor(() => expect(document.activeElement).toBe(stop));
    await user.keyboard("{Enter}");
    expect(rec.stop).toHaveBeenCalledTimes(1);
  });

  it("adds to what is in the box, so French then English keeps both", async () => {
    const user = userEvent.setup();
    render(<Composer />);
    await user.type(box(), "Dossier SBX-0142 :");
    const french = await dictateIn(user, "Français");
    french.hear("où est le conteneur");
    expect(box().value).toBe("Dossier SBX-0142 : où est le conteneur");
    await user.click(screen.getByRole("button", { name: "Stop dictating" }));

    const english = await dictateIn(user, "English");
    english.hear("and who is the driver");
    expect(box().value).toBe("Dossier SBX-0142 : où est le conteneur and who is the driver");

    // The first recogniser's last words, arriving late, are not written over it.
    french.hear("où est le conteneur bleu");
    expect(box().value).toBe("Dossier SBX-0142 : où est le conteneur and who is the driver");
  });

  it("leaves the box empty after Send, even if a last result arrives", async () => {
    const user = userEvent.setup();
    render(<Composer />);
    const rec = await dictateIn(user, "Français");
    rec.hear("quelles factures sont en retard");
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(onSend.mock.calls[0][0]).toBe("quelles factures sont en retard");
    rec.hear("quelles factures sont en retard ?");
    expect(box().value).toBe("");
  });
});

/* ─────────────────────────────── Listen ─────────────────────────────────── */

type Said = { text: string; lang: string; voice: { lang: string; localService: boolean } | null };

/** The device's voices; one marked `*` sends the words to its maker. */
const voicesOf = (langs: string[]) => langs.map((l) => ({ lang: l.replace("*", ""), localService: !l.endsWith("*") }));
function stubVoices(langs: string[], voices = () => voicesOf(langs)) {
  const said: Said[] = [];
  vi.stubGlobal("speechSynthesis", { cancel: vi.fn(), speak: (u: Said) => u.text && said.push(u), getVoices: voices });
  vi.stubGlobal(
    "SpeechSynthesisUtterance",
    class {
      lang = "";
      rate = 1;
      voice = null;
      onend = null;
      onerror = null;
      constructor(public text: string) {}
    },
  );
  return said;
}

const failed = vi.fn();
function Speaker({ id, text }: { id: string; text: string }) {
  const { speakingId, toggle } = useSpeech(failed);
  return (
    <button type="button" onClick={() => void toggle(id, text)}>
      {speakingId === id ? "Stop" : "Listen"}
    </button>
  );
}

const FRENCH = "Il y a **3 factures** en retard pour ce client. La plus ancienne est de novembre.";
const ENGLISH = "There are **3 invoices** overdue for this client. The oldest is from November.";

describe("Listen reads an answer in the language it is written in", () => {
  beforeEach(() => failed.mockClear());
  afterEach(async () => {
    cleanup(); // before the stubs go: the hook cancels the voice as it unmounts
    vi.unstubAllGlobals();
    await i18n.changeLanguage("en");
  });

  it.each([
    ["a French answer while the app is in English", "en", FRENCH, "fr-FR"],
    ["an English answer while the app is in French", "fr", ENGLISH, "en-GB"],
    ["a figure alone, in the app's language", "fr", "5 940 000 XAF", "fr-FR"],
  ])("%s", async (name, app, text, lang) => {
    await i18n.changeLanguage(app);
    const said = stubVoices(["en-US", "fr_FR"]);
    const user = userEvent.setup();
    render(<Speaker id={name} text={text} />);
    await user.click(screen.getByRole("button", { name: "Listen" }));
    expect(said.map((u) => u.lang)).toEqual([lang]);
    expect(failed).not.toHaveBeenCalled();
  });

  it.each([
    ["one that sends the words away", ["en-GB", "fr-FR*"]],
    ["none in the language at all", ["en-GB"]],
  ])("reads nothing when the device has %s, and says why each time", async (name, voices) => {
    const said = stubVoices(voices);
    const user = userEvent.setup();
    render(<Speaker id={name} text={FRENCH} />);
    await user.click(screen.getByRole("button", { name: "Listen" }));
    await user.click(await screen.findByRole("button", { name: "Listen" }));
    await waitFor(() => expect(failed).toHaveBeenCalledTimes(2));
    expect(failed.mock.calls[0][0]).toBe("This device has no French voice of its own. Reading this answer with another one would send its words outside the company.");
    expect(said).toEqual([]);
    expect(screen.getByRole("button", { name: "Listen" })).toBeInTheDocument();
  });

  it("takes the device's own voice when an outside one speaks the language too", async () => {
    const said = stubVoices(["fr-FR*", "fr-CA"]);
    render(<Speaker id="both" text={FRENCH} />);
    await userEvent.click(screen.getByRole("button", { name: "Listen" }));
    await waitFor(() => expect(said).toHaveLength(1));
    expect(said[0].voice).toEqual({ lang: "fr-CA", localService: true });
  });

  it("waits for a browser that lists its voices late, and reads once whatever is pressed meanwhile", async () => {
    let asked = 0;
    const said = stubVoices([], () => ((asked += 1) > 8 ? voicesOf(["fr-FR"]) : []));
    render(<Speaker id="late" text={FRENCH} />);
    const press = async (name: string) => userEvent.click(screen.getByRole("button", { name }));
    await press("Listen");
    await press("Stop");
    await press("Listen");
    await waitFor(() => expect(said).toHaveLength(1), { timeout: 3000 });
    // The first press still waits for the list: its wait ends here too, before the stub goes, and adds nothing.
    await act(() => new Promise((r) => setTimeout(r, 200)));
    expect(said).toHaveLength(1);
    expect(failed).not.toHaveBeenCalled();
  });
});
