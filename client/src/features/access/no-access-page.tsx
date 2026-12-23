/**
 * What a direct URL into a module you cannot see looks like.
 *
 * THE RIBBON HIDING IT IS NOT ENOUGH. A destination is hidden from the ribbon,
 * the rail, the palette and the launcher, and it is still one bookmark, one
 * pasted Slack link or one browser autocomplete away. Before this, that path
 * rendered the screen, which fired its reads, which 403'd, which left the user
 * looking at an error state written for a network failure — or, on the screens
 * whose loaders swallow a 403, at an empty table that says the business has no
 * invoices. Both are worse than a refusal, because both invite the user to
 * conclude the product is broken.
 *
 * ── THE HARD BOUNDARY ────────────────────────────────────────────────────────
 *
 * This page is friendly. The API is not, and nothing here softens it.
 *
 * The page NAMES the module and says what it is for. It does that from
 * `screen-registry.json` — a static file compiled into the bundle, which every
 * user already has in full — so the friendliness costs nothing: there is no
 * request, no payload, and no way for this surface to become one. Advertising
 * that Finance exists is deliberate ("ask an administrator for Finance" is
 * actionable; "something went wrong" is not). Showing a single figure from it
 * would not be, and cannot happen here, because the screen that would fetch one
 * is never mounted — the gate in `app-shell.tsx` renders THIS instead of the
 * `<Outlet/>`, so the reads never start.
 *
 * The server is unchanged and stays unchanged: `requirePermission` still answers
 * 403 `PERMISSION_DENIED` with an error envelope and no data, whatever this page
 * says. `tests/unit/no-access-boundary.test.js` asserts that against the real
 * middleware chain, on the body rather than the status.
 *
 * ── "REQUEST ACCESS" ─────────────────────────────────────────────────────────
 *
 * A real support ticket (`POST /support/tickets`), not a mailto and not a new
 * endpoint. That API is already the tenant's "reach a human" channel, it is
 * ungated by design ("reaching Praxis for help must never be switched off" —
 * support.routes.js), and it has a lifecycle somebody actually watches. Its
 * free-form `context` object carries the module key and the path, so whoever
 * triages it knows what to grant without a round of questions.
 */
import * as React from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { pageShell } from "@/lib/layout";
import { tenant } from "@/lib/api-client";
import { describeModule, describeScreen } from "./describe-module";
import { SecurityIcon } from "@/app/layout/nav-icons";

export function NoAccessPage({
  moduleKey,
  pathname,
  hiddenFigure = false,
}: {
  moduleKey: string;
  pathname: string;
  /** The role holds the module; the one figure this page shows is hidden from it (Hidden Fields). */
  hiddenFigure?: boolean;
}) {
  const { title, purpose, screens } = hiddenFigure ? describeScreen(moduleKey, pathname) : describeModule(moduleKey, pathname);
  const [state, setState] = React.useState<
    "idle" | "sending" | "sent" | "failed"
  >("idle");

  async function requestAccess() {
    setState("sending");
    try {
      await tenant("/support/tickets", {
        method: "POST",
        body: {
          kind: "SUPPORT",
          title: `Access request: ${title} (${moduleKey})`,
          body:
            `I tried to open ${pathname} and do not have access to ${title} (${moduleKey}).\n` +
            (hiddenFigure
              ? `My role has the module, but this page's figures are hidden from it (Control, Roles, Hidden Fields).`
              : `Please review my role's grant for this module.`),
          // The breadcrumb the API's `context` field exists for. Whoever triages
          // this needs the module key, not a prose paraphrase of it.
          context: {
            reason: hiddenFigure ? "hidden_figure" : "access_request",
            module_key: moduleKey,
            route: pathname,
          },
        },
      });
      setState("sent");
    } catch {
      // Deliberately not an ErrorState: the page itself loaded fine, and
      // replacing it with an error would take away the one thing the user came
      // here to read. The ticket API is also the fallback path for "something
      // is wrong", so telling them to use Support when Support is what failed
      // needs to be honest about it.
      setState("failed");
    }
  }

  return (
    <section className={pageShell.reading}>
      <div className="lux-card p-8">
        <span className="grid h-11 w-11 place-items-center rounded-xl bg-[rgb(var(--ink)_/_0.05)] text-muted-foreground">
          <SecurityIcon width={20} height={20} />
        </span>

        <h1 className="mt-5 font-display text-2xl tracking-tight">
          {title} is not part of your access
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          {purpose}
        </p>

        {screens.length > 1 && (
          <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
            It covers {screens.slice(0, -1).join(", ")} and{" "}
            {screens[screens.length - 1]}.
          </p>
        )}

        <p className="mt-4 text-sm leading-relaxed text-muted-foreground">
          {hiddenFigure ? (
            "Your role does not see these figures. An administrator can change that."
          ) : (
            <>
              Your role does not include{" "}
              <span className="font-mono text-xs text-foreground">{moduleKey}</span>
              , so this page has nothing from it to show you: not a summary, not a
              count. If you need it for your work, ask for it and an administrator
              can grant it.
            </>
          )}
        </p>

        <div className="mt-6 flex flex-wrap items-center gap-2">
          <Button
            onClick={requestAccess}
            loading={state === "sending"}
            disabled={state === "sent"}
          >
            {state === "sent" ? "Request sent" : "Request access"}
          </Button>
          <Button
            variant="outline"
            icon={null}
            onClick={() => window.history.back()}
          >
            Go back
          </Button>
          <Link
            to="/"
            className="rounded-sm px-2 text-sm font-semibold text-primary-ink hover:underline"
          >
            Control Tower
          </Link>
        </div>

        {state === "sent" && (
          <Callout tone="ok" className="mt-5" title="Request sent.">
            It is on the support queue as an access request for {title}. You can
            follow it under Support &amp; feedback.
          </Callout>
        )}
        {state === "failed" && (
          <Callout
            tone="bad"
            className="mt-5"
            title="That request did not send."
          >
            Ask an administrator for {title} ({moduleKey}) directly, or try
            again from Support &amp; feedback.
          </Callout>
        )}
      </div>
    </section>
  );
}

export default NoAccessPage;
