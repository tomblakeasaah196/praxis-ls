/**
 * My workspace — one hub, four deep-linkable sections.
 *
 * Mirrors HrHub / FleetHub / WarehouseHub: `<TabbedHub>` zips the section list
 * from `app/layout/areas.ts` with the page components, so the tab strip and the
 * ribbon's second row are the same list by construction rather than by
 * discipline. `areas.test.ts` fails the build if a hub grows a page the list
 * does not know about.
 *
 * ── WHY THESE FOUR AND NOT MORE ────────────────────────────────────────────
 *
 * My HR is the fifth (3 Dec 2026): the person's own HR record, with its own
 * tabs. It is not part of the queue; it is here because this hub is the page
 * about the person signed in. See features/hr/my-hr.tsx. My Signature is the
 * sixth, the same day and for the same reason: see
 * features/vault/my-signature/my-signature-page.tsx. My Notes (25/12/2026) is
 * the person's private notebook: see features/notes/notes-page.tsx.
 *
 * Today, Tasks and Calendar are three VIEWS of one queue, not three features,
 * and Analytics is that same queue counted. It earns a section rather than a
 * panel inside Tasks because it answers a different question — how work is
 * MOVING rather than what is next — and because the aggregate needs its own
 * bounded window and its own registry entry to be permission-filtered at all.
 * Approvals and notifications — the other two things this page used to show —
 * are their own screens (`/approvals`, `/notifications`) with their own
 * permissions, and duplicating them here would give the same list two homes
 * that drift. Today keeps a count of what is awaiting approval, and links to
 * the queue rather than re-rendering it.
 */
import { TabbedHub } from "@/components/tabbed-hub";
import { hubTabs } from "@/app/layout/areas";
import { TodayPage } from "./today";
import { TasksPage } from "./tasks/tasks-page";
import { CalendarPage } from "./calendar/calendar-page";
import { AnalyticsPage } from "./analytics/analytics-page";
import { NotesPage } from "@/features/notes/notes-page";
import { MyHrPage } from "@/features/hr/my-hr";
import { MyRequestsPage } from "./my-requests";
import { MySignaturePage } from "@/features/vault/my-signature/my-signature-page";
import { NotificationsPage } from "@/features/governance/notifications";
import { MySecurityPage } from "@/features/security/my-security";
import { MyAppearancePage } from "@/features/settings/my-appearance";

export function WorkspaceHub() {
  return (
    <TabbedHub
      eyebrow="My Workspace"
      basePath="/workspace"
      tabs={hubTabs("/workspace", {
        today: TodayPage,
        tasks: TasksPage,
        calendar: CalendarPage,
        notes: NotesPage,
        analytics: AnalyticsPage,
        "my-hr": MyHrPage,
        "my-requests": MyRequestsPage,
        "my-signature": MySignaturePage,
        notifications: NotificationsPage,
        "my-appearance": MyAppearancePage,
        "my-security": MySecurityPage,
      })}
    />
  );
}
