import * as React from "react";
import { publicApi } from "@/lib/api";
import { onHumanTokenTaken, setHumanToken, type HumanAction } from "@/lib/human-check";

/**
 * The Cloudflare Turnstile widget: the bot check in front of the message
 * button, the contact form, the quote request, the careers application and the
 * account opening form.
 *
 * Renders nothing, loads nothing and reports "off" for a tenant that has not
 * entered keys in Settings › Website › Messages; the server then relies on the
 * honeypot and the timing trap, as before. With keys, it loads Cloudflare's
 * script once per page, runs in "interaction-only" mode (most visitors never
 * see it; a suspicious one is asked to tick a box), and hands each token to
 * `lib/human-check`, from which the form's request takes it.
 *
 * The secret key never reaches the browser: the site key comes from
 * `GET /public/intake/config`, which returns that and whether a sea or air quote
 * must choose its ports from the list (PRT-05), and nothing else.
 */

export type HumanState = "off" | "pending" | "ready" | "error";

type TurnstileApi = {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string;
  reset: (id?: string) => void;
  remove: (id?: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

type IntakeConfig = {
  /** The Turnstile site key, or null when the bot check is off. */
  turnstile_site_key: string | null;
  /** Must a sea or air request choose its ports from the list (PRT-05)? */
  quote_port_must_pick?: boolean;
};

let config: Promise<IntakeConfig | null> | null = null;
/**
 * What the server tells a public form before it is drawn, asked once per page
 * load for every form. Here and not in a file of its own, whose name alone would
 * put the site's first load over its budget (check-bundle).
 *
 * A read that FAILED is not an answer and is not kept: kept, one dropped
 * request on a slow line switched the bot check off in the browser for the life
 * of the page, while the server went on asking for it, and every send was
 * refused. Whoever asks decides what a failure means to them.
 */
export function intakeConfig(): Promise<IntakeConfig | null> {
  if (!config) {
    config = publicApi<IntakeConfig>("/public/intake/config").catch((err) => {
      config = null;
      throw err;
    });
  }
  return config;
}

/** Tests only: forget the answer. */
export const forgetIntakeConfig = () => {
  config = null;
};

/** The tenant's site key. Null when the check is off; rejects when the read failed. */
export const turnstileSiteKey = (): Promise<string | null> => intakeConfig().then((c) => c?.turnstile_site_key || null);

/** When to ask for the site key again after a failed read, then give up. */
const CONFIG_RETRY_MS = [1500, 4000, 8000];

let script: Promise<void> | null = null;
function loadScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  if (!script) {
    script = new Promise<void>((resolve, reject) => {
      const el = document.createElement("script");
      el.src = SCRIPT_SRC;
      el.async = true;
      el.defer = true;
      el.onload = () => resolve();
      el.onerror = () => {
        script = null;
        reject(new Error("turnstile_unavailable"));
      };
      document.head.appendChild(el);
    });
  }
  return script;
}

export function HumanCheck({
  action,
  onState,
  className,
}: {
  action: HumanAction;
  onState?: (state: HumanState) => void;
  className?: string;
}) {
  const box = React.useRef<HTMLDivElement>(null);
  const report = React.useRef(onState);
  report.current = onState;
  const [siteKey, setSiteKey] = React.useState<string | null | undefined>(undefined);

  React.useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = (attempt: number) => {
      turnstileSiteKey().then(
        (k) => {
          if (live) setSiteKey(k);
        },
        () => {
          if (!live) return;
          // No widget for now, and the form is usable at once: the server
          // enforces the check whatever the browser believes, and the form
          // reports a refusal. Asked again quietly, so the widget is there for
          // the next send when one request was dropped.
          setSiteKey(null);
          if (attempt < CONFIG_RETRY_MS.length) timer = setTimeout(() => read(attempt + 1), CONFIG_RETRY_MS[attempt]);
        },
      );
    };
    read(0);
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
    };
  }, []);

  React.useEffect(() => {
    if (siteKey === undefined) {
      report.current?.("pending");
      return;
    }
    if (!siteKey) {
      report.current?.("off");
      return;
    }
    let cancelled = false;
    let widgetId: string | undefined;
    report.current?.("pending");
    loadScript()
      .then(() => {
        if (cancelled || !box.current || !window.turnstile) return;
        widgetId = window.turnstile.render(box.current, {
          sitekey: siteKey,
          action,
          theme: "auto",
          size: "flexible",
          appearance: "interaction-only",
          callback: (token: string) => {
            setHumanToken(action, token);
            report.current?.("ready");
          },
          "expired-callback": () => {
            setHumanToken(action, null);
            report.current?.("pending");
          },
          "error-callback": () => {
            setHumanToken(action, null);
            report.current?.("error");
          },
        });
      })
      .catch(() => {
        if (!cancelled) report.current?.("error");
      });
    const off = onHumanTokenTaken(action, () => {
      report.current?.("pending");
      if (widgetId && window.turnstile) window.turnstile.reset(widgetId);
    });
    return () => {
      cancelled = true;
      off();
      setHumanToken(action, null);
      if (widgetId && window.turnstile) window.turnstile.remove(widgetId);
    };
  }, [siteKey, action]);

  if (!siteKey) return null;
  return <div ref={box} className={className} />;
}
