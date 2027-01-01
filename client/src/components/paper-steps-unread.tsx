/**
 * What a paper's page shows when the buttons of its KIND could not be read: a
 * sentence, and everything a paper of any kind can do (Approve, Sign, Send)
 * stays. They used to go with it, without a word.
 */
import type * as React from "react";
import type { PaperSteps } from "@/components/paper-steps";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { tr } from "@/lib/i18n";

export function PaperStepsUnread({ error, onAgain, children }: { error: string; onAgain: () => void; children: (own: PaperSteps) => React.ReactElement }) {
  return (
    <>
      {children({})}
      {/* On a line of its own, under the title and the buttons. */}
      <Callout
        tone="bad"
        className="basis-full"
        title={tr("Some Buttons Are Missing")}
        action={
          <Button size="sm" variant="outline" onClick={onAgain}>
            {tr("Try Again")}
          </Button>
        }
      >
        {error}
      </Callout>
    </>
  );
}
