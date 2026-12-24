/**
 * Control Tower — the home screen.
 *
 * PHASE 3 / AUDIT F1. This was 1,196 lines of React that rendered no React: it
 * built an HTML string from three raw text assets (1,440 more lines) and injected
 * it into an `<iframe srcDoc>`, then grafted live data on by generating a
 * `<script>` that rewrote the frame's DOM with `innerHTML`, bridged navigation
 * over `postMessage`, and tracked the theme with a `MutationObserver` watching
 * `window.parent.document`. Everything that cost:
 *
 *   - A SECOND DESIGN SYSTEM. The frame shipped its own 584-line stylesheet
 *     redefining `--ink`, `--ok`, `--warn`, `.micro`, `.status` and `.st-*`. It
 *     had to be hand-patched twice already to track Phase 1's token retune, and
 *     `--primary` was never forwarded into it at all — so the white-label
 *     promise, the product's core commercial claim, did not reach the first
 *     screen every user sees. It does now: the map's road corridors, the KPI
 *     tints and the launcher all resolve `--primary`.
 *   - NO DESKTOP. The frame's own breakpoints stopped at `max-width: 1180px`.
 *     Above that it was frozen. The layout below has real `xl`/`2xl` tiers.
 *   - FIXED-HEIGHT GUESSWORK. `h-[calc(100vh-7rem)]` hardcoded the shell chrome
 *     at 112px against a real 66px header, `p-6` on `<main>`, and ~37px more for
 *     the sandbox banner — so the frame was mis-sized normally and clipped in
 *     TEST. Content sizes itself now.
 *   - A NOMINAL SANDBOX. `allow-scripts allow-same-origin` together are
 *     documented by the HTML spec as effectively removing the sandbox, and the
 *     theme sync depended on exactly that.
 *   - UNTESTABLE, un-instrumentable, unreachable by ⌘K, and outside the parent's
 *     focus order.
 *
 * WHAT IS DELIBERATELY UNCHANGED: the information design. The KPI band, the
 * drill-downs, the live-shipment list with milestone progress and the route map
 * are a genuinely good dashboard concept — the audit says so, and it was right.
 * This is a rehousing, not a redesign.
 */
import * as React from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/app/auth/auth-context";
import { useCommandPalette } from "@/app/layout/command-palette-context";
import { PageContainer } from "@/components/layout/page-container";
import { ErrorState } from "@/components/ui/states";
import { PageSkeleton } from "@/components/ui/skeleton";
import { tokenStore } from "@/lib/token-store";
import { Button } from "@/components/ui/button";
import { tr, tv } from "@/lib/i18n";
import { dateDmy } from "@/lib/format";
import { AppLauncher } from "./components/app-launcher";
import { Briefing } from "./components/briefing";
import { ItineraryPanel } from "./components/itinerary-panel";
import { KpiDrilldown } from "./components/kpi-drilldown";
import { KpiPicker } from "./components/kpi-picker";
import { KpiStrip } from "./components/kpi-strip";
import { LiveShipments } from "./components/live-shipments";
import { MeetingMode, type MeetingStat } from "./components/meeting-mode";
import { OperationalActivityPanel } from "./components/operational-activity-panel";
import { RecentActivity } from "./components/recent-activity";
import { TowerHero } from "./components/tower-hero";
import { TowerFilters } from "./components/tower-filters";
import { GettingStartedPanel } from "./components/getting-started";
import { useGettingStarted } from "./use-getting-started";
import { PasskeyNudge } from "@/features/security/passkey-nudge";
import type { ControlTowerFilters } from "./use-control-tower";
import { useKpiCatalog } from "./use-control-tower";
import { legacyBand } from "./kpi-model";
import type { KpiId } from "./drilldowns";
import { LANE_STROKE, ShipmentMap } from "./map/shipment-map";
import type { Selection } from "./map/selection";
import { firstNameOf } from "./model";
import { useControlTower } from "./use-control-tower";
import { useCanOpenRoute } from "@/lib/route-access";

/**
 * The screen the tower's operations picture belongs to. The map, the file
 * list, the activity panel, the filters and meeting view all show operations
 * files, so they are drawn only for someone who can open Operations (owner
 * decision 08/12/2026), however much else of the tower they hold.
 */
const OPERATIONS_ROUTE = "/operations/files";

/** The filters in force, in words. Meeting mode shows it so the room knows what
 *  it is looking at rather than assuming "everything". */
/** The mode as the filter names it ("Land", "No Transport"), not its code. */
const MODE_ONLY: Record<string, string> = {
  AIR: "air only",
  SEA: "sea only",
  LAND: "land only",
  RAIL: "rail only",
  OTHER: "no transport only",
};

function summariseFilters(f: ControlTowerFilters): string {
  const parts = [
    f.mode && tr(MODE_ONLY[f.mode] ?? f.mode),
    f.layer === "MOVEMENT" && tr("moving files only"),
    f.layer === "ACTIVITY" && tr("facility work only"),
    f.verified === "UNVERIFIED" && tr("unverified locations only"),
    f.verified === "VERIFIED" && tr("verified locations only"),
    f.territory && tv("territory {{name}}", { name: f.territory }),
    f.service_type_id && tr("one service type"),
    // Day-first, as every date a person reads (CLAUDE.md, the second rule).
    f.from && tv("from {{date}}", { date: dateDmy(f.from) }),
    f.to && tv("to {{date}}", { date: dateDmy(f.to) }),
    f.include_completed && tr("including completed"),
  ].filter(Boolean) as string[];
  return parts.length
    ? tv("Open operations files: {{list}}", { list: parts.join(", ") })
    : tr("All open operations files");
}

export function DashboardPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const palette = useCommandPalette();
  const canOpen = useCanOpenRoute();
  const showOperations = canOpen(OPERATIONS_ROUTE);
  const [filters, setFilters] = React.useState<ControlTowerFilters>({});
  const { data, error, loading, refresh } = useControlTower(filters);
  const [openKpi, setOpenKpi] = React.useState<KpiId | null>(null);
  /** The band picker (kpi guide §7.1): one door, on the band itself, and its
   *  catalog query stays cold until the panel opens. */
  const [editingBand, setEditingBand] = React.useState(false);
  const bandCatalog = useKpiCatalog(editingBand);
  /** The file under discussion. Owned here so the map, the list, the activity
   *  panel and the itinerary panel cannot disagree about which one it is. */
  const [selected, setSelected] = React.useState<Selection>(null);
  const [meeting, setMeeting] = React.useState(false);

  const firstName = React.useMemo(
    () =>
      firstNameOf(
        user as { display_name?: string | null; email?: string | null } | null,
      ),
    [user],
  );

  // tokenStore.getEnv() is the same value api-client sends as X-Praxis-Env, so
  // anything keyed off it cannot disagree with the schema the data came from. It
  // returns 'live' | 'sandbox'; the UI calls the latter TEST everywhere.
  const isTest = tokenStore.getEnv() !== "live";
  // Meeting 6, 3.9: an empty LIVE gets a go-live checklist instead of a wall
  // of zeros. Never asked for in TEST (and the server refuses it there too).
  const checklist = useGettingStarted(!isTest);
  // Only a checklist this reader can act on replaces the tower. A role that
  // can open none of its steps (a driver, a cashier) used to get an empty
  // panel AND lose the band and the briefing, so its first screen was a
  // greeting and the launcher (found writing the Help chapter).
  const gettingStarted =
    checklist && checklist.items.some((i) => canOpen(i.to)) ? checklist : null;

  // A file selected before a filter or page change that no longer holds it is
  // not selected any more: left set, it greyed out every lane on the map with
  // nothing highlighted and "1 selected" in the header (found writing the Help
  // chapter).
  const stale = !!(selected && data && !data.refreshing && !data.byId[selected]);
  React.useEffect(() => {
    if (stale) setSelected(null);
  }, [stale]);

  if (loading) return <PageSkeleton tiles={4} rows={5} cols={5} />;
  if (error) return <ErrorState message={error} />;
  if (!data) return null;

  const selectedShipment = selected ? data.byId[selected] : undefined;
  const selectedLegs = (selected && data.legs[selected]) || [];

  const map = (
    <ShipmentMap
      lanes={data.lanes}
      selected={selected}
      onSelect={setSelected}
      shipmentsById={data.byId}
      activityCount={data.activityFiles}
      unresolvedCount={data.needsLocation}
      presenting={meeting}
    />
  );

  const meetingStats: MeetingStat[] = [
    { label: t("dash.activeFiles"), value: String(data.activeFiles) },
    { label: t("dash.moving"), value: String(data.movementFiles) },
    { label: t("dash.atFacility"), value: String(data.activityFiles) },
    {
      label: t("dash.needLocation"),
      value: String(data.needsLocation),
      tone: data.needsLocation > 0 ? "warn" : "ok",
    },
    // The approvals count only for someone who can open the approvals queue.
    ...(canOpen("/control/approvals")
      ? [
          {
            label: t("dash.approvalsWaiting"),
            value: String(data.approvals),
            tone: data.approvals > 0 ? ("warn" as const) : ("ok" as const),
          },
        ]
      : []),
  ];

  return (
    <PageContainer width="wide">
      {/* Pull-to-refresh is app-wide now — the shell wraps every screen's
          content in it (app-shell.tsx), so the control tower gets the gesture
          from there rather than owning its own copy. The shell's soft refresh
          (invalidateQueries) revalidates this screen's data in place, and its
          open-dialog suppression covers meeting view, the KPI picker and the
          drilldown without this page having to declare them. */}
      <TowerHero
        firstName={firstName}
        activeFiles={data.totalActiveFiles}
        approvals={data.approvals}
        isTest={isTest}
      />

      {/* Standing passkey reminder. Renders nothing for an account that has one,
          has dismissed it, or is on a browser that cannot hold one — see
          features/security/passkey-nudge.tsx for why it lives in the flow here
          rather than floating in the corner the FAB cluster owns. */}
      <PasskeyNudge />

      {gettingStarted && <GettingStartedPanel data={gettingStarted} />}

      {/* An empty LIVE shows the checklist above INSTEAD of the map, the
          file list and a band of zeros (meeting 6, 3.9). */}
      {!gettingStarted && showOperations && (
        <>
          {/*
          The tower grid. One column up to lg, then the mock's 1.62fr / 1fr split
          from xl — which is the breakpoint the frame never had. Below xl the map
          stacks above the shipment list rather than being squeezed to a strip.
        */}
          <TowerFilters
            value={filters}
            page={data.page}
            onChange={setFilters}
          />

          <div className="mb-3 flex flex-wrap items-center justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setMeeting(true)}
            >
              {tr("Meeting View")}
            </Button>
          </div>

          <div
            aria-busy={data.refreshing || undefined}
            className={`mb-4 grid gap-3 lg:mb-5 lg:gap-4 xl:grid-cols-[1.62fr_1fr] ${data.refreshing ? "opacity-60" : ""}`}
          >
            {map}
            {/*
            The right column answers whichever question is live: the itinerary of
            the file under discussion, or the list of everything open. One column
            rather than a third one, because a tower that grows a panel per feature
            is the wall of information this redesign exists to avoid.
          */}
            {selectedShipment ? (
              <ItineraryPanel
                shipment={selectedShipment}
                legs={selectedLegs}
                onClose={() => setSelected(null)}
              />
            ) : (
              <LiveShipments
                shipments={data.shipments}
                selected={selected}
                onSelect={(dossierId) => setSelected(dossierId)}
              />
            )}
          </div>

          {data.activity.length > 0 && (
            <div className="mb-4 lg:mb-5">
              <OperationalActivityPanel
                records={data.activity}
                selected={selected}
                onSelect={(dossierId) =>
                  setSelected((current) =>
                    current === dossierId ? null : dossierId,
                  )
                }
              />
            </div>
          )}
        </>
      )}

      {!gettingStarted && (
        <>
          <KpiStrip
            // A server that predates the band payload still answers the legacy
            // flat keys; `legacyBand` keeps the tower painted through a split
            // deploy. Once every server ships `band`, the fallback is dead code.
            band={data.band ?? legacyBand(data.kpis)}
            onOpen={setOpenKpi}
            onEditTiles={() => setEditingBand(true)}
          />
        </>
      )}

      <KpiPicker
        open={editingBand}
        onClose={() => setEditingBand(false)}
        catalog={bandCatalog.catalog}
        bandSlotIds={(data.band?.slots ?? []).map((s) => s.id)}
        loading={bandCatalog.loading}
        error={bandCatalog.error}
      />

      {!gettingStarted && (
        <Briefing
          activeFiles={data.totalActiveFiles}
          approvals={data.approvals}
          complianceFlags={data.complianceFlags}
          unpostedJournals={data.unpostedJournals}
          isTest={isTest}
        />
      )}

      <AppLauncher onBrowseAll={palette.open} />

      {/*
        Recent activity — the self-scoped audit widget. Placed BELOW the
        launcher grid so the tower's primary read (my day, my numbers,
        my apps) sits above the reflective "what I did" strip. Its data
        source is /tenant/audit/my-feed (see components/recent-activity.tsx).
      */}
      <RecentActivity />

      <KpiDrilldown
        id={openKpi}
        kpis={data.kpis}
        band={data.band}
        onClose={() => setOpenKpi(null)}
      />

      {showOperations && (
        <MeetingMode
          open={meeting}
          onClose={() => setMeeting(false)}
          onRefresh={refresh}
          stats={meetingStats}
          counts={{
            sea: data.lanes.filter((l) => l.mode === "sea").length,
            air: data.lanes.filter((l) => l.mode === "air").length,
            road: data.lanes.filter((l) => l.mode === "road").length,
            rail: data.lanes.filter((l) => l.mode === "rail").length,
            other: data.lanes.filter((l) => l.mode === "other").length,
          }}
          stroke={LANE_STROKE}
          activityCount={data.activityFiles}
          unresolvedCount={data.needsLocation}
          filterSummary={summariseFilters(filters)}
        >
          <div className="grid h-full min-h-0 gap-3 xl:grid-cols-[2fr_1fr]">
            {map}
            {selectedShipment && (
              <ItineraryPanel
                shipment={selectedShipment}
                legs={selectedLegs}
                onClose={() => setSelected(null)}
              />
            )}
          </div>
        </MeetingMode>
      )}
    </PageContainer>
  );
}
