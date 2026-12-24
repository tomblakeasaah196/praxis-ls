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
import i18n, { currentLocale, navT, tr, tv, trx } from "@/lib/i18n";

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
  const found = hiddenFigure ? describeScreen(moduleKey, pathname) : describeModule(moduleKey, pathname);
  // Named as the menu names them. What a module is for is written in English only.
  const named = (label: string) => navT((k, o) => String(i18n.t(k, o)), label);
  const title = named(found.title);
  const screens = found.screens.map(named);
  const purpose = (currentLocale().startsWith("en") && found.purpose) || (hiddenFigure ? "" : tr("This part of the workspace is restricted."));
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
          title: tv("Access request: {{title}} ({{moduleKey}})", { title, moduleKey }),
          body:
            tv("I tried to open {{pathname}} and do not have access to {{title}} ({{moduleKey}}).", { pathname, title, moduleKey }) +
            "\n" +
            (hiddenFigure
              ? tr("My role has the module, but this page's figures are hidden from it (Control, Roles, Hidden Fields).")
              : tr("Please review my role's grant for this module.")),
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
          {tv("{{title}} is not part of your access", { title })}
        </h1>
        {purpose && <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{purpose}</p>}

        {screens.length > 1 && (
          <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
            {tv("It covers {{screens}} and {{last}}.", { screens: screens.slice(0, -1).join(", "), last: screens[screens.length - 1] })}
          </p>
        )}

        <p className="mt-4 text-sm leading-relaxed text-muted-foreground">
          {hiddenFigure ? (
            tr("Your role does not see these figures. An administrator can change that.")
          ) : (
            trx("Your role does not include {{module}}, so this page has nothing from it to show you: not a summary, not a count. If you need it for your work, ask for it and an administrator can grant it.", {
              module: <span className="font-mono text-xs text-foreground">{moduleKey}</span>,
            })
          )}
        </p>

        <div className="mt-6 flex flex-wrap items-center gap-2">
          <Button
            onClick={requestAccess}
            loading={state === "sending"}
            disabled={state === "sent"}
          >
            {state === "sent" ? tr("Request sent") : tr("Request access")}
          </Button>
          <Button
            variant="outline"
            icon={null}
            onClick={() => window.history.back()}
          >
            {tr("Go back")}
          </Button>
          <Link
            to="/"
            className="rounded-sm px-2 text-sm font-semibold text-primary-ink hover:underline"
          >
            {tr("Control Tower")}
          </Link>
        </div>

        {state === "sent" && (
          <Callout tone="ok" className="mt-5" title={tr("Request sent.")}>
            {tv("It is on the support queue as an access request for {{title}}. You can follow it under Support & feedback.", { title })}
          </Callout>
        )}
        {state === "failed" && (
          <Callout
            tone="bad"
            className="mt-5"
            title={tr("That request did not send.")}
          >
            {tv("Ask an administrator for {{title}} ({{moduleKey}}) directly, or try again from Support & feedback.", { title, moduleKey })}
          </Callout>
        )}
      </div>
    </section>
  );
}

export default NoAccessPage;
