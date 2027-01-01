/**
 * The road at the top of a question (owner, 01/01/2027: "the route").
 *
 * Every "are you sure" is a short trip: the truck stands where the work is now,
 * and the end of the road is what the answer leads to. Pointing at a button
 * plays that answer (`lean`): the truck goes back, drives on, or loses its
 * container. Two roads are drawn here: `OutcomeRoad` for a question, `EnvRoad`
 * for LIVE and TEST.
 *
 * It is a picture of what the title and the buttons already say, so it is hidden
 * from a screen reader, and nothing waits for it: the buttons answer at once.
 *
 * COLOUR. Tokens only: the container is the tenant's accent, the green and the
 * red are the status pair. The words sit on a tint no stronger than a status
 * pill's, stripes included, which is what keeps them readable.
 *
 * MOTION. The classes are in index.css (`.road-*`), past the 250ms budget by an
 * exemption of their own in check-motion.mjs. Reduced motion shows each pose
 * with no travel between them.
 */
import * as React from "react";
import { ENV_LABEL } from "@/app/layout/env";
import { cn } from "@/lib/cn";
import { tr, trc } from "@/lib/i18n";
import type { RoadOutcome } from "@/components/ui/road-outcome";

/** The answer being pointed at. */
export type RoadLean = "rest" | "stay" | "go";

/** The height of the road in the drawing, which is 460 by 156. */
const ROAD = 126;
/** Zones run past the drawing, for a window wider than it. */
const FAR = 1200;

const OK = "rgb(var(--ok-fill))";
const BAD = "rgb(var(--bad-fill))";
const ACCENT = "var(--primary)";

/** Where the truck and the gate are for each answer, as CSS variables the poses read. */
type Poses = { stay: number; go: number };
const poses = ({ stay, go }: Poses) => ({ "--road-stay": `${stay}px`, "--road-go": `${go}px` }) as React.CSSProperties;

function Scene({
  lean,
  left,
  right,
  className,
  children,
}: {
  lean: RoadLean;
  left: React.ReactNode;
  right: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div aria-hidden data-road data-lean={lean} className={cn(
        // A phone on its side has room for the question or for its picture.
        "relative shrink-0 select-none overflow-clip bg-accent [@media(max-height:28rem)]:hidden",
        className,
      )}
    >
      <svg viewBox="0 0 460 156" fill="none" className="mx-auto block h-auto w-full max-w-lg overflow-visible">
        {children}
      </svg>
      {/* Lined up with the title below, however wide the window is. */}
      <div className="absolute inset-x-5 top-3 flex items-start justify-between gap-6 sm:inset-x-6 sm:top-4">
        <div className="min-w-0">{left}</div>
        <div className="shrink-0 text-right">{right}</div>
      </div>
    </div>
  );
}

const Word = ({ children, className }: { children: React.ReactNode; className?: string }) => (
  <div className={cn("truncate text-base font-semibold sm:text-lg leading-tight tracking-tight", className)}>{children}</div>
);

function Zone({ x, tone }: { x: number; tone: "ok" | "bad" }) {
  const stripes = React.useId();
  return (
    <>
      <rect x={x} y={-FAR} width={FAR} height={2 * FAR} fill={tone === "ok" ? OK : BAD} fillOpacity={tone === "ok" ? 0.12 : 0.09} />
      {tone === "bad" && (
        <>
          <pattern id={stripes} width="14" height="14" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="7" height="14" fill={BAD} fillOpacity="0.055" />
          </pattern>
          <rect x={x} y={-FAR} width={FAR} height={2 * FAR} fill={`url(#${stripes})`} />
        </>
      )}
    </>
  );
}

const Lane = ({ from, to, colour, drawn }: { from: number; to: number; colour: string; drawn?: boolean }) => (
  <path d={`M${from} ${ROAD}H${to}`} stroke={colour} strokeWidth="5" strokeLinecap="round" className={drawn ? "road-lay" : undefined} />
);
const Point = ({ x, colour }: { x: number; colour: string }) => (
  <circle cx={x} cy={ROAD} r="7" fill="var(--card)" stroke={colour} strokeWidth="3.5" />
);

function Wheel({ x }: { x: number }) {
  return (
    <g transform={`translate(${x} -6)`}>
      <g className="road-wheel">
        <circle r="6.5" fill="var(--road-ink)" />
        <circle r="2.6" fill="var(--card)" />
        <path d="M0 -5.2V-3.4M0 5.2V3.4" stroke="var(--card)" strokeWidth="1.3" />
      </g>
    </g>
  );
}

/** `x` is the back of the truck at rest, or its front when it faces LIVE. `loses` is how the container goes. */
function Truck({ x, facing = "right", loses, still }: { x: number; facing?: "left" | "right"; loses?: "falls" | "fades"; still?: boolean }) {
  return (
    <g className="road-truck">
      <g className={still ? undefined : facing === "right" ? "road-in-right" : "road-in-left"}>
        <g transform={`translate(${x} ${ROAD - 2})${facing === "left" ? " scale(-1 1)" : ""}`}>
          <rect x="1" y="-14" width="80" height="4.5" rx="1.5" fill="var(--road-ink)" />
          <g className={cn("road-cargo", loses === "falls" && "road-cargo-falls", loses === "fades" && "road-cargo-fades")}>
            <rect x="1" y="-46" width="58" height="31.5" rx="2.5" fill={ACCENT} />
            {[9, 17, 25, 33, 41, 49].map((rib) => (
              <path key={rib} d={`M${rib + 1} -41V-19`} stroke="var(--road-ink)" strokeOpacity="0.28" strokeWidth="1.6" strokeLinecap="round" />
            ))}
          </g>
          <path d="M62 -10V-36a3 3 0 0 1 3-3h8.5a4 4 0 0 1 3.5 2.1L83 -26v13a3 3 0 0 1-3 3Z" fill="var(--road-ink)" />
          <path d="M67 -34.5h6.2a1.5 1.5 0 0 1 1.3 .8L78.6 -25H67Z" fill="var(--accent)" />
          <Wheel x={14} />
          <Wheel x={28} />
          <Wheel x={70} />
        </g>
      </g>
    </g>
  );
}

function Sign({ x, kind }: { x: number; kind: "stop" | "warning" | "tick" }) {
  const stroke = { stroke: "var(--card)", strokeWidth: 3, strokeLinecap: "round", strokeLinejoin: "round" } as const;
  return (
    <>
      <rect x={x - 2} y="92" width="4" height={ROAD - 92} fill="var(--road-ink)" />
      <g transform={`translate(${x} 82)`}>
        <g className="road-sign">
          {kind === "tick" ? (
            <>
              <circle r="16" fill={OK} />
              <path d="M-7 .5l4.6 4.8L7 -5" {...stroke} />
            </>
          ) : kind === "stop" ? (
            <>
              <path d="M-6.6 -16h13.2L16 -6.6v13.2L6.6 16h-13.2L-16 6.6v-13.2Z" fill={BAD} />
              <path d="M-5 -5L5 5M5 -5L-5 5" {...stroke} />
            </>
          ) : (
            <>
              <path d="M0 -15L16 13H-16Z" fill={BAD} stroke={BAD} strokeWidth="3" strokeLinejoin="round" />
              <path d="M0 -5V3M0 8.5V8.6" {...stroke} />
            </>
          )}
        </g>
      </g>
    </>
  );
}

/** The road of a question. `from` names what is open, for work that is not saved yet. */
export function OutcomeRoad({ outcome, from, lean }: { outcome: RoadOutcome; from?: string; lean: RoadLean }) {
  const { end, word } = outcome;
  if (end === "unsaved") {
    return (
      <Scene lean={lean} left={<Word>{from ?? tr("Your Changes")}</Word>} right={<Word className="text-muted-foreground">{word}</Word>}>
        <g stroke="var(--muted-foreground)" strokeWidth="2" strokeDasharray="4 4" strokeLinejoin="round">
          <path d="M368 120V88l27-15 27 15v32" />
          <path d="M384 120v-19h22v19" />
        </g>
        <path d={`M246 ${ROAD}H424`} stroke="var(--muted-foreground)" strokeWidth="4" strokeLinecap="round" strokeDasharray="1 9" />
        <Lane from={30} to={238} colour={ACCENT} drawn />
        <Point x={30} colour={ACCENT} />
        <g style={poses({ stay: 46, go: 0 })}>
          <Truck x={150} loses="falls" />
          <g className="road-truck">
            <foreignObject x="100" y="46" width="160" height="28" className="overflow-visible">
              <div className="road-sign flex justify-center">
                <span className="whitespace-nowrap rounded-full border border-primary bg-card px-2.5 py-0.5 text-label font-semibold text-primary-ink">
                  {tr("Not Saved")}
                </span>
              </div>
            </foreignObject>
          </g>
        </g>
      </Scene>
    );
  }
  const red = end === "lost" || end === "careful";
  return (
    <Scene
      lean={lean}
      left={<Word>{trc("Now", "road")}</Word>}
      right={word && <Word className={red ? "text-bad" : end === "done" ? "text-ok" : undefined}>{word}</Word>}
    >
      {end !== "plain" && <Zone x={322} tone={red ? "bad" : "ok"} />}
      <Lane from={30} to={end === "plain" ? 430 : 320} colour={ACCENT} drawn />
      {end === "lost" && <path d={`M334 ${ROAD}h16M364 ${ROAD}h9M388 ${ROAD}h4`} stroke={BAD} strokeOpacity="0.55" strokeWidth="5" strokeLinecap="round" />}
      {(end === "careful" || end === "done") && <Lane from={322} to={430} colour={red ? BAD : OK} />}
      <Point x={30} colour={ACCENT} />
      {end !== "lost" && <Point x={430} colour={end === "plain" ? ACCENT : red ? BAD : OK} />}
      {end !== "plain" && <Sign x={322} kind={end === "lost" ? "stop" : end === "careful" ? "warning" : "tick"} />}
      <g style={poses({ stay: -140, go: end === "lost" ? 14 : 150 })}>
        <Truck x={196} loses={end === "lost" ? "fades" : undefined} />
      </g>
    </Scene>
  );
}

/**
 * LIVE and TEST: two places, and a gate between them. LIVE is on the left both
 * ways, as it is in the title bar. Into TEST the gate is down, so the truck stops
 * and the sentence is read; back to LIVE it is open.
 *
 * `still` leaves the arrival out, for the screen shown while the page reloads.
 */
export function EnvRoad({ toTest, lean, still }: { toTest: boolean; lean: RoadLean; still?: boolean }) {
  return (
    <Scene
      lean={lean}
      className="bg-card"
      left={
        <div className="text-ok">
          <div className="text-h2 font-bold leading-tight tracking-tight">{ENV_LABEL.live}</div>
          <div className="text-label font-medium">{tr("Real Work")}</div>
        </div>
      }
      right={
        <div className="text-bad">
          <div className="text-h2 font-bold leading-tight tracking-tight">{ENV_LABEL.sandbox}</div>
          <div className="text-label font-medium">{tr("Practice Only")}</div>
        </div>
      }
    >
      <g transform="translate(460 0) scale(-1 1)">
        <Zone x={230} tone="ok" />
      </g>
      <Zone x={230} tone="bad" />
      <Lane from={30} to={230} colour={OK} />
      <Lane from={232} to={430} colour={BAD} />
      <Point x={30} colour={OK} />
      <Point x={430} colour={BAD} />
      <rect x="232" y="84" width="8" height={ROAD - 84} rx="2" fill="var(--road-ink)" />
      <g style={poses(toTest ? { stay: -54, go: 244 } : { stay: 62, go: -236 })}>
        <Truck x={toTest ? 84 : 366} facing={toTest ? "right" : "left"} still={still} />
      </g>
      <g className={cn("road-gate", !toTest && "road-gate-open")}>
        <rect x="172" y="89" width="66" height="6" rx="3" fill={BAD} />
        {[182, 193, 204, 215].map((x) => (
          <path key={x} d={`M${x} 89h5l-4 6h-5z`} fill="var(--card)" />
        ))}
      </g>
      <circle cx="236" cy="80" r="5" fill={toTest ? BAD : OK} />
    </Scene>
  );
}
