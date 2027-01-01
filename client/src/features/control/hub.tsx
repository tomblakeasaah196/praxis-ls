/**
 * Control: one Configure section in place of three (Configure review Q1,
 * CFG-01, 10/12/2026).
 *
 *   Overview          documents, flags, approvals and AI spend at a glance
 *   Approvals         what is waiting on a decision
 *   Approval Chains   who approves what, in which order
 *   Compliance Flags  what a client, supplier or record is missing
 *   Users             people, and one page per person with what they can do
 *   Roles             roles, and one page per role
 *   Portal Access     who outside the company can sign in: clients, auditors
 *   Audit Log         who did what, and when
 *   AI Control        what Praxis AI cost this month, and its budget
 *
 * Daily work first, on the owner's word. It replaced Vault & Compliance (whose
 * Documents tab became the Library, CFG-07), Governance & Security and AI
 * Control. Every old address still opens the right place: app.tsx redirects
 * /vault, /governance and /ai-control tab by tab.
 *
 * Each tab keeps the module that gated it before the merge, so a person who
 * holds only some of them sees only those tabs (TabbedHub asks route-access).
 * Approvals also opens for anybody with something to decide, holding nothing in
 * Security & Access (APP-52, 01/01/2027; `opensToDecide` in route-access): a
 * Finance head on payroll, an accountant on payment requests. Each reads only
 * what they can answer, the same items as My Workspace, Awaiting Me. AI Control
 * is dropped when AI is off for the tenant.
 */
import { Navigate, useParams } from "react-router-dom";
import { TabbedHub } from "@/components/tabbed-hub";
import { hubTabs } from "@/app/layout/areas";
import { useAiEnabled } from "@/components/ai-actions";
import { menuName } from "@/lib/i18n";
import { ApprovalsPage } from "@/features/governance/approvals";
import { ApprovalChainsPage } from "@/features/governance/approval-chains";
import { AuditPage } from "@/features/governance/audit";
import { UsersPage } from "@/features/security/users";
import { RolesPage } from "@/features/security/roles";
import { PortalAccessPage } from "@/features/portal/portal-access";
import { ComplianceFlagsPage } from "@/features/vault/compliance-flags";
import { AiControlPage } from "@/features/ai-control/pages";
import { ControlOverview } from "./overview";

const TABS = hubTabs("/control", {
  overview: ControlOverview,
  approvals: ApprovalsPage,
  "approval-chains": ApprovalChainsPage,
  "compliance-flags": ComplianceFlagsPage,
  users: UsersPage,
  roles: RolesPage,
  "portal-access": PortalAccessPage,
  audit: AuditPage,
  ai: AiControlPage,
});
const WITHOUT_AI = TABS.filter((t) => t.key !== "ai");

export function ControlHub() {
  const aiEnabled = useAiEnabled();
  const { section } = useParams();
  // With AI off for the tenant there is nothing to govern, so the tab goes and
  // a direct link to it lands on the section's first tab this reader may open
  // (TabbedHub picks it) rather than on a blank page.
  // @access:open a redirect, not an offer: the hub then opens only a tab the reader holds.
  if (!aiEnabled && section === "ai") return <Navigate to="/control" replace />;
  return (
    <TabbedHub eyebrow={menuName("Control")} basePath="/control" tabs={aiEnabled ? TABS : WITHOUT_AI} />
  );
}

export default ControlHub;
