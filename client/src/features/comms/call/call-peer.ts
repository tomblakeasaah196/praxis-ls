/**
 * The other person on a call: their photo, and when they were last seen.
 *
 * A ring carries a name and nothing else, so the call reads the same person
 * card a tapped avatar opens. Until it answers, or if it never does, the
 * screen shows their initials and says nothing about when they were here.
 */
import * as React from "react";
import { fetchPersonCard } from "@/lib/smartcomm-api";

export type CallPeer = { photo: string | null; lastSeenAt: string | null; presenceHidden: boolean };

export function useCallPeer(userId: string | null, callId: string | null): CallPeer | null {
  const [found, setFound] = React.useState<(CallPeer & { of: string }) | null>(null);
  React.useEffect(() => {
    if (!userId || !callId) return;
    let on = true;
    fetchPersonCard(userId)
      .then((card) => {
        if (!on) return;
        setFound({
          of: userId,
          photo: card.avatar_ref ?? null,
          lastSeenAt: card.last_seen_at ?? null,
          presenceHidden: card.presence_hidden === true,
        });
      })
      .catch(() => {
        /* @silent:parse — initials instead of a photo; the call is unaffected. */
      });
    return () => {
      on = false;
    };
  }, [userId, callId]);
  return found && found.of === userId ? found : null;
}
