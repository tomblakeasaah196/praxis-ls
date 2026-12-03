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
import { OpsUsage } from "@/features/ops/OpsUsage";
import { OpsServer, OpsServerStandalone } from "@/features/ops/OpsServer";
import { BuildingBlocks } from "@/features/BuildingBlocks";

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
function RestoreUser() {
  const [state, setState] = useState<"checking" | "unreachable">("checking");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setState("checking");
    void restoreUser().then((r) => {
      if (live && r === "unreachable") setState("unreachable");
    });
    return () => {
      live = false;
    };
  }, [attempt]);
  if (state === "checking") return <Loading label="Checking your sign-in" />;
  return (
    <div style={{ maxWidth: 560, margin: "64px auto", padding: "0 16px" }}>
      <Callout tone="bad" action={watchAvailable() ? <Link to="/ops/server">Open Ops Server</Link> : undefined}>
        The main server is not answering, so your sign-in cannot be checked.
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
      {/* Ops Server (doc/OPS_ADMIN_CONSOLE.md): read from the second server,
          so it opens WITHOUT a console session too, for someone who cannot
          sign in because the main server is down and holds a watch pass or a
          one-time link instead. The watch service checks the pass. */}
      <Route path="/ops/server" element={session.token ? <RequireAuth><OpsServer /></RequireAuth> : <OpsServerStandalone />} />
      {/* The catalogue of the console's building blocks, not in the navigation. */}
      <Route path="/building-blocks" element={<RequireAuth><BuildingBlocks /></RequireAuth>} />
      <Route path="/audit" element={<RequireAuth><Audit /></RequireAuth>} />
      <Route path="/support" element={<RequireAuth><Support /></RequireAuth>} />
      <Route path="*" element={<Navigate to={session.token ? "/overview" : "/login"} replace />} />
    </Routes>
  );
}
