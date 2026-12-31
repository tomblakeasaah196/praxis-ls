/**
 * The call screen's picture: who is on the call, and what the call is doing.
 *
 * Two designs, one of them chosen for the whole company in Settings → Calls
 * (owner, 26/12/2026). They hold the same facts in the same order, so nothing
 * is known on one that is not on the other.
 *
 *   route     both people with a line between them, on a dark ground. While it
 *             rings a dot travels from whoever is calling to whoever is called;
 *             once answered the line is solid.
 *   portrait  the other person, large, on the ordinary card. While it rings,
 *             rings spread from their photo.
 *
 * MOVEMENT IS THE STATE, never decoration: it says "ringing", and once the call
 * is up, "this person is speaking". Both stop when that stops being true. With
 * reduced motion the same pictures stand still (index.css, `.call-ring-*`).
 * Everything here is said in words too, so the pictures are hidden from a
 * screen reader.
 */
import type * as React from "react";
import { tr } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { usePrefersReducedMotion } from "@/lib/use-reduced-motion";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import type { CallScreen } from "@/lib/smartcomm-api";
import { SILENT, type VoiceStep, type Voices } from "./call-voice";

/** `ringing` until it is answered, `live` while both can talk, `broken` while
 *  the line has dropped and is being picked up again. */
export type StageState = "ringing" | "live" | "broken";
export type Person = { name: string; photo?: string | null };

const VOICE_RING: Record<VoiceStep, string> = {
  0: "scale-100 opacity-0",
  1: "scale-[1.07] opacity-60",
  2: "scale-[1.12] opacity-80",
  3: "scale-[1.18] opacity-100",
};

/** One person's photo, with the ring around it that says they are speaking. */
export function Face({ person, voice = 0, ringing = false, className, children }: {
  person: Person; voice?: VoiceStep; ringing?: boolean; className?: string;
  /** Something small on the edge of it. */
  children?: React.ReactNode;
}) {
  const still = usePrefersReducedMotion();
  // Without motion the ring is simply there while they speak: one size.
  const step: VoiceStep = still && voice > 0 ? 1 : voice;
  return (
    <span aria-hidden className={cn("relative inline-block flex-none", className)} data-voice={voice}>
      {ringing && (
        <>
          <span className="call-ring-wave" />
          <span className="call-ring-wave call-ring-wave-late" />
        </>
      )}
      <span
        className={cn(
          "absolute inset-0 rounded-full border-2 border-ok transition-[transform,opacity] duration-200 ease-out",
          VOICE_RING[step],
        )}
      />
      <Avatar name={person.name} src={person.photo} className="relative h-full w-full bg-accent text-foreground text-[length:inherit]" />
      {children}
    </span>
  );
}

/** The line between the two people. */
function Line({ state, incoming }: { state: StageState; incoming: boolean }) {
  if (state === "live") return <span aria-hidden className="mx-3 h-[3px] flex-1 rounded-full bg-ok" />;
  return (
    // The dot goes from the caller to the called: right to left when it is me.
    <span aria-hidden className={cn("call-ring-line mx-2 flex-1", incoming && "-scale-x-100")}>
      <span className="call-ring-dash" />
      {state === "ringing" && (
        <span className="call-ring-dot">
          <span />
        </span>
      )}
    </span>
  );
}

/** The other person; or the conversation, with whoever is calling from it. */
function OtherFace({ peer, chat, className, ...rest }: { peer: Person; chat?: string | null; voice?: VoiceStep; ringing?: boolean; className?: string }) {
  if (!chat) return <Face person={peer} className={className} {...rest} />;
  return (
    <Face person={{ name: chat }} className={className} {...rest}>
      <Avatar name={peer.name} src={peer.photo} className="absolute -bottom-1 -right-1 h-[42%] w-[42%] border-2 border-card bg-muted text-[0.46em] text-foreground" />
    </Face>
  );
}

export function CallStage({ design, small = false, me, peer, chat, state, incoming = false, voices = SILENT, titleId, children }: {
  design: CallScreen;
  /** A shared screen has the room: the other person is a line above it. */
  small?: boolean;
  me: Person;
  peer: Person;
  /** A group calls: its conversation is the large face and the name, and
   *  whoever is calling is the small face on it. */
  chat?: string | null;
  state: StageState;
  incoming?: boolean;
  voices?: Voices;
  titleId?: string;
  /** What the call is doing, in words: the status or the clock, then a line under it. */
  children: React.ReactNode;
}) {
  if (small) {
    return (
      <div className="mt-2 flex items-center gap-3" data-call-design={design} data-call-small="">
        <OtherFace peer={peer} chat={chat} voice={voices.peer} className="h-10 w-10 text-sm" />
        <h2 id={titleId} className="min-w-0 flex-1 break-words text-base font-semibold">{chat || peer.name}</h2>
        <div className="max-w-[60%] flex-none text-right">{children}</div>
      </div>
    );
  }
  if (design === "portrait") {
    return (
      <div className="flex flex-col items-center text-center" data-call-design="portrait">
        <OtherFace peer={peer} chat={chat} voice={voices.peer} ringing={state === "ringing"} className="mb-7 mt-8 h-[92px] w-[92px] text-h1" />
        <h2 id={titleId} className="max-w-full break-words text-title font-semibold">{chat || peer.name}</h2>
        <div className="mt-1 max-w-full">{children}</div>
      </div>
    );
  }
  return (
    <div data-call-design="route">
      <div className="mt-6 flex items-center px-1">
        <Face person={me} voice={voices.me} className="h-16 w-16 text-lg" />
        <Line state={state} incoming={incoming} />
        <OtherFace peer={peer} chat={chat} voice={voices.peer} className="h-16 w-16 text-lg" />
      </div>
      <div className="mt-3 flex items-baseline justify-between gap-6">
        <span className="flex-none text-sm text-muted-foreground">{tr("You")}</span>
        <h2 id={titleId} className="min-w-0 break-words text-right text-lg font-semibold">{chat || peer.name}</h2>
      </div>
      <div className="mt-5 text-center">{children}</div>
    </div>
  );
}

/**
 * One of the call's buttons. Its name is always in view, under the picture or
 * beside it: a filter, a speaker and a microphone are not told apart by a
 * drawing alone, and a phone has no hover to ask.
 */
export function CallKey({ design, tone = "plain", icon, label, wide = false, pressed, className, ...rest }: {
  design: CallScreen;
  tone?: "plain" | "end" | "answer";
  icon: React.ReactNode;
  label: string;
  /** Route: the name beside the icon, for a row of one or two. */
  wide?: boolean;
  /** An on/off button's state; leave out for one that is not. */
  pressed?: boolean;
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "children">) {
  const look = cn(
    tone === "plain" && (pressed ? "bg-foreground text-background hover:bg-foreground hover:text-background" : "bg-accent text-foreground"),
    tone === "answer" && "call-answer",
  );
  const variant = tone === "end" ? "destructive" : tone === "answer" ? "confirm" : "ghost";
  if (design === "portrait") {
    return (
      <span className={cn("flex w-[72px] flex-col items-center gap-1.5", className)}>
        <Button
          variant={variant}
          size="icon"
          icon={null}
          aria-label={label}
          aria-pressed={pressed}
          className={cn("h-[52px] w-[52px] rounded-full", look)}
          {...rest}
        >
          {icon}
        </Button>
        <span aria-hidden className="text-center text-label font-medium text-muted-foreground">{label}</span>
      </span>
    );
  }
  return (
    <Button
      variant={variant}
      icon={null}
      aria-pressed={pressed}
      className={cn(
        "min-w-0 flex-1 px-1.5",
        wide ? "h-11" : "h-[54px] flex-col gap-1",
        look,
        className,
      )}
      {...rest}
    >
      {icon}
      {/* The size sits on its own element: beside a colour on the button,
          tailwind-merge takes `text-label` for one and drops one of the two. */}
      {wide ? label : <span className="whitespace-nowrap text-label font-medium">{label}</span>}
    </Button>
  );
}
