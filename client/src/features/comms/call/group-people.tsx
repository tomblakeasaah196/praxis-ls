/**
 * Who is on a group call, in the design the company chose, with what the host
 * can do about each of them (guide §3.12).
 *
 *   route     the people are the stops of one road, one under the other: solid
 *             between those who can talk, dotted to somebody who is being called
 *             or has lost the line. It is the line between two people, longer.
 *   portrait  their photos, two or three in a row.
 *
 * Beside a shared screen both are small faces, four in a row: the picture has the
 * room, and nobody is half behind the keys.
 *
 * Both say the same things: the name, who leads, the microphone, the network in
 * three bars, and a ring around whoever is speaking. Each state is in words as
 * well; the drawings are hidden from a screen reader, which reads one sentence
 * per person instead.
 */
import type * as React from "react";
import { tr, trc, tv } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { DropdownItem, DropdownMenu, DropdownSeparator } from "@/components/ui/dropdown-menu";
import { MicOffIcon, MoreVerticalIcon, PlusIcon } from "@/components/ui/icons";
import type { CallScreen } from "@/lib/smartcomm-api";
import { QualityBars } from "./call-parts";
import { Face } from "./call-stage";
import { qualityWords } from "./call-time";
import type { VoiceStep } from "./call-voice";
import type { GroupFace } from "./group-view";

export type PeopleActions = {
  onMute?: (id: string) => void;
  onRemove?: (id: string) => void;
  onMakeHost?: (id: string) => void;
  onStopRinging?: (id: string) => void;
};

/** What their state is, in the fewest words that are true; none when not known. */
function stateWords(face: GroupFace): string | null {
  switch (face.state) {
    case "ringing": return trc("Ringing", "call");
    case "arriving": return tr("Connecting…");
    case "reconnecting": return trc("Reconnecting", "call");
    case "away": return tr("On another call");
    default: return face.quality === "poor" ? qualityWords("poor") : null;
  }
}

/** One sentence per person, for whoever hears the screen instead of seeing it. */
function spoken(face: GroupFace): string {
  return [
    face.host ? trc("Host", "call") : null,
    face.state === "here" ? (face.muted ? tr("Microphone muted") : tr("Microphone on")) : null,
    face.state === "here" ? (face.quality ? qualityWords(face.quality) : null) : stateWords(face),
  ].filter(Boolean).join(", ");
}

const hasMenu = (f: GroupFace) => f.may.mute || f.may.remove || f.may.lead || f.may.stopRinging;

/**
 * The host's menu on one person; and Stop Ringing, for whoever called them. The
 * place to press is 40 pixels or more and never reaches into a neighbour's.
 * `over`: laid over a photo of this height, which opens it as the dots do.
 */
function PersonMenu({ face, actions, over }: { face: GroupFace; actions: PeopleActions; over?: { height: string; dots: string } }) {
  if (!hasMenu(face)) return null;
  const { may, id } = face;
  return (
    <DropdownMenu
      // Over the call, which floats above every window.
      className="z-[80]"
      trigger={
        <button
          type="button"
          aria-label={tv("Options for {{name}}", { name: face.name })}
          className={cn(
            "group text-muted-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            over ? cn("absolute inset-x-0 top-0 rounded-lg", over.height) : "-mr-2 grid h-10 w-10 flex-none place-items-center rounded-full",
          )}
        >
          <span
            aria-hidden
            className={cn(
              "grid h-7 w-7 place-items-center rounded-full transition-colors group-hover:bg-accent group-hover:text-foreground",
              over && cn("absolute top-0", over.dots),
            )}
          >
            <MoreVerticalIcon width={16} height={16} />
          </span>
        </button>
      }
    >
      {may.stopRinging && <DropdownItem onSelect={() => actions.onStopRinging?.(id)}>{tr("Stop Ringing")}</DropdownItem>}
      {may.mute && <DropdownItem onSelect={() => actions.onMute?.(id)}>{trc("Mute", "person")}</DropdownItem>}
      {may.lead && <DropdownItem onSelect={() => actions.onMakeHost?.(id)}>{tr("Make Host")}</DropdownItem>}
      {may.remove && (
        <>
          <DropdownSeparator />
          <DropdownItem destructive onSelect={() => actions.onRemove?.(id)}>{tr("Remove from Call")}</DropdownItem>
        </>
      )}
    </DropdownMenu>
  );
}

/** The person as the two designs draw them: dimmed while they are not heard. */
function Photo({ face, voice, className }: { face: GroupFace; voice: VoiceStep; className: string }) {
  const heard = face.state === "here";
  return (
    <Face
      person={face.person}
      voice={heard && !face.muted ? voice : 0}
      ringing={face.state === "ringing"}
      className={cn(className, "transition-opacity duration-200", !heard && face.state !== "ringing" && "opacity-55")}
    />
  );
}

function StateLine({ face, className, children, wrap = false }: {
  face: GroupFace; className?: string; children?: React.ReactNode; /** Under a photo the words take a second line; French needs it. */ wrap?: boolean;
}) {
  const words = stateWords(face);
  const bad = face.state === "reconnecting" || (face.state === "here" && !!words);
  return (
    <span aria-hidden className={cn("flex min-w-0 items-center gap-1.5 text-label text-muted-foreground", className)}>
      {face.host && <span className="flex-none">{trc("Host", "call")}</span>}
      {face.host && words && !wrap && <span className="flex-none">·</span>}
      {words && <span className={cn("min-w-0", wrap ? "break-words" : "truncate", bad && "text-warn")}>{words}</span>}
      {children}
    </span>
  );
}

/** What is known of their sound: the microphone when it is off, and the bars. */
function SoundMarks({ face, className }: { face: GroupFace; className?: string }) {
  if (face.state !== "here") return null;
  return (
    <span aria-hidden className={cn("flex flex-none items-center gap-2 text-muted-foreground", className)}>
      {face.muted && <MicOffIcon width={14} height={14} />}
      {face.quality && <QualityBars state={face.quality} />}
    </span>
  );
}

/** With room to spare the people are larger: five of them fit a phone this way. */
const ROOMY_STOPS = 5;
const ROOMY_FACES = 4;

/** They can talk to the others: the road is solid from them. */
const joined = (f: GroupFace) => f.state === "here" || f.state === "away";

function Stop({ face, next, voice, actions, roomy }: {
  face: GroupFace; next: GroupFace | undefined; voice: VoiceStep; actions: PeopleActions; roomy: boolean;
}) {
  return (
    <li className={cn("relative flex items-center gap-3", roomy ? "min-h-[64px]" : "min-h-[52px]")} data-call-person={face.state}>
      {next && (
        // From this photo to the next one, with the ring of whoever speaks left free.
        <span
          aria-hidden
          className={cn(
            "absolute w-[3px] rounded-full",
            roomy ? "left-[21px] top-[calc(50%+27px)] h-2.5" : "left-[17px] top-[calc(50%+22px)] h-2",
            joined(face) && joined(next) ? "bg-ok" : "bg-border",
          )}
        />
      )}
      <Photo face={face} voice={voice} className={roomy ? "h-11 w-11 text-sm" : "h-9 w-9 text-label"} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold">{face.name}</span>
        <StateLine face={face} />
        <span className="sr-only">{spoken(face)}</span>
      </span>
      <SoundMarks face={face} />
      <PersonMenu face={face} actions={actions} />
    </li>
  );
}

const SMALL_FACE = "h-14 w-14 text-base";
const LARGE_FACE = "h-[92px] w-[92px] text-h2 md:h-[76px] md:w-[76px]";
/** The dots stand just outside the photo, inside this person's own column. */
const OVER_SMALL = { height: "h-14", dots: "left-[calc(50%+22px)]" };
const OVER_LARGE = { height: "h-[92px] md:h-[76px]", dots: "left-[calc(50%+42px)] md:left-[calc(50%+34px)]" };

function Portrait({ face, voice, actions, small }: {
  face: GroupFace; voice: VoiceStep; actions: PeopleActions; small: boolean;
}) {
  return (
    <li
      className={cn("relative flex flex-col items-center text-center", small ? "w-[calc((100%-1rem)/3)]" : "w-[calc((100%-0.5rem)/2)]")}
      data-call-person={face.state}
    >
      <span className="relative">
        <Photo face={face} voice={voice} className={small ? SMALL_FACE : LARGE_FACE} />
        {face.state === "here" && face.muted && (
          <span aria-hidden className="absolute -bottom-0.5 -right-0.5 grid h-[22px] w-[22px] place-items-center rounded-full border border-border bg-card text-foreground">
            <MicOffIcon width={12} height={12} />
          </span>
        )}
      </span>
      <PersonMenu face={face} actions={actions} over={small ? OVER_SMALL : OVER_LARGE} />
      <span className="mt-2 line-clamp-2 w-full break-words text-sm font-semibold leading-tight">{face.name}</span>
      <StateLine face={face} wrap className="mt-0.5 min-h-4 max-w-full flex-wrap justify-center gap-y-0">
        {/* Under a photo there is room for the words or for the bars. */}
        {face.state === "here" && face.quality && !stateWords(face) && <QualityBars state={face.quality} className="flex-none" />}
      </StateLine>
      <span className="sr-only">{spoken(face)}</span>
    </li>
  );
}

const TINY = "w-[calc((100%-1.5rem)/4)]";
/** The whole of the person is the place to press: the photo alone is too small. */
const OVER_TINY = { height: "h-full", dots: "left-[calc(50%+10px)]" };
const ON_TINY = "absolute -bottom-1 grid h-[18px] w-[18px] place-items-center rounded-full border border-border bg-card text-foreground";

/** In this size a weak line is its bars, and who leads is only spoken. */
function Tiny({ face, next, voice, actions }: {
  face: GroupFace; /** Whom the road goes on to, in this row. */ next: GroupFace | undefined; voice: VoiceStep; actions: PeopleActions;
}) {
  const words = face.state === "here" ? null : stateWords(face);
  return (
    <li className={cn("relative flex flex-col items-center text-center", TINY)} data-call-person={face.state}>
      {next && (
        <span aria-hidden className={cn("absolute left-[calc(50%+23px)] top-[17px] h-[3px] w-[calc(100%-38px)] rounded-full", joined(face) && joined(next) ? "bg-ok" : "bg-border")} />
      )}
      <span className="relative">
        <Photo face={face} voice={voice} className="h-9 w-9 text-label" />
        {face.state === "here" && face.muted && (
          <span aria-hidden className={cn(ON_TINY, "-right-1")}><MicOffIcon width={10} height={10} /></span>
        )}
        {face.state === "here" && face.quality === "poor" && (
          <span aria-hidden className={cn(ON_TINY, "-left-1")}><QualityBars state="poor" className="scale-75" /></span>
        )}
      </span>
      <PersonMenu face={face} actions={actions} over={OVER_TINY} />
      <span className={cn("mt-1 w-full break-words font-medium leading-tight", words ? "line-clamp-1" : "line-clamp-2")}>{face.name}</span>
      {words && <span aria-hidden className={cn("-mx-1 self-stretch leading-tight", face.state === "reconnecting" ? "text-warn" : "text-muted-foreground")}>{words}</span>}
      <span className="sr-only">{spoken(face)}</span>
    </li>
  );
}

/** One more place, where the next person will be. */
function AddKey({ design, small, tiny = false, onAdd }: {
  design: CallScreen; /** Many people: smaller. */ small: boolean; /** Beside a shared screen. */ tiny?: boolean; onAdd: () => void;
}) {
  const ring = "grid flex-none place-items-center rounded-full border border-dashed border-muted-foreground text-muted-foreground transition-colors group-hover:border-foreground group-hover:text-foreground";
  const button = "group rounded-lg text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
  if (tiny) {
    return (
      <li className={TINY}>
        <button type="button" onClick={onAdd} className={cn(button, "flex w-full flex-col items-center text-center")} data-call-add="">
          <span aria-hidden className={cn(ring, "h-9 w-9")}><PlusIcon width={16} height={16} /></span>
          <span className="mt-1 text-label leading-tight">{trc("Add Someone", "call")}</span>
        </button>
      </li>
    );
  }
  if (design === "route") {
    return (
      <li>
        <button type="button" onClick={onAdd} className={cn(button, "flex w-full items-center gap-3 text-left", small ? "min-h-[52px]" : "min-h-[64px]")} data-call-add="">
          <span aria-hidden className={cn(ring, small ? "h-9 w-9" : "h-11 w-11")}><PlusIcon width={16} height={16} /></span>
          {trc("Add Someone", "call")}
        </button>
      </li>
    );
  }
  return (
    <li className={small ? "w-[calc((100%-1rem)/3)]" : "w-[calc((100%-0.5rem)/2)]"}>
      <button type="button" onClick={onAdd} className={cn(button, "flex w-full flex-col items-center text-center")} data-call-add="">
        <span aria-hidden className={cn(ring, small ? SMALL_FACE : LARGE_FACE)}><PlusIcon width={20} height={20} /></span>
        <span className="mt-2">{trc("Add Someone", "call")}</span>
      </button>
    </li>
  );
}

export function GroupPeople({ design, tiny = false, faces, voices, onAdd, actions = {}, className }: {
  design: CallScreen;
  /** Beside a shared screen. */
  tiny?: boolean;
  faces: GroupFace[];
  /** How loud each of them is, by id. */
  voices: Record<string, VoiceStep | undefined>;
  /** Left out when the call is full, or adding is not offered. */
  onAdd?: () => void;
  actions?: PeopleActions;
  className?: string;
}) {
  const label = tr("People on the Call");
  if (tiny) {
    const road = design === "route";
    return (
      <ul aria-label={label} className={cn("flex flex-wrap gap-2 px-1 pt-1.5 text-label", !road && "my-auto justify-center")} data-call-people="tiny">
        {faces.map((f, i) => (
          <Tiny key={f.id} face={f} next={road && i % 4 < 3 ? faces[i + 1] : undefined} voice={voices[f.id] ?? 0} actions={actions} />
        ))}
        {onAdd && <AddKey design={design} small tiny onAdd={onAdd} />}
      </ul>
    );
  }
  if (design === "portrait") {
    const small = faces.length + (onAdd ? 1 : 0) > ROOMY_FACES;
    return (
      <ul aria-label={label} className={cn("flex flex-wrap justify-center gap-x-2 gap-y-4 px-1 pt-2", className)}>
        {faces.map((f) => <Portrait key={f.id} face={f} voice={voices[f.id] ?? 0} actions={actions} small={small} />)}
        {onAdd && <AddKey design={design} small={small} onAdd={onAdd} />}
      </ul>
    );
  }
  const roomy = faces.length + (onAdd ? 1 : 0) <= ROOMY_STOPS;
  return (
    <ul aria-label={label} className={cn("flex flex-col px-1", className)}>
      {faces.map((f, i) => <Stop key={f.id} face={f} next={faces[i + 1]} voice={voices[f.id] ?? 0} actions={actions} roomy={roomy} />)}
      {onAdd && <AddKey design={design} small={!roomy} onAdd={onAdd} />}
    </ul>
  );
}
