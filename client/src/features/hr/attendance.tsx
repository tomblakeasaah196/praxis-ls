/**
 * Attendance — manager view. Employees clock in/out from the floating clock in
 * the bottom-right (see components/clock-punch). This screen is for oversight:
 * the day's clock-ins with lateness + on-site status, who's absent, and the
 * worksite geofences. Uses the locked kit.
 */
import { pageShell } from "@/lib/layout";
import { tr, trc, tv } from "@/lib/i18n";
import * as React from "react";
import { useSearchParams } from "react-router-dom";
import { useUrlTab } from "@/lib/use-url-tab";
import { pressTab } from "@/lib/pressed-tab";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { Input } from "@/components/ui/input";
import { Modal, Field } from "@/components/ui/modal";
import { Pill } from "@/components/ui/pill";
import { ErrorState } from "@/components/ui/states";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { AttendanceHistory, PeriodChips } from "./attendance-history";
import { AttendanceMapTab } from "./attendance-map";
import { periodRange, type Period } from "./attendance-period";
import { SitePill } from "./attendance-site-pill";
import { useResource, useListPaged, errMsg, useRefresh } from "@/lib/use-resource";
import { useDebounced } from "@/lib/use-debounced";
import { Pagination } from "@/components/ui/pagination";
import { PAGE_SIZE } from "./my-hr-paged-state";
import { dateFmt, dateTimeFmt, distanceFmt, num, timeFmt, todayISO } from "@/lib/format";
import { ZoneNote } from "./attendance-zone-note";
import { InfoHint } from "@/components/ui/info-hint";
import { AttendanceCharges } from "./attendance-charges";
import { AttendanceClockRules } from "./attendance-clock-rules";
import { AttendanceBonusMonth, AttendanceBonusRule } from "./attendance-bonus";
import { ReopenShiftModal } from "./attendance-day-dialogs";
import * as api from "@/lib/hr-api";
import { reportActionError } from "@/lib/action-error";
import { useConfirm } from "@/components/ui/use-confirm";
import { usePrompt } from "@/components/ui/use-prompt";
import { useCan } from "@/lib/route-access";
import { attendanceReadOnly, useLiveOnly } from "./attendance-live";
import { placeLine } from "./attendance-place";
import { Callout } from "@/components/ui/callout";

const shell = pageShell.wide;
/* The LOCAL day: `toISOString()` is the UTC one, which in Douala between
 * midnight and 01:00 is still yesterday. */
const today = todayISO;

/**
 * Today keeps itself current (ATT-02, review of 16/12/2026): it used to change
 * only on open, a filter change or a return to the tab, so a manager watching
 * the morning's arrivals saw nobody come in. No live channel carries clock-ins,
 * so the day's lists re-read every few seconds while the tab is visible, and
 * only for today: a past day does not change by itself. The rows stay on
 * screen during a re-read, so nothing flickers.
 */
const TODAY_POLL_MS = 8_000;
const pollFor = (date: string) => (date === today() ? TODAY_POLL_MS : undefined);

/** "734 km" rather than "734426 m"; null when nothing was measured. */
const metres = (v: unknown) => (v == null ? null : distanceFmt(v));

/**
 * Why a punch had no location, in a manager's words (14403).
 *
 * "No GPS" used to be the whole story, so a phone with its Location switched
 * off, a site somebody blocked and a GPS that was simply slow indoors all read
 * the same. They are different conversations with the employee, and only one
 * of them is something the employee did.
 */
const LOCATION_ERROR_LABEL: Record<api.LocationErrorCode, string> = {
  denied: "Site Blocked",
  os_off: "Device Location Off",
  unavailable: "Position Not Found",
  timeout: "Slow GPS",
  unsupported: "No GPS On Device",
};

/** Why a punch was held, as the pill that says so. */
const REVIEW_REASON_LABEL: Record<api.ReviewReason, string> = {
  off_site: "Off-site",
  device: "Unapproved Device",
  offline_time: "Offline Time",
};

/**
 * Held punches (14403) — the queue a `block` policy fills.
 *
 * A `block` setting used to refuse the punch outright: the person stood at the
 * gate with no record and the manager had nothing to decide. Now the punch is
 * written and waits here, and the day is not paid until somebody approves it.
 * Approving re-runs a day that was already reconciled, so the payslip moves the
 * moment the button is pressed.
 *
 * Rendered only when something is waiting: an empty queue is not news.
 */
export function HeldPunches({ live = false }: { live?: boolean } = {}) {
  const queue = useResource(() => api.reviewQueue(), [], { poll: live ? TODAY_POLL_MS : undefined });
  // Approving or rejecting a held punch is `approve` on attendance (MOD-14).
  const can = useLiveOnly(useCan("MOD-14"));
  const [busy, setBusy] = React.useState<string | null>(null);
  const [prompt, promptDialog] = usePrompt();
  // The same clock-in is in the day's list below, which read "Held" until its
  // next timed read if only this queue was asked again (23/12/2026).
  const refresh = useRefresh();

  async function decide(r: api.AttendanceRow, decision: "APPROVED" | "REJECTED") {
    let note: string | undefined;
    if (decision === "REJECTED") {
      const why = await prompt({
        title: r.employee_name ? tv("Reject the clock-in from {{name}}?", { name: r.employee_name }) : tr("Reject this clock-in?"),
        label: tr("Reason Shown to the Employee"),
        multiline: true,
        confirmLabel: tr("Reject Clock-In"),
        validate: (v) => (v.trim() ? null : tr("Say why, in a few words.")),
      });
      if (why === null) return;
      note = why;
    }
    setBusy(r.attendance_id);
    try {
      await api.reviewPunch(r.attendance_id, { decision, ...(note ? { note } : {}) });
      refresh();
    } catch (e) {
      reportActionError(e);
    } finally {
      setBusy(null);
    }
  }

  const rows = queue.data || [];
  if (!queue.loading && !queue.error && rows.length === 0) return null;

  const cols: Column<api.AttendanceRow>[] = [
    {
      key: "emp",
      label: tr("Employee"),
      render: (r) => <span className="font-medium text-foreground">{r.employee_name || ""}</span>,
    },
    {
      key: "in",
      label: trc("Clock In", "column"),
      render: (r) => (
        <span className="flex items-center gap-2">
          <span className="num">{dateTimeFmt(r.clock_in_at, r.timezone)}</span>
          {r.punched_offline && <Pill tone="mute">{tr("Offline")}</Pill>}
        </span>
      ),
    },
    {
      key: "why",
      label: tr("Held For"),
      render: (r) => (
        <span className="flex flex-wrap gap-1">
          {(r.review_reasons || []).map((k) => (
            <Pill key={k} tone="warn">{tr(REVIEW_REASON_LABEL[k] || k)}</Pill>
          ))}
        </span>
      ),
    },
    {
      key: "where",
      label: tr("Where"),
      render: (r) => (
        <span className="text-muted-foreground">
          {[placeLine(r.geo_label), metres(r.distance_m), r.device_label].filter(Boolean).join(" · ")}
        </span>
      ),
    },
    ...(can("approve")
      ? [
          {
            key: "_a",
            label: "",
            render: (r: api.AttendanceRow) => (
              <div className="flex justify-end gap-1">
                <Button size="sm" loading={busy === r.attendance_id} onClick={() => decide(r, "APPROVED")}>
                  {tr("Approve")}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy === r.attendance_id}
                  onClick={() => decide(r, "REJECTED")}
                >
                  {tr("Reject")}
                </Button>
              </div>
            ),
          },
        ]
      : []),
  ];

  return (
    <div className="mb-6">
      {promptDialog}
      <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-muted-foreground">
        {tr("Held for Approval")} <Pill tone="warn">{rows.length}</Pill>
        <ZoneNote timeZone={rows[0]?.timezone} />
      </h2>
      <DataList
        columns={cols}
        rows={queue.data}
        error={queue.error}
        loading={queue.loading}
        rowKey={(r) => r.attendance_id}
      />
    </div>
  );
}

/* ── Day's clock-ins with lateness ── */
function AttendanceLog({ date }: { date: string }) {
  /*
   * A DAY'S LOG IS READ A PAGE AT A TIME. Unpaged it was the newest fifty
   * clock-ins, so on a day with sixty people clocked in the last ten were
   * simply not there and nothing said so. The search is the server's, for the
   * same reason: it has to find the person on page three.
   */
  const [term, setTerm] = React.useState("");
  const [page, setPage] = React.useState(0);
  const q = useDebounced(term.trim(), 300);
  React.useEffect(() => setPage(0), [date, q]);
  const log = useListPaged<api.AttendanceRow>("/attendance", { page, pageSize: PAGE_SIZE, date, q }, { poll: pollFor(date) });
  /*
   * Reopening a closed shift, or saying when it ended, is `edit` on attendance
   * (MOD-14). The employee's own Undo lasts two minutes after a clock-out; past
   * that a mistaken clock-out locks their clock for the day, and this is the
   * way back.
   */
  const can = useLiveOnly(useCan("MOD-14"));
  const [reopening, setReopening] = React.useState<api.AttendanceRow | null>(null);

  const cols: Column<api.AttendanceRow>[] = [
    {
      key: "emp",
      label: tr("Employee"),
      render: (r) => (
        <span className="font-medium text-foreground">
          {r.employee_name || ""}
        </span>
      ),
    },
    {
      key: "in",
      label: trc("Clock In", "column"),
      render: (r) => (
        <span className="flex items-center gap-2">
          <span className="num" title={r.expected_start ? `${tr("Expected at")} ${r.expected_start}` : undefined}>
            {timeFmt(r.clock_in_at, r.timezone, date)}
          </span>
          {r.is_late && (
            <Pill tone="bad">
              {r.minutes_late ? tv("Late {{n}} min", { n: num(r.minutes_late) }) : tr("Late")}
            </Pill>
          )}
          {r.review_status === "PENDING" && <Pill tone="warn">{trc("Held", "punch")}</Pill>}
          {r.review_status === "REJECTED" && <Pill tone="bad">{tr("Rejected")}</Pill>}
          {r.punched_offline && <Pill tone="mute">{tr("Offline")}</Pill>}
        </span>
      ),
    },
    {
      key: "out",
      label: trc("Clock Out", "column"),
      render: (r) =>
        r.clock_out_at ? (
          <span className="flex flex-wrap items-center gap-1">
            <span className="num">{timeFmt(r.clock_out_at, r.timezone, date)}</span>
            {r.auto_closed_at && <Pill tone="mute">{tr("Auto Closed")}</Pill>}
          </span>
        ) : (
          <Pill tone="warn">{tr("Still In")}</Pill>
        ),
    },
    {
      key: "site",
      label: tr("On-site"),
      render: (r) => (
        <span className="flex flex-wrap items-center gap-1">
          <SitePill within={r.within_geofence} status={r.location_status} />
          {(r.location_status === "no_gps" || r.location_status === "delayed_gps") &&
            r.location_error && (
              <span className="micro normal-case">{tr(LOCATION_ERROR_LABEL[r.location_error])}</span>
            )}
        </span>
      ),
    },
    {
      key: "device",
      label: tr("Device"),
      /*
       * FOUR states, not three. `device_trusted: null` covers two genuinely
       * different facts, and the Devices panel below can tell them apart:
       * recorded-but-unjudged (the `off` policy) versus nothing presented at
       * all. Only "Unapproved" shouts, because it is the only one a manager has
       * to act on.
       */
      render: (r) =>
        r.device_trusted === true ? (
          <Pill tone="ok">{tr("Known")}</Pill>
        ) : r.device_trusted === false ? (
          <Pill tone="warn">{tr("Unapproved")}</Pill>
        ) : r.hr_device_id ? (
          // Recorded, but the `off` policy formed no opinion. Distinct from
          // "nothing presented" below — without this the register lists a
          // device the log row denies, and the two panels contradict.
          <Pill tone="mute">{tr("Recorded")}</Pill>
        ) : null,
    },
    {
      key: "where",
      label: tr("Where"),
      render: (r) => (
        <span className="text-muted-foreground">
          {[placeLine(r.geo_label), metres(r.distance_m)].filter(Boolean).join(" · ")}
        </span>
      ),
    },
    ...(can("edit")
      ? [
          {
            key: "_a",
            label: "",
            render: (r: api.AttendanceRow) =>
              r.clock_out_at ? (
                <div className="flex justify-end">
                  <Button size="sm" variant="outline" onClick={() => setReopening(r)}>
                    {tr("Reopen")}
                  </Button>
                </div>
              ) : null,
          },
        ]
      : []),
  ];
  return (
    <div>
      {reopening && (
        <ReopenShiftModal punch={reopening} onClose={() => setReopening(null)} onSaved={log.reload} />
      )}
      <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-muted-foreground">
        {tr("Clock-ins")} <ZoneNote timeZone={log.rows?.[0]?.timezone} />
      </h2>
      {(q || log.loading || log.total > 0) && (
        <div className="mb-3">
          <Input
            type="search"
            aria-label={tr("Search clock-ins")}
            placeholder={tr("Search")}
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            className="w-full sm:w-64"
          />
        </div>
      )}
      <DataList
        columns={cols}
        rows={log.rows}
        error={log.error}
        loading={log.loading}
        rowKey={(r) => r.attendance_id}
        empty={
          q
            ? { title: tr("No clock-in matches that.") }
            : { title: tr("No clock-ins") }
        }
      />
      <Pagination page={log.page} pageSize={log.pageSize} total={log.total} onPageChange={setPage} />
    </div>
  );
}

/* ── Absences for the day ── */
function AbsencePanel({ date }: { date: string }) {
  const a = useResource(() => api.absence(date), [date], { poll: pollFor(date) });
  const rows = a.data?.absent || [];
  // The day has not been reconciled — so this list is "has not arrived yet",
  // not "was absent". Saying so is the difference between a manager reading a
  // settled fact and reading the 09:00 state of a day still in progress; the
  // old panel presented the second as the first, with most of the company on it.
  const provisional = a.data && a.data.reconciled === false;
  return (
    <div>
      <div className="mb-2 flex items-center gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-muted-foreground">
          {provisional ? tr("Not In Yet") : tr("Absent")}{" "}
          <Pill tone={rows.length ? "bad" : "ok"}>{a.data?.count ?? 0}</Pill>
        </h2>
        {provisional && (
          <InfoHint label={tr("About Not In Yet")}>
            {tr("Days are settled automatically every night. Until then this lists everyone expected who has not clocked in yet. Days off, public holidays, approved leave, missions and suspensions are left out, and so is anyone who has not started yet.")}
          </InfoHint>
        )}
      </div>
      {a.loading ? (
        <div className="py-3 text-center micro">{tr("Loading…")}</div>
      ) : a.error ? (
        <ErrorState message={a.error} />
      ) : rows.length === 0 ? (
        <div className="lux-card p-4 text-sm text-muted-foreground">
          {!provisional
            ? tr("Nobody was absent.")
            : a.data?.expected === 0
              ? tr("Nobody is expected on this day.")
              : tr("Everyone expected has clocked in.")}
        </div>
      ) : (
        <ul className="lux-card divide-y divide-border">
          {rows.map((e) => (
            <li
              key={e.employee_id}
              className="flex items-center justify-between px-4 py-2 text-sm"
            >
              <span className="text-foreground">{e.full_name}</span>
              <span className="micro">{e.department || ""}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ── Worksite geofences (admin config) ──
 *
 * THREE WAYS TO PLACE THE PIN, in the order people actually reach for them:
 * search for the address, stand on it, or type the coordinates. The form used to
 * offer only the last two — so defining a yard you were not currently standing
 * in meant leaving the app for a map, and a transposed digit put the geofence in
 * the wrong hemisphere with nothing on screen to contradict it.
 *
 * The search is DEBOUNCED and never fires on mount: each call spends Geoapify
 * quota against a deploy-wide key on a 3,000/day free tier.
 */
const SEARCH_DEBOUNCE_MS = 300;
const MIN_SEARCH_CHARS = 3;

function PlaceSearch({ onPick }: { onPick: (hit: api.PlaceHit) => void }) {
  const [term, setTerm] = React.useState("");
  const [res, setRes] = React.useState<api.PlaceSearch | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // Bumped per search so a slow response cannot overwrite a fast one issued
  // after it — the classic typeahead race.
  const seq = React.useRef(0);

  React.useEffect(() => {
    const q = term.trim();
    if (q.length < MIN_SEARCH_CHARS) {
      setRes(null);
      setError(null);
      return;
    }
    const mine = (seq.current += 1);
    const handle = setTimeout(() => {
      setLoading(true);
      setError(null);
      api
        .searchPlaces(q, { limit: 6 })
        .then((r) => {
          if (mine === seq.current) setRes(r);
        })
        .catch((e) => {
          if (mine === seq.current) {
            setRes(null);
            setError(errMsg(e));
          }
        })
        .finally(() => {
          if (mine === seq.current) setLoading(false);
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(handle);
  }, [term]);

  const hits = res?.results ?? [];
  // The provider's own taxonomy, in words the admin can act on. A bare "nothing
  // found" is how an unconfigured key becomes a user who believes their yard
  // does not exist.
  const why =
    res && res.status !== "OK"
      ? tr(api.PLACE_SEARCH_MESSAGE[res.status] || "") || null
      : null;

  return (
    <div className="space-y-2">
      <Input
        type="search"
        value={term}
        onChange={(e) => setTerm(e.target.value)}
        placeholder={tr("Search an address or place, e.g. Bonabéri, Douala")}
        aria-label={tr("Search for the worksite address")}
      />
      <p role="status" aria-live="polite" className="sr-only">
        {loading
          ? tr("Searching…")
          : hits.length
            ? tv("{{n}} places found.", { n: num(hits.length) })
            : why || ""}
      </p>
      {loading && <p className="micro">{tr("Searching…")}</p>}
      {error && <ErrorState message={error} />}
      {why && !loading && <p className="micro text-muted-foreground">{why}</p>}
      {hits.length > 0 && (
        <ul className="max-h-56 divide-y divide-border overflow-auto rounded-lg border">
          {hits.map((h, i) => (
            <li
              key={h.provider_place_id || `${h.latitude},${h.longitude},${i}`}
            >
              <button
                type="button"
                onClick={() => {
                  onPick(h);
                  setTerm("");
                  setRes(null);
                }}
                className="block w-full px-3 py-2 text-left text-sm transition-colors hover:bg-accent"
              >
                <span className="block font-medium text-foreground">
                  {h.name || h.formatted}
                </span>
                {h.formatted && h.formatted !== h.name && (
                  <span className="block truncate micro normal-case text-muted-foreground">
                    {h.formatted}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A new worksite, or an existing one corrected: a wrong radius used to mean
 *  adding the site a second time (TIM-30). */
function SiteForm({
  site = null,
  onClose,
  onSaved,
}: {
  site?: api.WorkSite | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [f, setF] = React.useState({
    name: site?.name || "",
    latitude: site ? String(site.latitude) : "",
    longitude: site ? String(site.longitude) : "",
    radius_m: String(site?.radius_m || 150),
  });
  const set = (k: string, v: string) => setF((s) => ({ ...s, [k]: v }));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function useHere() {
    try {
      const fix = await api.getFix();
      setF((s) => ({
        ...s,
        latitude: String(fix.latitude),
        longitude: String(fix.longitude),
      }));
    } catch (e) {
      setError(errMsg(e));
    }
  }
  // The picked place fills the coordinates and SEEDS the name only while it is
  // still blank — retyping the name and then refining the search should not
  // silently undo the rename.
  function pick(h: api.PlaceHit) {
    setF((s) => ({
      ...s,
      name: s.name.trim() || h.name || (h.formatted || "").split(",")[0] || "",
      latitude: String(h.latitude),
      longitude: String(h.longitude),
    }));
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body = {
        name: f.name.trim(),
        latitude: Number(f.latitude),
        longitude: Number(f.longitude),
        radius_m: Number(f.radius_m) || 150,
      };
      await (site ? api.updateSite(site.work_site_id, body) : api.createSite(body));
      onSaved();
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }
  const placed = f.latitude !== "" && f.longitude !== "";
  const canSave = !!f.name.trim() && placed && !busy;
  return (
    <Modal
      open
      onClose={onClose}
      title={site ? tr("Edit Worksite") : tr("New Worksite")}
      description={tr("Clock-ins within the radius count as on-site.")}
    >
      <form className="space-y-4" onSubmit={submit}>
        <Field label={tr("Find the Location")}>
          <PlaceSearch onPick={pick} />
        </Field>
        <Button type="button" variant="outline" size="sm" onClick={useHere}>
          {tr("Use My Current Location")}
        </Button>

        <Field label={tr("Name")} required>
          <Input
            value={f.name}
            onChange={(e) => set("name", e.target.value)}
            placeholder={tr("Douala yard")}
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={tr("Latitude")} required>
            <Input
              className="num"
              value={f.latitude}
              onChange={(e) => set("latitude", e.target.value)}
              placeholder="4.0511"
            />
          </Field>
          <Field label={tr("Longitude")} required>
            <Input
              className="num"
              value={f.longitude}
              onChange={(e) => set("longitude", e.target.value)}
              placeholder="9.7679"
            />
          </Field>
          <Field label={tr("Radius (M)")}>
            <Input
              className="num"
              type="number"
              value={f.radius_m}
              onChange={(e) => set("radius_m", e.target.value)}
            />
          </Field>
        </div>
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={busy}
          >
            {tr("Cancel")}
          </Button>
          <Button type="submit" loading={busy} disabled={!canSave}>
            {site ? tr("Save Worksite") : tr("Add Worksite")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function Worksites() {
  const sites = useResource(() => api.listSites(), []);
  // Adding a worksite and switching one on or off are `edit` on attendance (MOD-14).
  const can = useLiveOnly(useCan("MOD-14"));
  const [open, setOpen] = React.useState<"new" | api.WorkSite | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  async function toggle(s: api.WorkSite) {
    setBusy(s.work_site_id);
    try {
      await api.updateSite(s.work_site_id, { is_active: !s.is_active });
      sites.reload();
    } catch (e) {
      reportActionError(e);
    } finally {
      setBusy(null);
    }
  }
  const cols: Column<api.WorkSite>[] = [
    {
      key: "name",
      label: tr("Worksite"),
      render: (s) => (
        <span className="font-medium text-foreground">{s.name}</span>
      ),
    },
    {
      key: "coords",
      label: tr("Centre"),
      render: (s) => (
        <span className="num text-muted-foreground">
          {Number(s.latitude).toFixed(4)}, {Number(s.longitude).toFixed(4)}
        </span>
      ),
    },
    {
      key: "radius",
      label: tr("Radius"),
      render: (s) => <span className="num">{s.radius_m} m</span>,
    },
    {
      key: "active",
      label: tr("Active"),
      render: (s) => (
        <Pill tone={s.is_active ? "ok" : "mute"}>
          {s.is_active ? tr("Active") : tr("Off")}
        </Pill>
      ),
    },
    ...(can("edit")
      ? [
          {
            key: "_a",
            label: "",
            render: (s: api.WorkSite) => (
              <div className="flex justify-end gap-1">
                <Button size="sm" variant="outline" onClick={() => setOpen(s)}>
                  {tr("Edit")}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  loading={busy === s.work_site_id}
                  onClick={() => toggle(s)}
                >
                  {s.is_active ? tr("Disable") : tr("Enable")}
                </Button>
              </div>
            ),
          },
        ]
      : []),
  ];
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold text-muted-foreground">{tr("Worksites")}</h2>
          <InfoHint label={tr("About worksites")}>
            {tr("Each worksite is a geofence: a centre and a radius. A clock-in inside the radius counts as on-site.")}
          </InfoHint>
        </div>
        {can("edit") && (
          <Button size="sm" variant="outline" onClick={() => setOpen("new")}>
            {tr("New Worksite")}
          </Button>
        )}
      </div>
      <DataList
        columns={cols}
        rows={sites.data}
        error={sites.error}
        loading={sites.loading}
        rowKey={(s) => s.work_site_id}
        empty={{
          title: tr("No worksites"),
          hint: tr("Add one so clock-ins can be checked against it."),
        }}
      />
      {open && (
        <SiteForm site={open === "new" ? null : open} onClose={() => setOpen(null)} onSaved={sites.reload} />
      )}
    </div>
  );
}

/* ── Registered devices (0524) ──
 *
 * A queue, not a directory: PENDING rows sort first because the only reason to
 * open this panel is to decide about them. A clock-in from a blocked device is
 * always held for approval, whatever the device rule says, and a device blocked
 * by mistake is approved again here (TIM-23).
 */
const DEVICE_TONE = { PENDING: "warn", TRUSTED: "ok", REVOKED: "bad" } as const;
const DEVICE_LABEL = {
  PENDING: "Waiting",
  TRUSTED: "Approved",
  REVOKED: "Blocked",
} as const;

/**
 * Click the name, type a real one.
 *
 * Inline rather than a modal because the auto-label is a placeholder that EVERY
 * row carries, so renaming is the common act here, not an exceptional one — and
 * a dialog per device would make the obvious thing the slow thing.
 *
 * Saves on Enter or blur, abandons on Escape. A failed save puts the old name
 * back rather than leaving the typed text sitting there looking saved.
 */
function EditableLabel({
  device,
  onSaved,
  canEdit,
}: {
  device: api.HrDevice;
  onSaved: () => void;
  /** The manager's rename is `edit` on attendance (MOD-14); without it the name is text. */
  canEdit: boolean;
}) {
  const [editing, setEditing] = React.useState(false);
  const [value, setValue] = React.useState(device.label);
  const [busy, setBusy] = React.useState(false);

  async function commit() {
    const next = value.trim();
    setEditing(false);
    if (!next || next === device.label) {
      setValue(device.label);
      return;
    }
    setBusy(true);
    try {
      await api.setDeviceStatus(device.hr_device_id, { label: next });
      onSaved();
    } catch (e) {
      setValue(device.label);
      reportActionError(e);
    } finally {
      setBusy(false);
    }
  }

  if (!canEdit) return <span className="block max-w-full truncate text-foreground">{value}</span>;
  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => setEditing(true)}
        disabled={busy}
        title={tr("Rename This Device")}
        className="block max-w-full truncate text-left text-foreground hover:underline disabled:opacity-60"
      >
        {value}
      </button>
    );
  }
  return (
    <Input
      // Focus follows the click that opened it; without this the person has to
      // click the name and then click again into the field.
      // eslint-disable-next-line jsx-a11y/no-autofocus
      autoFocus
      aria-label={tr("Device name")}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          void commit();
        }
        if (e.key === "Escape") {
          setValue(device.label);
          setEditing(false);
        }
      }}
      className="h-8"
    />
  );
}

function Devices() {
  const devices = useResource(() => api.listDevices(), []);
  // Approving, blocking and renaming a device are `edit` on attendance (MOD-14).
  const can = useLiveOnly(useCan("MOD-14"));
  const [busy, setBusy] = React.useState<string | null>(null);
  const [confirm, confirmDialog] = useConfirm();

  async function decide(d: api.HrDevice, status: "TRUSTED" | "REVOKED") {
    if (status === "REVOKED") {
      const ok = await confirm({
        title: tv("Block {{device}}?", { device: d.label }),
        body: tr("Every clock-in from it will wait here for approval. You can approve the device again later."),
        confirmLabel: tr("Block This Device"),
        cancelLabel: tr("Leave It"),
        destructive: true,
      });
      if (!ok) return;
    }
    setBusy(d.hr_device_id);
    try {
      await api.setDeviceStatus(d.hr_device_id, { status });
      devices.reload();
    } catch (e) {
      reportActionError(e);
    } finally {
      setBusy(null);
    }
  }

  const cols: Column<api.HrDevice>[] = [
    {
      key: "who",
      label: tr("Employee"),
      render: (d) => (
        <span className="font-medium text-foreground">
          {d.employee_name || ""}
        </span>
      ),
    },
    {
      key: "device",
      label: tr("Device"),
      /*
       * EDITABLE, because the auto-label is a placeholder by construction.
       *
       * The server can only ever derive a browser category from the user agent
       * — "Windows · Chrome" is true of every laptop in the company — so it
       * appends four characters of the fingerprint to make the rows DISTINCT.
       * Distinct is not the same as recognisable: "Windows · Chrome · 7f3a"
       * tells a manager which row is which and nothing about whose machine it
       * is.
       *
       * Only a person can supply that, so renaming is one click on the label
       * rather than buried behind an edit screen. It is also why the upsert
       * never overwrites `label`: a name somebody typed must survive that
       * device being seen again.
       */
      render: (d) => (
        <span>
          <EditableLabel
            device={d}
            onSaved={devices.reload}
            canEdit={can("edit")}
          />
          {d.platform && (
            <span className="block micro normal-case text-muted-foreground">
              {d.platform}
            </span>
          )}
        </span>
      ),
    },
    {
      key: "seen",
      label: tr("Last Used"),
      /*
       * The PLACE under the time (PR3). Approving a device means deciding
       * whether a machine you have never touched belongs to somebody, and the
       * generated label cannot help with that — "Windows · Chrome · 7f3a" is
       * true of every laptop in the company. Where it last clocked in from can:
       * a device that only ever appears at the yard is almost certainly the
       * yard's, and one that appears somewhere nobody works is the row this
       * queue exists to surface.
       */
      render: (d) => (
        <span>
          <span className="num block text-muted-foreground">
            {dateFmt(d.last_seen_at)}
          </span>
          {d.last_geo_label && (
            <span className="block micro normal-case text-muted-foreground">
              {placeLine(d.last_geo_label)}
            </span>
          )}
        </span>
      ),
    },
    {
      key: "location",
      label: tr("Location"),
      /*
       * What the phone last said about location permission (14403), so the
       * devices that will punch WITHOUT a location are visible before they do.
       * Reported with each punch; blank until the first one.
       */
      render: (d) =>
        d.location_permission === "granted" ? (
          <Pill tone="ok">{tr("Allowed")}</Pill>
        ) : d.location_permission === "denied" ? (
          <Pill tone="bad">{tr("Blocked")}</Pill>
        ) : d.location_permission === "prompt" ? (
          <Pill tone="warn">{tr("Not Asked")}</Pill>
        ) : d.location_permission === "unsupported" ? (
          <Pill tone="mute">{tr("No GPS")}</Pill>
        ) : null,
    },
    {
      key: "status",
      label: tr("Status"),
      render: (d) => (
        <Pill tone={DEVICE_TONE[d.status] || "mute"}>
          {tr(DEVICE_LABEL[d.status] || d.status)}
        </Pill>
      ),
    },
    ...(can("edit")
      ? [
          {
            key: "_a",
            label: "",
            render: (d: api.HrDevice) => (
              <div className="flex justify-end gap-1">
                {d.status !== "TRUSTED" && (
                  <Button
                    size="sm"
                    loading={busy === d.hr_device_id}
                    onClick={() => decide(d, "TRUSTED")}
                  >
                    {tr("Approve")}
                  </Button>
                )}
                {d.status !== "REVOKED" && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy === d.hr_device_id}
                    onClick={() => decide(d, "REVOKED")}
                  >
                    {tr("Block")}
                  </Button>
                )}
              </div>
            ),
          },
        ]
      : []),
  ];

  return (
    <div>
      {confirmDialog}
      <div className="mb-2 flex items-center gap-2">
        <h2 className="text-sm font-semibold text-muted-foreground">
          {tr("Registered Devices")}
        </h2>
        <InfoHint label={tr("About registered devices")}>
          {tr("Each phone or computer someone clocks in from. Click a name to rename it. Approve a device you recognise and block one you do not: a clock-in from a blocked device is always held for approval. When only approved devices are allowed, a clock-in from a new device waits too.")}
        </InfoHint>
      </div>
      <DataList
        columns={cols}
        rows={devices.data}
        error={devices.error}
        loading={devices.loading}
        rowKey={(d) => d.hr_device_id}
        empty={{ title: tr("No devices yet") }}
      />
    </div>
  );
}

/*
 * Three views (owner decision, 4 Dec 2026). "Reconciled Days" folded into
 * History: History already showed every settled day with its deduction and
 * its Waive button, and now carries the only-charged filter, the re-run and
 * the per-person correction too. One place for the past.
 */
const ATTENDANCE_TABS = ["day", "history", "map", "bonus"] as const;
type AttendanceView = (typeof ATTENDANCE_TABS)[number];
/** The query parameter, named once: `?view=bonus` is an address others link to. */
const VIEW_PARAM = "view";

const VIEWS: { key: AttendanceView; label: string }[] = [
  { key: "day", label: "Today" },
  { key: "history", label: "History" },
  { key: "map", label: "Map" },
];
/** Offered once the company has turned the attendance bonus on, to whoever may confirm a name (PPL-04). */
const BONUS_VIEW = { key: "bonus", label: "Bonus" } as const;

/**
 * The Map tab (PR3).
 *
 * Its own window state rather than the day picker above: a map of one calendar
 * day is almost always one pin per person and answers nothing, while the
 * question people actually bring to it — "where has this shift been clocking
 * in from" — is a period. It reuses the history widget's chips so the two tabs
 * cannot end up with different ideas of what "this quarter" means.
 */
function MapView() {
  const [period, setPeriod] = React.useState<Period>("7d");
  const [win, setWin] = React.useState(() => periodRange("7d"));
  return (
    <div className="space-y-4">
      <PeriodChips
        period={period}
        window={win}
        onPeriod={(p) => {
          setPeriod(p);
          if (p !== "custom") setWin(periodRange(p));
        }}
        onWindow={setWin}
      />
      <AttendanceMapTab from={win.from} to={win.to} />
    </div>
  );
}

export function AttendancePage() {
  const [date, setDate] = React.useState(today);
  /*
   * Today answers "who badged in, when and where"; History answers "what did
   * this period look like and cost, for the people I pick", and is where a
   * settled day is waived, corrected or re-run; Map answers "where from".
   *
   * History is the SAME widget My HR and the employee 360 mount, at a wider
   * scope. Three copies of this screen would be three answers to one question.
   */
  // `?view=bonus&month=2026-12` is the way in from a payroll.
  const [params] = useSearchParams();
  const [view, setView] = useUrlTab<AttendanceView>(ATTENDANCE_TABS, "day", VIEW_PARAM);
  const can = useCan("MOD-14");
  const bonus = useResource(() => api.bonusRule(), []);
  const seesBonus = Boolean(bonus.data?.enabled) && can("approve");
  const offered = [...VIEWS, ...(seesBonus ? [BONUS_VIEW] : [])];
  return (
    <section className={shell}>
      <PageHeader
        eyebrow={<HubCrumb area="People & HR" to="/hr" />}
        title={tr("Attendance")}
        description={tr("Team clock-ins, lateness and absences. Employees clock in/out from the clock in the title bar (or the floating cluster on a phone).")}
      />
      <HubTabs />{" "}
      {attendanceReadOnly() && (
        <Callout tone="info" className="mb-4">
          {tr("Attendance is shared with Live and read-only in Test. Switch to Live to make changes.")}
        </Callout>
      )}
      <AttendanceCharges />
      {bonus.data && <AttendanceBonusRule rule={bonus.data} onChanged={bonus.reload} />}
      <div className="chips mb-4">
        {offered.map((v) => (
          <button
            key={v.key}
            type="button"
            className={`chip ${view === v.key ? "on" : ""}`}
            aria-pressed={view === v.key}
            onClick={() =>
              pressTab(offered.map((o) => ({ value: o.key, label: tr(o.label) })), view, v.key, () => setView(v.key))
            }
          >
            {tr(v.label)}
          </button>
        ))}
      </div>
      {view === "day" ? (
        <>
          <div className="mb-4 flex items-center gap-3">
            <span className="micro">{tr("Day")}</span>
            <DateField
              value={date}
              onChange={setDate}
              className="w-auto"
            />
          </div>
          <HeldPunches live={date === today()} />
          <div className="grid gap-6 lg:grid-cols-[1.7fr_1fr]">
            <AttendanceLog date={date} />
            <AbsencePanel date={date} />
          </div>
          <div className="mt-8">
            <AttendanceClockRules />
          </div>
          <div className="mt-8">
            <Worksites />
          </div>
          <div className="mt-8">
            <Devices />
          </div>
        </>
      ) : view === "history" || (view === "bonus" && bonus.data && !seesBonus) ? (
        <AttendanceHistory scope="hr" />
      ) : view === "bonus" ? (
        seesBonus && <AttendanceBonusMonth initialMonth={params.get("month")} />
      ) : (
        <MapView />
      )}
    </section>
  );
}

export default AttendancePage;
