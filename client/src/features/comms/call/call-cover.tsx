/**
 * The black cover over the call screen of a phone or a tablet (audit E13;
 * owner, 29/12/2026).
 *
 * The screen is held on during a call, because a phone that lets it go dark
 * stops the microphone (call-awake.ts). A lit screen against a cheek presses
 * Mute and End Call, and the web cannot read the proximity sensor that a
 * telephone uses for this. So without a touch the call screen goes black: the
 * time, why it is black, and a slider that brings the controls back.
 *
 * HOW SOON depends on where the sound plays (use-call-cover.ts; owner's own call,
 * 31/12/2026): soon on the earpiece, late on the loudspeaker or in a headset,
 * where no cheek is near and a cover every few seconds is only in the way.
 *
 * A TAP DOES NOTHING. Not on the cover, not on the slider's track, not a short
 * drag: only the handle, dragged nearly to the end. What is under the cover is
 * inert as well (call-overlay.tsx).
 *
 * A KEYBOARD OR A SCREEN READER ALWAYS OPENS IT, with an ordinary button. It is
 * out of sight and one pixel large, so no cheek finds it, and it shows itself
 * when a keyboard reaches it. The slider is hidden from a screen reader, which
 * would otherwise offer a drag nobody can hear.
 */
import * as React from "react";
import { tr } from "@/lib/i18n";
import { usePageMark } from "@/lib/page-mark";
import { ArrowRightIcon } from "@/components/ui/icons";

/** How much of the track the handle must cross. */
const OPENS_AT = 0.85;
const HANDLE = 56;

export function CallCover({ line, byKeyboard = false, onOpen }: {
  /** The clock, or "Calling…" before there is one. */
  line: string;
  byKeyboard?: boolean;
  onOpen: () => void;
}) {
  usePageMark("data-call-covered");
  const track = React.useRef<HTMLDivElement>(null);
  const from = React.useRef<number | null>(null);
  const [x, setX] = React.useState(0);
  const room = () => Math.max(1, (track.current?.clientWidth ?? 0) - HANDLE - 8);

  // The controls behind are inert now: a keyboard that was on one of them
  // would be nowhere. Only then: a button focused for nobody shows itself.
  const button = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => {
    if (byKeyboard) button.current?.focus({ preventScroll: true });
  }, [byKeyboard]);

  return (
    <div
      data-call-cover=""
      className="call-ground call-cover absolute inset-0 z-10 flex touch-none select-none flex-col items-center justify-between rounded-[inherit] bg-background p-6 text-foreground"
    >
      <button
        ref={button}
        type="button"
        onClick={onOpen}
        className="sr-only focus-visible:not-sr-only focus-visible:rounded-md focus-visible:px-3 focus-visible:py-2 focus-visible:text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {tr("Show the Call Controls")}
      </button>
      <div className="my-auto max-w-xs text-center text-muted-foreground">
        <p className="text-title font-semibold tabular-nums">{line}</p>
        <p className="mt-2 text-balance text-sm">{tr("The screen is covered so nothing is pressed by accident.")}</p>
      </div>
      <div ref={track} aria-hidden data-call-slider="" className="relative h-16 w-full max-w-xs rounded-full border border-border">
        <span className="absolute inset-0 grid place-items-center pl-16 pr-2 text-center text-sm text-muted-foreground">
          {tr("Slide to show the controls")}
        </span>
        <span
          data-call-slider-handle=""
          className="absolute left-1 top-1 grid h-[54px] w-14 cursor-grab place-items-center rounded-full bg-accent text-foreground"
          style={{ transform: `translateX(${x}px)` }}
          onPointerDown={(e) => {
            from.current = e.clientX;
            e.currentTarget.setPointerCapture?.(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (from.current !== null) setX(Math.min(room(), Math.max(0, e.clientX - from.current)));
          }}
          onPointerUp={() => {
            const done = from.current !== null && x >= room() * OPENS_AT;
            from.current = null;
            setX(0);
            if (done) onOpen();
          }}
          onPointerCancel={() => {
            from.current = null;
            setX(0);
          }}
        >
          <ArrowRightIcon width={20} height={20} />
        </span>
      </div>
    </div>
  );
}
