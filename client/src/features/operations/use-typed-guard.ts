/**
 * Something typed on a file is never lost without a question (owner, 31/12/2026).
 *
 * A file's tabs hold forms that are not windows: the leg of a route, the free
 * days of its extra charges. Pressing another tab threw away what was typed in
 * them. Each such form says so with `useTyped`, and the page asks before it is
 * left: by another tab, by a link, by a reload, or by the sheet's own close.
 */
import * as React from "react";
import { useConfirm } from "@/components/ui/use-confirm";
import { tr } from "@/lib/i18n";
import { noteLeft } from "@/lib/typed-window";
import { leaveQuestion, useLeaveGuard } from "@/lib/use-leave-guard";

type Guard = {
  say: (who: string, typed: boolean) => void;
  /** Goes there, after asking when something typed would be lost. */
  leave: (go: () => void) => void;
};

/** Outside a file's page nothing is asked. */
export const TypedContext = React.createContext<Guard>({ say: () => {}, leave: (go) => go() });

const NOBODY: ReadonlySet<string> = new Set();

/** For the page: what it hands its tabs, whether anything is unsaved, and the questions to draw. */
export function useTypedGuard() {
  const [typing, setTyping] = React.useState(NOBODY);
  const [confirm, tabQuestion] = useConfirm();
  const unsaved = typing.size > 0;
  const linkQuestion = useLeaveGuard(unsaved, tr("What you typed here is not saved yet."));

  const say = React.useCallback((who: string, typed: boolean) => {
    setTyping((now) => {
      if (now.has(who) === typed) return now;
      const next = new Set(now);
      if (typed) next.add(who);
      else next.delete(who);
      return next;
    });
  }, []);
  const leave = React.useCallback(
    (go: () => void) => {
      if (!unsaved) return go();
      void confirm({ ...leaveQuestion(), body: tr("What you typed here is not saved yet.") }).then((ok) => {
        if (!ok) return;
        noteLeft();
        go();
      });
    },
    [confirm, unsaved],
  );
  const guard = React.useMemo(() => ({ say, leave }), [say, leave]);
  return { guard, unsaved, tabQuestion, linkQuestion };
}

/** For a form on a tab: true while it holds something that is not saved. */
export function useTyped(typed: boolean) {
  const who = React.useId();
  const { say } = React.useContext(TypedContext);
  React.useEffect(() => {
    say(who, typed);
    return () => say(who, false);
  }, [say, who, typed]);
}
