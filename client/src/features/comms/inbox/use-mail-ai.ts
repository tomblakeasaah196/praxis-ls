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

type MailAi = { on: boolean; autoSummary: boolean };

const OFF: MailAi = { on: false, autoSummary: false };
let cached: Promise<MailAi> | null = null;

function load(): Promise<MailAi> {
  if (!cached) {
    let pending: Promise<MailAi>;
    try {
      pending = api.mailCapabilities().then((c) => ({
        on: c?.mail_ai === true,
        // The company's own switch (MLB-06): on until somebody turned it off.
        autoSummary: c?.mail_auto_summary !== false,
      }));
    } catch {
      pending = Promise.resolve(OFF);
    }
    cached = pending.catch(() => {
      // Not remembered: a failed read is asked again on the next mount.
      cached = null;
      return OFF;
    });
  }
  return cached;
}

function useAnswer(): MailAi {
  const [answer, setAnswer] = React.useState<MailAi>(OFF);
  React.useEffect(() => {
    let live = true;
    void load().then((v) => {
      if (live) setAnswer(v);
    });
    return () => {
      live = false;
    };
  }, []);
  return answer;
}

export const useMailAi = (): boolean => useAnswer().on;

/** Does a long conversation open with its summary, without anybody asking (MLB-06)? */
export const useAutoSummary = (): boolean => useAnswer().autoSummary;

/** The switch was just changed on this page: the next mount asks again. */
export function forgetMailAi() {
  cached = null;
}
