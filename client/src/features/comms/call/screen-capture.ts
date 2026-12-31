/**
 * Taking the picture of a page or a window (guide §7.4, chapter G5).
 *
 * THIS PRAXIS PAGE. The browser offers this very page, and is then told to leave
 * out everything that is not in it: the call and the messages that pop up, which
 * stand in the browser's top layer from that moment (top-layer.tsx). Whatever
 * this person opens on the page is shown.
 *
 * NEVER A PICTURE WITH THE CALL IN IT. Where that restriction cannot be had, this
 * page is not shown at all, and Another Window is the way. Never the whole screen
 * either: it has everybody's messages on it.
 */
import { liftTopLayer } from "@/components/ui/on-top";
import { showingAWindow } from "@/lib/window-shown";
import { isHandheld } from "./call-awake";
import type { ShownWhat } from "./group-show-stage";

/** A table is read, not watched: five pictures a second, and never more points
 *  than a large screen has. */
export const MOST_PICTURES = 5;
const SIZE = { width: { max: 1920 }, height: { max: 1200 } };
const STIR_MS = 3_000;
const STIR_EACH_MS = 250;

type Restriction = { fromElement: (el: Element) => Promise<unknown> };
type PageTrack = MediaStreamTrack & {
  restrictTo?: (target: unknown) => Promise<void>;
  getCaptureHandle?: () => { handle?: string } | null;
};
/** What the browsers know and TypeScript's own list does not. */
type Options = DisplayMediaStreamOptions & {
  preferCurrentTab?: boolean;
  selfBrowserSurface?: "include" | "exclude";
  surfaceSwitching?: "include" | "exclude";
  monitorTypeSurfaces?: "include" | "exclude";
};
type Media = MediaDevices & { setCaptureHandleConfig?: (config: { handle: string; permittedOrigins: string[] }) => void };

const media = (): Media | undefined => (typeof navigator === "undefined" ? undefined : navigator.mediaDevices);
const restriction = (): Restriction | undefined => (window as { RestrictionTarget?: Restriction }).RestrictionTarget;

/** A computer whose browser can show something. On a phone there is no button. */
export const canShow = (): boolean => !isHandheld() && typeof media()?.getDisplayMedia === "function";
/** It can also leave the call out of this page's picture. */
export const canShowPage = (): boolean => canShow() && !!restriction() && typeof media()?.setCaptureHandleConfig === "function";

export type Taken = {
  what: ShownWhat;
  track: MediaStreamTrack;
  /** Pressed Stop in the browser's own bar, or closed the window. */
  onEnded: (fn: () => void) => void;
  stop: () => void;
};
/** `call`: the call cannot be left out. `whole`: the whole screen was chosen.
 *  `system`: the computer itself does not allow it. */
export class NotTaken extends Error {
  constructor(readonly why: "call" | "whole" | "system" | "failed") {
    super(`the screen was not taken: ${why}`);
  }
}

/** Ask the browser. Null: this person thought better of it. From a click. */
export async function takeScreen(what: ShownWhat): Promise<Taken | null> {
  const devices = media()!;
  // How this page knows itself in what the browser gives back.
  const handle = crypto.randomUUID();
  if (what === "page") devices.setCaptureHandleConfig?.({ handle, permittedOrigins: [window.location.origin] });
  let track: PageTrack;
  try {
    const options: Options = {
      video: { frameRate: { max: MOST_PICTURES }, ...SIZE },
      audio: false,
      surfaceSwitching: "exclude",
      ...(what === "page"
        ? { preferCurrentTab: true, selfBrowserSurface: "include" }
        : { selfBrowserSurface: "exclude", monitorTypeSurfaces: "exclude" }),
    };
    const stream = await devices.getDisplayMedia(options);
    track = stream.getVideoTracks()[0];
  } catch (err) {
    const { name, message } = err as DOMException;
    if (name !== "NotAllowedError") throw new NotTaken("failed");
    if (/system/i.test(message)) throw new NotTaken("system");
    return null;
  }
  if (what === "page" && track.getCaptureHandle?.()?.handle === handle) return thisPage(track);
  // Something else was chosen in the browser's own list: it is shown as that.
  if ((track.getSettings() as { displaySurface?: string }).displaySurface === "monitor") {
    track.stop();
    throw new NotTaken("whole");
  }
  return taken("window", track, showingAWindow());
}

async function thisPage(track: PageTrack): Promise<Taken> {
  const { body, documentElement: root } = document;
  const before = [body.style.isolation, root.style.backgroundColor];
  // What a restriction asks of the element it is about.
  body.style.isolation = "isolate";
  // The page's own colour would else be the window's, and black in the picture.
  root.style.backgroundColor = "var(--background)";
  liftTopLayer(true);
  const undo = () => {
    liftTopLayer(false);
    [body.style.isolation, root.style.backgroundColor] = before;
  };
  try {
    await track.restrictTo!(await restriction()!.fromElement(body));
  } catch {
    track.stop();
    undo();
    throw new NotTaken("call");
  }
  return taken("page", track, undo);
}

function taken(what: ShownWhat, track: MediaStreamTrack, undo: () => void): Taken {
  let over = false;
  let told = () => {};
  const end = () => {
    if (over) return;
    over = true;
    track.stop();
    undo();
  };
  track.addEventListener("ended", () => {
    if (over) return;
    end();
    told();
  });
  return {
    what, track, stop: end,
    onEnded: (fn) => {
      told = fn;
    },
  };
}

/**
 * New pictures of something that stands still, for a moment: when it is first
 * sent, and when somebody joins. The browser takes one of them a second at the
 * most, and a computer may refuse the first it gets and ask for another. Whenever
 * the track has a new reader, one is taken at once.
 */
export function stir(track: MediaStreamTrack): () => void {
  const reader = document.createElement("video");
  reader.muted = true;
  let left = STIR_MS / STIR_EACH_MS;
  const stop = () => {
    clearInterval(timer);
    reader.srcObject = null;
  };
  const timer = setInterval(() => {
    left -= 1;
    if (left < 0 || track.readyState === "ended") return stop();
    reader.srcObject = new MediaStream([track]);
    void reader.play()?.catch(() => {
      /* @silent:teardown — nobody looks at it: it only has to ask. */
    });
  }, STIR_EACH_MS);
  return stop;
}
