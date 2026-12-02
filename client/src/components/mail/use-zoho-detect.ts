/**
 * useZohoDetect: is the address being typed on Zoho Mail?
 *
 * Every form that connects a mailbox asks this while the address is typed, and
 * switches to the short "Sign in with Zoho" form by itself when the answer is
 * yes (owner's decision, 2 Dec 2026). The answer comes from the domain's MX on
 * the server, for ANY domain, so a company that moves its mail to Zoho gets the
 * short form without anybody telling us.
 *
 * Quiet by design. It waits until the address looks complete and the person
 * has stopped typing, asks once per domain, and treats every failure as "not
 * Zoho": a lookup that could not answer leaves the person on the form they were
 * already filling in, never on an error.
 */
import * as React from "react";
import * as api from "@/lib/mail-api";

const LOOKS_COMPLETE = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;

/** One answer per domain for the life of the page; MX does not change while you type. */
const cache = new Map<string, Promise<boolean>>();

function domainOf(email: string) {
  return email.trim().split("@").pop()!.toLowerCase();
}

/** For tests: forget every cached answer. */
export function resetZohoDetectCache() {
  cache.clear();
}

/**
 * `true` once the address is known to be on Zoho, `false` otherwise (including
 * while typing, and when the lookup failed). `enabled: false` skips the lookup
 * entirely, for a form that is already the Zoho one.
 */
export function useZohoDetect(email: string, { enabled = true, delayMs = 600 } = {}) {
  const [isZoho, setIsZoho] = React.useState(false);
  const address = email.trim();

  React.useEffect(() => {
    setIsZoho(false);
    if (!enabled || !LOOKS_COMPLETE.test(address)) return undefined;
    let live = true;
    const timer = window.setTimeout(() => {
      const domain = domainOf(address);
      let answer = cache.get(domain);
      if (!answer) {
        // Started inside a promise so even a synchronous throw is "not Zoho".
        answer = Promise.resolve()
          .then(() => api.zohoPreset(address))
          .then((r) => r?.zoho === true, () => false);
        cache.set(domain, answer);
      }
      void answer.then((yes) => { if (live) setIsZoho(yes); });
    }, delayMs);
    return () => { live = false; window.clearTimeout(timer); };
  }, [address, enabled, delayMs]);

  return isZoho;
}
