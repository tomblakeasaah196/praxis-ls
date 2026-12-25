/**
 * One chat message behind its own error boundary.
 *
 * A message is a payload the screen does not control: a body someone typed, a
 * browser extension or page translator that has rewritten its words, a card
 * from a link preview. On 16 Dec 2026 one such message (SmartLS, Edge) threw
 * while it was drawn, and with only the screen's own boundary above it the
 * whole Smart Comms screen went with it. Here the one message is replaced by a
 * short note and everything around it, the other messages and the composer,
 * keeps working.
 *
 * Reported as an open fault, not a fatal one (`fatal={false}`): the screen
 * stayed up. `resetKey` is the message's id and edit time, so an edited
 * message gets a fresh try instead of keeping the note.
 */
import * as React from "react";
import { ErrorBoundary } from "@/components/ui/error-boundary";
import { tr } from "@/lib/i18n";

export function MessageGuard({
  resetKey,
  mine = false,
  children,
}: {
  resetKey: string;
  mine?: boolean;
  children: React.ReactNode;
}) {
  return (
    <ErrorBoundary
      key={resetKey}
      name={tr("Chat message")}
      fatal={false}
      fallback={
        <div className={mine ? "flex justify-end" : "flex justify-start"}>
          <p role="status" className="px-3 py-1 text-xs italic text-muted-foreground">
            {tr("Couldn't show this message")}
          </p>
        </div>
      }
    >
      {children}
    </ErrorBoundary>
  );
}
