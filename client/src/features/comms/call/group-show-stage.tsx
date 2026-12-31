/**
 * Showing a screen in a call, as it is drawn (guide, chapter G5): the choice, the
 * line of whoever shows, and the picture for the others.
 *
 * These take plain values and know no store; group-show-surfaces.tsx gives them
 * theirs. WHOEVER SHOWS ALWAYS READS SO, with the button that stops it, on every
 * surface their call has. Whoever looks reads whose screen it is, and why the
 * picture is slow or stands still.
 */
import * as React from "react";
import { tn, tr, trc, tv } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { DropdownItem, DropdownLabel } from "@/components/ui/dropdown-menu";
import { MonitorIcon, StopIcon } from "@/components/ui/icons";
import { InfoHint } from "@/components/ui/info-hint";
import { RecordingNotice } from "./call-parts";
import { PinchFrame } from "./pinch-frame";

export type ShownWhat = "page" | "window";
/** `slow`: one picture a second. `paused`: none, until the voices are clean. */
export type Pace = "full" | "slow" | "paused";

/** On a phone on its side the picture is alone, and these stand over it: what the
 *  call has to say, its keys, and how they step aside. Clear of the notch. */
const CLEAR = "pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))]";
export const SPOKEN_OVER = "relative mx-auto w-full max-w-md px-3 [&>*]:rounded-lg [&>*]:bg-card [&>p]:px-3 [&>p]:py-2";
export const KEYS_OVER = `relative bg-card pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2 transition-opacity duration-200 ${CLEAR}`;
export const ASIDE = "pointer-events-none opacity-0 focus-within:opacity-100";

/** The row all of it stands in, above the keys of the call. */
const ROW = "flex min-h-11 w-full items-center gap-3 rounded-lg bg-accent px-3 py-1.5 text-sm text-foreground";

/**
 * Share Screen, on a computer: it opens the two ways in its own place, as Sound
 * does. Where the browser cannot leave the call out of the picture there is only
 * one way, and the button is that one.
 */
export function ShareKey({ page, open, busy = false, problem = null, onOpen, onShow }: {
  /** This browser can show the page without the call on it. */
  page: boolean;
  /** The two ways are open. */
  open: boolean;
  busy?: boolean;
  problem?: string | null;
  onOpen: (open: boolean) => void;
  onShow: (what: ShownWhat) => void;
}) {
  const id = React.useId();
  return (
    <div className="flex flex-none flex-col gap-2" data-show="choice">
      {problem && <Callout tone="bad">{problem}</Callout>}
      {open && (
        <div id={id} className="flex flex-col gap-2 rounded-lg border border-border p-3">
          <p className="flex items-center gap-1.5 text-label font-medium">
            {tr("What do you want to share?")}
            <InfoHint label={tr("About Sharing a Screen")} panelClassName="z-[80]">
              {tr("This Praxis Page: colleagues see this page and what you open on it, never the call or a message that arrives. Another Window: you choose it in your browser. A shared screen is never recorded.")}
            </InfoHint>
          </p>
          <div className="grid grid-cols-2 gap-x-2 gap-y-1.5">
            <Button variant="outline" size="sm" className="h-10 min-w-0 px-2" onClick={() => onShow("page")} icon={null}>{tr("This Praxis Page")}</Button>
            <Button variant="outline" size="sm" className="h-10 min-w-0 px-2" aria-describedby={`${id}-window`} onClick={() => onShow("window")} icon={null}>{tr("Another Window")}</Button>
            <p id={`${id}-window`} className="col-span-2 text-label text-muted-foreground">{tr("Another Window: colleagues see everything in it.")}</p>
          </div>
        </div>
      )}
      <Button
        variant="ghost"
        className="h-11 w-full bg-accent text-foreground"
        icon={<MonitorIcon width={18} height={18} />}
        loading={busy}
        {...(page ? { "aria-expanded": open, "aria-controls": open ? id : undefined } : { "aria-describedby": `${id}-window` })}
        onClick={() => (page ? onOpen(!open) : onShow("window"))}
      >
        {tr("Share Screen")}
      </Button>
      {!page && <p id={`${id}-window`} className="text-center text-label text-muted-foreground">{tr("Colleagues see everything in the window you choose.")}</p>}
    </div>
  );
}

/** In the options of the call as well: that is where people look for it. A phone
 *  cannot share, and says where one can. */
export function ShareItem({ onShare }: { onShare?: () => void }) {
  return onShare
    ? <DropdownItem onSelect={onShare}>{tr("Share Screen")}</DropdownItem>
    : <DropdownLabel className="py-2 text-label text-muted-foreground">{tr("Share your screen from a computer.")}</DropdownLabel>;
}

/** Some of them have a page that is too old to draw it. */
const cannotSeeWords = (names: string[]): string | null => (!names.length ? null
  : names.length === 1
    ? tv("{{name}} has an old version open and cannot see your screen. After the call, ask them to press Reload.", { name: names[0] })
    : tn(names.length, "{{n}} person has an old version open and cannot see your screen. After the call, ask them to press Reload.",
      "{{n}} people have an old version open and cannot see your screen. After the call, ask them to press Reload."));

/** For whoever shows: on the call's screen, its bar, its line in the conversation
 *  and, for a window, over a locked Praxis. */
export function ShowingLine({ what, blind = [], onStop, className }: {
  what: ShownWhat;
  /** The names of those who cannot see it. */
  blind?: string[];
  onStop: () => void;
  className?: string;
}) {
  const cannot = cannotSeeWords(blind);
  return (
    <div className={cn("flex flex-none flex-col gap-1.5", className)} data-show="mine">
      <div className={ROW}>
        <MonitorIcon width={18} height={18} aria-hidden className="flex-none text-primary-ink" />
        <p role="status" className="min-w-0 flex-1 break-words font-medium">
          {what === "page" ? tr("You are sharing this page") : tr("You are sharing a window")}
        </p>
        <Button size="sm" className="flex-none" onClick={onStop} icon={<StopIcon width={12} height={12} />}>{trc("Stop Sharing", "screen")}</Button>
      </div>
      {cannot && <p role="status" className="text-label text-warn">{cannot}</p>}
    </div>
  );
}

/** After a refresh: the browser gave the picture up with the page. */
export function NotShownLine({ onAgain, onDismiss, className }: { onAgain: () => void; onDismiss: () => void; className?: string }) {
  return (
    <div className={cn("flex-none", ROW, "flex-wrap gap-y-1.5", className)} data-show="lost">
      <p role="status" className="min-w-0 flex-1 basis-40 break-words">{tr("Your screen is no longer shared")}</p>
      <span className="ml-auto flex flex-none gap-2">
        <Button variant="ghost" size="sm" onClick={onDismiss} icon={null}>{tr("Dismiss")}</Button>
        <Button variant="outline" size="sm" onClick={onAgain} icon={null}>{tr("Share Again")}</Button>
      </span>
    </div>
  );
}

/** On a surface with no room for the picture: that there is one. */
export function TheyShowLine({ name, className }: { name: string; className?: string }) {
  return (
    <p role="status" data-show="theirs" className={cn("flex min-w-0 items-center gap-1.5 text-label text-foreground", className)}>
      <MonitorIcon width={14} height={14} aria-hidden className="flex-none" />
      <span className="min-w-0 break-words">{tv("{{name}} is sharing a screen", { name })}</span>
    </p>
  );
}

/** The whole of a computer's screen for one thing, and Escape to come back. */
function useWholeScreen<T extends HTMLElement>() {
  const at = React.useRef<T>(null);
  const [on, setOn] = React.useState(false);
  React.useEffect(() => {
    const look = () => setOn(!!at.current && document.fullscreenElement === at.current);
    document.addEventListener("fullscreenchange", look);
    return () => document.removeEventListener("fullscreenchange", look);
  }, []);
  const change = () => void (on ? document.exitFullscreen() : at.current!.requestFullscreen()).catch(() => {
    /* @silent:teardown — the browser would not, or was out of it already: the
       picture stays as large as it is. */
  });
  return { at, on, change, can: !!document.fullscreenEnabled };
}

/**
 * The picture. `large`: it has the room, and the people stand beside it; on a
 * phone they step aside for it. A computer can give it all of its screen too: a
 * page shown from one laptop to another is not readable at half its size.
 *
 * Where it is not large, it is the one that gives way: the people and the keys
 * keep their room on the smallest phone, and it is drawn smaller.
 */
export function ShownScreen({ name, children, ratio = 16 / 10, here, pace, large, alone = false, aside = false, bare = false, recording, onLarge, onAnyway, className }: {
  name: string;
  /** The picture itself. */
  children: React.ReactNode;
  /** Its width by its height. */
  ratio?: number;
  /** A first picture has arrived. */
  here: boolean;
  /** `slow` only when it is for the voices: a phone that begins slowly is told nothing. */
  pace: Pace;
  large: boolean;
  /** Large, on a phone on its side; and its line has stepped aside. */
  alone?: boolean;
  aside?: boolean;
  /** It covers the line that says whether the call is recorded, so it says it
   *  itself, as every surface of a call does; so does a full screen. */
  bare?: boolean;
  recording?: { said: boolean | null; started: boolean; group: boolean };
  onLarge: (large: boolean) => void;
  onAnyway: () => void;
  className?: string;
}) {
  const whole = useWholeScreen<HTMLElement>();
  const roomy = large || whole.on;
  const said = bare || whole.on ? recording?.said ?? null : null;
  return (
    <figure
      ref={whole.at}
      className={cn(
        "m-0 flex flex-col gap-2",
        roomy ? "min-h-0 flex-1" : "min-h-[8rem] shrink-[9999]",
        large && !alone && "md:absolute md:bottom-5 md:left-5 md:right-[344px] md:top-3",
        alone && "absolute inset-0",
        whole.on && "bg-background p-3",
        className,
      )}
      data-show="picture"
      data-show-pace={pace}
    >
      <figcaption
        className={cn(
          "flex flex-none items-center justify-between gap-3",
          alone && cn("absolute inset-x-0 top-0 z-10 bg-card pb-1 pt-[max(0.25rem,env(safe-area-inset-top))] transition-opacity duration-200", CLEAR),
          aside && ASIDE,
        )}
      >
        <span className={cn("flex min-w-0", alone ? "flex-wrap items-center gap-x-4" : "flex-col")}>
          <TheyShowLine name={name} />
          {said !== null && <RecordingNotice group={recording!.group} recorded={said} started={recording!.started} />}
          <span role="status" className="text-label text-muted-foreground empty:hidden">
            {pace === "slow" ? tr("Slower, to keep the voices clear") : null}
          </span>
        </span>
        <span className="-mr-2 flex flex-none">
          {whole.can && roomy && !alone && (
            <Button variant="ghost" size="sm" className="max-md:hidden" onClick={whole.change} icon={null}>
              {whole.on ? tr("Exit Full Screen") : tr("Full Screen")}
            </Button>
          )}
          {!whole.on && (
            <Button variant="ghost" size="sm" onClick={() => onLarge(!large)} icon={null}>
              {large ? tr("Make Smaller") : tr("Make Larger")}
            </Button>
          )}
        </span>
      </figcaption>
      {/* What is left of that line while it has stepped aside. */}
      {aside && said && (
        <span aria-hidden data-show="recorded" className="absolute right-[max(0.75rem,env(safe-area-inset-right))] top-3 z-10 h-2.5 w-2.5 rounded-full bg-destructive ring-2 ring-card" />
      )}
      <div
        className={cn(
          "relative flex min-h-0 max-md:-mx-6",
          roomy ? "flex-1" : "max-h-[46dvh] shrink",
          large && "max-md:-mx-3",
          alone && "pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] max-md:mx-0",
        )}
        style={roomy ? undefined : { aspectRatio: String(ratio) }}
      >
        <PinchFrame
          onPress={roomy ? undefined : () => onLarge(true)}
          className={cn("w-full", !alone && "border border-border bg-muted max-md:border-x-0 md:rounded-lg", !roomy && "cursor-zoom-in")}
        >
          <div className={cn("absolute inset-0 transition-opacity duration-200", pace === "paused" && "opacity-40")}>{children}</div>
        </PinchFrame>
        {/* Outside the frame, so that it is never enlarged with the picture. */}
        {(!here || pace === "paused") && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center p-3">
            {pace === "paused" ? (
              <div className="pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-x-3 gap-y-2 rounded-lg border border-border bg-card px-3 py-2 text-foreground shadow-[var(--shadow-l)]">
                <p role="status" className="min-w-0 text-center text-sm">{tr("Picture paused to keep the voices clear")}</p>
                <Button variant="outline" size="sm" onClick={onAnyway} icon={null}>{tr("Show Anyway")}</Button>
              </div>
            ) : (
              <p role="status" className="rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground">{tr("The picture is on its way…")}</p>
            )}
          </div>
        )}
      </div>
    </figure>
  );
}
