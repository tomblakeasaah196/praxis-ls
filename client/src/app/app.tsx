import { lazy, Suspense } from "react";
import type { ComponentType } from "react";
import { useLang, tr } from "@/lib/i18n";
import { Routes, Route, Navigate, useLocation, useParams } from "react-router-dom";
import { KeepQueryRedirect } from "./keep-query-redirect";
import { movedTarget } from "./moved-target";
import { RequireAuth } from "@/app/auth/require-auth";
import { useAuth } from "@/app/auth/auth-context";
import { CommsLive } from "@/features/comms/comms-live";
import { AppShell } from "@/app/layout/app-shell";
import { NavTrailProvider } from "@/app/layout/nav-trail-provider";
import { ShellProvider } from "@/app/layout/shell-providers";
import { LandingPage } from "@/features/landing/landing-page";
import { StaffLock } from "@/app/staff-lock";
import { BootGate } from "@/app/boot-gate";
import { PwaLayer } from "@/components/pwa/pwa-layer";
import { MaintenanceBanner } from "@/components/maintenance-banner";
import { UserAppearanceSync } from "@/app/branding/user-appearance-sync";
import { Spinner } from "@/components/ui/states";
import { ConnectionLost } from "@/components/connection/connection-lost";
import { useConnection } from "@/lib/connection";
import { tokenStore } from "@/lib/token-store";
import { withChunkReload } from "@/lib/chunk-reload";

/**
 * ROUTE-LEVEL CODE SPLITTING (audit F16 / Phase 4 — "62 routes in one entry
 * bundle"). Every screen below is a dynamic import, so Rollup derives one chunk
 * per screen from the real module graph.
 *
 * This replaces the hand-written `feature-*` buckets that used to live in
 * vite.config.ts. Those buckets were a partition drawn by hand over a graph that
 * has cross-area edges (finance/pages.tsx imports from sales/ui.tsx, and so on),
 * so they went circular — settings → hr → wms → fleet → settings — and a
 * circular chunk graph serves a blank page. Dynamic imports cannot do that:
 * Rollup's own chunking is acyclic by construction, and adding a feature area
 * now needs no build-config change at all.
 *
 * EAGER on purpose, and only these:
 *   BootGate / PwaLayer / RequireAuth / AppShell — the shell itself; splitting
 *     it would only add a round trip in front of every route.
 *   LandingPage — the login screen. It is the cold-start destination for every
 *     unauthenticated visit, so making it lazy puts a second network round trip
 *     in front of first paint, which is the one place that cost is felt.
 */

/**
 * React.lazy only understands a `default` export; every screen here is a named
 * one. The `M extends { [P in K]: ComponentType }` constraint is what makes this
 * safe — a renamed or misspelled export fails `tsc -b` rather than resolving to
 * `undefined` and blanking the route at navigation time.
 */
function lazyNamed<K extends string, M extends { [P in K]: ComponentType }>(
  load: () => Promise<M>,
  name: K,
) {
  // Wrapped so a chunk that no longer exists — the normal state of any tab that
  // was open across a deploy — reloads to the current build instead of showing
  // "This screen couldn't be displayed". See lib/chunk-reload.ts.
  return lazy(
    withChunkReload(() => load().then((m) => ({ default: m[name] }))),
  );
}

const ResetPasswordPage = lazyNamed(
  () => import("@/features/auth/reset-password-page"),
  "ResetPasswordPage",
);
// The stranger-facing surfaces — the marketing site (/public/*) and the external
// portal (/portal/*) — used to be lazy routes in THIS app. They are now their own
// application (public-web/), served on the same origin by src/server.js. Two
// implementations of one URL is how a visitor ends up on whichever copy their
// cache happens to hold, so the copies here are gone rather than deprecated.
//
// What stays below is deliberately NOT part of that move: verification and
// signing are stranger-facing too, but they belong to the vault, are reached from
// a printed QR or a one-time token, and were never part of the marketing site.
//
// The verification portal. Two routes, one component: `/v/:code` is what a
// printed QR resolves to, `/verify` is the manual-entry form for someone
// reading the code off the page (or down a phone line).
const VerifyPage = lazyNamed(() => import("@/features/public/verify-page"), "VerifyPage");
// The public signing page. `/sign/:token`, and short for the same reason `/v`
// is: the link is read off a phone screen and occasionally typed.
const SignPage = lazyNamed(() => import("@/features/public/sign-page"), "SignPage");
// The secure-link viewer. `/s/:token` is minted by `POST /mail/secure-links`
// and pasted into email; short for the same reason as the two above.
const SecureLinkPage = lazyNamed(
  () => import("@/features/public/secure-link-page"),
  "SecureLinkPage",
);
const PageNotFound = lazyNamed(() => import("@/features/access/page-not-found"), "PageNotFound");
// The public legal pages. Google's OAuth consent screen (Gmail) links to both,
// and its verification review reads the privacy policy — see legal-content.ts.
const PrivacyPage = lazyNamed(() => import("@/features/legal/legal-page"), "PrivacyPage");
const TermsPage = lazyNamed(() => import("@/features/legal/legal-page"), "TermsPage");
/**
 * Settings → Client support was retired when client management moved into the
 * Client 360: a client's onboarding checklist is its Portal tab, the
 * conversations are Comms › Clients, and every client's uploads waiting for
 * review are the Clients list's "To review". The staff alert for a client's
 * message used to link here with `?client=&thread=`, so those two carry over
 * to the conversation they meant.
 */
function ClientSupportRedirect() {
  const { search } = useLocation();
  const from = new URLSearchParams(search);
  const to = new URLSearchParams();
  for (const k of ["client", "thread"]) {
    const v = from.get(k);
    if (v) to.set(k, v);
  }
  const q = to.toString();
  return <Navigate to={`/comms/clients${q ? `?${q}` : ""}`} replace />;
}
/**
 * Where each Security & Access tab went (4 Dec 2026). The area joined
 * Governance as Governance & Security, three tabs were cut because their job
 * moved onto the person and role pages, two were folded into them, Scopes
 * became Organisation under People & HR, and My Security moved to My
 * Workspace. Bookmarks, ⌘K history and links in old emails keep working, with
 * their query string (`/security/users?provision=<id>` still provisions).
 */
const SECURITY_MOVED: Record<string, string> = {
  overview: "/control/users",
  users: "/control/users",
  roles: "/control/roles",
  permissions: "/control/roles",
  capabilities: "/control/users",
  "field-visibility": "/control/roles",
  sessions: "/control/users",
  scopes: "/hr/organisation",
  "my-security": "/workspace/my-security",
};
function SecurityMovedRedirect() {
  const { section } = useParams();
  return <KeepQueryRedirect to={SECURITY_MOVED[section || ""] || "/control/users"} />;
}
/**
 * Where each tab of the three merged areas went (Configure review, 10/12/2026).
 * Vault & Compliance, Governance & Security and AI Control became Control
 * (CFG-01); Documents became the Library (CFG-07); Reports went because Praxis
 * AI makes a report on request (CFG-02); Signatures went because signing is My
 * Workspace › My Signature and the reference lookup is the Library's search
 * (CFG-03). Every old address lands somewhere real, query string kept, so a
 * `?focus=` in a bell, an email or the AI's answer still opens its record.
 */
const VAULT_MOVED: Record<string, string> = {
  overview: "/control/overview",
  documents: "/library/documents",
  "compliance-flags": "/control/compliance-flags",
  signatures: "/library/documents",
  reports: "/ai",
  reconciliation: "/control/overview",
};
const GOVERNANCE_MOVED: Record<string, string> = {
  approvals: "/control/approvals",
  workflows: "/control/approval-chains",
  users: "/control/users",
  roles: "/control/roles",
  audit: "/control/audit",
};
// The AI settings are a window on the one AI Control page now (AI-01).
const AI_CONTROL_MOVED: Record<string, string> = {
  overview: "/control/ai",
  settings: "/control/ai?settings=open",
};
/**
 * Where each Finance tab went when Finance split into Billing, Payments,
 * Accounting and Treasury (Transact restructure §3.3, TRX-28). Receivables is
 * the Ageing view of Invoices. A bookmark, a bell, an email or a document link
 * written before the move lands on the same screen: the query string is kept,
 * and an id after the section (`/finance/invoices/<id>`) becomes `?focus=<id>`,
 * which each of these lists reads to open the record.
 */
const FINANCE_MOVED: Record<string, string> = {
  invoices: "/billing/invoices",
  proformas: "/billing/proformas",
  receivables: "/billing/invoices?view=ageing",
  "credit-notes": "/billing/credit-notes",
  journals: "/accounting/journals",
  "chart-of-accounts": "/accounting/chart-of-accounts",
  statements: "/accounting/statements",
  tax: "/accounting/tax",
  assets: "/accounting/assets",
  debt: "/treasury/financing",
  "office-expenses": "/payments/outflows",
};
function FinanceMovedRedirect() {
  const { section, "*": rest } = useParams();
  const to = FINANCE_MOVED[section || ""] || "/billing/invoices";
  return <KeepQueryRedirect to={movedTarget(to, rest, "focus")} />;
}
/** A whole address moved: `/costing/cash-requests/<id>` to `/payments/requests/<id>`. */
function SubpathRedirect({ to, idAs }: { to: string; idAs: "path" | "focus" }) {
  const { "*": rest } = useParams();
  return <KeepQueryRedirect to={movedTarget(to, rest, idAs)} />;
}
function SupportingBillsMoved() {
  const { id } = useParams();
  return <Navigate to={`/billing/invoices/${id}?tab=bills`} replace />;
}
function MovedSectionRedirect({
  moved,
  fallback,
}: {
  moved: Record<string, string>;
  fallback: string;
}) {
  const { section } = useParams();
  return <KeepQueryRedirect to={moved[section || ""] || fallback} />;
}
const DashboardPage = lazyNamed(
  () => import("@/features/dashboard"),
  "DashboardPage",
);
const HelpPage = lazyNamed(
  () => import("@/features/help/help-page"),
  "HelpPage",
);
const VideoLibraryPage = lazyNamed(
  () => import("@/features/help/video-library"),
  "VideoLibraryPage",
);
const VideoPlayerPage = lazyNamed(
  () => import("@/features/help/video-player"),
  "VideoPlayerPage",
);
const SupportPage = lazyNamed(
  () => import("@/features/support/support-page"),
  "SupportPage",
);
const WorkspaceHub = lazyNamed(
  () => import("@/features/workspace/hub"),
  "WorkspaceHub",
);
const WorkspaceEntry = lazyNamed(
  () => import("@/features/workspace/legacy-route"),
  "WorkspaceEntry",
);
const DocumentPage = lazyNamed(
  () => import("@/components/document-view"),
  "DocumentPage",
);

// Hubs — one chunk each, which is also one feature area each.
// Control: Vault & Compliance, Governance & Security and AI Control as one
// area (CFG-01, 10/12/2026).
const ControlHub = lazyNamed(
  () => import("@/features/control/hub"),
  "ControlHub",
);
const Outbound360Page = lazyNamed(
  () => import("@/features/wms/outbound-360"),
  "Outbound360Page",
);
const Inventory360Page = lazyNamed(
  () => import("@/features/wms/inventory-360"),
  "Inventory360Page",
);
const Inbound360Page = lazyNamed(
  () => import("@/features/wms/inbound-360"),
  "Inbound360Page",
);
const CycleCount360Page = lazyNamed(
  () => import("@/features/wms/cycle-count-360"),
  "CycleCount360Page",
);
const AppraisalReviewPage = lazyNamed(
  () => import("@/features/hr/appraisal-review"),
  "AppraisalReviewPage",
);
const ProcedurePage = lazyNamed(
  () => import("@/features/hr/procedure-page"),
  "ProcedurePage",
);
const DisciplineCasePage = lazyNamed(
  () => import("@/features/hr/discipline-case"),
  "DisciplineCasePage",
);
const Dispatch360Page = lazyNamed(
  () => import("@/features/fleet/dispatch-360"),
  "Dispatch360Page",
);
const WorkOrder360Page = lazyNamed(
  () => import("@/features/fleet/work-order-360"),
  "WorkOrder360Page",
);
const FleetHub = lazyNamed(() => import("@/features/fleet/hub"), "FleetHub");
const WarehouseHub = lazyNamed(
  () => import("@/features/wms/hub"),
  "WarehouseHub",
);
const HrHub = lazyNamed(() => import("@/features/hr/hub"), "HrHub");
// One payroll run on its own page (14790): opened from Run History and from
// the Current Run tab's cards, and linkable from the ledger and approvals.
const PayrollRunPage = lazyNamed(
  () => import("@/features/hr/payroll-run"),
  "PayrollRunPage",
);
// Contract 360 — the page a contract is drafted on. Its own chunk: it carries
// the rich text editor, which nothing else in the HR hub needs.
const ContractPage = lazyNamed(
  () => import("@/features/hr/contract-page"),
  "ContractPage",
);
// Contracts › Configure (14830): the company's wording per kind and language.
// Same chunk reasoning as the 360: it carries the clause editor.
const ContractConfigurePage = lazyNamed(
  () => import("@/features/hr/contract-configure"),
  "ContractConfigurePage",
);
// Candidate 360 (14760): the CV beside notes, interviews, mail and documents.
// Its own chunk for the same reason: the rich text editor and pdf.js.
// A training session on its own page (4 Dec 2026): details and every participant.
const TrainingSessionPage = lazyNamed(
  () => import("@/features/hr/training-session-page"),
  "TrainingSessionPage",
);
const CandidatePage = lazyNamed(
  () => import("@/features/hr/candidate-page"),
  "CandidatePage",
);
// Empower › Leave › the settings button: company defaults and personal allowances.
const LeaveSettingsPage = lazyNamed(
  () => import("@/features/hr/leave-settings"),
  "LeaveSettingsPage",
);
// Employee bulk import: the template, the preview of every change, the load.
const ImportEmployeesPage = lazyNamed(
  () => import("@/features/hr/import-employees"),
  "ImportEmployeesPage",
);
// Finance split into four Transact areas (doc/TRANSACT_RESTRUCTURE_ENGINEERING_GUIDE.md
// §3, TRX-20). The old /finance addresses redirect (FINANCE_MOVED).
const BillingHub = lazyNamed(
  () => import("@/features/finance/billing-hub"),
  "BillingHub",
);
const Invoice360Page = lazyNamed(
  () => import("@/features/finance/invoice-360"),
  "Invoice360Page",
);
const CreditNote360Page = lazyNamed(
  () => import("@/features/finance/credit-note-360"),
  "CreditNote360Page",
);
const Receipt360Page = lazyNamed(() => import("@/features/finance/receipt-360"), "Receipt360Page");
const Transfer360Page = lazyNamed(() => import("@/features/finance/transfer-360"), "Transfer360Page");
const Asset360Page = lazyNamed(() => import("@/features/finance/asset-360"), "Asset360Page");
const PaymentsHub = lazyNamed(
  () => import("@/features/finance/payments-hub"),
  "PaymentsHub",
);
const AccountingHub = lazyNamed(
  () => import("@/features/finance/accounting-hub"),
  "AccountingHub",
);
const TreasuryHub = lazyNamed(
  () => import("@/features/finance/treasury-hub"),
  "TreasuryHub",
);
const SalesHub = lazyNamed(() => import("@/features/sales/hub"), "SalesHub");
// The Lead 360 on its own page (lean revamp PR 3), and the two resolvers that
// keep old request and opportunity links opening the request on its company.
const LeadRecordPage = lazyNamed(
  () => import("@/features/sales/lead-360"),
  "LeadRecordPage",
);
const RequestLinkPage = lazyNamed(
  () => import("@/features/sales/old-links"),
  "RequestLinkPage",
);
const OpportunityLinkPage = lazyNamed(
  () => import("@/features/sales/old-links"),
  "OpportunityLinkPage",
);
const ProposalLinkPage = lazyNamed(
  () => import("@/features/sales/old-links"),
  "ProposalLinkPage",
);
// The quotation editor and the templates screen (lean revamp PR 6, §3.4, §3.5).
const QuotationEditorPage = lazyNamed(
  () => import("@/features/commercial/quotation-editor"),
  "QuotationEditorPage",
);
// Mail conversion landings (§7.7) — one module, so the six share a chunk.
const LeadNewPage = lazyNamed(
  () => import("@/features/comms/inbox/work/convert-pages"),
  "LeadNewPage",
);
const QuoteRequestNewPage = lazyNamed(
  () => import("@/features/comms/inbox/work/convert-pages"),
  "QuoteRequestNewPage",
);
const Enquiry360Page = lazyNamed(() => import("@/features/sales/enquiry-360"), "Enquiry360Page");
const ExtraChargeSimulationPage = lazyNamed(() => import("@/features/commercial/extra-charge-simulation-360"), "ExtraChargeSimulationPage");
const EnquiryNewPage = lazyNamed(
  () => import("@/features/comms/inbox/work/convert-pages"),
  "EnquiryNewPage",
);
const TicketNewPage = lazyNamed(
  () => import("@/features/comms/inbox/work/convert-pages"),
  "TicketNewPage",
);
const TaskNewPage = lazyNamed(
  () => import("@/features/comms/inbox/work/convert-pages"),
  "TaskNewPage",
);
const PurchaseRequisitionNewPage = lazyNamed(
  () => import("@/features/comms/inbox/work/convert-pages"),
  "PurchaseRequisitionNewPage",
);
// The document library, its own area after Master Data (CFG-07).
const LibraryHub = lazyNamed(() => import("@/features/library/hub"), "LibraryHub");
const OperationsHub = lazyNamed(
  () => import("@/features/operations/hub"),
  "OperationsHub",
);
// The operations file 360. Its own route, and its own chunk: it is the screen a
// file reference in an email has to be able to point at, and it is not on the
// path of anyone who only opened the hub.
const OperationFile360Page = lazyNamed(
  () => import("@/features/operations/file-360"),
  "OperationFile360Page",
);
// The transit order and delivery note 360s, for the same reason: an OT number
// and a delivery-note reference are what a broker, a client and a driver refer
// to those documents by, so each has to be something you can send.
const SupplierInvoice360Page = lazyNamed(
  () => import("@/features/procurement/supplier-invoice-360"),
  "SupplierInvoice360Page",
);
const PurchaseRequest360Page = lazyNamed(
  () => import("@/features/procurement/purchase-request-360"),
  "PurchaseRequest360Page",
);
const GoodsReceipt360Page = lazyNamed(
  () => import("@/features/procurement/goods-receipt-360"),
  "GoodsReceipt360Page",
);
const PurchaseOrder360Page = lazyNamed(
  () => import("@/features/procurement/purchase-order-360"),
  "PurchaseOrder360Page",
);
const TransitOrder360Page = lazyNamed(
  () => import("@/features/operations/transit-order-360"),
  "TransitOrder360Page",
);
const DeliveryNote360Page = lazyNamed(
  () => import("@/features/operations/delivery-note-360"),
  "DeliveryNote360Page",
);
const CostingHub = lazyNamed(
  () => import("@/features/costing/hub"),
  "CostingHub",
);
const Loan360Page = lazyNamed(
  () => import("@/features/finance/financing/loan-360"),
  "Loan360Page",
);
const CashRequest360Page = lazyNamed(
  () => import("@/features/costing/cash-request-360"),
  "CashRequest360Page",
);
const CashAdvance360Page = lazyNamed(
  () => import("@/features/costing/cash-advance-360"),
  "CashAdvance360Page",
);
const CostingSheet360Page = lazyNamed(
  () => import("@/features/costing/costing-sheet-360"),
  "CostingSheet360Page",
);
const ProcurementHub = lazyNamed(
  () => import("@/features/procurement/hub"),
  "ProcurementHub",
);
// The assistant's own screen. Its own chunk, and a big one (the three panes, the
// canvas, the table view) — which is exactly why it must not be bundled with the
// drawer: the drawer is mounted on every screen in the product, and it stays
// small by handing the heavy surface off to this route.
const AiWorkspace = lazyNamed(
  () => import("@/features/ai/workspace"),
  "AiWorkspace",
);
const CommsHub = lazyNamed(() => import("@/features/comms/hub"), "CommsHub");
const SettingsHub = lazyNamed(
  () => import("@/features/settings/settings-hub"),
  "SettingsHub",
);
const MasterDataPage = lazyNamed(
  () => import("@/features/masterdata/master-data-page"),
  "MasterDataPage",
);
const ImportClientsPage = lazyNamed(
  () => import("@/features/masterdata/import-parties"),
  "ImportClientsPage",
);
const ImportSuppliersPage = lazyNamed(
  () => import("@/features/masterdata/import-parties"),
  "ImportSuppliersPage",
);
const EntityDossierPage = lazyNamed(
  () => import("@/features/masterdata/entity-360"),
  "EntityDossierPage",
);
// Treasury account 360 — deep-linkable so an invoice footer, a payment receipt,
// or a compliance alert can drop the user straight into the account's dossier.
const TreasuryDossierPage = lazyNamed(
  () => import("@/features/master/treasury"),
  "TreasuryDossierPage",
);

// Settings leaf editors that are not tabs of Settings & Admin (settings-hub.tsx).
const WebsitePageCardPage = lazyNamed(
  () => import("@/features/settings/website-page-card"),
  "WebsitePageCardPage",
);
const WebsiteOldPageRedirect = lazyNamed(
  () => import("@/features/settings/website-page-card"),
  "WebsiteOldPageRedirect",
);
const WebsiteCopyPage = lazyNamed(
  () => import("@/features/settings/website-copy"),
  "WebsiteCopyPage",
);
const WebsiteInsightsPage = lazyNamed(
  () => import("@/features/settings/website-insights"),
  "WebsiteInsightsPage",
);
const WebsiteThemePage = lazyNamed(
  () => import("@/features/settings/website-theme"),
  "WebsiteThemePage",
);
const WebsiteAboutPage = lazyNamed(
  () => import("@/features/settings/website-about"),
  "WebsiteAboutPage",
);
const WebsitePartnersPage = lazyNamed(
  () => import("@/features/settings/website-partners"),
  "WebsitePartnersPage",
);
const WebsiteSocialPage = lazyNamed(
  () => import("@/features/settings/website-social"),
  "WebsiteSocialPage",
);
const WebsiteDocumentsPage = lazyNamed(
  () => import("@/features/settings/website-documents"),
  "WebsiteDocumentsPage",
);
const WebsiteInsightEditorPage = lazyNamed(
  () => import("@/features/settings/website-insight-editor"),
  "WebsiteInsightEditorPage",
);

/**
 * Fallback for the routes that render OUTSIDE the shell (reset-password, the
 * client portal). Inside the shell the boundary lives next to `<Outlet />` in
 * app-shell.tsx, so the nav and topbar stay on screen and the fallback is a
 * PageSkeleton in the content column rather than a bare spinner.
 *
 * In practice this is rarely seen: BrowserRouter runs with `v7_startTransition`
 * (main.tsx), so React keeps the current screen painted while the next route's
 * chunk arrives instead of flashing a fallback on every navigation.
 */
function RouteFallback() {
  return (
    <div
      className="flex min-h-screen items-center justify-center"
      role="status"
      aria-label={tr("Loading page")}
    >
      <Spinner />
      <span className="sr-only">{tr("Loading…")}</span>
    </div>
  );
}

/**
 * The always-on offline page. Whenever the app is offline AND has no
 * authenticated session to render, this shows the crafted `ConnectionLost` panel
 * — with the opt-in "Beat the downtime" puzzle — in place of the routes.
 *
 * WHY IT GUARDS THE ROUTES RATHER THAN LIVING IN THE LOGIN. A cold reload while
 * offline can't verify the session, so the user is momentarily "anonymous" and
 * the router would send them to a login they cannot complete offline (the exact
 * behaviour reported: connection drops, reload, and the branded workspace is
 * replaced by a login). Catching it here means the offline page shows for every
 * unauthenticated-offline state — boot, a genuine sign-in, a portal — not just
 * one screen.
 *
 * WHY AN AUTHENTICATED USER IS NEVER COVERED. Their running screens stay
 * mounted, and each one already handles its own offline in place (ScreenError →
 * ConnectionLost) alongside the top pill. Taking the whole app over would hide a
 * half-filled form to explain why it can't be saved — the one move the offline
 * design forbids. So the takeover is strictly for the "nothing to protect yet"
 * states.
 *
 * The brand it wears is the tenant's: appearance-cache repaints the cached
 * colours/name and the service worker serves the cached logo, so this is the
 * tenant's offline page, not the vendor's.
 */
function OfflineBootGate({ children }: { children: React.ReactNode }) {
  const { status } = useAuth();
  const { status: conn } = useConnection();

  // "locked" is an authenticated user's app under the lock screen: it stays
  // mounted (their unsaved work is in it) exactly like "authed".
  const signedIn = status === "authed" || status === "locked";
  if (conn === "unreachable" && !signedIn) {
    return (
      <div className="grid min-h-screen place-items-center p-4">
        <ConnectionLost what={tr("Your workspace")} className="w-full max-w-lg" />
      </div>
    );
  }

  // Reconnected, but the session is still being re-verified (auth-context re-runs
  // the token exchange on the same reconnect signal). Hold a spinner for that
  // beat rather than flashing the login on the way back to the screen the user
  // was on. Only while a refresh token is actually present — a signed-out user
  // has nothing to wait for and falls straight through to the login.
  if (conn === "online" && !signedIn && tokenStore.getRefresh()) {
    return (
      <div
        className="grid min-h-screen place-items-center"
        role="status"
        aria-label={tr("Reconnecting")}
      >
        <Spinner />
        <span className="sr-only">{tr("Reconnecting…")}</span>
      </div>
    );
  }

  return <>{children}</>;
}


export function App() {
  useLang();
  const { user } = useAuth();
  return (
    <BootGate>
      <PwaLayer />
      {/* WS-M1. ABOVE <Routes> so it renders on /login too: during a fleet-wide
          window the people who most need the message are the ones staring at a
          login screen wondering why nothing works. Its endpoint is
          unauthenticated for the same reason. */}
      <MaintenanceBanner />
      {/* Renders nothing. Sits here because it needs BOTH auth (for the token)
          and branding (to paint) — BrandingProvider is above AuthProvider in
          main.tsx, so this is the highest point where both are readable. */}
      <UserAppearanceSync />
      {/* The lock screen. Here, above the routes, because it covers whatever
          route is showing and must outlive it: the app underneath stays
          mounted, blurred and inert, until the right person signs back in. It
          never covers a page a stranger reads (staff-lock.tsx). */}
      <StaffLock />
      {/* The crafted offline page stands in for the routes whenever we're offline
          without a session to show — see OfflineBootGate. PwaLayer above stays
          mounted OUTSIDE it, so the connection monitor keeps probing and the pill
          keeps working while the gate is up. */}
      <OfflineBootGate>
        <Suspense fallback={<RouteFallback />}>
          <Routes>
            <Route path="/login" element={<LandingPage />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />

            {/* The external portal and the marketing site are served from
            public-web/ now (src/server.js mounts them on this same origin), so
            their routes are not declared here any more. Removing them rather
            than leaving them behind a flag is the point: while both existed, which
            one a visitor got depended on this app's service worker cache, and the
            copy it held was the older one — a wrong page that looked right.

            The staff side of the portal is unaffected and stays in this app:
            a client's portal users and onboarding are its Client 360 (Portal
            tab), and every client and auditor login is Control > Portal
            Access. */}

            {/* The verification portal. Deliberately NOT under `/public/*`,
            which every other stranger-facing surface uses — and the exception
            is measured, not stylistic. This path is printed inside a QR that
            has 22mm to live in and has to survive a photocopier and a phone
            camera in a badly-lit warehouse. At `/v/{12-char code}` the URL is
            40 characters and the symbol needs 33 modules — 0.67mm each; under
            a `/public/verify/` prefix it is 52 characters, which costs a whole
            QR version and drops to 0.59mm, and the original long-token design
            sat at 0.49mm, right on the threshold a phone needs before anything
            touched it (SIGNATURE_ENGINEERING_GUIDE §3.7).

            Lengthening this path degrades a printed artefact that cannot be
            re-issued, so it does not move to match a naming convention.

            Outside RequireAuth and outside AppShell like the rest: the visitor
            is a customs officer or an accounts clerk with no account, and the
            shell would put a LIVE/TEST toggle and a copilot in front of them
            while firing authenticated requests on mount. */}
            <Route path="/v/:code" element={<VerifyPage />} />
            <Route path="/verify" element={<VerifyPage />} />

            {/* The signing page. Outside RequireAuth and outside AppShell like
            the portal: the counterparty is a stranger on a phone with no
            account, and the shell would put a LIVE/TEST toggle and a copilot in
            front of them while firing authenticated requests on mount.

            The token in the URL is the party's minted signing credential and
            the ONLY thing the endpoint accepts — never an internal id, because
            ids appear in staff URLs and logs and accepting one here would make
            every internal identifier a signing credential. */}
            <Route path="/sign/:token" element={<SignPage />} />

            {/* The secure-link viewer. Outside RequireAuth and outside AppShell
            for the same reason as the signing page: the opener is a stranger
            with no account, and the token in the URL is the ONLY credential the
            endpoint accepts. Without this route every `/s/:token` fell through
            to the catch-all, landed on `/`, and met a sign-in screen. */}
            <Route path="/s/:token" element={<SecureLinkPage />} />

            {/* The privacy policy and terms of service. Outside RequireAuth and
            outside AppShell for the same reason as the three above: the reader
            has no account. They are JBS Praxis's own documents, so every host
            answers them; Google's consent screen links to the praxisls.com copies. */}
            <Route path="/privacy" element={<PrivacyPage />} />
            <Route path="/terms" element={<TermsPage />} />

            {/* The old public slugs (/track, /portfolio, /proposal/:token,
            /careers, /client-portal/*) are redirected by public-web's router now,
            which is also what answers the paths they redirect TO. Keeping a second
            redirect table here would mean two answers to one URL again. */}

            {/* ShellProvider sits INSIDE RequireAuth (its two reads need a token) and
          OUTSIDE AppShell, so the routed screens are inside it too — the rail
          editor on My appearance reads and writes the same preferences the rail
          itself does, from one fetch. */}
            <Route
              element={
                <RequireAuth>
                  <ShellProvider>
                    {/* The back/forward trail (app/layout/nav-trail.ts). Mounted
                    here rather than inside AppShell so the routed screens are
                    inside it too — `useRecordParam` on a list page and the
                    arrows in the rail have to be reading the same trail. Inside
                    RequireAuth because it is the authenticated app's history:
                    the login screen has nothing to step back through. */}
                    <NavTrailProvider owner={user?.user_id}>
                      {/* Comms live (PR-1): the comms socket connects at app
                          boot (presence + call rings work from any screen),
                          the seen-beat throttle lives here, and the call
                          overlays render here — outside every feature screen,
                          because a call can ring while the user is in
                          /finance. See features/comms/comms-live.tsx.
                          All of it floats above an open window and takes its
                          own press (lib/overlay.ts). */}
                      <div data-above-windows="" className="contents">
                        <CommsLive />
                      </div>
                      <AppShell />
                    </NavTrailProvider>
                  </ShellProvider>
                </RequireAuth>
              }
            >
              <Route index element={<DashboardPage />} />
              {/* Security & Access joined Governance (4 Dec 2026): see SECURITY_MOVED. */}
              <Route path="security" element={<KeepQueryRedirect to="/control/users" />} />
              <Route path="security/:section" element={<SecurityMovedRedirect />} />
              {/* Fleet — one hub, deep-linkable tabs */}
              <Route path="fleet" element={<FleetHub />} />
              {/* A record's own page, before the hub whose section it would read as. */}
              <Route path="fleet/work-orders/:orderId" element={<WorkOrder360Page />} />
              <Route path="fleet/dispatch/:tripId" element={<Dispatch360Page />} />
              <Route path="hr/discipline/:caseId" element={<DisciplineCasePage />} />
              <Route path="hr/training/procedures/:procedureId" element={<ProcedurePage />} />
              <Route path="hr/appraisals/:reviewId" element={<AppraisalReviewPage />} />
              <Route path="fleet/:section" element={<FleetHub />} />
              {/* Warehouse — one hub, deep-linkable tabs */}
              <Route path="wms" element={<WarehouseHub />} />
              <Route path="wms/inbound/:receiptId" element={<Inbound360Page />} />
              <Route path="wms/outbound/:orderId" element={<Outbound360Page />} />
              <Route path="wms/inventory/:itemId" element={<Inventory360Page />} />
              <Route path="wms/cycle-counts/:countId" element={<CycleCount360Page />} />
              <Route path="wms/:section" element={<WarehouseHub />} />
              {/* People & HR — one hub, deep-linkable tabs (old /hr/<screen> paths resolve) */}
              <Route path="hr" element={<HrHub />} />
              {/* Contract 360, BEFORE the hub's `:section`. Two static segments
                  outrank one param under the router's own ranking, so the order
                  here is for the reader rather than the matcher — but a
                  contract id must never be read as a hub section. */}
              <Route path="hr/contracts/configure" element={<ContractConfigurePage />} />
              <Route path="hr/contracts/:contractId" element={<ContractPage />} />
              <Route path="hr/candidates/:applicantId" element={<CandidatePage />} />
              <Route path="hr/training/sessions/:trainingId" element={<TrainingSessionPage />} />
              <Route path="hr/employees/import" element={<ImportEmployeesPage />} />
              <Route path="hr/leave/settings" element={<LeaveSettingsPage />} />
              <Route path="hr/payroll/runs/:runId" element={<PayrollRunPage />} />
              {/* Advances became the Deductions tab of Payroll (14790). */}
              <Route
                path="hr/advances"
                element={<Navigate to="/hr/payroll?tab=deductions" replace />}
              />
              {/* The lean round of 4 Dec 2026 folded five tabs into others;
                  every old address lands on its new place, query kept. */}
              <Route path="hr/vacancies" element={<KeepQueryRedirect to="/hr/recruitment" />} />
              <Route
                path="hr/talent-pool"
                element={<KeepQueryRedirect to="/hr/recruitment?view=pool" />}
              />
              <Route
                path="hr/contracts"
                element={<KeepQueryRedirect to="/hr/employees?view=contracts" />}
              />
              <Route path="hr/trainings" element={<KeepQueryRedirect to="/hr/training" />} />
              <Route
                path="hr/sops"
                element={<KeepQueryRedirect to="/hr/training?view=procedures" />}
              />
              {/* Queries and Sanctions became one Discipline tab (tracker I-07,
                  4 Dec 2026). The old addresses keep working, query string
                  included, so a bookmark or a bell still lands. */}
              <Route path="hr/queries" element={<KeepQueryRedirect to="/hr/discipline" />} />
              <Route path="hr/sanctions" element={<KeepQueryRedirect to="/hr/discipline" />} />
              <Route path="hr/:section" element={<HrHub />} />
              {/* Transact: Finance split into four areas (TRX-20). Each is a hub
                  with deep-linkable tabs; every old Finance address redirects,
                  query and id kept (FINANCE_MOVED). */}
              <Route path="finance" element={<KeepQueryRedirect to="/billing/invoices" />} />
              <Route path="finance/:section/*" element={<FinanceMovedRedirect />} />
              <Route path="billing" element={<BillingHub />} />
              <Route path="billing/invoices/:invoiceId" element={<Invoice360Page />} />
              <Route path="billing/credit-notes/:noteId" element={<CreditNote360Page />} />
              {/* The receipts are listed on Ageing, a view of Invoices. */}
              <Route path="billing/receipts" element={<KeepQueryRedirect to="/billing/invoices?view=ageing" />} />
              <Route path="billing/receipts/:receiptId" element={<Receipt360Page />} />
              {/* The bills of an invoice are the second tab of its page (BIL-05).
                  An approval and an alert written before say this address. */}
              <Route path="billing/supporting-bills/:id" element={<SupportingBillsMoved />} />
              <Route path="billing/:section" element={<BillingHub />} />
              {/* A payment request's worksheet, as the cash request's was:
                  declared before `payments/:section`. */}
              <Route
                path="payments/requests/:cashRequestId"
                element={<CashRequest360Page />}
              />
              <Route
                path="payments/advances/:regieAdvanceId"
                element={<CashAdvance360Page />}
              />
              {/* Office Expenses became the Outflows report (TRX-50). */}
              <Route
                path="payments/office-expenses/*"
                element={<SubpathRedirect to="/payments/outflows" idAs="focus" />}
              />
              <Route path="payments/payables/:billId" element={<SupplierInvoice360Page />} />
              <Route path="payments" element={<PaymentsHub />} />
              <Route path="payments/:section" element={<PaymentsHub />} />
              <Route path="accounting" element={<AccountingHub />} />
              <Route path="accounting/:section" element={<AccountingHub />} />
              <Route path="accounting/assets/:assetId" element={<Asset360Page />} />
              <Route path="treasury" element={<TreasuryHub />} />
              <Route path="treasury/:section" element={<TreasuryHub />} />
              {/* A loan has an address of its own, to send to whoever approves
                  it, pays it or is reminded of it. */}
              <Route path="treasury/financing/:loanId" element={<Loan360Page />} />
              <Route path="treasury/transfers/:transferId" element={<Transfer360Page />} />
              {/* Control: one hub, deep-linkable tabs (CFG-01, 10/12/2026). The
                  three areas it replaced redirect, tab by tab (VAULT_MOVED,
                  GOVERNANCE_MOVED, AI_CONTROL_MOVED). */}
              <Route path="control" element={<ControlHub />} />
              <Route path="control/:section" element={<ControlHub />} />
              <Route
                path="governance"
                element={<KeepQueryRedirect to="/control/approvals" />}
              />
              <Route
                path="governance/:section"
                element={
                  <MovedSectionRedirect moved={GOVERNANCE_MOVED} fallback="/control/approvals" />
                }
              />
              <Route path="vault" element={<KeepQueryRedirect to="/control/overview" />} />
              <Route
                path="vault/:section"
                element={<MovedSectionRedirect moved={VAULT_MOVED} fallback="/control/overview" />}
              />
              <Route path="ai-control" element={<KeepQueryRedirect to="/control/ai" />} />
              <Route
                path="ai-control/:section"
                element={<MovedSectionRedirect moved={AI_CONTROL_MOVED} fallback="/control/ai" />}
              />
              {/* My HR became a tab of My Workspace (3 Dec 2026). The old
                  address keeps its ?tab= so a link to a tab still lands on it. */}
              <Route path="my-hr" element={<KeepQueryRedirect to="/workspace/my-hr" />} />
              {/* My Signature became a tab of My Workspace too (3 Dec 2026). */}
              <Route path="my-signature" element={<KeepQueryRedirect to="/workspace/my-signature" />} />
              {/* Governance's screens became tabs of Governance & Security, and
                  Notifications a tab of My Workspace (4 Dec 2026). The old
                  addresses keep their query string, so ?focus= still lands. */}
              <Route path="audit" element={<KeepQueryRedirect to="/control/audit" />} />
              <Route path="notifications" element={<KeepQueryRedirect to="/workspace/notifications" />} />
              <Route path="workflows" element={<KeepQueryRedirect to="/control/approval-chains" />} />
              <Route path="approvals" element={<KeepQueryRedirect to="/control/approvals" />} />
              {/* Appearance became a tab of Settings & Admin (SET-01, 10/12/2026). */}
              <Route path="appearance" element={<KeepQueryRedirect to="/settings/appearance" />} />
              {/* My Appearance became a tab of My Workspace (SET-17, 10/12/2026). */}
              <Route
                path="my-appearance"
                element={<KeepQueryRedirect to="/workspace/my-appearance" />}
              />
              {/* Settings & Admin: eight tabs, like Control (SET-01, 10/12/2026).
                  Static routes below still win over `:section`, so the
                  website editors and the pages that have not moved yet keep
                  their addresses. */}
              <Route path="settings" element={<SettingsHub />} />
              <Route path="settings/:section" element={<SettingsHub />} />

              {/* --- IA-map screens not yet built → shared placeholder (see doc/FE_IA_HANDOFF.md) --- */}
              {/* Overview */}
              {/* My workspace — one hub, deep-linkable sections (Today / Tasks /
                  Calendar). Mirrors the other hubs so the ribbon's second row and
                  the tab strip are the same list. */}
              <Route path="workspace" element={<WorkspaceEntry />} />
              <Route path="workspace/:section" element={<WorkspaceHub />} />
              {/* Mail conversion landings (§7.7): where "create a new one" opens
              the owning module's form with the email's details filled in. Static
              segments, so they outrank the `:section`/`:leadId` params beside
              them — `sales/leads/new` is a form, not the dossier for a lead
              called "new". */}
              <Route path="workspace/tasks/new" element={<TaskNewPage />} />
              <Route path="help" element={<HelpPage />} />
              <Route path="help/videos" element={<VideoLibraryPage />} />
              <Route path="help/videos/:slug" element={<VideoPlayerPage />} />
              <Route path="support" element={<SupportPage />} />
              <Route path="support/tickets/new" element={<TicketNewPage />} />
              {/* God Mode left the tenant app (CONFIGURE_REVIEW_ENGINEERING_GUIDE
                  Q3, CFG-04): permanent deletion is done by Praxis from the
                  platform console. An old bookmark lands on the Control Tower. */}
              <Route path="godmode" element={<Navigate to="/" replace />} />
              {/* Praxis AI — the assistant's workspace. Sits in Overview beside the
            Control Tower, NOT under AI Control: this is where you USE the
            assistant, AI Control is where an administrator governs it. */}
              <Route path="ai" element={<AiWorkspace />} />
              {/* Commercial was folded into Sales & CRM (owner, 23/12/2026).
                  Every address it had keeps working, for bookmarks, emails and
                  the AI's links. Quotations had moved already (meeting 6, G6)
                  and keeps its `?focus=` so a linked quotation still opens. */}
              <Route path="commercial" element={<Navigate to="/sales" replace />} />
              <Route
                path="commercial/quotations"
                element={<KeepQueryRedirect to="/sales/quotations" />}
              />
              {/* Pricing Variance is a view of Reconciliation, where the figures
                  it reads are settled. */}
              <Route
                path="commercial/pricing-variance"
                element={<Navigate to="/costing/reconciliation?view=variance" replace />}
              />
              {/* One simulation priced one job before it was quoted, which the
                  quotation's own Margin tab does now. What it could not do, the
                  margin of all of them, is the Margins tab. */}
              <Route
                path="commercial/margin-simulation"
                element={<Navigate to="/sales/margins" replace />}
              />
              <Route
                path="commercial/extra-charge-simulation"
                element={<KeepQueryRedirect to="/sales/extra-charge-simulation" />}
              />
              {/* Sales & CRM — one hub, deep-linkable tabs */}
              <Route path="sales" element={<SalesHub />} />
              <Route
                path="sales/inbound-intake"
                element={<Navigate to="/sales/enquiries" replace />}
              />
              {/* Campaigns and Partnerships & Vendors were removed in the Sales
                  lean revamp (doc/SALES_CRM_LEAN_REVAMP_GUIDE.md, D10). Their
                  old addresses land on Leads rather than on an empty hub tab. */}
              <Route
                path="sales/campaigns"
                element={<Navigate to="/sales/leads" replace />}
              />
              <Route
                path="sales/partnerships"
                element={<Navigate to="/sales/leads" replace />}
              />
              {/* Quote Requests, Opportunities and Meetings folded into Leads
                  (lean revamp PR 3, guide §5.6): a request is the deal and opens
                  on its company row, a meeting is scheduled from the company.
                  The board is a toggle on the Leads list. */}
              <Route
                path="sales/quote-requests"
                element={<Navigate to="/sales/leads" replace />}
              />
              <Route
                path="sales/meetings"
                element={<Navigate to="/sales/leads" replace />}
              />
              <Route
                path="sales/opportunities"
                element={<Navigate to="/sales/leads?view=board" replace />}
              />
              {/* The two front-of-funnel 360s get their own routes for the same
            reason the entity and treasury dossiers have theirs: a dossier gets
            pasted into an email, and "open Sales, then Leads, then find Tema
            Shipping" is not a link. Declared before `sales/:section` — react-
            router ranks by specificity, so the two-segment paths win either
            way. The same components are embedded in the registers, so the two
            surfaces cannot drift. */}
              <Route path="sales/leads/:leadId" element={<LeadRecordPage />} />
              <Route
                path="sales/quote-requests/:quoteRequestId"
                element={<RequestLinkPage />}
              />
              <Route
                path="sales/opportunities/:opportunityId"
                element={<OpportunityLinkPage />}
              />
              {/* Proposals merged into Quotations (lean revamp PR 6, §5.6): the
                  tab's address opens Quotations, and a proposal's own link opens
                  the quotation 14542 made of it. */}
              <Route
                path="sales/proposals"
                element={<Navigate to="/sales/quotations" replace />}
              />
              {/* The Company Profile was retired (ENG-02, 17/12/2026): its
                  address opens Success Stories, the screen MOD-26 still gates. */}
              <Route
                path="sales/company-profile"
                element={<Navigate to="/sales/success-stories" replace />}
              />
              <Route
                path="sales/proposals/:proposalId"
                element={<ProposalLinkPage />}
              />
              {/* The editor (§3.4). The templates screen was retired with the
                  Full Proposal (owner, 17/12/2026): an old link lands on the
                  list. The static "templates" outranks the id by specificity. */}
              <Route
                path="sales/quotations/templates"
                element={<Navigate to="/sales/quotations" replace />}
              />
              <Route
                path="sales/quotations/:quotationId"
                element={<QuotationEditorPage />}
              />
              {/* Mail conversion landings (§7.7) — see the note above the task
              one. Ranked above the dossier params by specificity. */}
              <Route path="sales/leads/new" element={<LeadNewPage />} />
              <Route
                path="sales/quote-requests/new"
                element={<QuoteRequestNewPage />}
              />
              <Route path="sales/extra-charge-simulation/new" element={<ExtraChargeSimulationPage />} />
              <Route path="sales/extra-charge-simulation/:simulationId" element={<ExtraChargeSimulationPage />} />
              <Route path="sales/enquiries/new" element={<EnquiryNewPage />} />
              <Route path="sales/enquiries/:enquiryId" element={<Enquiry360Page />} />
              <Route path="sales/:section" element={<SalesHub />} />
              {/* Operations — hub */}
              <Route path="operations" element={<OperationsHub />} />
              {/* The file 360 is a full route for the same reason the entity and
            treasury dossiers have theirs: a file reference gets pasted into an
            email, and "open Operations, then Files, then find SBX-2026-0001" is
            not a link. Declared before `operations/:section` — react-router
            ranks by specificity, so the three-segment path wins either way. */}
              <Route
                path="operations/files/:fileId"
                element={<OperationFile360Page />}
              />
              <Route
                path="operations/transit-orders/:orderId"
                element={<TransitOrder360Page />}
              />
              <Route
                path="operations/delivery-notes/:noteId"
                element={<DeliveryNote360Page />}
              />
              <Route path="operations/:section" element={<OperationsHub />} />
              {/* Procurement — hub */}
              {/* Supplier Invoices is Transact › Payments › Payables (TRX-22). */}
              <Route
                path="procurement/supplier-invoices/*"
                element={<SubpathRedirect to="/payments/payables" idAs="focus" />}
              />
              <Route path="procurement" element={<ProcurementHub />} />
              <Route
                path="procurement/purchase-orders/:poId"
                element={<PurchaseOrder360Page />}
              />
              <Route path="procurement/purchase-requests/:requestId" element={<PurchaseRequest360Page />} />
              <Route path="procurement/goods-received/:receiptId" element={<GoodsReceipt360Page />} />
              <Route path="procurement/:section" element={<ProcurementHub />} />
              {/* Mail conversion landing (§7.7) — see the note above the task one. */}
              <Route
                path="procurement/purchase-requests/new"
                element={<PurchaseRequisitionNewPage />}
              />
              {/* Costing — hub */}
              <Route path="costing" element={<CostingHub />} />
              {/* The worksheet is a full route for the same reason the file 360
            is: a costing under review gets sent to a validator, and "open
            Costing, then find CST-2026-0043" is not a link. Declared before
            `costing/:section` — react-router ranks by specificity, so the
            three-segment path wins either way. */}
              <Route
                path="costing/costing/:costingId"
                element={<CostingSheet360Page />}
              />
              {/* Cash Requests and Régie are Transact › Payments › Payment
            Requests and Cash Advances (TRX-23). The worksheet keeps its own
            route there (payments/requests/:cashRequestId); a link to the old
            one, a validator's bell included, opens the same request. Declared
            before `costing/:section`, which would otherwise take them. */}
              <Route
                path="costing/cash-requests/*"
                element={<SubpathRedirect to="/payments/requests" idAs="path" />}
              />
              <Route
                path="costing/regie/*"
                element={<SubpathRedirect to="/payments/advances" idAs="focus" />}
              />
              {/* Cost Tracking by the short name people type: the hub would open its
            first tab for it, the costing list. */}
              <Route
                path="costing/tracking"
                element={<KeepQueryRedirect to="/costing/cost-tracking" />}
              />
              <Route path="costing/:section" element={<CostingHub />} />
              {/* Finance (new) */}
              {/* Master data — one hub, deep-linkable tabs (per-section routes still resolve) */}
              <Route path="master" element={<MasterDataPage />} />
              {/* The entity dossier is a full route, not a tab: it has to be
            deep-linkable from a payroll run, an invoice footer config or a
            compliance alert. Declared before the generic section route; react-
            router ranks by specificity, so the two-segment path wins either way. */}
              <Route
                path="master/corporate-entities/:entityId"
                element={<EntityDossierPage />}
              />
              {/* Same rationale as entities: the treasury 360 has to be deep-linkable
            on its own route so links from invoicing, receipts and alerts work. */}
              <Route
                path="master/treasury-accounts/:id"
                element={<TreasuryDossierPage />}
              />
              {/* The Clients and Suppliers imports (D7): full routes, like the
            employees' import, declared before the generic section route. */}
              <Route path="master/clients/import" element={<ImportClientsPage />} />
              <Route path="master/suppliers/import" element={<ImportSuppliersPage />} />
              <Route path="master/:section" element={<MasterDataPage />} />
              {/* Library: the document library (CFG-07). */}
              <Route path="library" element={<LibraryHub />} />
              <Route path="library/:section" element={<LibraryHub />} />
              {/* Comms — Smart Comms hub */}
              <Route path="comms" element={<CommsHub />} />
              <Route path="comms/calls/:callId" element={<CommsHub />} />
              <Route path="comms/:section" element={<CommsHub />} />
              {/* Settings › Commercial moved to the pages it governs (SET-08,
                  SET-09): the default margin to the Quotations page's settings
                  button, who a new lead goes to in Task Settings (LED-09). */}
              <Route
                path="settings/commercial"
                element={<KeepQueryRedirect to="/sales/quotations?settings=open" />}
              />
              {/* The second My HR page, merged into the first: it held the
                  payslip PDFs, so it opens on Pay. */}
              <Route path="self-service" element={<Navigate to="/workspace/my-hr?tab=pay" replace />} />
              {/* Portal Access is a Control tab (SET-19, 10/12/2026), and the
                  auditor data room was removed with it. */}
              <Route path="settings/portal-access" element={<Navigate to="/control/portal-access" replace />} />
              <Route path="settings/audit-room" element={<Navigate to="/control/portal-access" replace />} />
              <Route path="settings/client-support" element={<ClientSupportRedirect />} />
              {/* Settings hub cards without a dedicated editor yet */}
              {/* Business setup was a duplicate of the Corporate entities editor (MOD-01) —
            same profile / financial identity / fiscal-year fields. Retired 2026-07-18;
            the missing bits (address, bank block, letterhead logo) were folded into
            that editor instead. Redirect keeps old links + the Settings hub card working. */}
              <Route
                path="settings/business-setup"
                element={<Navigate to="/master/corporate-entities" replace />}
              />
              {/* Document Signatures left Settings with Certified Signing
                  (SET-02, 10/12/2026): the seal rules moved to My Signature,
                  and old links land there with their query string. */}
              <Route
                path="settings/signatures/*"
                element={<KeepQueryRedirect to="/workspace/my-signature" />}
              />
              {/* The tenant's public website (D8): the list of pages is the
                  Settings tab, each page's card its own route. Careers,
                  Messages, Options, AI Profile and Photographs moved onto the
                  cards; their old addresses land there. Static before
                  dynamic: `:pageId` is the old page editor's address. */}
              <Route path="settings/website/copy" element={<WebsiteCopyPage />} />
              <Route path="settings/website/theme" element={<WebsiteThemePage />} />
              <Route path="settings/website/about" element={<WebsiteAboutPage />} />
              <Route path="settings/website/partners" element={<WebsitePartnersPage />} />
              <Route path="settings/website/social" element={<WebsiteSocialPage />} />
              <Route path="settings/website/pages/:pageKey" element={<WebsitePageCardPage />} />
              <Route
                path="settings/website/careers"
                element={<KeepQueryRedirect to="/settings/website/pages/careers" />}
              />
              <Route
                path="settings/website/messages"
                element={<KeepQueryRedirect to="/settings/website/pages/contact" />}
              />
              <Route
                path="settings/website/options"
                element={<KeepQueryRedirect to="/settings/website/pages/site" />}
              />
              <Route
                path="settings/website/ai-profile"
                element={<KeepQueryRedirect to="/settings/website/pages/seo-ai" />}
              />
              <Route
                path="settings/website/photographs"
                element={<KeepQueryRedirect to="/settings/website" />}
              />
              <Route path="settings/website/documents" element={<WebsiteDocumentsPage />} />
              <Route
                path="settings/website/articles"
                element={<WebsiteInsightsPage />}
              />
              <Route
                path="settings/website/articles/:articleId"
                element={<WebsiteInsightEditorPage />}
              />
              <Route
                path="settings/website/:pageId"
                element={<WebsiteOldPageRedirect />}
              />
              {/* Pipeline Stages left with the fixed stages (lean revamp,
                  D3): New, Contacted, Meeting, Quoted, Won, Lost. */}
              <Route
                path="settings/pipeline-stages"
                element={<Navigate to="/sales/leads?view=board" replace />}
              />
              {/* Removed with Settings' card grid (SET-05, SET-10, owner
                  10/12/2026): Scheduled Reports, API Keys, and five pages that
                  were hidden or unfinished. An old link lands on Settings. */}
              <Route path="settings/scheduled-reports" element={<Navigate to="/settings" replace />} />
              <Route path="settings/api-keys" element={<Navigate to="/settings" replace />} />
              <Route path="settings/business-policies" element={<Navigate to="/settings" replace />} />
              <Route path="settings/payment-gateways" element={<Navigate to="/settings" replace />} />
              <Route path="settings/custom-fields" element={<Navigate to="/settings" replace />} />
              <Route path="settings/factory-languages" element={<Navigate to="/settings" replace />} />
              <Route path="settings/help-center" element={<Navigate to="/settings" replace />} />
              <Route path="documents/:docType/:id" element={<DocumentPage />} />
              {/* Email signatures are part of Comms → Setup now. The old
                  address keeps working, query string included. */}
              <Route
                path="settings/email-signatures"
                element={<KeepQueryRedirect to="/comms/setup" />}
              />
              {/* Deliverability is Praxis's now, in the admin console, for
                  every tenant (SET-04). An old link lands on Settings. */}
              <Route
                path="settings/deliverability"
                element={<Navigate to="/settings" replace />}
              />
              {/* An address nobody knows: the page says so. INSIDE the signed-in
                  frame: outside it the whole frame went away, and the call
                  somebody was on ended with it (31/12/2026). */}
              <Route path="*" element={<PageNotFound />} />
            </Route>
          </Routes>
        </Suspense>
      </OfflineBootGate>
    </BootGate>
  );
}
