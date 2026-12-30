/**
 * Two short notes when recording starts during a call (G0 of the group calls
 * guide; owner, 29/12/2026). Both people hear them, each on their own device,
 * and read "Recording started" at the same moment.
 *
 * It says that something now happens to their words, so it plays whatever the
 * person chose for notification sounds, like the ringback (ringback.ts), and on
 * the page's one shared AudioContext. A call is placed and answered from a tap,
 * so the browser lets it play; where it does not, the words are still there.
 */
import { sharedAudioContext } from "@/lib/notif-sound";

/** A rising fourth: two notes, unlike any alert the app makes. */
export const RECORDING_NOTES_HZ = [587.33, 783.99];
export const NOTE_S = 0.16;
const GAIN = 0.12;
const FADE_S = 0.02;

let contextFor: () => AudioContext | null = sharedAudioContext;

export function playRecordingStarted(): void {
  const ac = contextFor();
  if (!ac) return;
  if (ac.state === "suspended") {
    void ac.resume().catch(() => {
      /* @silent:teardown — resume outside a gesture never settles; the words on
         the screen say the same. */
    });
  }
  try {
    RECORDING_NOTES_HZ.forEach((hz, i) => {
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      const from = ac.currentTime + i * NOTE_S;
      osc.type = "sine";
      osc.frequency.value = hz;
      gain.gain.setValueAtTime(0.0001, from);
      gain.gain.exponentialRampToValueAtTime(GAIN, from + FADE_S);
      gain.gain.setValueAtTime(GAIN, from + NOTE_S - FADE_S);
      gain.gain.exponentialRampToValueAtTime(0.0001, from + NOTE_S);
      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(from);
      osc.stop(from + NOTE_S + 0.02);
    });
  } catch {
    /* @silent:teardown — an oscillator throws on a context torn down mid
       navigation; the words on the screen say the same. */
  }
}

/** Tests only: a fake context in place of the page's shared one. */
export function setRecordingSoundContextForTest(factory: (() => AudioContext | null) | null): void {
  contextFor = factory || sharedAudioContext;
}
