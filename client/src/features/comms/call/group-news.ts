/**
 * What a group call tells this person when it is not on the screen itself: how it
 * ended, why it could not be joined, and who calls, in the tab's title.
 */
import * as React from "react";
import { useToast } from "@/components/ui/toast";
import { tr, tv } from "@/lib/i18n";
import { setCallView, useStripOnScreen } from "./call-view";
import { clearGroupEnded, clearGroupRefused, useGroupPart } from "./group-session";
import { useGroupStart } from "./group-start-open";
import { endedWords } from "./group-view";

/**
 * What a group call says when it ends or refuses, wherever this person is, and
 * the screen it opens. Used by comms-live.tsx, which is there while Praxis is
 * locked as well.
 */
export function useGroupNews(): void {
  const toast = useToast();
  const phase = useGroupPart((s) => s.phase);
  const recovering = useGroupPart((s) => s.recovering);
  const ended = useGroupPart((s) => s.ended);
  const cut = useGroupPart((s) => s.cut);
  const refused = useGroupPart((s) => s.refused);
  const panel = useGroupStart()?.groupId ?? null;
  const strip = useStripOnScreen(refused?.groupId);

  const was = React.useRef(phase);
  React.useEffect(() => {
    const before = was.current;
    was.current = phase;
    if ((phase === "joining" && !recovering) || (phase === "in_call" && before === "starting")) setCallView("full");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  React.useEffect(() => {
    if (!ended) return;
    const words = cut?.callId === ended.callId ? null : endedWords(ended.reason, ended);
    if (words) toast.info(words);
    clearGroupEnded();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ended]);

  // In the panel, or beside the Join that was pressed, it is said there.
  const inPlace = !!refused && ((!!panel && panel === refused.groupId) || (strip && !!refused.callId));
  React.useEffect(() => {
    if (!refused || inPlace) return;
    toast.error(refused.text);
    clearGroupRefused();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refused, inPlace]);
}

/** The tab's title while a group rings: who calls which conversation. */
export const ringTitle = (from: string | null, chat: string | null): string =>
  chat ? tv("📞 {{name}} is calling {{group}}", { name: from || tr("Someone"), group: chat })
    : tv("📞 {{name}} is calling", { name: from || tr("Someone") });
