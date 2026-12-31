/**
 * A shown screen on the call's own screen: the picture of whoever shows, the line
 * with the way to stop it, or the button to begin. The bar, the conversation and
 * the lock have theirs in group-show-surfaces.tsx.
 */
import * as React from "react";
import { useIsCompact, useIsTouch, useMediaQuery } from "@/lib/use-media-query";
import { NotShownLine, ShareItem, ShareKey, ShowingLine } from "./group-show-stage";
import { blindOf, theirsOf, useShown } from "./group-show";
import { groupShow, stopTheirScreen, useGroupPart } from "./group-session";
import { TheirScreen } from "./group-show-surfaces";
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

/** What the call's own screen shows of it. `leads`: I am the host. */
export function useShownOnStage(leads: boolean, ready: boolean): Pick<GroupStageProps, "picture" | "pictureAt" | "aside" | "share" | "shareItem" | "onStopScreen"> {
  const s = useShown(groupShow);
  const call = useGroupPart((g) => g.call);
  const small = useIsCompact();
  const theirs = theirsOf(call);
  const touch = useIsTouch();
  const lying = useMediaQuery("(orientation: landscape) and (max-height: 480px)") && touch;
  const aside = useStepsAside(!!theirs && s.large && lying, useGroupPart((g) => g.recording.started));
  const onStopScreen = theirs && leads ? () => void stopTheirScreen() : undefined;
  const elsewhere = canShow() ? undefined : <ShareItem />;
  if (theirs) {
    const pictureAt = !s.large ? "in" : lying ? "alone" : small ? "over" : "beside";
    return {
      picture: <TheirScreen key={theirs.id} from={theirs.id} name={theirs.name} lying={lying} aside={aside} bare={pictureAt === "alone" || pictureAt === "over"} />,
      pictureAt,
      aside,
      shareItem: elsewhere,
      onStopScreen,
    };
  }
  if (s.mine) return { share: <ShowingLine what={s.mine} blind={blindOf(call)} onStop={() => groupShow.stop()} /> };
  if (!ready || elsewhere) return { shareItem: elsewhere };
  if (s.lost) return { share: <NotShownLine onAgain={() => groupShow.showAgain()} onDismiss={() => groupShow.dismiss()} /> };
  const page = canShowPage();
  return {
    shareItem: <ShareItem onShare={() => (page ? groupShow.choose(true) : void groupShow.show("window"))} />,
    share: (
      <ShareKey
        page={page}
        open={s.choosing}
        busy={s.busy}
        problem={s.problem}
        onOpen={(open) => groupShow.choose(open)}
        onShow={(what) => void groupShow.show(what)}
      />
    ),
  };
}
