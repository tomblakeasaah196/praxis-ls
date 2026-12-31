/**
 * A shown screen on the call's own screen: the picture of whoever shows, the line
 * with the way to stop it, or the button to begin. The bar, the conversation and
 * the lock have theirs in group-show-surfaces.tsx.
 */
import * as React from "react";
import { useIsCompact, useIsTouch, useMediaQuery } from "@/lib/use-media-query";
import { NotShownLine, ShareItem, ShareKey, ShowingLine } from "./group-show-stage";
import { recordingOf } from "./group-here";
import { blindOf, theirsOf, useShown, type AnyShow, type ShownCall } from "./group-show";
import { groupShow, stopTheirScreen, useGroupPart } from "./group-session";
import { TheirScreen, type SaidOfRecording } from "./group-show-surfaces";
import type { GroupStageProps } from "./group-stage";
import { canShow, canShowPage } from "./screen-capture";

/** As long as it takes to find a key and press it. */
const STAYS_MS = 4_000;
/** The click of a touch comes this soon after it. */
const CLICK_MS = 400;

/** What stands over a picture steps aside by itself, and a touch brings it back:
 *  that touch presses nothing, or it would press a key nobody saw. `news`: it has
 *  something to say, and comes back for it. */
function useStepsAside(on: boolean, news: boolean): boolean {
  const [aside, setAside] = React.useState(false);
  const wake = React.useRef<(() => void) | null>(null);
  React.useEffect(() => {
    if (!on) return;
    let away = false;
    let goes: number;
    let listens: number | undefined;
    const nothing = (e: Event) => {
      e.stopPropagation();
      e.preventDefault();
    };
    const back = (e?: Event) => {
      if (away && e?.type === "pointerdown") {
        window.addEventListener("click", nothing, true);
        listens = window.setTimeout(() => window.removeEventListener("click", nothing, true), CLICK_MS);
      }
      away = false;
      setAside(false);
      window.clearTimeout(goes);
      goes = window.setTimeout(() => {
        away = true;
        setAside(true);
      }, STAYS_MS);
    };
    back();
    wake.current = back;
    const events = ["pointerdown", "keydown", "focusin"];
    events.forEach((ev) => window.addEventListener(ev, back, true));
    return () => {
      events.forEach((ev) => window.removeEventListener(ev, back, true));
      window.removeEventListener("click", nothing, true);
      window.clearTimeout(goes);
      window.clearTimeout(listens);
      wake.current = null;
      setAside(false);
    };
  }, [on]);
  React.useEffect(() => {
    if (news) wake.current?.();
  }, [news]);
  return aside;
}

export type ShownOnStage = Pick<GroupStageProps, "picture" | "pictureAt" | "aside" | "share" | "shareItem">;

/** What the call's own screen shows of it. `leads`: I am the host. */
export function useShownOnStage(leads: boolean, ready: boolean): ShownOnStage & Pick<GroupStageProps, "onStopScreen"> {
  const said = useGroupPart((g) => recordingOf(g).said);
  const started = useGroupPart((g) => g.recording.started);
  const shown = useShownScreen({ show: groupShow, call: useGroupPart((g) => g.call), ready, recording: { said, started, group: true } });
  return { ...shown, onStopScreen: shown.picture && leads ? () => void stopTheirScreen() : undefined };
}

/** The same for a call of any size. `ready`: this call can share one now. */
export function useShownScreen({ show, call, ready, recording }: {
  show: AnyShow; call: ShownCall | null; ready: boolean; recording: SaidOfRecording;
}): ShownOnStage {
  const s = useShown(show);
  const small = useIsCompact();
  const theirs = theirsOf(call);
  const touch = useIsTouch();
  const lying = useMediaQuery("(orientation: landscape) and (max-height: 480px)") && touch;
  const aside = useStepsAside(!!theirs && s.large && lying, recording.started);
  const elsewhere = canShow() ? undefined : <ShareItem />;
  if (theirs) {
    const pictureAt = !s.large ? "in" : lying ? "alone" : small ? "over" : "beside";
    return {
      picture: <TheirScreen key={theirs.id} show={show} recording={recording} from={theirs.id} name={theirs.name} lying={lying} aside={aside} bare={pictureAt === "alone" || pictureAt === "over"} />,
      pictureAt,
      aside,
      shareItem: elsewhere,
    };
  }
  if (s.mine) return { share: <ShowingLine what={s.mine} blind={blindOf(call)} onStop={() => show.stop()} /> };
  if (!ready || elsewhere) return { shareItem: elsewhere };
  if (s.lost) return { share: <NotShownLine onAgain={() => show.showAgain()} onDismiss={() => show.dismiss()} /> };
  const page = canShowPage();
  return {
    shareItem: <ShareItem onShare={() => (page ? show.choose(true) : void show.show("window"))} />,
    share: (
      <ShareKey
        page={page}
        open={s.choosing}
        busy={s.busy}
        problem={s.problem}
        onOpen={(open) => show.choose(open)}
        onShow={(what) => void show.show(what)}
      />
    ),
  };
}
