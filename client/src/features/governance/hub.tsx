/**
 * Governance & Security: one area under Configure, five tabs (owner decision,
 * 4 Dec 2026).
 *
 *   Approvals    what is waiting on a decision
 *   Approval Chains  who decides what, in order (tab key `workflows`, so
 *                    old links still land on it)
 *   Users        people, and one page per person with everything they can do
 *   Roles        roles, and one page per role: its access and hidden fields
 *   Audit Ledger the record of every security-critical act
 *
 * It was two areas. Governance was a card grid over four standalone screens
 * (Approvals, Workflows, Audit Ledger, Notifications), and Security & Access
 * had nine tabs. The owner cut the Permission Matrix, Capabilities and the
 * Overview (their jobs moved onto the person and role pages), folded Field
 * Visibility into each role and Sessions into each person, moved Scopes to
 * People & HR as Organisation, and moved Notifications and My Security to My
 * Workspace, because they are about the person signed in. What was left was
 * two tabs, too few to be an area, so they joined Governance.
 *
 * Every old address still opens the right place: app.tsx redirects /security,
 * /security/<tab>, /approvals, /workflows, /audit and /notifications.
 *
 * A person who holds only some of these modules sees only those tabs
 * (TabbedHub asks route-access), so an approver opening this area sees
 * Approvals and nothing an administrator would.
 */
import { TabbedHub } from "@/components/tabbed-hub";
import { hubTabs } from "@/app/layout/areas";
import { ApprovalsPage } from "./approvals";
import { ApprovalChainsPage } from "./approval-chains";
import { AuditPage } from "./audit";
import { UsersPage } from "@/features/security/users";
import { RolesPage } from "@/features/security/roles";

const TABS = hubTabs("/governance", {
  approvals: ApprovalsPage,
  workflows: ApprovalChainsPage,
  users: UsersPage,
  roles: RolesPage,
  audit: AuditPage,
});

export function GovernanceHub() {
  return <TabbedHub eyebrow="Governance & Security" basePath="/governance" tabs={TABS} />;
}

export default GovernanceHub;
