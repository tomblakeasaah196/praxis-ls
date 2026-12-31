/**
 * A shown screen on the surfaces of a group call: the picture itself, the bar,
 * the line in the conversation, and the lock (the call's own screen:
 * group-show-here.tsx). What each draws is group-show-stage.tsx; what is true is
 * group-show.ts.
 */
import * as React from "react";
import { tv } from "@/lib/i18n";
import { NotShownLine, ShowingLine, ShownScreen, TheyShowLine } from "./group-show-stage";
import { blindOf, theirsOf, useShown } from "./group-show";
import { recordingOf } from "./group-here";
import { groupShow, useGroupPart } from "./group-session";
import { canShow } from "./screen-capture";

export function TheirScreen({ from, name, lying = false, aside = false, bare = false }: {
  from: string; name: string; /** On a phone on its side; and the line over it has stepped aside. */ lying?: boolean; aside?: boolean;
  /** Nothing else of the call's screen is seen. */ bare?: boolean;
}) {
  const said = useGroupPart((g) => recordingOf(g).said);
  const started = useGroupPart((g) => g.recording.started);
  const { picture, pace, forVoices, large } = useShown(groupShow);
  const [ratio, setRatio] = React.useState<number>();
  const [here, setHere] = React.useState(false);
  const track = picture?.from === from ? picture.track : null;
  React.useEffect(() => groupShow.looks(), []);
  React.useEffect(() => setHere(false), [track]);
  // Whoever turns their phone wants it larger, and as it was when they turn it back.
  React.useEffect(() => {
    if (!lying || groupShow.now().large) return;
    groupShow.enlarge(true);
    return () => groupShow.enlarge(false);
  }, [lying]);
  React.useEffect(() => {
    if (!large) return;
    const key = (e: KeyboardEvent) => {
      // A menu or a question of the call took it, or the browser's own full screen.
      if (e.key === "Escape" && !e.defaultPrevented && !document.fullscreenElement) groupShow.enlarge(false);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [large]);
  return (
    <ShownScreen
      name={name}
      here={here}
      ratio={ratio}
      pace={pace === "slow" && !forVoices ? "full" : pace}
      large={large}
      alone={large && lying}
      aside={aside}
      bare={bare}
      recording={{ said, started }}
      onLarge={(is) => groupShow.enlarge(is)}
      onAnyway={() => groupShow.showAnyway()}
    >
      {track && <Moving track={track} label={tv("{{name}} is sharing a screen", { name })} onFrame={() => setHere(true)} onRatio={setRatio} />}
    </ShownScreen>
  );
}

function Moving({ track, label, onFrame, onRatio }: { track: MediaStreamTrack; label: string; onFrame: () => void; onRatio: (ratio: number) => void }) {
  const at = React.useRef<HTMLVideoElement>(null);
  React.useEffect(() => {
    const el = at.current!;
    // A phone plays by itself only what makes no sound.
    el.muted = true;
    el.srcObject = new MediaStream([track]);
    void el.play()?.catch(() => {
      /* @silent:teardown — taken away before it began; what comes next plays. */
    });
    return () => {
      el.srcObject = null;
    };
  }, [track]);
  const measure = () => {
    const { videoWidth: w, videoHeight: h } = at.current!;
    if (w && h) onRatio(w / h);
  };
  return (
    <video
      ref={at}
      aria-label={label}
      autoPlay
      playsInline
      muted
      disablePictureInPicture
      onLoadedData={() => {
        measure();
        onFrame();
      }}
      onResize={measure}
      className="h-full w-full object-contain"
    />
  );
}

/** Where there is room for a line: the docked bar, and the call's line in its
 *  conversation. Whoever shows can always stop from it. */
export function ShownLine() {
  const s = useShown(groupShow);
  const call = useGroupPart((g) => g.call);
  const theirs = theirsOf(call);
  if (s.mine) return <ShowingLine what={s.mine} blind={blindOf(call)} onStop={() => groupShow.stop()} className="mt-1.5" />;
  if (theirs) return <TheyShowLine name={theirs.name} className="mt-1" />;
  if (s.lost && canShow()) return <NotShownLine onAgain={() => groupShow.showAgain()} onDismiss={() => groupShow.dismiss()} className="mt-1.5" />;
  return null;
}

/** On a locked Praxis: a window goes on being shown, and nobody is named. */
export function ShownOnLock() {
  const { mine } = useShown(groupShow);
  return mine ? <ShowingLine what={mine} onStop={() => groupShow.stop()} className="mt-2" /> : null;
}
