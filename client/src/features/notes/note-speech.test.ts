/** Speaking: the words reach the note they were spoken into, and the microphone is always let go. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { ApiError } from "@/lib/api-client";

const api = vi.hoisted(() => ({ transcribe: vi.fn(), saveNote: vi.fn() }));
vi.mock("@/lib/notes-api", () => api);
vi.mock("@/lib/fault-capture", async (real) => ({ ...(await real<object>()), reportFailure: vi.fn() }));

import * as S from "./note-sessions";
import { startSpeaking, stopSpeaking, takeWords, useSpeech } from "./note-speech";

class Recorder {
  static isTypeSupported = (t: string) => t === "audio/webm";
  static last: Recorder;
  state = "inactive";
  ondataavailable: (e: { data: Blob }) => void = () => undefined;
  onstop: () => void = () => undefined;
  constructor(public stream: MediaStream, public options: MediaRecorderOptions) { Recorder.last = this; }
  start() { this.state = "recording"; }
  stop() {
    this.state = "inactive";
    this.ondataavailable({ data: new Blob(["sound"]) });
    this.onstop();
  }
}
const track = { stop: vi.fn() };
const getUserMedia = vi.fn();
const told = vi.fn();
let off: () => void;
let key: string;

beforeEach(() => {
  vi.stubGlobal("MediaRecorder", Recorder);
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
  getUserMedia.mockResolvedValue({ getTracks: () => [track] });
  api.transcribe.mockResolvedValue({ text: "Call the transporter\n\nBefore Friday " });
  off = S.onNoteEvent(told);
  key = S.startNote();
});
afterEach(() => {
  off();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.clearAllMocks();
});
const state = () => renderHook(() => useSpeech()).result.current.state;
/** Long enough to be something said. */
const speak = async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  await startSpeaking(key);
  expect(state()).toBe("listening");
  vi.setSystemTime(Date.now() + 5000);
};

describe("speaking a note", () => {
  it("writes where the cursor is, and lets the microphone go", async () => {
    const write = vi.fn();
    const leave = takeWords(key, write);
    await speak();
    stopSpeaking();
    expect(track.stop).toHaveBeenCalled();
    expect(state()).toBe("writing");
    await vi.waitFor(() => expect(write).toHaveBeenCalledWith(["Call the transporter", "Before Friday"]));
    expect(api.transcribe.mock.calls[0][0]).toMatch(/^data:audio\/webm;base64,/);
    expect(state()).toBe("off");
    leave();
  });

  it("writes down what was said when the note is left, under the rest of it", async () => {
    S.write(key, { title: "Port visit" });
    const leave = takeWords(key, vi.fn());
    await speak();
    leave();
    expect(track.stop).toHaveBeenCalled();
    await vi.waitFor(() => expect(JSON.stringify(S.sessionOf(key)!.doc)).toContain("Before Friday"));
  });

  it("keeps a recording that could not be sent, and sends it when asked", async () => {
    const write = vi.fn();
    const leave = takeWords(key, write);
    api.transcribe.mockRejectedValueOnce(new ApiError("NETWORK", "No connection", 0));
    await speak();
    stopSpeaking();
    await vi.waitFor(() => expect(told).toHaveBeenCalled());
    const { again } = told.mock.calls[0][0];
    await vi.waitFor(() => expect(state()).toBe("off"));
    again();
    await vi.waitFor(() => expect(write).toHaveBeenCalled());
    leave();
  });

  it("does not offer to send again one that was refused for what it is", async () => {
    api.transcribe.mockRejectedValueOnce(new ApiError("BAD_AUDIO", "Record it again.", 422));
    await speak();
    stopSpeaking();
    await vi.waitFor(() => expect(told).toHaveBeenCalledWith({ type: "problem", words: "Record it again.", again: undefined }));
  });

  it("says so when the microphone is refused", async () => {
    getUserMedia.mockRejectedValue(new DOMException("no", "NotAllowedError"));
    await startSpeaking(key);
    expect(told.mock.calls[0][0].words).toMatch(/Allow it in your browser settings/);
    expect(state()).toBe("off");
  });

  it("sends nothing for a press and a second press", async () => {
    await startSpeaking(key);
    stopSpeaking();
    expect(state()).toBe("off");
    expect(api.transcribe).not.toHaveBeenCalled();
  });
});
