/** Two short notes, one after the other, when recording starts (G0). */
import { describe, it, expect, vi, afterEach } from "vitest";
import { playRecordingStarted, setRecordingSoundContextForTest, RECORDING_NOTES_HZ, NOTE_S } from "./recording-sound";
import { setNotifSoundEnabled } from "@/lib/notif-sound";

function fakeContext(state = "running") {
  const notes: Array<{ hz: number; from: number; to: number }> = [];
  const ac = {
    state, currentTime: 5, destination: {}, resume: vi.fn(async () => {}),
    createOscillator() {
      const n = { hz: 0, from: -1, to: -1 };
      notes.push(n);
      return {
        type: "", connect: vi.fn(),
        frequency: { set value(v: number) { n.hz = v; } },
        start: (t: number) => { n.from = t; },
        stop: (t: number) => { n.to = t; },
      };
    },
    createGain: () => ({ gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }, connect: vi.fn() }),
  };
  return { ac: ac as unknown as AudioContext, raw: ac, notes };
}
afterEach(() => { setRecordingSoundContextForTest(null); setNotifSoundEnabled(true); });

describe("the sound of a recording that starts", () => {
  it("is two notes, the second after the first, rising, and well under half a second", () => {
    const { ac, notes } = fakeContext();
    setRecordingSoundContextForTest(() => ac);
    playRecordingStarted();
    expect(notes.map((n) => n.hz)).toEqual(RECORDING_NOTES_HZ);
    expect(notes[1].hz).toBeGreaterThan(notes[0].hz);
    expect(notes[1].from).toBeCloseTo(notes[0].from + NOTE_S);
    expect(notes[1].to - notes[0].from).toBeLessThan(0.5);
  });

  it("plays with notification sounds switched off: it is about their words, not an alert", () => {
    const { ac, notes } = fakeContext();
    setRecordingSoundContextForTest(() => ac);
    setNotifSoundEnabled(false);
    playRecordingStarted();
    expect(notes).toHaveLength(2);
  });

  it("wakes a context that sleeps, and never throws where there is none", () => {
    const { ac, raw } = fakeContext("suspended");
    setRecordingSoundContextForTest(() => ac);
    playRecordingStarted();
    expect(raw.resume).toHaveBeenCalled();
    setRecordingSoundContextForTest(() => null);
    expect(() => playRecordingStarted()).not.toThrow();
  });
});
