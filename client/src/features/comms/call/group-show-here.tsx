/**
 * A shown screen on the call's own screen: the picture of whoever shows, the line
 * with the way to stop it, or the button to begin. The bar, the conversation and
 * the lock have theirs in group-show-surfaces.tsx.
 */
import { useIsCompact } from "@/lib/use-media-query";
import { NotShownLine, ShareKey, ShowingLine } from "./group-show-stage";
import { blindOf, theirsOf, useShown } from "./group-show";
import { groupShow, stopTheirScreen, useGroupPart } from "./group-session";
import { TheirScreen } from "./group-show-surfaces";
import type { GroupStageProps } from "./group-stage";
import { canShow, canShowPage } from "./screen-capture";

/** What the call's own screen shows of it. `leads`: I am the host. */
export function useShownOnStage(leads: boolean, ready: boolean): Pick<GroupStageProps, "picture" | "pictureAt" | "share" | "onStopScreen"> {
  const s = useShown(groupShow);
  const call = useGroupPart((g) => g.call);
  const small = useIsCompact();
  const theirs = theirsOf(call);
  const onStopScreen = theirs && leads ? () => void stopTheirScreen() : undefined;
  if (theirs) {
    return {
      picture: <TheirScreen key={theirs.id} from={theirs.id} name={theirs.name} />,
      pictureAt: !s.large ? "in" : small ? "over" : "beside",
      onStopScreen,
    };
  }
  if (s.mine) return { share: <ShowingLine what={s.mine} blind={blindOf(call)} onStop={() => groupShow.stop()} /> };
  if (!ready || !canShow()) return {};
  if (s.lost) return { share: <NotShownLine onAgain={() => groupShow.showAgain()} onDismiss={() => groupShow.dismiss()} /> };
  return {
    share: (
      <ShareKey
        page={canShowPage()}
        open={s.choosing}
        busy={s.busy}
        problem={s.problem}
        onOpen={(open) => groupShow.choose(open)}
        onShow={(what) => void groupShow.show(what)}
      />
    ),
  };
}
