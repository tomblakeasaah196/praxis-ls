/**
 * The LIVE/TEST controls, the confirmation every change of environment goes
 * through, and the interstitial shown while Praxis reloads into the other one.
 *
 * ── ONE FLOW, EVERY WIDTH ──────────────────────────────────────────────────
 *
 * There used to be two behaviours. The phone's chip asked before switching;
 * the desktop's segmented control switched on a single unconfirmed click, and
 * the asymmetry was argued from pointer precision. That argument missed what
 * the switch actually costs: not the click, but everything in flight when it
 * lands — a half-written task, a filter someone spent a minute building, a
 * draft reply. A switch now RELOADS the page (see `switchEnv` in
 * app-shell.tsx for why), which makes that cost total and makes "are you
 * sure" the wrong question. The right one is "have you saved?", asked the
 * same way on a thumb and under a pointer:
 *
 *   control (chip / segment / banner link)
 *     → `EnvSwitchDialog`   current → destination, the unsaved-work warning,
 *                           "Stay in LIVE" / "Switch to TEST"
 *     → `onSwitch(to)`      called exactly once, after the confirmation
 *     → `EnvSwitchOverlay`  full-screen while the reload is in progress
 *
 * `onSwitch` is `switchEnv` handed in from the shell. Nothing in this file
 * decides what a switch DOES; it decides who may ask for one and what they are
 * told first.
 *
 * ── WHY THE PHONE LOST ITS SHEET ───────────────────────────────────────────
 *
 * The chip used to open a two-row sheet ("Live" / "Test") and THEN a confirm.
 * With exactly two environments the sheet only ever offered the one you are
 * not in, so it was a tap that carried no decision. The dialog shows both
 * environments side by side — which one you are in, which one you are going
 * to — so the information the sheet carried is still on screen, one tap
 * earlier, and identical to what the desktop control shows.
 *
 * ── COLOUR ────────────────────────────────────────────────────────────────
 *
 * GREEN IS LIVE AND RED IS TEST (owner, 01/01/2027). TEST was amber, and people
 * entered real work in it, which never reaches LIVE. So everything that says
 * TEST is the danger pair: `--bad` over `--bad-fill`, as `--ok` over `--ok-fill`
 * is for LIVE. The button to TEST is red and the button to LIVE is green, and
 * the notice under the title bar is red for as long as somebody is in TEST.
 * Raw `emerald-*` / `red-*` would look close in light mode and wrong in dark,
 * where both tokens are redefined.
 *
 * ── MOTION ────────────────────────────────────────────────────────────────
 *
 * The road is `EnvRoad` (components/ui/road-scene.tsx), and its motion is said
 * there. The same road stays on the screen shown while Praxis reloads, where the
 * truck drives through the gate: on a phone, which has nothing to point with, it
 * is the only place that shows it. The one loop is the framework spinner.
 */
import * as React from "react";
import { useTranslation } from "react-i18next";
import { tr, tv } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { QuestionDialog } from "@/components/ui/dialog";
import { EnvRoad, type RoadLean } from "@/components/ui/road-scene";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { onCallHere } from "@/lib/live-call";
// `Env`, `asEnv`, `otherEnv` and `ENV_LABEL` live in ./env.ts — see the note
// there. Only components (and one primitive constant) are exported from here,
// which is what keeps Fast Refresh working on this file.
import { ENV_LABEL, asEnv, otherEnv } from "@/app/layout/env";
import type { Env } from "@/app/layout/env";

/**
 * The two tints, and the ONLY place this module names a colour (see header).
 * `badge` is the solid chip, `ring` and `dot` the spinner and the bar of the reload.
 */
const TINT: Record<
  Env,
  { badge: string; ring: string; dot: string }
> = {
  live: {
    badge: "bg-[rgb(var(--ok-fill)_/_0.14)] text-[rgb(var(--ok))]",
    ring: "border-t-[rgb(var(--ok))]",
    dot: "bg-[rgb(var(--ok))]",
  },
  sandbox: {
    badge: "bg-[rgb(var(--bad-fill)_/_0.13)] text-[rgb(var(--bad))]",
    ring: "border-t-[rgb(var(--bad))]",
    dot: "bg-[rgb(var(--bad))]",
  },
};

/**
 * The confirmation, in either direction: the road between the two, one sentence
 * and two buttons.
 *
 * It used to carry two environment cards, a warning box and a checklist: a
 * paragraph to read on every switch, which the first tenant named as exactly
 * the kind of friction that makes the product slow to use (28 Sep 2026). One
 * sentence came back on 01/01/2027, because of what it cost not to read it: real
 * work entered in TEST. Unsaved form work is not lost on the reload:
 * `useFormDraft` keeps it and offers it back.
 */
export function EnvSwitchDialog({
  from,
  to,
  onCancel,
  onConfirm,
}: {
  from: Env;
  to: Env | null;
  onCancel: () => void;
  onConfirm: (to: Env) => void;
}) {
  const { t } = useTranslation();
  const dest = to ?? otherEnv(from);
  const toTest = dest === "sandbox";
  return (
    <QuestionDialog
      open={!!to}
      onClose={onCancel}
      title={t(toTest ? "shell.envSwitchToTestTitle" : "shell.envSwitchToLiveTitle")}
      road={(lean) => <EnvRoad toTest={toTest} lean={lean} />}
      stay={{ label: t("shell.envStayIn", { env: ENV_LABEL[from] }), onPress: onCancel }}
      go={{
        label: t("shell.envSwitchTo", { env: ENV_LABEL[dest] }),
        onPress: () => to && onConfirm(to),
        look: toTest ? "bad" : "ok",
      }}
    >
      <p className="text-pretty text-sm text-muted-foreground">{t(toTest ? "shell.envIntoTest" : "shell.envIntoLive")}</p>
      {!!to && onCallHere() && (
        <Callout tone="info" className="mt-3">
          {tr("You are on a call. It goes on after the switch. If you are sharing your screen, the sharing stops.")}
        </Callout>
      )}
    </QuestionDialog>
  );
}

/**
 * LIVE / TEST, from `sm` up. Two labelled cells; the one you are in is
 * pressed. Pressing the other opens `EnvSwitchDialog` — the same dialog the
 * phone's chip and the banner open — and nothing changes until it is answered.
 */
export function EnvToggle({
  env,
  onSwitch,
}: {
  env: string;
  onSwitch: (next: Env) => void;
}) {
  const current = asEnv(env);
  const [confirming, setConfirming] = React.useState<Env | null>(null);
  const cell = (e: Env) => (
    <button
      key={e}
      type="button"
      onClick={() => e !== current && setConfirming(e)}
      aria-pressed={e === current}
      aria-haspopup={e === current ? undefined : "dialog"}
      className={cn(
        "rounded-sm px-2 py-1 transition-colors",
        e === current
          ? TINT[e].badge
          : "text-muted-foreground hover:text-foreground",
      )}
    >
      {ENV_LABEL[e]}
    </button>
  );
  return (
    <>
      <div
        className="hidden items-center rounded-md border p-0.5 text-[11px] font-semibold sm:inline-flex"
        role="group"
        aria-label={tr("Data environment")}
      >
        {cell("live")}
        {cell("sandbox")}
      </div>
      <EnvSwitchDialog
        from={current}
        to={confirming}
        onCancel={() => setConfirming(null)}
        onConfirm={(to) => {
          setConfirming(null);
          onSwitch(to);
        }}
      />
    </>
  );
}

/**
 * The status chip below `sm`. Two labelled cells cost ~100px of a 360px strip
 * that already carries a hamburger, the app mark, search, a bell and an
 * avatar — so the chip states the environment you are IN and opens the switch
 * dialog for the other one.
 */
export function EnvChip({
  env,
  onSwitch,
}: {
  env: string;
  onSwitch: (next: Env) => void;
}) {
  const current = asEnv(env);
  const [confirming, setConfirming] = React.useState<Env | null>(null);

  return (
    <>
      <button
        type="button"
        onClick={() => setConfirming(otherEnv(current))}
        aria-haspopup="dialog"
        aria-expanded={!!confirming}
        // Not `aria-label="LIVE"`. A lone value on a button says what the
        // button reads, not what pressing it does — so the name carries the
        // current environment AND the affordance.
        aria-label={tv("Data environment: {{current}}. Change environment.", { current: ENV_LABEL[current] })}
        className={cn(
          // `wco-touch` (index.css) is the strip's touch height: 40px, or the
          // strip's own height where that is shorter, so a compact-density bar
          // is not pushed taller by its own controls.
          "wco-touch flex min-w-[56px] items-center justify-center gap-1.5 rounded-md border px-2 text-[11px] font-semibold sm:hidden",
          TINT[current].badge,
        )}
      >
        <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-current" />
        {ENV_LABEL[current]}
      </button>
      <EnvSwitchDialog
        from={current}
        to={confirming}
        onCancel={() => setConfirming(null)}
        onConfirm={(to) => {
          setConfirming(null);
          onSwitch(to);
        }}
      />
    </>
  );
}

/**
 * The sandbox banner's way out. Same dialog, same single call to `onSwitch`,
 * so "changing environment always asks first" is a property of the app, not of
 * one control. Not width-gated, because the banner is not.
 */
export function SwitchToLiveButton({
  onSwitch,
}: {
  onSwitch: (next: Env) => void;
}) {
  const [confirming, setConfirming] = React.useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setConfirming(true)}
        aria-haspopup="dialog"
        className="ml-1 shrink-0 whitespace-nowrap underline underline-offset-2 hover:no-underline"
      >
        {tr("Switch to live")}
      </button>
      <EnvSwitchDialog
        from="sandbox"
        to={confirming ? "live" : null}
        onCancel={() => setConfirming(false)}
        onConfirm={(to) => {
          setConfirming(false);
          onSwitch(to);
        }}
      />
    </>
  );
}

/** How long the overlay waits before it offers to reload by hand (ms). */
export const ENV_RELOAD_STUCK_MS = 5000;

/**
 * Full-screen interstitial while the reload is in progress.
 *
 * Shown from the moment the switch is confirmed until the browser replaces
 * the document. It covers the OLD environment's screen — chrome, banner, data —
 * so nothing from it can be read or clicked as though it belonged to the new
 * one, and it tells the reader what is happening in the terms they chose.
 *
 * `role="status"` + `aria-live="polite"` so screen-reader users hear the
 * change instead of losing focus to a reload with no announcement of why.
 *
 * THE ESCAPE HATCH. A reload can be refused: a screen with unsaved work may
 * hold a `beforeunload` guard and the browser then asks its own question, and
 * "stay" leaves this overlay up over a page that is going nowhere. After
 * `ENV_RELOAD_STUCK_MS` the overlay offers the reload again by hand. That is
 * safe on a slow connection too — a second reload request replaces the first —
 * whereas silently undoing the switch would be wrong: the new environment is
 * already persisted and a document already on its way would boot into it.
 */
export function EnvSwitchOverlay({
  to,
  onReload,
}: {
  to: Env;
  onReload: () => void;
}) {
  const { t } = useTranslation();
  const [stuck, setStuck] = React.useState(false);
  const [lean, setLean] = React.useState<RoadLean>("rest");
  // One frame at the gate first, or there is nothing to drive away from.
  React.useEffect(() => {
    const frame = requestAnimationFrame(() => setLean("go"));
    return () => cancelAnimationFrame(frame);
  }, []);
  React.useEffect(() => {
    const timer = window.setTimeout(() => setStuck(true), ENV_RELOAD_STUCK_MS);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={t("shell.envSwitchRegion")}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-background/80 p-6 backdrop-blur-sm animate-fade-in"
    >
      <div className="w-full max-w-[28.75rem] overflow-clip rounded-2xl border bg-card shadow-[var(--shadow-l)] animate-pop-in">
        <EnvRoad toTest={to === "sandbox"} lean={lean} still />
        <div className="flex flex-col items-center gap-4 px-6 py-5 text-center">
          <div>
            <div className="flex items-center justify-center gap-2 text-sm font-semibold text-foreground">
              <span
                aria-hidden
                className={cn("h-4 w-4 rounded-full border-2 border-border/60 animate-spin", TINT[to].ring)}
              />
              {t("shell.envSwitching", { env: ENV_LABEL[to] })}
            </div>
            <div className="mt-1 text-xs text-muted-foreground">
              {t("shell.envLoadingFresh")}
            </div>
          </div>
          <span
            aria-hidden
            className="h-1 w-full overflow-hidden rounded-full bg-muted"
          >
            <span
              className={cn(
                "block h-full w-full origin-left animate-grow-x",
                TINT[to].dot,
              )}
            />
          </span>
          {stuck && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              icon={null}
              onClick={onReload}
              className="animate-rise-in"
            >
              {t("shell.envReloadNow")}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
