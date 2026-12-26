/**
 * Who is speaking, for the movement around their photo (owner, 26/12/2026).
 *
 * Read only while a call screen is on show and the window is visible, and kept
 * in the component that draws it: five readings a second through the call
 * session would redraw every screen that listens to it. The readings become
 * four steps, so the photo settles between words instead of trembling.
 */
import * as React from "react";
import { readCallVoice } from "./call-session";

export type VoiceStep = 0 | 1 | 2 | 3;
export type Voices = { me: VoiceStep; peer: VoiceStep };

const EVERY_MS = 200;
export const SILENT: Voices = { me: 0, peer: 0 };

/** Speech sits between about 0.01 and 0.3 of full scale. */
export function voiceStep(level: number): VoiceStep {
  if (level >= 0.12) return 3;
  if (level >= 0.04) return 2;
  return level >= 0.01 ? 1 : 0;
}

/** Up at once, down one step at a time: a pause for breath is not silence. */
export function settle(from: VoiceStep, to: VoiceStep): VoiceStep {
  return to >= from ? to : ((from - 1) as VoiceStep);
}

export function useCallVoices(live: boolean): Voices {
  const [voices, setVoices] = React.useState<Voices>(SILENT);
  React.useEffect(() => {
    if (!live) return;
    let on = true;
    let reading = false;
    const timer = setInterval(() => {
      if (reading || document.visibilityState === "hidden") return;
      reading = true;
      void readCallVoice().then((v) => {
        reading = false;
        if (!on) return;
        setVoices((was) => {
          const now = { me: settle(was.me, voiceStep(v.me)), peer: settle(was.peer, voiceStep(v.peer)) };
          return now.me === was.me && now.peer === was.peer ? was : now;
        });
      });
    }, EVERY_MS);
    return () => {
      on = false;
      clearInterval(timer);
      setVoices(SILENT);
    };
  }, [live]);
  return live ? voices : SILENT;
}
