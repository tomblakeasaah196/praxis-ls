import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { Link, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { getSessionVersion, hasUser, restoreUser, session, subscribeSession } from "@/lib/api";
import { watchAvailable } from "@/lib/watch-api";
import { Button, Loading } from "@/components/ui";
import { Callout } from "@/components/blocks";
import { Shell } from "@/components/Shell";
import { Login } from "@/features/Login";
import { Overview } from "@/features/Overview";
import { Tenants } from "@/features/Tenants";
import { TenantDetail } from "@/features/TenantDetail";
import { Plans } from "@/features/Plans";
import { Users } from "@/features/Users";
import { Roles } from "@/features/Roles";
import { Catalogue } from "@/features/Catalogue";
import { Audit } from "@/features/Audit";
import { Support } from "@/features/Support";
import { Integrations } from "@/features/Integrations";
import { ErrorCenter } from "@/features/ErrorCenter";
import { ErrorCenterSettings } from "@/features/ErrorCenterSettings";
import { OpsStatus } from "@/features/ops/OpsHealth";
import { OpsPerformance } from "@/features/ops/OpsPerformance";
import { OpsBackups } from "@/features/ops/OpsBackups";
import { OpsUptime } from "@/features/ops/OpsUptime";
import { OpsMaintenance } from "@/features/ops/OpsMaintenance";
import { OpsCommsCalls } from "@/features/ops/OpsCommsCalls";
import { OpsDeliverability } from "@/features/ops/OpsDeliverability";
import { OpsUsage } from "@/features/ops/OpsUsage";
import { OpsServer, OpsServerStandalone } from "@/features/ops/OpsServer";
import { BuildingBlocks } from "@/features/BuildingBlocks";
import { MySecurity } from "@/features/MySecurity";
import { HelpVideos } from "@/features/HelpVideos";
import { ReferenceLibrary } from "@/features/ReferenceLibrary";
import { Feedback } from "@/features/Feedback";
import { Purge } from "@/features/purge/Purge";
import { NewPurge } from "@/features/purge/NewPurge";
import { PurgeRequest } from "@/features/purge/PurgeRequest";
import { ApprovePurge } from "@/features/purge/ApprovePurge";

/** Draw again whenever the session changes, in this window or another one. */
function useSession() {
  useSyncExternalStore(subscribeSession, getSessionVersion);
}

/**
 * A token whose person is not known (lost to a race between windows on 3 Dec
 * 2026): find out who it is before drawing the frame. Never draw the menu for
 * an unknown person: it hides every capability-gated page and reads as
 * features removed.
 */
/** Waits between automatic retries when the sign-in could not be checked. */
const RESTORE_RETRY_MS = [5_000, 15_000, 30_000, 60_000];

function RestoreUser() {
  const [state, setState] = useState<"checking" | "unreachable" | "failed">("checking");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    let timer: number | undefined;
    setState("checking");
    void restoreUser().then((r) => {
      if (!live || r === "ok" || r === "ended") return;
      setState(r);
      // A server error or a refusal to answer is not a sign-out: try again by
      // itself, more slowly each time, and let the person press Try Again.
      timer = window.setTimeout(() => setAttempt((n) => n + 1), RESTORE_RETRY_MS[Math.min(attempt, RESTORE_RETRY_MS.length - 1)]);
    });
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [attempt]);
  if (state === "checking" && attempt === 0) return <Loading label="Checking your sign-in" />;
  return (
    <div style={{ maxWidth: 560, margin: "64px auto", padding: "0 16px" }}>
      <Callout
        tone={state === "unreachable" ? "bad" : "warn"}
        action={watchAvailable() ? <Link to="/ops/server">Open Ops Server</Link> : undefined}
      >
        {state === "unreachable"
          ? "The main server is not answering, so your sign-in cannot be checked."
          : "Your sign-in could not be checked yet. Trying again."}
      </Callout>
      <div style={{ marginTop: 16 }}>
        <Button onClick={() => setAttempt((n) => n + 1)}>Try Again</Button>
      </div>
    </div>
  );
}

function RequireAuth({ children }: { children: ReactNode }) {
  useSession();
  const loc = useLocation();
  if (!session.token) return <Navigate to="/login" replace state={{ from: loc.pathname }} />;
  if (!hasUser()) return <RestoreUser />;
  return <Shell>{children}</Shell>;
}

export default function App() {
  useSession();
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/overview" element={<RequireAuth><Overview /></RequireAuth>} />
      <Route path="/tenants" element={<RequireAuth><Tenants /></RequireAuth>} />
      <Route path="/tenants/:slug" element={<RequireAuth><TenantDetail /></RequireAuth>} />
      <Route path="/plans" element={<RequireAuth><Plans /></RequireAuth>} />
      <Route path="/users" element={<RequireAuth><Users /></RequireAuth>} />
      <Route path="/roles" element={<RequireAuth><Roles /></RequireAuth>} />
      <Route path="/catalogue" element={<RequireAuth><Catalogue /></RequireAuth>} />
      <Route path="/integrations" element={<RequireAuth><Integrations /></RequireAuth>} />
      {/* AI vendor keys now live under Integrations → AI providers. */}
      <Route path="/ai-vendors" element={<Navigate to="/integrations" replace />} />
      {/* Error Command Center. The spec names the route /admin/error-center;
          on this app the host IS admin (platform-console is host-gated to
          admin.praxisls.com), so the /admin prefix is redundant here and the
          canonical path is /error-center. The prefixed form is kept as a
          redirect so links written against the spec still resolve. */}
      <Route path="/error-center" element={<RequireAuth><ErrorCenter /></RequireAuth>} />
      <Route path="/error-center/settings" element={<RequireAuth><ErrorCenterSettings /></RequireAuth>} />
      <Route path="/admin/error-center" element={<Navigate to="/error-center" replace />} />
      <Route path="/admin/error-center/settings" element={<Navigate to="/error-center/settings" replace />} />
      {/* Kaizen ops (INFRASTRUCTURE_PLAN §3). One route per question rather
          than one page with tabs: they are read at different moments, and a
          single route would run every set of queries on every visit. */}
      <Route path="/ops" element={<RequireAuth><OpsStatus /></RequireAuth>} />
      <Route path="/ops/performance" element={<RequireAuth><OpsPerformance /></RequireAuth>} />
      <Route path="/ops/backups" element={<RequireAuth><OpsBackups /></RequireAuth>} />
      <Route path="/ops/uptime" element={<RequireAuth><OpsUptime /></RequireAuth>} />
      <Route path="/ops/maintenance" element={<RequireAuth><OpsMaintenance /></RequireAuth>} />
      {/* Call health (Smart Comms PR-3): the ring-channel split and the
          transcript fallback count, which are the two promises that are
          invisible without a metric. */}
      <Route path="/ops/comms" element={<RequireAuth><OpsCommsCalls /></RequireAuth>} />
      <Route path="/ops/usage" element={<RequireAuth><OpsUsage /></RequireAuth>} />
      {/* Email Deliverability (SET-04, 10/12/2026): every organisation's sending
          domains, moved here from the tenant's Settings. Praxis only. */}
      <Route path="/ops/deliverability" element={<RequireAuth><OpsDeliverability /></RequireAuth>} />
      {/* Ops Server (doc/OPS_ADMIN_CONSOLE.md): read from the second server,
          so it opens WITHOUT a console session too, for someone who cannot
          sign in because the main server is down and holds a watch pass or a
          one-time link instead. The watch service checks the pass. */}
      {/* With a token but no known person (it cannot be checked while the
          main server is down), the standalone page, not the frame: through
          RequireAuth this link would loop back to "cannot be checked". */}
      <Route path="/ops/server" element={session.token && hasUser() ? <RequireAuth><OpsServer /></RequireAuth> : <OpsServerStandalone />} />
      {/* The catalogue of the console's building blocks, not in the navigation. */}
      <Route path="/building-blocks" element={<RequireAuth><BuildingBlocks /></RequireAuth>} />
      <Route path="/audit" element={<RequireAuth><Audit /></RequireAuth>} />
      {/* Your own sign-in (password, Quick PIN): opened from the account menu, not the navigation. */}
      <Route path="/my-security" element={<RequireAuth><MySecurity /></RequireAuth>} />
      <Route path="/support" element={<RequireAuth><Support /></RequireAuth>} />
      <Route path="/help-videos" element={<RequireAuth><HelpVideos /></RequireAuth>} />
      <Route path="/reference-library" element={<RequireAuth><ReferenceLibrary /></RequireAuth>} />
      <Route path="/feedback" element={<RequireAuth><Feedback /></RequireAuth>} />
      {/* Purge (PRG-01 to PRG-04). The CEO's Approve link opens WITHOUT a
          console session: the token in the link is the credential. */}
      <Route path="/purge" element={<RequireAuth><Purge /></RequireAuth>} />
      <Route path="/purge/new" element={<RequireAuth><NewPurge /></RequireAuth>} />
      <Route path="/purge/requests/:id" element={<RequireAuth><PurgeRequest /></RequireAuth>} />
      <Route path="/purge/approve/:token" element={<ApprovePurge />} />
      <Route path="*" element={<Navigate to={session.token ? "/overview" : "/login"} replace />} />
    </Routes>
  );
}
