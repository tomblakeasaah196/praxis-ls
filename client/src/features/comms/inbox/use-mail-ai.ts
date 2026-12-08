/**
 * Is Mail AI on for this tenant? (Smart Comms audit M4.)
 *
 * **Summarise**, **Write With AI** and **Dictate** all reach `/mail/assist/*`,
 * which the server refuses while the tenant's `mail.ai` switch is off. The
 * owner's decision (09/12/2026) is that they are then not drawn at all, and
 * nothing on the screen says AI is missing. `GET /mail/me` carries the switch
 * as `mail_ai`, read from the same row the server's gate reads.
 *
 * Read once per page load and shared: the reading pane, every composer and the
 * summary all ask, and a capability that changes only when an administrator
 * flips a switch is not worth a request per conversation opened. Fails closed:
 * until the answer arrives, and if it never does, the buttons are not drawn,
 * because a button that is then refused is the defect this fixes.
 */
import * as React from "react";
import * as api from "@/lib/mail-api";

let cached: Promise<boolean> | null = null;

function load(): Promise<boolean> {
  if (!cached) {
    let pending: Promise<boolean>;
    try {
      pending = api.mailCapabilities().then((c) => c?.mail_ai === true);
    } catch {
      pending = Promise.resolve(false);
    }
    cached = pending.catch(() => {
      // Not remembered: a failed read is asked again on the next mount.
      cached = null;
      return false;
    });
  }
  return cached;
}

export function useMailAi(): boolean {
  const [on, setOn] = React.useState(false);
  React.useEffect(() => {
    let live = true;
    void load().then((v) => {
      if (live) setOn(v);
    });
    return () => {
      live = false;
    };
  }, []);
  return on;
}

/** Tests only: forget the answer so the next mount asks again. */
export function resetMailAiForTests() {
  cached = null;
}
