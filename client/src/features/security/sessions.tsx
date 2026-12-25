/**
 * Security — live sessions, and revoking them.
 *
 * Split out of `features/security/pages.tsx` in Phase 4 (audit F7).
 *
 * Reference adoption for `useAction` + the mutation envelope. The two handlers
 * that used to `try/catch/setError` and stay silent on success or on a no-op
 * are now three-line wrappers that get every branch — real revoke, already
 * revoked, and 4xx/5xx — right. See doc/ERROR_HANDLING.md.
 */

import { tr, trc } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/states";
import { type Column } from "@/components/data-list";
import { Pill } from "@/components/ui/pill";
import { dateTimeFmt } from "@/lib/format";
import { tenant } from "@/lib/api-client";
import { useAction } from "@/lib/use-action";
import { RowActions } from "@/components/ui/row-actions";
import { useConfirm } from "@/components/ui/use-confirm";
import { deviceInWords } from "./device-words";
import { type Session } from "./shared";
import { SessionHistory } from "./session-history";
import { useSessionHistory } from "./use-session-history";

/**
 * Your own sessions, as a section of My Security (4 Dec 2026). The Sessions
 * tab under Security & Access is gone: an administrator now sees a person's
 * sessions on that person's page (person-access.tsx), and everyone sees their
 * own here, beside their password and two-factor settings.
 */
export function MySessions() {
  /*
   * REVOKING HAD NO CONFIRMATION, AND ITS CONSEQUENCE WAS ON ANOTHER SCREEN.
   *
   * `kill.run(r.session_id)` fired straight from the button, and "Revoke all
   * mine" the same way. What revoking actually does was written in the hub's
   * Panel `subtitle` — "Revoking invalidates the refresh token immediately" —
   * which renders UPPERCASE at caption size, on a panel that has no revoke
   * button, two screens away from the one that does.
   *
   * §3.17 puts a consequence at the moment of commit, so it is in the confirm
   * body here, and the hub's caption is gone.
   */
  const [confirm, confirmDialog] = useConfirm();
  const mine = useSessionHistory("/sessions/mine");

  const killAllMine = useAction(
    () => tenant("/sessions/mine/revoke-all", { method: "POST" }),
    {
      success: tr("All other sessions revoked"),
      idle: tr("No other sessions to revoke."),
      onSuccess: () => mine.reload(),
    },
  );

  const kill = useAction(
    (id: string) => tenant(`/sessions/${id}/kill`, { method: "POST" }),
    {
      success: tr("Session revoked"),
      idle: tr("That session was already revoked."),
      onSuccess: () => mine.reload(),
    },
  );

  // A single row-level error surface: whichever action failed most recently.
  // Kept for parity with the previous behaviour — the toast is the primary
  // channel now, but the inline banner is what a screen-reader user hears
  // if the toast times out before they reach it.
  const error = kill.error || killAllMine.error;

  const baseCols: Column<Session>[] = [
    // Date AND time: a person checking who else is in their account is
    // asking "was that me at 14:10", and a bare day cannot answer it.
    {
      key: "created_at",
      label: trc("Started", "session"),
      render: (r) => <span className="num">{dateTimeFmt(r.created_at)}</span>,
    },
    {
      key: "last_seen_at",
      label: tr("Last Seen"),
      render: (r) => <span className="num">{dateTimeFmt(r.last_seen_at)}</span>,
    },
    {
      key: "ip",
      label: tr("IP"),
      render: (r) => (
        <span className="num text-muted-foreground">{r.ip || "—"}</span>
      ),
    },
    {
      key: "user_agent",
      label: tr("Device"),
      // The name given to the device, else the server's reading of the user
      // agent ("Chrome on Windows"). The raw string is the last resort, and it
      // stays on hover for whoever needs it.
      render: (r) => (
        <span className="inline-flex flex-wrap items-center gap-1.5 text-muted-foreground" title={r.user_agent || undefined}>
          <span>{deviceInWords(r.device_label || r.device || "") || (r.user_agent || "—").slice(0, 48)}</span>
          {r.current && <Pill tone="blue">{tr("This Device")}</Pill>}
        </span>
      ),
    },
    {
      key: "state",
      label: tr("State"),
      render: (r) =>
        r.killed_at ? (
          <Pill tone="bad">{trc("Revoked", "feminine")}</Pill>
        ) : r.expired ? (
          // Timed out (two-hour ceiling or idle) — over, but never "revoked".
          <Pill tone="mute">{trc("Ended", "feminine")}</Pill>
        ) : (
          <Pill tone="ok">{trc("Active", "feminine")}</Pill>
        ),
    },
  ];

  const withKill: Column<Session>[] = [
    ...baseCols,
    {
      key: "_a",
      label: "",
      // No Revoke on the session in use: revoking it from here signed the
      // person out mid-click. Signing out is how this one ends.
      render: (r) =>
        r.current ? null : (
        <RowActions>
          <Button
            size="sm"
            variant="outline"
            disabled={!!r.killed_at || !!r.expired || kill.busy}
            onClick={async () => {
              const ok = await confirm({
                title: tr("Revoke this session?"),
                body: tr("That sign-in stops working at once, and the next attempt to refresh it is rejected. Whoever is using it has to sign in again."),
                confirmLabel: tr("Revoke Session"),
                destructive: true,
              });
              if (ok) kill.run(r.session_id);
            }}
          >
            {tr("Revoke")}
          </Button>
        </RowActions>
      ),
    },
  ];

  return (
    <section className="space-y-3">
      {confirmDialog}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold">{tr("My Sessions")}</h2>
        <Button
          variant="outline"
          size="sm"
          onClick={async () => {
            const ok = await confirm({
              title: tr("Revoke all other sessions?"),
              body: tr("Every other sign-in on your account stops working at once, on every device. This session stays."),
              confirmLabel: tr("Revoke All Others"),
              destructive: true,
            });
            if (ok) killAllMine.run();
          }}
          loading={killAllMine.busy}
        >
          {tr("Revoke All Others")}
        </Button>
      </div>
      {error && <ErrorState message={error} />}
      <SessionHistory
        history={mine}
        columns={withKill}
        emptyTitle={tr("Signed in on this device only")}
        labels={{ ended: trc("Ended", "sessions"), revoked: trc("Revoked", "sessions") }}
      />
    </section>
  );
}
