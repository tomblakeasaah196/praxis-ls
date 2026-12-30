/**
 * A soft note when somebody comes into a group call or leaves it (guide §3.12),
 * so that nobody talks on without knowing who is there. Never more than one in
 * three seconds: eight people arriving together are one note.
 *
 * On the call's own running AudioContext where there is one, which plays on a
 * phone without another tap; the words on the screen say the same.
 */
import { sharedAudioContext } from "@/lib/notif-sound";
import { callAudioContext } from "./call-awake";

export const ONE_NOTE_IN_MS = 3_000;
/** Up for somebody who comes, down for somebody who goes. */
const NOTES_HZ = { came: [523.25, 659.25], went: [523.25, 392] } as const;
const NOTE_S = 0.11;
const FADE_S = 0.03;
/** Under the voices, not over them. */
const GAIN = 0.05;

let lastAt = -Infinity;

export function playPeopleNote(what: keyof typeof NOTES_HZ, now = Date.now()): boolean {
  if (now - lastAt < ONE_NOTE_IN_MS) return false;
  lastAt = now;
  const ac = callAudioContext() ?? sharedAudioContext();
  if (!ac) return false;
  try {
    NOTES_HZ[what].forEach((hz, i) => {
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      const from = ac.currentTime + i * NOTE_S;
      osc.type = "sine";
      osc.frequency.value = hz;
      gain.gain.setValueAtTime(0.0001, from);
      gain.gain.exponentialRampToValueAtTime(GAIN, from + FADE_S);
      gain.gain.exponentialRampToValueAtTime(0.0001, from + NOTE_S);
      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(from);
      osc.stop(from + NOTE_S + 0.02);
    });
    return true;
  } catch {
    /* @silent:teardown — a context torn down under us: the line on the screen
       says who came or went. */
    return false;
  }
}

export function resetPeopleNoteForTest(): void {
  lastAt = -Infinity;
}
