import { Navigate } from "react-router-dom";
import { TabbedHub } from "@/components/tabbed-hub";
import { hubTabs } from "@/app/layout/areas";
import { useAiEnabled } from "@/components/ai-actions";
import { AiOverviewPage, AiSettingsPage } from "./pages";

export function AiControlHub() {
  // AI Control governs AI features; with AI off for the tenant there's nothing to
  // manage here, so a direct URL redirects home (the nav entry is hidden too).
  if (!useAiEnabled()) return <Navigate to="/" replace />;
  return (
    <TabbedHub
      eyebrow="AI Control"
      basePath="/ai-control"
      // Two pages since 3 Dec 2026 (tracker I-08): the month's spend against
      // the budget, and the budget. Who may use Praxis AI is role permissions.
      tabs={hubTabs("/ai-control", {
        overview: AiOverviewPage,
        settings: AiSettingsPage,
      })}
    />
  );
}
