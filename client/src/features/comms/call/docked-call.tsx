/**
 * A minimised call (owner, 31/12/2026): one round button, and the bar with its
 * controls once it is touched.
 *
 * The bar lay on a phone's menu and on the last buttons of every form, so a
 * person on a call could not use what they had minimised it for. The button
 * stands above both, on a phone and on a computer.
 *
 *   ON A PHONE it keeps its place, since a drag there is a scroll that went
 *   wrong, except that it stands above a sheet that comes up (above-sheet.ts),
 *   and a press anywhere else puts the bar away again. ON A COMPUTER it
 *   can be dragged, the bar stays until Make Smaller, and both are remembered.
 *
 * WHAT NEEDS THIS PERSON IS NEVER BEHIND THE BUTTON. While something waits for
 * their press (somebody else calls, the microphone was taken, their own screen
 * is shared) it is the bar that stands there. What only has to be read, that
 * recording was turned on first of all, opens it for a few seconds.
 */
import * as React from "react";
import { cn } from "@/lib/cn";
import { tr, tv } from "@/lib/i18n";
import { MicOffIcon, PhoneIcon } from "@/components/ui/icons";
import { Tooltip } from "@/components/ui/tooltip";
import { useToastFloor } from "@/lib/toast-floor";
import { useIsCompact, useIsTouch } from "@/lib/use-media-query";
import { useAboveSheet } from "./above-sheet";
import { ActiveCallBar } from "./active-call-bar";
import { useNeedsMe } from "./call-needs-me";
import { useCall } from "./call-session";
import { useGroupPart } from "./group-session";
import { theirsOf } from "./group-show";
import { usePairCall } from "./pair-show";
import { fmtClock } from "./call-time";

type Props = Omit<React.ComponentProps<typeof ActiveCallBar>, "onSmaller" | "takeFocus">;

/** How long the bar stands open for something that only has to be read. */
export const READ_MS = 6_000;
const SIZE = 56;
const EDGE = 8;
const OPEN_KEY = "praxis.call.bar";
const PLACE_KEY = "praxis.call.place";
/** A hand is never quite still: less than this is a press. */
const STILL_PX = 5;

type Place = { x: number; y: number };
const NOWHERE: React.RefObject<HTMLElement | null> = { current: null };

function kept<T>(key: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") as T | null;
  } catch {
    /* @silent:storage — a private window: it starts as it does the first time. */
    return null;
  }
}
function keep(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* @silent:storage — the same: it holds for as long as this page is open. */
  }
}

/** What has to be read when it comes. */
function useNews({ recordingEnabled, recordingStarted, hold, group }: Props): string[] {
  const inGroup = useGroupPart((s) => s.call);
  const ofTwo = usePairCall();
  const theirs = theirsOf(group ? inGroup : ofTwo)?.id;
  const { calledMeanwhile } = useCall();
  return [
    recordingEnabled && recordingStarted ? "recorded" : "",
    hold ? (hold.me ? "held:me" : "held") : "",
    group?.note ?? "",
    theirs ? `shown:${theirs}` : "",
    calledMeanwhile ? `called:${calledMeanwhile.callId}` : "",
  ].filter(Boolean);
}

export function DockedCall(props: Props) {
  const compact = useIsCompact();
  const fixed = useIsTouch() || compact;
  const [open, setOpen] = React.useState(() => !fixed && kept<boolean>(OPEN_KEY) === true);
  // The how manieth thing to read this is, 0 while there is none: the next one
  // starts the time again, and one that goes away does not.
  const [reading, setReading] = React.useState(0);
  // Opened or closed by its key: only then does the keyboard follow. What opens
  // by itself takes nobody out of the field they are typing in.
  const byHand = React.useRef(false);
  React.useEffect(() => {
    byHand.current = false;
  });
  const box = React.useRef<HTMLDivElement>(null);
  const needsMe = useNeedsMe(!!props.group);

  const news = useNews(props);
  const read = React.useRef(news);
  const line = news.join("|");
  React.useEffect(() => {
    const fresh = news.some((n) => !read.current.includes(n));
    read.current = news;
    if (fresh) setReading((n) => n + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `line` is what is in `news`
  }, [line]);
  React.useEffect(() => {
    if (!reading) return;
    const t = setTimeout(() => setReading(0), READ_MS);
    return () => clearTimeout(t);
  }, [reading]);

  const choose = React.useCallback((bar: boolean) => {
    byHand.current = true;
    setReading(0);
    setOpen(bar);
    if (!fixed) keep(OPEN_KEY, bar);
  }, [fixed]);

  const bar = open || reading > 0 || needsMe;
  // On a phone the bar is only there for as long as it is used.
  React.useEffect(() => {
    if (!fixed || !open) return;
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [fixed, open]);

  if (!bar) return <SmallCall {...props} fixed={fixed} takeFocus={byHand.current} onOpen={() => choose(true)} />;
  return (
    // A press in it while it only stood there to be read: it is in use now.
    <div ref={box} className="contents" onPointerDownCapture={() => { if (reading) choose(true); }}>
      <ActiveCallBar {...props} takeFocus={byHand.current} onSmaller={needsMe ? undefined : () => choose(false)} />
    </div>
  );
}

const inside = ({ x, y }: Place): Place => ({
  x: Math.min(Math.max(EDGE, x), window.innerWidth - SIZE - EDGE),
  y: Math.min(Math.max(EDGE, y), window.innerHeight - SIZE - EDGE),
});

/** Where a person dragged it, inside the window as large as it is now. */
function useDrag(off: boolean) {
  const [place, setPlace] = React.useState<Place | null>(() => (off ? null : kept<Place>(PLACE_KEY)));
  const [, again] = React.useReducer((n: number) => n + 1, 0);
  const dragged = React.useRef(false);
  React.useEffect(() => {
    if (off) return;
    window.addEventListener("resize", again);
    return () => window.removeEventListener("resize", again);
  }, [off]);

  const onPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    dragged.current = false;
    if (off || e.button !== 0) return;
    const at = e.currentTarget.getBoundingClientRect();
    const from = { x: e.clientX, y: e.clientY };
    let now: Place | null = null;
    const move = (m: PointerEvent) => {
      if (!now && Math.hypot(m.clientX - from.x, m.clientY - from.y) < STILL_PX) return;
      dragged.current = true;
      now = inside({ x: at.left + m.clientX - from.x, y: at.top + m.clientY - from.y });
      setPlace(now);
    };
    const drop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", drop);
      window.removeEventListener("pointercancel", drop);
      if (now) keep(PLACE_KEY, now);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", drop);
    window.addEventListener("pointercancel", drop);
  };
  const shown = !off && place ? inside(place) : null;
  return { at: shown, onPointerDown, wasDragged: () => dragged.current };
}

function SmallCall({ name, phase, elapsedS, muted, recovering, recordingEnabled, group, fixed, takeFocus, onOpen }: Props & {
  /** It keeps its place: a phone, a tablet. */
  fixed: boolean;
  takeFocus: boolean;
  onOpen: () => void;
}) {
  const ref = React.useRef<HTMLButtonElement>(null);
  const { at, onPointerDown, wasDragged } = useDrag(fixed);
  const above = useAboveSheet(fixed, SIZE);
  // Where it was dragged to, or over a sheet, is not the foot of the screen any more.
  useToastFloor(at || above !== null ? NOWHERE : ref);
  React.useEffect(() => {
    if (takeFocus) ref.current?.focus({ preventScroll: true });
  }, [takeFocus]);

  const live = phase === "in_call" && !recovering;
  const clock = group ? group.status : phase === "in_call" ? fmtClock(elapsedS) : "";
  const time = /^[\d:]+$/.test(clock) ? clock : "…";
  const label = [
    tv("On a call: {{name}}", { name: name || (group ? tr("Group Call") : tr("Someone")) }),
    muted && tr("Muted"),
    recovering && tr("Reconnecting…"),
    recordingEnabled !== null && recordingEnabled !== undefined && phase !== "dialing"
      && (recordingEnabled ? tr("This call is recorded.") : tr("This call is not recorded.")),
    tr("Show the Call Controls"),
  ].filter(Boolean).join(". ").replace(/\.\. /g, ". ");
  const Icon = muted ? MicOffIcon : PhoneIcon;
  return (
    <Tooltip content={fixed ? tr("Show the Call Controls") : tr("Show the Call Controls. Drag to move.")}>
      <button
        ref={ref}
        type="button"
        data-call-surface="bar"
        data-call-button=""
        aria-label={label}
        aria-expanded={false}
        onPointerDown={onPointerDown}
        onClick={() => !wasDragged() && onOpen()}
        style={at ? { left: at.x, top: at.y, right: "auto", bottom: "auto" } : above !== null ? { bottom: above } : undefined}
        className={cn(
          "fixed bottom-[max(calc(5rem+env(safe-area-inset-bottom)),var(--fab-floor,0px))] left-3 z-[66] flex h-14 w-14 flex-col items-center justify-center gap-0.5 rounded-full text-background shadow-[var(--shadow-l)] ring-2 ring-background",
          "md:bottom-24 md:left-auto md:right-4",
          "focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-ring",
          live ? "bg-ok" : "bg-warn",
          !fixed && "cursor-grab touch-none select-none active:cursor-grabbing",
        )}
      >
        <Icon width={18} height={18} aria-hidden />
        <span aria-hidden className="font-mono text-[11px] font-semibold leading-none tabular-nums">{time}</span>
        {recordingEnabled && (
          <span aria-hidden data-call-recorded="" className="absolute right-0.5 top-0.5 h-3 w-3 rounded-full bg-destructive ring-2 ring-background" />
        )}
      </button>
    </Tooltip>
  );
}
