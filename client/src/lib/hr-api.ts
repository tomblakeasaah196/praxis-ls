/**
 * HR API helpers (typed) — attendance time-clock + worksite geofences.
 * Routes mirror src/modules/hr/attendance.
 */
import { type EmailChoice, type employeeLeaving, type WorkSchedule } from "@shared";
import type { EmailOpening } from "@/components/mail/use-email-window";
import { readBody, send, tenant, tenantBlob, tenantBlobPost, tenantDownload, tenantPaged, tenantWithProgress, uploadFile } from "./api-client";
import type { PendingApproval } from "./approval-state";
import type { HireFields, HireResult } from "./candidate-api";
import { tr } from "./i18n";
import { tokenStore } from "./token-store";
import { deviceId } from "./device-id";
import type { SigningProof } from "./signing-proof";
import { submitQueued, type SubmitResult } from "./outbox";

export type WorkSite = {
  work_site_id: string;
  entity_id?: string | null;
  name: string;
  latitude: number | string;
  longitude: number | string;
  radius_m: number;
  is_active: boolean;
};

export type AttendanceRow = {
  attendance_id: string;
  employee_id?: string | null;
  employee_name?: string | null;
  clock_in_at?: string | null;
  clock_out_at?: string | null;
  latitude?: number | string | null;
  longitude?: number | string | null;
  work_site_id?: string | null;
  distance_m?: number | string | null;
  within_geofence?: boolean | null;
  geo_label?: string | null;
  hr_device_id?: string | null;
  /** Was the punching device trusted AT PUNCH TIME. null = none presented. */
  device_trusted?: boolean | null;
  /** TRANSIENT, on the clock-in response only: this punch registered a device
   *  nobody has met before, so the clock offers to name it — once. */
  device_new?: boolean;
  /** What the punch presented, independent of whether a worksite exists.
   *  `late` (14403): a reading that arrived after the judging window. */
  location_source?: "gps" | "late" | "none" | null;
  /** Decorated: on_site | off_site | no_gps | unfenced | delayed_gps */
  location_status?: "on_site" | "off_site" | "no_gps" | "unfenced" | "delayed_gps";
  /** Why the phone had no location at the tap (14403). */
  location_error?: LocationErrorCode | null;
  /** When a reading that arrived after the punch was attached. */
  fix_at?: string | null;
  /** The phone's own id for the punch; how a late reading finds it. */
  client_ref?: string | null;
  /** Held on the phone while offline and sent later; `received_at` is when. */
  punched_offline?: boolean;
  out_punched_offline?: boolean;
  received_at?: string | null;
  /** 14403: a punch a `block` policy holds instead of refusing. */
  review_status?: "PENDING" | "APPROVED" | "REJECTED" | null;
  review_reasons?: ReviewReason[];
  review_note?: string | null;
  reviewed_at?: string | null;
  device_label?: string | null;
  device_status?: HrDevice["status"] | null;
  is_late?: boolean;
  minutes_late?: number;
  /** The start the lateness was measured against: the person's own schedule. */
  expected_start?: string | null;
  /** The workplace zone the clock times belong to (e.g. Africa/Douala). */
  timezone?: string | null;
  department?: string | null;
  /** Set when the system closed the shift itself, at the person's last activity. */
  auto_closed_at?: string | null;
};

export type AbsenceResult = {
  date: string;
  /** false = the day has not been reconciled yet (it is still running), so the
   *  list is the provisional "has not arrived" one, not a settled answer. */
  reconciled?: boolean;
  count: number;
  /** How many people the day expects in all. 0: nobody works that day. */
  expected?: number;
  absent: {
    employee_id: string;
    full_name: string;
    department?: string | null;
    status?: string;
    deduction_amount?: number | string | null;
    justified?: boolean;
  }[];
};

export type Fix = { latitude: number; longitude: number; accuracy?: number };

/** Why a punch had no location — the server's words (14403). */
export type LocationErrorCode = "denied" | "os_off" | "unavailable" | "timeout" | "unsupported";
/** Why a punch was held or flagged for a manager (14403). */
export type ReviewReason = "off_site" | "device" | "offline_time";

function qs(params?: Record<string, string | undefined>) {
  if (!params) return "";
  const q = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v) q.set(k, v);
  });
  const s = q.toString();
  return s ? "?" + s : "";
}

/* ── Registered devices (0524) ────────────────────────────────────────────────
 *
 * The id itself now lives in ./device-id, because it has to survive sign-out
 * and only auth-context's logout can arrange that — see the header there.
 * Re-exported from here so the clock's call sites keep one import.
 */
export { deviceId } from "./device-id";

export type DeviceInfo = {
  fingerprint: string;
  label?: string;
  platform?: string;
  /** What the browser says about location, so HR can see which phones will
   *  punch without one before they do (14403). */
  location_permission?: "granted" | "denied" | "prompt" | "unsupported";
};
/** The device block sent with a punch, or null when this browser can't keep an
 *  id. `user_agent` is deliberately absent — the server reads the real header. */
export function deviceInfo(): DeviceInfo | null {
  const fingerprint = deviceId();
  if (!fingerprint) return null;
  const platform =
    (navigator as { userAgentData?: { platform?: string } }).userAgentData
      ?.platform ||
    navigator.platform ||
    undefined;
  return { fingerprint, platform };
}

export type HrDevice = {
  hr_device_id: string;
  employee_id: string;
  employee_name?: string | null;
  label: string;
  platform?: string | null;
  user_agent?: string | null;
  status: "PENDING" | "TRUSTED" | "REVOKED";
  first_seen_at?: string | null;
  last_seen_at?: string | null;
  /** Where this device last punched from, in words (PR3). Null when no punch
   *  from it ever carried a place name — a device that has only ever clocked in
   *  without GPS has nothing to show, which is itself worth seeing. */
  last_geo_label?: string | null;
  last_punch_at?: string | null;
  /** What the phone last said about location permission, and when (14403). */
  location_permission?: "granted" | "denied" | "prompt" | "unsupported" | null;
  location_checked_at?: string | null;
};
export const listDevices = (params?: { employee_id?: string }) =>
  tenant<HrDevice[]>("/attendance/devices" + qs(params));
export const registerDevice = (body: {
  employee_id?: string;
  device: DeviceInfo;
}) => tenant<HrDevice>("/attendance/devices", { method: "POST", body });
export const setDeviceStatus = (
  id: string,
  patch: { status?: "TRUSTED" | "REVOKED"; label?: string },
) =>
  tenant<HrDevice>(`/attendance/devices/${id}`, {
    method: "PATCH",
    body: patch,
  });

/**
 * Rename your OWN device — the grant that lets you punch, not the one that
 * approves devices. `setDeviceStatus` above is the manager's endpoint and needs
 * MOD-14 `edit`, which an ordinary employee does not have; without this pair an
 * employee could never name their own phone.
 */
export const renameOwnDevice = (id: string, label: string) =>
  tenant<HrDevice>(`/attendance/devices/${id}/name`, { method: "PATCH", body: { label } });

export const openPunch = () => tenant<AttendanceRow | null>("/attendance/open");
/**
 * The clock's state for the caller, always from LIVE (the server pins it).
 *
 * `linked` tells "not an employee" apart from "not on shift", which
 * `openPunch` answers identically (null). `done` is today's finished shift,
 * which locks the clock until tomorrow; `undo_until` is the end of the
 * two-minute window in which the person can take that clock-out back.
 * `expected_minutes` is today's target from their schedule, null on a day off.
 */
export type ClockReminder = {
  /** What is due of the caller right now: start the day, or end it. */
  kind: "CLOCK_IN" | "CLOCK_OUT";
  /** When it fell due (their own start or end time), ISO. */
  due_at: string | null;
  /** The workplace's IANA zone: `due_at` is printed on its clock, not the device's. */
  timezone?: string | null;
  /** The "Still Working" choices, in minutes. Empty for a clock-in. */
  snooze_minutes: number[];
  snoozed_until: string | null;
};
export type ClockState = {
  linked: boolean;
  /** The in-app clock reminder, decided on the server by the same rule as the push. Null when nothing is due. */
  reminder?: ClockReminder | null;
  open: AttendanceRow | null;
  done: AttendanceRow | null;
  expected_minutes: number | null;
  undo_until: string | null;
  /** Is THIS browser on the caller's device register? Null when the browser
   *  keeps no device id. The clock asks for a name before the first punch
   *  from a device it does not know. */
  device?: { known: boolean; hr_device_id: string | null; label: string | null; status: HrDevice["status"] | null } | null;
};
/** The clock's state for the caller, with this browser's device id so the
 *  answer can say whether the device is registered yet. */
export const clockState = () => {
  const id = deviceId();
  return tenant<ClockState>("/attendance/me" + qs({ device: id || undefined }));
};
/** "Still Working": no clock-out reminder for 30 minutes or an hour. */
export const snoozeClockReminder = (minutes: 30 | 60) =>
  tenant<{ snoozed_until: string }>("/attendance/reminder/snooze", { method: "POST", body: { minutes } });
/** The company-wide switch for lateness and absence charges. */
export type AttendanceCharges = { enabled: boolean; active_rules: number };
export const attendanceCharges = () => tenant<AttendanceCharges>("/attendance/charges");
export const setAttendanceCharges = (enabled: boolean) =>
  tenant<AttendanceCharges>("/attendance/charges", { method: "PUT", body: { enabled } });
/** Counted, counted and flagged, or held for a manager. */
export type ClockRule = "off" | "warn" | "block";
/** What happens to a clock-in away from every worksite, and to one from a device nobody has approved. */
export type ClockRules = { away: ClockRule; device: ClockRule };
export const clockRules = () => tenant<ClockRules>("/attendance/clock-rules");
export const setClockRules = (rules: Partial<ClockRules>) =>
  tenant<ClockRules>("/attendance/clock-rules", { method: "PUT", body: rules });
/** The attendance bonus (PPL-04): two marks out of 100 and one amount in francs. Null until somebody sets it. */
export type BonusRule = {
  enabled: boolean;
  attendance_pct: number | null;
  punctuality_pct: number | null;
  amount: number | null;
};
export type BonusPerson = {
  employee_id: string;
  employee_name: string | null;
  department: string | null;
  days_attended: number;
  days_expected: number;
  attendance_pct: number | null;
  days_on_time: number;
  days_worked: number;
  punctuality_pct: number | null;
  reached: boolean;
  /** Why this name cannot be ticked: no company, one Praxis pays nobody for, gone before the next payroll, or your own. */
  blocked: "NO_COMPANY" | "ABROAD" | "LEFT" | "OWN" | null;
  /** The month whose payroll would pay it. */
  pay_month: string | null;
  bonus: { amount: number; status: "CONFIRMED" | "PAID"; pay_month: string } | null;
};
/** `finished` is false while the month still runs: the figures can move. */
export type BonusMonth = { month: string; finished: boolean; rule: BonusRule; people: BonusPerson[] };
export const bonusRule = () => tenant<BonusRule>("/attendance/bonus-rule");
export const setBonusRule = (rule: Partial<BonusRule>) =>
  tenant<BonusRule>("/attendance/bonus-rule", { method: "PUT", body: rule });
export const bonusMonth = (month: string) => tenant<BonusMonth>(`/attendance/bonus?month=${month}`);
export const confirmBonus = (month: string, employeeIds: string[]) =>
  tenant<BonusMonth>("/attendance/bonus/confirm", { method: "POST", body: { month, employee_ids: employeeIds } });
export const withdrawBonus = (month: string, employeeId: string) =>
  tenant<BonusMonth>("/attendance/bonus/withdraw", { method: "POST", body: { month, employee_id: employeeId } });
/** Take back a clock-out made in the last two minutes. */
export const undoClockOut = () =>
  tenant<AttendanceRow>("/attendance/undo-clock-out", { method: "POST", body: {} });
/** A manager corrects the end of a shift. With a time, the shift ended then;
 *  without one, and only on the day itself, it is still running. */
export const reopenPunch = (id: string, clockOutAt: string | null = null) =>
  tenant<AttendanceRow>(`/attendance/${id}/reopen`, { method: "POST", body: { clock_out_at: clockOutAt } });
export type ClockInBody = Partial<Fix> & {
  employee_id?: string;
  device?: DeviceInfo | null;
  location_error?: LocationErrorCode;
  client_ref?: string;
  tapped_at?: string;
};
export const clockIn = (body: ClockInBody) =>
  tenant<AttendanceRow>("/attendance/clock-in", { method: "POST", body });
export type ClockOutBody = { latitude?: number; longitude?: number; id?: string; tapped_at?: string };
export const clockOut = (body: ClockOutBody = {}) =>
  tenant<AttendanceRow>("/attendance/clock-out", { method: "POST", body });

/**
 * The clock's own punches, held on the phone when there is no network (14403).
 *
 * Through the outbox, so a punch made in a dead zone is not "Failed" and gone:
 * it is queued with its `Idempotency-Key`, keeps the moment it was tapped in
 * `tapped_at`, and goes out by itself on reconnect. A 4xx still throws — the
 * server's decisions are not retried.
 */
export const punchIn = (body: ClockInBody): Promise<SubmitResult<AttendanceRow>> =>
  submitQueued<AttendanceRow>({ path: "/attendance/clock-in", method: "POST", body, label: tr("Clock In"), anyEnv: true });
export const punchOut = (body: ClockOutBody = {}): Promise<SubmitResult<AttendanceRow>> =>
  submitQueued<AttendanceRow>({ path: "/attendance/clock-out", method: "POST", body, label: tr("Clock Out"), anyEnv: true });

/** A location reading that arrived after its punch, addressed by `client_ref`. */
export type AttachFixBody = Fix & {
  client_ref?: string;
  attendance_id?: string;
  phase?: "in" | "out";
  fix_at?: string;
};
export const attachFix = (body: AttachFixBody): Promise<SubmitResult<AttendanceRow>> =>
  submitQueued<AttendanceRow>({ path: "/attendance/fix", method: "POST", body, label: tr("Clock Location"), anyEnv: true });

/** Punches held for a manager's decision (14403). */
export const reviewQueue = () => tenant<AttendanceRow[]>("/attendance/review");
export const reviewPunch = (id: string, body: { decision: "APPROVED" | "REJECTED"; note?: string }) =>
  tenant<AttendanceRow>(`/attendance/${id}/review`, { method: "POST", body });
export const absence = (date?: string) =>
  tenant<AbsenceResult>("/attendance/absence" + qs({ date }));

/* ── Reconciled days + house rules (0697) ──────────────────────────────────
 *
 * A reconciled day is what `attendance_log` never was: one row per employee per
 * date, with approved leave, holidays and non-working days as first-class
 * states rather than as a missing punch — and with the money at stake frozen
 * onto it. It is what payroll reads and what an employee disputes.
 */
export type AttendanceDay = {
  attendance_day_id: string;
  employee_id: string;
  employee_name?: string | null;
  work_date: string;
  status:
    | "PRESENT"
    | "LATE"
    | "ABSENT"
    | "ON_LEAVE"
    | "ON_MISSION"
    | "SUSPENDED"
    | "OFF"
    | "WEEKEND"
    | "HOLIDAY";
  expected_start_time?: string | null;
  first_clock_in_at?: string | null;
  last_clock_out_at?: string | null;
  minutes_late: number;
  daily_rate: number | string;
  deduction_pct: number | string;
  deduction_amount: number | string;
  justified: boolean;
  justification?: string | null;
  hr_query_id?: string | null;
  leave_request_id?: string | null;
  /** The rule that charged this day, and the SOP clause behind it. */
  rule_name?: string | null;
  rule_code?: string | null;
  sop_document_id?: string | null;
  sop_title?: string | null;
  /* ── Joined for the history widget and the export (PR2) ─────────────────
   * The day row and the downloaded file are drawn from the SAME query, so the
   * screen and the spreadsheet cannot disagree about what a day was. */
  department?: string | null;
  entity_id?: string | null;
  entity_name?: string | null;
  /** Named when the day is ON_LEAVE — what makes leave a first-class row
   *  rather than a missing punch. */
  leave_type_name?: string | null;
  /** The punch behind the day, when there was one. Null on an absence, a
   *  holiday or a day off — which is why the location cell is blank there
   *  rather than reading "no GPS". */
  attendance_id?: string | null;
  latitude?: number | string | null;
  longitude?: number | string | null;
  within_geofence?: boolean | null;
  location_source?: "gps" | "none" | null;
  location_status?: AttendanceRow["location_status"];
  geo_label?: string | null;
  distance_m?: number | string | null;
  device_label?: string | null;
  device_trusted?: boolean | null;
  /** HR's correction of this one day (14960). Null = as reconciled. */
  corrected_status?: CorrectableStatus | null;
  correction_reason?: string | null;
  corrected_at?: string | null;
};

/** What HR may set a reconciled day to by hand. LATE is not offered. */
export type CorrectableStatus = "PRESENT" | "ABSENT" | "ON_LEAVE" | "OFF";

export type HrRule = {
  hr_rule_id: string;
  code: string;
  name: string;
  description?: string | null;
  kind: "LATENESS" | "ABSENCE" | "REWARD" | "CONDUCT";
  metric?: string | null;
  comparator?: "gte" | "lte" | null;
  threshold?: number | string | null;
  tiers: { after_minutes: number; deduction_pct: number }[];
  effect:
    | "DEDUCT_PCT_DAY"
    | "DEDUCT_FIXED"
    | "BONUS_FIXED"
    | "BONUS_PCT_SALARY"
    | "SALARY_INCREASE_PCT"
    | "QUERY_ONLY";
  effect_value?: number | string | null;
  auto_query: boolean;
  query_severity: "INFO" | "WARNING" | "SERIOUS";
  query_due_days: number;
  sop_document_id?: string | null;
  sop_title?: string | null;
  is_active: boolean;
  is_system: boolean;
};

export const attendanceDays = (p: { from: string; to: string; employee_id?: string }) =>
  tenant<AttendanceDay[]>("/attendance/days" + qs(p));
export const myAttendanceDays = (p: { from: string; to: string }) =>
  tenant<AttendanceDay[]>("/attendance/days/mine" + qs(p));
export const justifyDay = (dayId: string, body: { justified: boolean; justification?: string }) =>
  tenant<AttendanceDay>(`/attendance/days/${dayId}/justify`, { method: "POST", body });
/** Change one person's reconciled day, or hand it back (`status: null`). */
export const correctDay = (dayId: string, body: { status: CorrectableStatus | null; reason?: string }) =>
  tenant<AttendanceDay>(`/attendance/days/${dayId}/correct`, { method: "POST", body });
export const runReconcile = (date?: string) =>
  tenant<{ work_date: string; employees: number; written: number; chargeable: number }>(
    "/attendance/reconcile",
    { method: "POST", body: date ? { date } : {} },
  );

/* ── History & analytics (PR2) ─────────────────────────────────────────────
 *
 * One payload behind three screens — My HR, the HR history tab and the
 * employee 360 attendance tab — because they are the same report at three
 * scopes, and a second endpoint per screen is how the three start disagreeing
 * about what a month was.
 *
 * The `/mine` variants take no grant and resolve the employee from the token,
 * so there is nothing on their query to point at somebody else.
 */

/** Totals over a window. The same shape for the whole window, one department
 *  and one person, so a KPI row and a compare row render from one component.
 *  A rate is `null` when nothing was measured — never 0, which reads as
 *  "never on time", and never 100, which reads as "flawless". */
export type AttendanceTotals = {
  employees: number;
  /** Working days owed, from the entity calendar + employee overrides. */
  expected_days: number;
  reconciled_days: number;
  attended_days: number;
  present_days: number;
  late_days: number;
  absent_days: number;
  on_leave_days: number;
  holiday_days: number;
  off_days: number;
  /** leave + holiday + non-working. */
  days_off: number;
  minutes_late: number;
  hours_worked: number;
  /** Charged. A waived day is in `waived_total` instead. */
  deduction_total: number;
  waived_total: number;
  punches: number;
  on_site_punches: number;
  off_site_punches: number;
  no_gps_punches: number;
  unfenced_punches: number;
  /** On-time days over ATTENDED days. Absence is its own figure. */
  punctuality_pct: number | null;
  /** Owed days that are settled: attended or absent. Approved leave and a day
   *  the nightly run has not reached are owed by the calendar but are neither. */
  owed_settled_days?: number;
  /** Of those, the days attended. */
  owed_attended_days?: number;
  /** `owed_attended_days` over `owed_settled_days`. */
  attendance_pct: number | null;
  absence_pct: number | null;
  /** Over punches a geofence could actually judge — a no-GPS punch is not
   *  evidence of being elsewhere. */
  on_site_pct: number | null;
};

/** One date in the window. `expected` is how many people owed work that day —
 *  0 on a weekend, which is what makes the heatmap a calendar rather than a
 *  grid of gaps. `status` is set only when one person is in scope. */
export type AttendanceHeatCell = {
  date: string;
  weekday: number | null;
  expected: number | null;
  reconciled: number;
  present: number;
  late: number;
  absent: number;
  on_leave: number;
  on_mission?: number;
  suspended?: number;
  holiday: number;
  off: number;
  minutes_late: number;
  hours_worked: number;
  status: AttendanceDay["status"] | null;
};

export type AttendanceAnalytics = {
  window: { from: string; to: string; days: number };
  kpis: AttendanceTotals;
  heatmap: AttendanceHeatCell[];
  byDepartment: (AttendanceTotals & { department: string })[];
  byEmployee: (AttendanceTotals & {
    employee_id: string;
    employee_name: string | null;
    department: string | null;
  })[];
  /** The day rows behind the numbers — the table under the KPIs draws these,
   *  so the two halves of the screen cannot disagree about the window. */
  days: AttendanceDay[];
  /** The row ceiling cut the window short. Narrow the selection. */
  truncated: boolean;
  timezone: string | null;
  /** Street-map tiles for the own-pins map (see AttendanceMap.tile_url). */
  tile_url?: string | null;
  /** "calendar" when expected days were resolved; null when they could not be. */
  expected_source: "calendar" | null;
};

export type AttendanceWindow = {
  from: string;
  to: string;
  employee_id?: string;
  employee_ids?: string;
  department?: string;
};

export const attendanceAnalytics = (p: AttendanceWindow) =>
  tenant<AttendanceAnalytics>("/attendance/analytics" + qs(p));
export const myAttendanceAnalytics = (p: { from: string; to: string }) =>
  tenant<AttendanceAnalytics>("/attendance/analytics/mine" + qs(p));
export const myPunches = (p: { from: string; to: string }) =>
  tenant<AttendanceRow[]>("/attendance/punches/mine" + qs(p));

export type ExportFormat = "csv" | "xlsx";

/** `attendance-{from}-{to}.{ext}` — the filename the server sends, repeated
 *  here because `tenantDownload` names the saved file. */
const exportFilename = (p: { from: string; to: string }, format: ExportFormat) =>
  `attendance-${p.from}-${p.to}.${format}`;

/**
 * Download the window. The file is built SERVER-side by the house spreadsheet
 * toolkit (branded, currency-aware, injection-safe) — the client never gains a
 * spreadsheet writer for one button.
 *
 * `sheet` only means anything for csv, which cannot carry two sheets; the xlsx
 * always carries both Days and Punches.
 */
export const downloadAttendanceExport = (
  p: AttendanceWindow,
  format: ExportFormat = "xlsx",
  sheet?: "days" | "punches",
) => tenantDownload("/attendance/export" + qs({ ...p, format, sheet }), exportFilename(p, format));

export const downloadMyAttendanceExport = (
  p: { from: string; to: string },
  format: ExportFormat = "xlsx",
  sheet?: "days" | "punches",
) => tenantDownload("/attendance/export/mine" + qs({ ...p, format, sheet }), exportFilename(p, format));

/* ── The map layer (PR3) ───────────────────────────────────────────────────
 *
 * ONE endpoint for every caller, and the payload is what the SERVER decided the
 * caller may see — `scope` says which of the guide's matrix rows they landed on
 * rather than the client choosing a request to make. That direction matters:
 * a client that picked between a "team" and a "self" URL would be the thing
 * deciding, and the first bug in it would be somebody else's coordinates.
 *
 * `ops.allowed` is a CUE, not data. The commercial lanes are the Control
 * Tower's own model, fetched from `/dashboard/control-tower` (MOD-00A-gated in
 * its own right) and projected through the existing map model — so an
 * attendance-only user simply never makes that request, and HR never carries a
 * second copy of the ops query.
 */
export type MapPunch = {
  attendance_id: string;
  employee_id: string;
  employee_name?: string | null;
  department?: string | null;
  clock_in_at?: string | null;
  clock_out_at?: string | null;
  latitude: number;
  longitude: number;
  accuracy_m?: number | null;
  distance_m?: number | null;
  within_geofence?: boolean | null;
  geo_label?: string | null;
  work_site_id?: string | null;
  device_label?: string | null;
  location_status?: AttendanceRow["location_status"];
};

export type MapWorkSite = {
  work_site_id: string;
  entity_id?: string | null;
  name: string;
  latitude: number;
  longitude: number;
  radius_m: number;
};

export type AttendanceMap = {
  from: string;
  to: string;
  /** Which matrix row the caller landed on: team pins, own pins, or nothing. */
  scope: "team" | "self" | "none";
  punches: MapPunch[];
  worksites: MapWorkSite[];
  /** Punches with no fix at all. Counted rather than pinned — inventing a
   *  coordinate for them is the spoofing the guide forbids, and dropping them
   *  silently makes the map read as "everybody was on site". */
  no_gps_count: number;
  truncated?: boolean;
  timezone?: string | null;
  /** A tile provider, or null → coordinates plus an OSM link. */
  tiles?: "geoapify" | null;
  /** Street-map tile template through our own server, or null with no key. */
  tile_url?: string | null;
  ops: { allowed: boolean };
};

export const attendanceMap = (p: { from: string; to: string }) =>
  tenant<AttendanceMap>("/attendance/map" + qs(p));

/** Run the weekly lateness summariser now — the backfill and the sandbox
 *  rehearsal. Idempotent: the week is keyed on its end date. */
export const runWeeklySummaries = (body: { week_start?: string; week_end?: string } = {}) =>
  tenant<{ weekStart: string; weekEnd: string; candidates: number; queries: number; employees: number }>(
    "/attendance/weekly-summaries",
    { method: "POST", body },
  );

/* ── Standard operating procedures (MOD-16 / 0704) ────────────────────────
 * A procedure is a DOCUMENT now, not a title row: `body_md` is the text (the
 * AI draft, or the editable skeleton a tenant with no AI vendor gets), the
 * PDF is rendered from it, and `ai_generated` says which produced it. */
export type SopDocument = {
  sop_document_id: string;
  /** Its versions share it. Null on the ones made before they were numbered (SIG-08). */
  doc_number?: string | null;
  title?: string | null;
  category?: string | null;
  version_no?: number | null;
  is_active?: boolean;
  body_md?: string | null;
  summary?: string | null;
  scope?: "COMPANY" | "DEPARTMENT" | "OPERATIONS" | null;
  department?: string | null;
  owner_role?: string | null;
  effective_on?: string | null;
  review_on?: string | null;
  ai_generated?: boolean | null;
  ai_model?: string | null;
  ai_drafted_at?: string | null;
  pdf_vault_id?: string | null;
  /** The filed PDF was made before the text or the details last changed. */
  pdf_is_stale?: boolean;
  /** Its words are changed in the next version only. */
  signed?: boolean;
  /** Every version of this procedure, newest first. On one procedure, not on a list. */
  versions?: SopVersion[];
  created_at?: string | null;
};
export type SopVersion = { sop_document_id: string; version_no: number; is_active: boolean; effective_on: string | null; pdf_vault_id: string | null };
export const listSops = () => tenant<SopDocument[]>("/sops");
/** What the register's figures count, and the categories to filter it by: every
 *  procedure, not the page in view. */
export type SopSummary = { total: number; active: number; drafted: number; categories: string[] };
export const sopSummary = () => tenant<SopSummary>("/sops/summary");
export const getSop = (id: string) => tenant<SopDocument>(`/sops/${id}`);
export const createSop = (body: {
  title: string;
  category?: string;
  version_no?: number;
  body_md?: string;
  summary?: string;
  scope?: "COMPANY" | "DEPARTMENT" | "OPERATIONS";
  department?: string;
  owner_role?: string;
  effective_on?: string;
}) => tenant<SopDocument>("/sops", { method: "POST", body });
export const updateSop = (id: string, body: Partial<SopDocument>) =>
  tenant<SopDocument>(`/sops/${id}`, { method: "PATCH", body });
/** Archive the version in force and start the next one, with the same words. */
export const startSopVersion = (id: string, body: { effective_on?: string | null }) =>
  tenant<SopDocument>(`/sops/${id}/versions`, { method: "POST", body });
export const archiveSop = (id: string) => tenant<{ archived: boolean }>(`/sops/${id}`, { method: "DELETE" });
/**
 * Draft the procedure from the company's own words (0704). The model writes
 * the PROSE; the facts (scope, department, owner, effective date, purpose,
 * steps) travel from this input to their own columns and are echoed into the
 * document — never invented. A tenant with no AI vendor still gets an
 * editable skeleton, and `ai_generated` records which.
 */
export const draftSop = (
  id: string,
  body: {
    title?: string;
    scope?: "COMPANY" | "DEPARTMENT" | "OPERATIONS";
    department?: string;
    owner_role?: string;
    category?: string;
    effective_on?: string;
    purpose?: string;
    steps?: string[];
    /** The person agreed that the draft replaces the text they have. */
    replace?: boolean;
  },
) => tenant<SopDocument>(`/sops/${id}/draft`, { method: "POST", body });
/** Render the procedure to a real, vaulted PDF. Refuses an empty body — a
 *  blank procedure that looks correct is worse than none. */
export const renderSopPdf = (id: string) =>
  tenant<SopDocument>(`/sops/${id}/render`, { method: "POST", body: {} });

export const listHrRules = (p?: { kind?: string; active?: string }) =>
  tenant<HrRule[]>("/sops/rules" + qs(p));
export const createHrRule = (body: Partial<HrRule> & { code: string; name: string; kind: string }) =>
  tenant<HrRule>("/sops/rules", { method: "POST", body });
export const updateHrRule = (id: string, body: Partial<HrRule>) =>
  tenant<HrRule>(`/sops/rules/${id}`, { method: "PATCH", body });
/** Only a rule never applied to anybody; the server names the reason otherwise. */
export const deleteHrRule = (id: string) => tenant(`/sops/rules/${id}`, { method: "DELETE" });

/* ── Payroll runs ── */
export type PayrollRun = {
  payroll_run_id: string;
  entity_id?: string | null;
  /** The entity's legal name, joined by the list and the run (repo.listRuns). */
  entity_name?: string | null;
  period_code: string;
  status: string;
  entry_id?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  /** Sums of the run's items, never stored: a recompute replaces the items. */
  headcount?: number;
  gross_total?: number | string;
  net_total?: number | string;
  employer_total?: number | string;
  /** Set once a validated payroll was cancelled (PAY-04). It stays on record. */
  cancelled_at?: string | null;
  cancel_reason?: string | null;
  cancelled_by_name?: string | null;
};
/** A refusal inside an answer: the same three fields an `ApiError` carries. */
export type Refusal = { code: string; message: string; fields?: Record<string, unknown> | null };
/** One pay line as payroll.rules stores it: base salary aside, every cash
 *  allowance, bonus and benefit in kind, each with its own tax treatment. */
export type SlipLine = {
  label: string;
  kind?: string | null;
  code?: string | null;
  amount: number;
  taxable?: boolean;
  cnps?: boolean;
  cash?: boolean;
};
/** A deduction from net pay, as the run took it (14790). */
export type SlipDeduction = {
  label: string;
  kind?: string | null;
  ref?: string | null;
  reason?: string | null;
  amount: number;
  requested?: number;
  /** Why less than the instalment was taken: the décret 94/197 cap or the net. */
  limited_by?: "LEGAL_CAP" | "NET" | null;
  capped?: boolean;
  /** Set when no legal instrument is on file. Shown on screen, never printed. */
  legal_warning?: "NO_INSTRUMENT" | "COURT_ORDER_MISSING" | null;
  /** What the plan still holds once this month is taken. */
  outstanding_after?: number;
};
export type SlipWarning = {
  code: string;
  label?: string | null;
  ref?: string | null;
  amount?: number;
  requested?: number;
};
/** The payslip as the run computed and stored it (payroll.rules.computePayslip). */
export type Slip = {
  gross?: number;
  base?: number;
  base_salary?: number;
  cash_lines?: SlipLine[];
  benefits_in_kind?: SlipLine[];
  /* ── What the month did to this payslip (0697/0698) ─────────────────────
   *
   * The two sides go to different places and the payslip has to show both, or
   * "why is this less than last month?" is unanswerable. Time not worked came
   * off GROSS (so the tax is lower too); a deduction came off NET.
   */
  absence_deduction?: number;
  unpaid_leave_deduction?: number;
  /** What a month already paid got wrong, put right on this one (PAY-03):
   *  taken when `amount` is positive, given back when it is negative. */
  late_time_off?: { period: string; kind: "ATTENDANCE" | "UNPAID_LEAVE"; days?: number; amount: number }[];
  attendance?: {
    /** false = the month was never reconciled, so a zero here means "nobody
     *  looked", not "nobody was late". */
    reconciled: boolean;
    late_days: number;
    absent_days: number;
    unpaid_leave_days: number;
    waived_days: number;
  };
  /** The days of the month this person was employed (payroll.inputs.employment). */
  employment?: {
    from: string;
    to: string;
    days: number;
    period_days: number;
    joined: boolean;
    left: boolean;
  };
  taxable_gross?: number;
  cnps_base?: number;
  cnps_base_capped?: number;
  irpp_base?: number;
  cfc_base?: number;
  employer_base?: number;
  employee?: {
    cnps_pension?: number;
    irpp?: number;
    cac?: number;
    cfc?: number;
    rav?: number;
    tdl?: number;
  };
  employer?: {
    pension?: number;
    family?: number;
    injury?: number;
    cfc?: number;
    fne?: number;
  };
  rates?: Record<string, number>;
  total_employee_deductions?: number;
  total_employer_charges?: number;
  net_before_recovery?: number;
  withholding_shortfall?: number;
  seizable_cap?: number;
  post_tax_deductions?: SlipDeduction[];
  total_post_tax_deductions?: number;
  net_pay?: number;
  employer_cost?: number;
  ytd?: { gross: number; taxable: number; cnps: number; irpp: number; net: number };
  warnings?: SlipWarning[];
};

/* ── Salary advances (0698) ── */
export type SalaryAdvance = {
  salary_advance_id: string;
  employee_id: string;
  employee_name?: string | null;
  leave_request_id?: string | null;
  amount: number | string;
  instalments: number;
  instalment_amount: number | string;
  first_period_code: string;
  status: "ACTIVE" | "SETTLED" | "SUSPENDED" | "WRITTEN_OFF";
  note?: string | null;
  /* ── What it is and on what authority (14790) ──────────────────────────── */
  kind?: DeductionKind | null;
  /** What happened, in the operator's words. Required unless the employee asked for it. */
  reason?: string | null;
  incident_on?: string | null;
  legal_basis?: LegalBasis | null;
  legal_ref?: string | null;
  legal_verified_on?: string | null;
  /** The scan in the vault: GET /payroll/advances/:id/evidence. */
  evidence_document_id?: string | null;
  created_at?: string | null;
  /** Whether the money went out (PAY-06). NONE for a kind that hands none over. */
  payment_state?: AdvancePaymentState | null;
  paid_out?: number | string;
  /** The newest payment request asking for it. */
  payment_request?: { cash_request_id: string; doc_number?: string | null; status: string } | null;
  paid_outside?: boolean;
  paid_outside_on?: string | null;
  cancel_reason?: string | null;
  /** Derived, never stored — amount less the APPLIED instalments. */
  recovered: number | string;
  outstanding: number | string;
  repayments?: {
    repayment_id: string;
    period_code: string;
    amount: number | string;
    status: "PENDING" | "APPLIED" | "REVERSED";
    run_status?: string | null;
  }[];
};

export type AdvancePaymentState = "NONE" | "NOT_PAID" | "REQUESTED" | "PART_PAID" | "PAID" | "PAID_OUTSIDE";

/** Every kind payroll may take from net pay. No fine: Code du travail art. 30. */
export const DEDUCTION_KINDS = [
  "ADVANCE",
  "ACOMPTE",
  "LOAN",
  "DAMAGE",
  "GARNISHMENT",
  "OVERPAYMENT",
  "OTHER",
] as const;
export type DeductionKind = (typeof DEDUCTION_KINDS)[number];
export const LEGAL_BASES = ["NONE", "ASSIGNMENT", "COURT_ORDER"] as const;
export type LegalBasis = (typeof LEGAL_BASES)[number];

export const listAdvances = (p?: { employee_id?: string; status?: string; kind?: string }) =>
  tenant<SalaryAdvance[]>("/payroll/advances" + qs(p));
/** The four figures above the Deductions table, over every deduction. */
export type AdvancesSummary = {
  outstanding: number | string;
  /** What the next payroll really takes: worked out by the payroll itself (PAY-27). */
  monthly: number | string;
  next_period?: string | null;
  /** Why the figure above could not be worked out for a company. */
  monthly_error?: Refusal | null;
  on_hold: number;
  unbacked: number;
  /** Recorded, and nobody has paid it out yet. */
  not_paid_out?: number;
};
export const advancesSummary = () => tenant<AdvancesSummary>("/payroll/advances/summary");

/** File the scan behind a deduction (14790). Multipart, with progress, under
 *  the Payroll grant rather than the vault's own. */
export const uploadDeductionEvidence = (
  id: string,
  file: File,
  ctx?: { onProgress?: (percent: number) => void; signal?: AbortSignal },
) =>
  uploadFile<SalaryAdvance>(`/tenant/payroll/advances/${id}/evidence`, file, {
    onProgress: ctx?.onProgress,
    signal: ctx?.signal,
  });

/** Open the evidence in a new tab. Fetched with the session's credentials,
 *  because a plain link cannot carry the bearer token. */
export async function openDeductionEvidence(id: string): Promise<void> {
  const blob = await tenantBlob(`/payroll/advances/${id}/evidence`);
  const url = URL.createObjectURL(blob);
  window.open(url, "_blank", "noopener");
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/* ── Discipline: queries + sanctions (MOD-71) ───────────────────────────────
 * Filtered by employee for the profile 360 (10708); unfiltered on the
 * discipline screens. */
export type HrQuery = {
  hr_query_id: string;
  employee_name?: string | null;
  subject: string;
  severity: string;
  status: string;
  response?: string | null;
  created_at?: string | null;
};
export type HrSanction = {
  hr_sanction_id: string;
  employee_name?: string | null;
  type: string;
  reason: string;
  amount_xaf?: number | null;
  status: string;
  effective_date?: string | null;
};
export const listQueries = (p?: { employee_id?: string }) =>
  tenant<HrQuery[]>("/hr/queries" + qs(p));
export const listSanctions = (p?: { employee_id?: string }) =>
  tenant<HrSanction[]>("/hr/sanctions" + qs(p));
export const myAdvances = () => tenant<SalaryAdvance[]>("/payroll/advances/mine");
export const getAdvance = (id: string) => tenant<SalaryAdvance>(`/payroll/advances/${id}`);
export const createAdvance = (body: {
  employee_id: string;
  amount: number;
  instalments?: number;
  instalment_amount?: number;
  first_period_code: string;
  entity_id?: string;
  leave_request_id?: string;
  status?: "ACTIVE" | "SUSPENDED";
  note?: string;
  kind?: DeductionKind;
  reason?: string;
  incident_on?: string;
  legal_basis?: LegalBasis;
  legal_ref?: string;
  legal_verified_on?: string;
  /** The money was handed over without a payment request (PAY-06). */
  paid_outside?: boolean;
  paid_outside_on?: string | null;
}) => tenant<SalaryAdvance>("/payroll/advances", { method: "POST", body });
export const updateAdvance = (
  id: string,
  body: {
    instalments?: number;
    instalment_amount?: number;
    first_period_code?: string;
    status?: "ACTIVE" | "SUSPENDED" | "WRITTEN_OFF";
    note?: string | null;
    reason?: string | null;
    incident_on?: string | null;
    legal_basis?: LegalBasis;
    legal_ref?: string | null;
    legal_verified_on?: string | null;
    paid_outside?: true;
    paid_outside_on?: string | null;
  },
) => tenant<SalaryAdvance>(`/payroll/advances/${id}`, { method: "PATCH", body });
/** Stop a deduction, with the reason. What was already taken stays taken. */
export const cancelAdvance = (id: string, reason: string) =>
  tenant<SalaryAdvance>(`/payroll/advances/${id}/cancel`, { method: "POST", body: { reason } });

/* ── An employee's own advance request (14810) ──────────────────────────────
 * The employee asks and signs from My HR; HR approves or declines on Payroll's
 * Deductions tab. Approving creates the deduction (a SalaryAdvance) from the
 * signed schedule, with the signed agreement as its legal basis. */
export type AdvanceRequestStatus =
  | "AWAITING_SIGNATURE"
  | "REQUESTED"
  | "APPROVED"
  | "DECLINED"
  | "CANCELLED";
export type AdvanceRequest = {
  salary_advance_request_id: string;
  doc_number?: string | null;
  employee_id: string;
  employee_name: string;
  staff_no?: string | null;
  employer_name?: string | null;
  requested_on: string;
  currency: string;
  amount: number | string;
  instalments: number;
  instalment_amount: number | string;
  /** Whole francs rounded up: the last month takes what is left. */
  last_instalment_amount: number;
  first_period_code: string;
  last_period_code: string;
  status: AdvanceRequestStatus;
  signed_at?: string | null;
  /** The language the employee signed the agreement in (14860). Null before
   *  signing, and on agreements signed before it was recorded. */
  signed_language?: "en" | "fr" | null;
  /** The deduction an approval created. */
  salary_advance_id?: string | null;
  decided_at?: string | null;
  decline_reason?: string | null;
  /** The signed agreement's verification code, once signed. */
  verify_code?: string | null;
  /** What the signature is made on: `salary_advance_agreement:<id>`. */
  agreement_ref: string;
  created_at?: string | null;
};
export const AGREEMENT_DOC_TYPE = "SALARY_ADVANCE_AGREEMENT";
export const myAdvanceRequests = () =>
  tenant<AdvanceRequest[]>("/payroll/advance-requests/mine");
export const requestAdvance = (body: {
  amount: number;
  instalments: number;
  first_period_code: string;
}) => tenant<AdvanceRequest>("/payroll/advance-requests/mine", { method: "POST", body });
export const signAdvanceRequest = (
  id: string,
  /** Apply My Signature: the server takes the marks from the session.
   *  `language` is the one the agreement was read and signed in (B-09). */
  body: { add_name_stamp?: boolean; proof: SigningProof; language?: "en" | "fr" },
) =>
  tenant<AdvanceRequest>(`/payroll/advance-requests/mine/${id}/sign`, {
    method: "POST",
    body,
  });
export const cancelAdvanceRequest = (id: string) =>
  tenant<AdvanceRequest>(`/payroll/advance-requests/mine/${id}/cancel`, {
    method: "POST",
    body: {},
  });
/* ── The agreement, read and downloaded (B-08, B-09) ───────────────────────
 *
 * Both are the PDF: what is read on screen is what downloads and prints. In
 * the language asked for: English or French, never both (LNG-01).
 *
 * The employee reads through `/mine` (their own request only); HR through the
 * MOD-17 `view` routes. Same shapes, so one viewer serves both. */
/** English or French, never both side by side (LNG-01). */
export type AgreementLanguage = "en" | "fr";
const agreementPath = (id: string, scope: "self" | "hr") =>
  scope === "self" ? `/payroll/advance-requests/mine/${id}/agreement` : `/payroll/advance-requests/${id}/agreement`;
export const advanceAgreementPages = (id: string, lang: AgreementLanguage, scope: "self" | "hr", signal?: AbortSignal) =>
  tenantBlob(agreementPath(id, scope) + qs({ lang }), signal);
/** The agreement's PDF, saved under a name that says which printing it is. */
export const downloadAdvanceAgreement = (r: AdvanceRequest, lang: AgreementLanguage, scope: "self" | "hr") =>
  tenantDownload(
    agreementPath(r.salary_advance_request_id, scope) + qs({ lang }),
    `advance-agreement-${r.doc_number || r.salary_advance_request_id.slice(0, 8)}-${lang}.pdf`,
  );
export const listAdvanceRequests = (p?: { status?: string; employee_id?: string }) =>
  tenant<AdvanceRequest[]>("/payroll/advance-requests" + qs(p));
/** `payment` is the request raised to pay it out, or why there is none (PAY-06). */
export const approveAdvanceRequest = (id: string) =>
  tenant<
    AdvanceRequest & {
      payment?: { cash_request_id?: string | null; doc_number?: string | null; status?: string | null; error?: string | null } | null;
    }
  >(`/payroll/advance-requests/${id}/approve`, {
    method: "POST",
    body: {},
  });
export const declineAdvanceRequest = (id: string, reason: string) =>
  tenant<AdvanceRequest>(`/payroll/advance-requests/${id}/decline`, {
    method: "POST",
    body: { reason },
  });
/* `openAdvanceAgreement` was here: HR's Agreement button fetched the PDF and
 * THEN called window.open. A render takes seconds (a headless browser per PDF),
 * longer than the browser keeps the click's permission to open a window, so
 * the popup blocker swallowed it and nothing opened until a retry happened to
 * be fast enough (B-08). HR now reads it in the same viewer as the employee. */

/* ── Appraisals + performance rewards ── */
export type Appraisal = {
  appraisal_id: string;
  employee_id?: string | null;
  employee_name?: string | null;
  period_code: string;
  /** The round's name; null on a rating made outside any round. */
  cycle_name?: string | null;
  metric?: string | null;
  target_value?: number | string | null;
  actual_value?: number | string | null;
  rating?: number | string | null;
  weight?: number | string | null;
  weighted_score?: number | null;
  comments?: string | null;
  reward_amount?: number | null;
  reward_status?: string | null; // PENDING | APPLIED
  /** The month whose payroll pays it ("2027-01"). */
  reward_month?: string | null;
  /** What the payslip prints beside it. */
  reward_label?: string | null;
  scale_max?: number | string | null;
  /** The review this rating is on. Null outside any round. */
  appraisal_review_id?: string | null;
};
/* ── Appraisal cycles + two-sided reviews (0701) ───────────────────────────
 *
 * An `Appraisal` is one KPI. A `Review` is the conversation about a person over
 * a cycle — the overall figure, the manager's narrative, and the employee's
 * answer to it. The second did not exist: an appraisal had `rated_by` and
 * nothing else, so a performance record that may later justify a dismissal had
 * only ever been seen by the person who wrote it.
 */
export type AppraisalCycle = {
  appraisal_cycle_id: string;
  code: string;
  name: string;
  starts_on: string;
  ends_on: string;
  /** Three stages and an archive flag. Draft and Calibration no longer exist. */
  status: "OPEN" | "SCORING" | "RELEASED" | "CLOSED";
  review_count?: number;
  settled_count?: number;
  /** How many people have rated themselves on at least one KPI. */
  self_count?: number;
};

/** Who a round covers. */
export type RoundScope =
  | { mode: "all" }
  | { mode: "departments"; departments: string[] }
  | { mode: "people"; employee_ids: string[] };

type RoundPerson = { employee_id: string; full_name: string; job_title: string | null };

export type StartedRound = {
  cycle: AppraisalCycle;
  employees: number;
  with_targets: number;
  /** Always empty since 15470: a round that would leave anyone out is refused. */
  without_targets: RoundPerson[];
  /** How many people were sent the "rate yourself" notice. */
  notified?: number;
  /** Roles given a template from the shared role library as the round started. */
  roles_added?: { job_title: string; origin: KpiTemplateOrigin }[];
  /** People on the company default: no job title, or a role nothing could fill. */
  by_default?: RoundPerson[];
};

export type KpiSource =
  | "attendance_punctuality"
  | "attendance_absence"
  | "rule_breaches"
  | "training_completion"
  | "kpi_attainment"
  | "crm_prospects_gained"
  | "crm_prospects_converted";

/** A KPI is a number against a target, or words saying what good looks like. */
export type KpiKind = "numeric" | "text";
export type KpiUnit = "percent" | "minutes" | "hours" | "days" | "count" | "XAF" | "EUR";
/** Where a template came from: HR, the seeded default, the role library, or Praxis AI. */
export type KpiTemplateOrigin = "manual" | "seed" | "library" | "ai";

export type KpiLineInput = {
  metric: string;
  kind?: KpiKind;
  target_value?: number | null;
  target_unit?: KpiUnit | null;
  target_text?: string | null;
  weight?: number | null;
  auto_source?: KpiSource | null;
  scale_max?: number;
};

export type KpiTemplate = {
  kpi_template_id: string;
  name: string;
  job_title: string | null;
  is_default: boolean;
  origin?: KpiTemplateOrigin;
  lines: (KpiLineInput & { kpi_template_line_id: string })[];
};

/** Draft with AI: a proposal for one job title. Nothing is saved until HR saves it. */
export type KpiTemplateDraft = {
  name: string;
  job_title: string;
  origin: "library" | "ai";
  lines: KpiLineInput[];
};

export type KpiTarget = {
  kpi_target_id: string;
  employee_id: string;
  employee_name?: string | null;
  metric: string;
  kind?: KpiKind;
  target_value?: number | string | null;
  target_unit?: KpiUnit | null;
  target_text?: string | null;
  weight?: number | string | null;
  auto_source?: string | null;
  scale_max?: number | string | null;
};

export type ReviewLine = {
  appraisal_id: string;
  kpi_target_id?: string | null;
  metric?: string | null;
  kind?: KpiKind;
  target_value?: number | string | null;
  target_unit?: KpiUnit | null;
  target_text?: string | null;
  actual_value?: number | string | null;
  weight?: number | string | null;
  scale_max?: number | string | null;
  auto_source?: string | null;
  /** The human's decision. */
  rating?: number | string | null;
  /** The evidence-derived suggestion. NEVER merged into `rating` — the value of
   *  the number is that a manager can disagree with it. */
  ai_rating?: number | string | null;
  ai_evidence?: Record<string, unknown> | null;
  is_calibrated: boolean;
  comments?: string | null;
  /** The employee's own rating, written while the round is open. */
  self_rating?: number | string | null;
  self_note?: string | null;
  /** Why the manager's rating differs from the evidence. HR only. */
  override_note?: string | null;
} & Pick<Appraisal, "reward_amount" | "reward_status" | "reward_month" | "reward_label">; // for who reads the Ratings list

/** Low scores carry this: the metrics that need work, and what is coming up. */
export type TrainingSuggestion = {
  metrics: string[];
  sessions: { training_id: string; title: string; scheduled_on?: string | null; facilitator?: string | null }[];
};

export type AppraisalReview = {
  appraisal_review_id: string;
  appraisal_cycle_id: string;
  employee_id: string;
  employee_name?: string | null;
  cycle_code?: string | null;
  cycle_name?: string | null;
  cycle_status?: string | null;
  starts_on?: string | null;
  ends_on?: string | null;
  overall_score?: number | string | null;
  band?: string | null;
  manager_comment?: string | null;
  ai_summary?: string | null;
  ai_model?: string | null;
  status: "DRAFT" | "SUBMITTED" | "ACKNOWLEDGED" | "DISPUTED" | "FINALISED";
  submitted_at?: string | null;
  employee_comment?: string | null;
  responded_at?: string | null;
  /** The one answer to a disputed review. Set, the review is Finalised. */
  dispute_answer?: string | null;
  dispute_answered_at?: string | null;
  lines?: ReviewLine[];
  weights?: { total: number; target: number; balanced: boolean; unweighted?: number };
  training?: TrainingSuggestion | null;
  /** The reader may rate it: HR, or the person's line manager (PAY-61). */
  may_rate?: boolean;
};
/** One review of somebody who reports to the caller (My HR, Reviews). */
export type TeamReview = Pick<
  AppraisalReview,
  "appraisal_review_id" | "appraisal_cycle_id" | "employee_id" | "employee_name" | "cycle_name" | "cycle_status" | "status" | "overall_score"
> & {
  job_title?: string | null;
  /** Waiting for the caller: ratings to give, or a disagreement to answer. */
  to_do: boolean;
};

/**
 * One review as its OWN employee may read it (My HR). Before the round is
 * released it carries targets and the person's own self-ratings and nothing
 * scored: the server never sends the rest, so a screen cannot show it by mistake.
 */
export type MyReviewLine = {
  appraisal_id: string;
  metric?: string | null;
  kind?: KpiKind;
  target_value?: number | string | null;
  target_unit?: KpiUnit | null;
  target_text?: string | null;
  weight?: number | string | null;
  scale_max?: number | string | null;
  self_rating?: number | string | null;
  self_note?: string | null;
  // Only once released.
  rating?: number | string | null;
  evidence_rating?: number | string | null;
  evidence?: Record<string, unknown> | null;
  comments?: string | null;
};
export type MyReview = {
  appraisal_review_id: string;
  appraisal_cycle_id: string;
  status: AppraisalReview["status"];
  cycle_code?: string | null;
  cycle_name?: string | null;
  cycle_status: AppraisalCycle["status"];
  starts_on?: string | null;
  ends_on?: string | null;
  scores_visible: boolean;
  /** What the person has to do: rate themselves, or answer a released review. */
  action: "self_assess" | "respond" | null;
  employee_comment?: string | null;
  responded_at?: string | null;
  lines: MyReviewLine[];
  overall_score?: number | string | null;
  band?: string | null;
  manager_comment?: string | null;
  dispute_answer?: string | null;
  dispute_answered_at?: string | null;
  training?: TrainingSuggestion | null;
};

export const appraisalCycles = () => tenant<AppraisalCycle[]>("/appraisals/cycles");
/** Start a round: each person in scope gets their template's KPI targets and a
 *  bell. The code is made from the name when left out. */
export const startAppraisalRound = (body: {
  name: string;
  starts_on: string;
  ends_on: string;
  scope: RoundScope;
}) => tenant<StartedRound>("/appraisals/cycles", { method: "POST", body });

/** Who a round would reach, asked before it starts: the people in it, and how
 *  many of them have an account to be told on. */
export const roundReach = (scope: RoundScope) =>
  tenant<{ people: number; told: number }>("/appraisals/cycles/reach", { method: "POST", body: { scope } });

/** The departments people belong to, with how many active people each has. */
export const employeeDepartments = () =>
  tenant<{ department: string; people: number }[]>("/employees/departments");

/** The departments a round can be limited to, with how many active people each has. */
export const roundDepartments = () => tenant<{ department: string; people: number }[]>("/appraisals/departments");

export const kpiTemplates = () => tenant<KpiTemplate[]>("/appraisals/templates");
export type KpiTemplateInput = {
  name: string;
  job_title: string | null;
  is_default: boolean;
  /** Set when HR saves a proposal from Draft with AI. */
  origin?: "library" | "ai";
  lines: KpiLineInput[];
};
export const createKpiTemplate = (body: KpiTemplateInput) =>
  tenant<KpiTemplate>("/appraisals/templates", { method: "POST", body });
export const updateKpiTemplate = (id: string, body: KpiTemplateInput) =>
  tenant<KpiTemplate>(`/appraisals/templates/${id}`, { method: "PUT", body });
export const deleteKpiTemplate = (id: string) =>
  tenant(`/appraisals/templates/${id}`, { method: "DELETE" });
/** Job titles held by active staff with no template yet. */
export const kpiMissingRoles = () => tenant<string[]>("/appraisals/templates/missing-roles");
/** Give each of those roles a template from the shared role library. */
export const fillKpiRoles = () =>
  tenant<{ added: { job_title: string; origin: KpiTemplateOrigin }[]; unfilled: string[] }>(
    "/appraisals/templates/fill",
    { method: "POST", body: {} },
  );
/** Draft with AI: one job title's KPIs, for HR to edit before saving. */
export const draftKpiTemplate = (job_title: string) =>
  tenant<KpiTemplateDraft>("/appraisals/templates/draft", { method: "POST", body: { job_title } });

/** A person's targets in a round, while it is open. */
export const roundTargets = (cycleId: string, employee_id?: string) =>
  tenant<KpiTarget[]>(`/appraisals/cycles/${cycleId}/targets` + qs(employee_id ? { employee_id } : undefined));
export const addRoundTarget = (cycleId: string, body: KpiLineInput & { employee_id: string }) =>
  tenant<KpiTarget>(`/appraisals/cycles/${cycleId}/targets`, { method: "POST", body });
export const updateRoundTarget = (id: string, body: Partial<KpiLineInput>) =>
  tenant<KpiTarget>(`/appraisals/targets/${id}`, { method: "PATCH", body });
export const removeRoundTarget = (id: string) =>
  tenant(`/appraisals/targets/${id}`, { method: "DELETE" });
export const setCycleStatus = (id: string, status: string) =>
  tenant<AppraisalCycle>(`/appraisals/cycles/${id}/status`, { method: "POST", body: { status } });
/** Score from the evidence the system already holds. Calibrated rows — the ones
 *  a human has decided — are never touched, which is what makes this safe to
 *  press twice. */
export const scoreCycle = (id: string, employee_id?: string) =>
  tenant<{ employees: number; scored: number; skipped: number; submitted?: number }>(
    `/appraisals/cycles/${id}/score`,
    { method: "POST", body: employee_id ? { employee_id } : {} },
  );
export const openReview = (cycleId: string, employee_id: string) =>
  tenant<AppraisalReview>(`/appraisals/cycles/${cycleId}/reviews`, { method: "POST", body: { employee_id } });

export const listReviews = (params?: { cycle_id?: string; employee_id?: string; status?: string }) =>
  tenant<AppraisalReview[]>("/appraisals/reviews" + qs(params));
export const getReview = (id: string) => tenant<AppraisalReview>(`/appraisals/reviews/${id}`);
export const submitReview = (id: string, manager_comment?: string) =>
  tenant<AppraisalReview>(`/appraisals/reviews/${id}/submit`, { method: "POST", body: { manager_comment } });
/** The manager's comment on a draft, kept as it is written. */
export const saveReviewComment = (id: string, manager_comment: string | null) =>
  tenant<AppraisalReview>(`/appraisals/reviews/${id}/comment`, { method: "PUT", body: { manager_comment } });
/** The figure a person reached, on a KPI scored from its target. */
export const setReviewActual = (reviewId: string, appraisalId: string, actual_value: number | null) =>
  tenant<AppraisalReview>(`/appraisals/reviews/${reviewId}/lines/${appraisalId}/actual`, {
    method: "POST",
    body: { actual_value },
  });
/** Answer a disputed review, once, with any rating it corrects: it is Finalised. */
export const answerDispute = (id: string, body: { answer: string; ratings?: { appraisal_id: string; rating: number }[] }) =>
  tenant<AppraisalReview>(`/appraisals/reviews/${id}/answer`, { method: "POST", body });
/** A submitted review goes back to draft, until the round is released. */
export const sendReviewBack = (id: string) =>
  tenant<AppraisalReview>(`/appraisals/reviews/${id}/send-back`, { method: "POST", body: {} });
/** Take somebody out of a round that has not been released. */
export const removeFromRound = (id: string) =>
  tenant<{ removed: boolean; employee_name?: string | null }>(`/appraisals/reviews/${id}`, { method: "DELETE" });
/**
 * The manager's own rating for one KPI line (10708). `rating: null` CLEARS
 * the decision — the line falls back to the evidence suggestion and reopens
 * to the scorer. Returns the refreshed review.
 */
export const rateAppraisalLine = (
  reviewId: string,
  appraisalId: string,
  body: { rating: number | null; comments?: string; override_note?: string },
) =>
  tenant<AppraisalReview>(`/appraisals/reviews/${reviewId}/lines/${appraisalId}/rate`, {
    method: "POST",
    body,
  });
export const narrateReview = (id: string) =>
  tenant<AppraisalReview>(`/appraisals/reviews/${id}/narrate`, { method: "POST", body: {} });
/** The reviews of the people who report to the caller. Empty for everybody else. */
export const teamReviews = () => tenant<TeamReview[]>("/appraisals/reviews/team");
/** All of the caller's reviews: what the badge and the Overview read. */
export const myReviews = () => tenant<MyReview[]>("/appraisals/reviews/mine");
/** The caller rates one of their OWN KPI lines while the round is open. */
export const selfRateLine = (appraisalId: string, body: { rating: number | null; note?: string | null }) =>
  tenant<{ appraisal_id: string; self_rating: number | null; self_note: string | null }>(
    `/appraisals/mine/${appraisalId}/self`,
    { method: "POST", body },
  );
export const respondToReview = (id: string, agree: boolean, comment?: string) =>
  tenant<AppraisalReview>(`/appraisals/reviews/${id}/respond`, { method: "POST", body: { agree, comment } });

export const listAppraisals = (params?: { employee_id?: string }) =>
  tenant<Appraisal[]>("/appraisals" + qs(params));
export const recommendReward = (
  id: string,
  body: { amount: number; label?: string },
) =>
  tenant<{ amount: number | string; period_code: string; pay_month: string }>(`/appraisals/${id}/reward`, {
    method: "POST",
    body,
  });
/** Take a reward back while no validated payroll has paid it. */
export const withdrawReward = (id: string) =>
  tenant<{ withdrawn: boolean }>(`/appraisals/${id}/reward`, { method: "DELETE" });
export type PayrollItem = {
  payroll_run_item_id?: string;
  employee_id: string;
  employee_name?: string | null;
  cnps_number?: string | null;
  staff_no?: string | null;
  job_title?: string | null;
  department?: string | null;
  gross: number | string;
  net_pay: number | string;
  attendance_deduction?: number | string;
  unpaid_leave_deduction?: number | string;
  advance_recovery?: number | string;
  breakdown?: Slip | null;
  /** The same employee in the run before, for "change vs last month". Null for a joiner. */
  previous_gross?: number | null;
  previous_net?: number | null;
  /** 14820: whether the payslip email has an address to go to. */
  has_email?: boolean;
  payslip_emailed_at?: string | null;
  /** Why it did not go: NO_EMAIL, SUPPRESSED, or the sending error's code. */
  payslip_email_error?: string | null;
  /** When the employee confirmed receipt with their own signature. */
  acknowledged_at?: string | null;
};
type RemitLine = { key: string; employee: number; employer: number; total: number };
/** payroll.summary: folded from the stored slips, so it agrees with every payslip. */
export type PayrollSummary = {
  totals: {
    headcount: number;
    gross: number;
    taxable_gross: number;
    benefits_in_kind: number;
    absence: number;
    unpaid_leave: number;
    late_time_off?: number;
    cnps_employee: number;
    irpp: number;
    cac: number;
    cfc_employee: number;
    rav: number;
    tdl: number;
    cnps_employer_pension: number;
    cnps_family: number;
    cnps_injury: number;
    cfc_employer: number;
    fne: number;
    other_deductions: number;
    net: number;
    employee_statutory: number;
    employer_charges: number;
    employer_cost: number;
  };
  remittance: {
    cnps: { lines: RemitLine[]; total: number };
    tax: { lines: RemitLine[]; total: number };
    net_pay: number;
    retained: number;
    cash_out: number;
    balances: boolean;
  };
  change: null | {
    period_code: string | null;
    headcount: { now: number; before: number };
    gross: { now: number; before: number; delta: number };
    net: { now: number; before: number; delta: number };
    joiners: string[];
    leavers: string[];
    /** Their names: they have no line on this run to read one from. */
    leaver_names?: string[];
    moved: number;
  };
  /** `days` is the attendance check's: how many the month has, and how many were read. */
  checks: { key: string; ok: boolean; count: number; days?: { read: number; expected: number } }[];
  warnings: (SlipWarning & {
    employee_id: string;
    employee_name?: string | null;
    item_id?: string | null;
  })[];
};
export type LeftOffRun = {
  employee_id: string;
  employee_name: string | null;
  staff_no?: string | null;
  /** Paid in the last run of this company. */
  paid_before: boolean;
  reason: "LEFT" | "SUSPENDED" | "PENDING" | "NO_START_DATE" | "STARTS_LATER" | "OTHER_COMPANY" | "NO_COMPANY";
  /** The date that goes with the reason: the last day, the suspension, the start. */
  on: string | null;
};
export type PayrollRunDetail = PayrollRun & {
  items: PayrollItem[];
  summary?: PayrollSummary;
  /** Who this run does not pay, and why, while it can still be changed (PAY-02). */
  left_off?: LeftOffRun[];
  /** Why the approver last sent it back to Computed (APR-02). */
  last_rejection?: { note: string | null; at: string | null; by: string | null } | null;
  /** Whose answer a submitted run waits for, and whether the reader may give it. Null when nothing waits. */
  approval?: PendingApproval | null;
  /** The first day of the company's books (ISO), or null when it has none. A
   *  month ending before it is paid without a ledger entry (PAY-01). */
  books_start?: string | null;
  /** Who would be paid something else if it were computed again now (PAY-13). */
  changed?: { employee_id: string; employee_name?: string | null }[];
  /** Why it cannot be computed again as things stand. */
  blocked?: Refusal | null;
  /** The payment requests of a validated run. Null before that. */
  payment?: RunPayment | null;
  /** Arrears already promised on a later payslip, per payslip of a paid run. */
  corrections?: { payroll_run_item_id: string; employee_id: string; amount: number | string; pay_month: string; status: string }[];
  /** The reader's role does not see what people are paid: the totals are here,
   *  each person's figures are not, and no payslip opens (PAY-58). */
  pay_hidden?: boolean;
};
/** The payment request a run raised as it was validated, or why it could not be (BIL-09). */
export type PreparedPayment = { cash_request_id: string | null; doc_number: string | null; status: string | null; error: string | null };
/** What a validated run asked Finance for, and what is still to ask (PAY-09). */
export type RunPayment = {
  total: number;
  asked: number;
  paid: number;
  left: number;
  requests: {
    cash_request_id: string;
    doc_number?: string | null;
    status: string;
    amount: number | string;
    disbursed_amount?: number | string | null;
    created_at?: string | null;
  }[];
};

/**
 * The newest runs, for the screen that must find each entity's open month. Run
 * History reads the same route a page at a time (`/payroll?limit=25`).
 */
export const listPayrollRuns = () => tenant<PayrollRun[]>("/payroll?limit=200&offset=0");
export const getPayrollRun = (id: string) =>
  tenant<PayrollRunDetail>(`/payroll/${id}`);
/** One version of a payroll tax code, as the Tax screen stores it (PAY-06). */
export type PayrollRateVersion = Record<string, unknown> & {
  tax_code_id: string;
  code: string;
  effective_from: string;
  effective_to: string | null;
  legal_reference: string | null;
};
/** The payroll rates in use and their history, for the Payroll page's Rates window. */
export const getPayrollRates = () =>
  tenant<{
    jurisdiction: { jurisdiction_id: string; name: string } | null;
    /** Work injury rates held on staff files, which win over the code's, and
     *  how many people hold each. Absent from an API that predates 22/12/2026. */
    own_injury_rates?: { rate: number; people: number }[];
    codes: PayrollRateVersion[];
  }>("/payroll/rates");
/** One employee's payslips across runs — the profile 360's Payroll tab
 *  (10708). Every run stage is included: the question a manager asks is "has
 *  this month been computed for this person", not only "what have they been
 *  paid". */
export type EmployeePayslip = {
  payroll_run_item_id: string;
  period_code: string;
  status: string;
  gross: number | string;
  net_pay: number | string;
  entity_id?: string | null;
};
export const employeePayslips = (employeeId: string) =>
  tenant<EmployeePayslip[]>(`/payroll/employees/${employeeId}/payslips`);
export const createPayrollRun = (body: {
  entity_id: string;
  period_code: string;
}) => tenant<PayrollRun>("/payroll", { method: "POST", body });
export const computePayroll = (id: string) =>
  tenant<{
    run: PayrollRun;
    item_count: number;
    /** false = no day in this period was reconciled, so the deductions are zero
     *  because nobody looked — not because nobody was late. */
    attendance_reconciled?: boolean;
    attendance_days?: { read: number; expected: number };
    totals: {
      gross: number;
      net: number;
      employer_charges: number;
      attendance_deduction?: number;
      unpaid_leave_deduction?: number;
      advance_recovery?: number;
    };
  }>(`/payroll/${id}/compute`, { method: "POST", body: {} });
/** What sealing the payslips did when the run was validated (14820). */
export type PayslipSealing = { sealed: number; failed: number; reason: string | null };
export const setPayrollStatus = (id: string, status: string, proof?: SigningProof | null) =>
  tenant<PayrollRun & { sealing?: PayslipSealing; payment?: PreparedPayment | null }>(`/payroll/${id}/status`, {
    method: "POST",
    body: proof ? { status, proof } : { status },
  });
/** Post the ledger entry of a run validated without one (PAY-01). Once only. */
export const postPayrollToLedger = (id: string) =>
  tenant<PayrollRun>(`/payroll/${id}/post`, { method: "POST", body: {} });
/** Cancel a validated payroll nobody has paid yet, and open the month again (PAY-04). */
export const cancelPayrollRun = (id: string, reason: string) =>
  tenant<PayrollRun>(`/payroll/${id}/cancel`, { method: "POST", body: { reason } });
/** Remove a run started by mistake, before anybody submitted it (PAY-16). */
export const discardPayrollRun = (id: string) =>
  tenant<{ payroll_run_id: string; discarded: boolean }>(`/payroll/${id}`, { method: "DELETE" });
/** Who to pay, how and how much: the one list with the account numbers in full (PAY-11). */
export type PayList = {
  period_code: string;
  currency: string;
  rows: {
    employee_id: string;
    employee_name?: string | null;
    staff_no?: string | null;
    payment_method?: string | null;
    bank?: string | null;
    account?: string | null;
    holder?: string | null;
    missing: boolean;
    net_pay: number;
  }[];
  /** What was withheld for somebody else: a court attachment, union dues. */
  others: { label: string; amount: number }[];
  total: number;
  others_total: number;
};
export const getPayList = (id: string) => tenant<PayList>(`/payroll/${id}/pay-list?format=json`);
export const downloadPayList = (id: string, format: "xlsx" | "pdf", lang: "en" | "fr", filename: string) =>
  tenantDownload(`/payroll/${id}/pay-list?format=${format}&lang=${lang}`, filename);
/** Put a paid payslip right on the next one (PAY-04): owed to the person, or taken back. */
export const correctPayslip = (
  runItemId: string,
  body: { kind: "ARREARS" | "OVERPAYMENT"; amount: number; reason: string; instalments?: number },
) =>
  tenant<{ kind: string; pay_month: string }>(`/payroll/payslips/${runItemId}/corrections`, { method: "POST", body });
export const withdrawArrears = (runItemId: string) =>
  tenant<unknown>(`/payroll/payslips/${runItemId}/arrears`, { method: "DELETE" });
/** Email the payslips of a run marked Paid that have not gone yet. */
export const sendPayslips = (id: string) =>
  tenant<{ queued: boolean }>(`/payroll/${id}/payslips/send`, { method: "POST", body: {} });
/** The employee confirms receipt of their own payslip, with their own signature. */
export const acknowledgePayslip = (runItemId: string, proof: SigningProof) =>
  tenant<unknown>(`/payroll/mine/${runItemId}/acknowledge`, { method: "POST", body: { proof } });

/* ── Leave / allowance requests ── */
export type LeaveRequest = {
  leave_request_id: string;
  employee_id?: string | null;
  employee_name?: string | null;
  kind?: string | null; // leave | salary_advance | mission
  leave_type_id?: string | null;
  leave_type_code?: string | null;
  leave_type_name?: string | null;
  leave_type_is_paid?: boolean | null;
  starts_on?: string | null;
  ends_on?: string | null;
  // Working (or calendar) days the request consumes, half days included.
  // Frozen when the request is raised — see migration 0696.
  days?: number | string | null;
  half_day_start?: boolean | null;
  half_day_end?: boolean | null;
  reason?: string | null;
  amount?: number | string | null;
  status: string; // REQUESTED | APPROVED | REJECTED | CANCELLED | TAKEN
  // Why it was cancelled (14970). Null on a cancellation made before the note existed.
  cancel_note?: string | null;
  /** Why it was refused (15680): what the employee reads in My HR. */
  decision_note?: string | null;
  /** What was approved, when the leave was ended early (15680): `ends_on` and
   *  `days` then hold what was taken. Null when it never was. */
  booked_ends_on?: string | null;
  booked_days?: number | string | null;
  document_vault_id?: string | null;
  decided_by_name?: string | null;
  cancelled_by_name?: string | null;
  /** While it waits: whose turn it is, and whether this reader may act. */
  approval?: LeaveApproval | null;
  /** While it waits: what the person has for that type, in the year of the leave. */
  standing?: LeaveStanding | null;
  created_at?: string | null;
};

/** Where a waiting request stands, for the person reading it. */
export type LeaveApproval = {
  approval_task_id: string | null;
  /** True when an approval chain decides it; false when HR does, here. */
  on_chain: boolean;
  /** What this step asks for: a VALIDATE step is validated, not approved. */
  action: "validate" | "approve";
  /** The person, or the role, whose step it is. */
  waiting_for: string | null;
  line_manager: boolean;
  can_act: boolean;
  /** The CEO deciding a request they raised: asked once first (APR-01). */
  can_override: boolean;
  own: boolean;
};

export type LeaveStanding = {
  /** False for a type with no set number of days (unpaid leave): no balance. */
  limited: boolean;
  year: number;
  /** The year has not begun: this is what will have been earned by the day it starts. */
  projected: boolean;
  available: number | null;
  left: number | null;
  allow_negative: boolean;
};

/** What a request would cost, asked while the form is filled in. */
export type LeaveQuote = LeaveStanding & {
  days: number | null;
  is_paid: boolean;
  by: string | null;
  earned: number;
  taken: number;
  returned: number;
  /** The balance an import stated, as the difference it made. */
  opening: number;
  adjustments: number;
  /** Annual leave can be taken from this date (the first year of service). */
  available_from: string | null;
  /** What is wrong with the dates, in the words the refusal would use. */
  problem: string | null;
};

/** What one employee has left, per leave type, for a year. The number that did
 *  not exist anywhere in the product before 0696. */
export type LeaveBalance = {
  leave_type_id: string;
  code: string;
  name: string;
  is_paid: boolean;
  allow_negative: boolean;
  requires_document: boolean;
  /** False for a type with no set number of days (unpaid leave). */
  limited?: boolean;
  max_days_per_year?: number | string | null;
  /** Annual leave can be taken from this ISO date, the first anniversary of
   *  service (art. 92). Null for every other type. */
  available_from?: string | null;
  period_year: number;
  accrued: number;
  carried: number;
  taken: number;
  returned: number;
  adjustments: number;
  /** The balance an import stated, as the difference it made to the ledger. */
  opening?: number;
  forfeited: number;
  balance: number;
};

export type LeaveType = {
  leave_type_id: string;
  code: string;
  name: string;
  is_paid: boolean;
  accrual_days_per_month?: number | string | null;
  max_days_per_year?: number | string | null;
  max_carryover_days?: number | string | null;
  requires_document: boolean;
  counts_working_days: boolean;
  allow_negative: boolean;
  is_active: boolean;
  is_system: boolean;
};

export type PublicHoliday = {
  public_holiday_id: string;
  holiday_on: string;
  name: string;
  is_recurring: boolean;
};

export const createLeave = (body: {
  employee_id: string;
  kind: string;
  leave_type_id?: string;
  starts_on?: string;
  ends_on?: string;
  half_day_start?: boolean;
  half_day_end?: boolean;
  reason?: string;
  amount?: number;
  document_vault_id?: string;
}) => tenant<LeaveRequest>("/leave", { method: "POST", body });
/** The document a leave type asks for (APR-03), filed on the employee before
 *  the request is sent. Returns the id the request then carries. */
export type LeaveEvidence = { doc_id: string; file_name: string | null };
export const uploadLeaveEvidence = (
  file: File,
  employeeId: string | null,
  ctx?: { onProgress?: (percent: number) => void; signal?: AbortSignal },
) =>
  uploadFile<LeaveEvidence>(
    employeeId ? "/tenant/leave/evidence" : "/tenant/leave/mine/evidence",
    file,
    {
      fields: employeeId ? { employee_id: employeeId } : {},
      onProgress: ctx?.onProgress,
      signal: ctx?.signal,
    },
  );
/** HR's own decision, for a company with no approval chain on leave. A
 *  rejection carries the reason the employee reads. A request in a chain is
 *  decided through its step (`useDecideApproval`). */
export const decideLeave = (id: string, status: "APPROVED" | "REJECTED", note?: string) =>
  tenant<LeaveRequest>(`/leave/${id}/decision`, {
    method: "POST",
    body: { status, ...(note ? { note } : {}) },
  });
/** Give approved days back. Posts the opposite ledger entry rather than
 *  deleting the consumption. Leave that has started ends the day before and
 *  returns only what is left, unless `giveBack` says every day goes back. */
export const cancelLeave = (id: string, note: string, giveBack: "UNTAKEN" | "ALL" = "UNTAKEN") =>
  tenant<LeaveRequest>(`/leave/${id}/cancel`, { method: "POST", body: { note, give_back: giveBack } });

/** One request with everything a decision needs. */
export const getLeave = (id: string) => tenant<LeaveRequest>(`/leave/${id}`);
/** The same, for the person its waiting approval is on: no Leave right needed. */
export const leaveForApproval = (taskId: string) => tenant<LeaveRequest>(`/leave/approval/${taskId}`);

/** Open the document a request carries, in a new tab. Fetched with the
 *  session's credentials, because a plain link cannot carry the token. */
export async function openLeaveDocument(from: { requestId: string } | { taskId: string }): Promise<void> {
  const blob = await tenantBlob(
    "taskId" in from ? `/leave/approval/${from.taskId}/document` : `/leave/${from.requestId}/document`,
  );
  const url = URL.createObjectURL(blob);
  window.open(url, "_blank", "noopener");
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export type LeaveQuoteAsk = {
  /** Who it is for; left out, the caller asks about themselves. */
  employee_id?: string;
  leave_type_id?: string;
  starts_on?: string;
  ends_on?: string;
  half_day_start?: boolean;
  half_day_end?: boolean;
};
export const leaveQuote = ({ half_day_start, half_day_end, ...ask }: LeaveQuoteAsk) =>
  tenant<LeaveQuote>(
    (ask.employee_id ? "/leave/quote" : "/leave/mine/quote") +
      qs({
        ...ask,
        half_day_start: half_day_start ? "true" : undefined,
        half_day_end: half_day_end ? "true" : undefined,
      }),
  );

/** Cancel (approved) or withdraw (pending) your OWN request. The note is
 *  required, as it is when HR cancels. */
export const cancelMyLeave = (id: string, note: string) =>
  tenant<LeaveRequest>(`/leave/mine/${id}/cancel`, { method: "POST", body: { note } });

export const leaveTypes = () => tenant<LeaveType[]>("/leave/types");
/** Leave Settings: change a type's company default (MOD-15 edit). */
export const updateLeaveType = (
  id: string,
  patch: Partial<
    Pick<
      LeaveType,
      "name" | "is_paid" | "requires_document" | "is_active"
    > & {
      accrual_days_per_month: number | null;
      max_days_per_year: number | null;
      max_carryover_days: number;
    }
  >,
) => tenant<LeaveType>(`/leave/types/${id}`, { method: "PATCH", body: patch });

/** One person's own allowance of one leave type (15450). `days` is a month's
 *  worth for a type earned monthly, a year's for one granted on 1 January. */
export type LeaveOverride = {
  override_id: string;
  employee_id: string;
  employee_name?: string | null;
  leave_type_id: string;
  leave_type_code?: string | null;
  leave_type_name?: string | null;
  type_accrual_days_per_month?: number | string | null;
  type_max_days_per_year?: number | string | null;
  days: number | string;
  effective_from: string;
  reason: string;
  updated_by_name?: string | null;
  updated_at?: string | null;
};
export const leaveOverrides = (employeeId?: string) =>
  tenant<LeaveOverride[]>("/leave/overrides" + qs({ employee_id: employeeId }));
export const setLeaveOverride = (body: {
  employee_id: string;
  leave_type_id: string;
  days: number;
  effective_from: string;
  reason: string;
}) => tenant<LeaveOverride>("/leave/overrides", { method: "PUT", body });
export const removeLeaveOverride = (id: string) =>
  tenant<LeaveOverride>(`/leave/overrides/${id}`, { method: "DELETE" });
export const publicHolidays = () => tenant<PublicHoliday[]>("/leave/holidays");
export const leaveBalances = (employeeId: string, year?: number) =>
  tenant<LeaveBalance[]>(`/leave/balances/${employeeId}` + qs({ year: year ? String(year) : undefined }));
export const myLeaveBalances = (year?: number) =>
  tenant<LeaveBalance[]>("/leave/mine/balances" + qs({ year: year ? String(year) : undefined }));

/* ── Employees (profile 360) ── */
export type EmployeeStatus = "PENDING" | "ACTIVE" | "SUSPENDED" | "TERMINATED";

export type Employee = {
  employee_id: string;
  /** The reader's role does not show pay: the salary and the account are blank
   *  because they are hidden, not because nobody filled them in. */
  pay_hidden?: boolean;
  full_name?: string | null;
  entity_id?: string | null;
  entity_name?: string | null;
  entity_code?: string | null;
  // scope_id is the department reference (0490); department is the snapshot.
  scope_id?: string | null;
  // Line manager (0493) — the reporting line `is_line_manager` always needed.
  reports_to?: string | null;
  manager_name?: string | null;
  manager_job_title?: string | null;
  department?: string | null;
  job_title?: string | null;
  email?: string | null;
  employment_type?: string | null;
  cnps_number?: string | null;
  /** Numéro d'Identifiant Unique — the DGI tax number (13775). Quoted on the
   *  DIPE return, the payslip's IRPP line and the annual certificate of
   *  earnings; distinct from `cnps_number`, which is social security. */
  niu?: string | null;
  base_salary?: number | string | null;
  is_active?: boolean | null;
  is_driver?: boolean | null;
  /** The HR photo, a `/media/...` URL (0300): the one the company keeps on
   *  the staff record, set from the Passport photograph (Use as Avatar). */
  avatar_ref?: string | null;
  /** The photo people see: the person's own picture, else the HR photo
   *  (shared/people/shown-avatar.js). Absent means the initials disc. */
  shown_avatar_ref?: string | null;

  /* ── Civil identity (12763). Everything a work contract names somebody by.
   * `maiden_name` is asked for only when gender is FEMALE and the marital
   * status implies a name change — "Née SPECIMEN Epse EXEMPLE" only exists in
   * that case. See employeeUsesMaidenName. */
  staff_no?: string | null; // the matricule; allocated, never typed
  /** Test only (14250): when this real person was last copied in from Live.
   *  Null in Live, and on anyone created in Test. */
  copied_from_live_at?: string | null;
  civility?: string | null;
  gender?: string | null;
  maiden_name?: string | null;
  date_of_birth?: string | null;
  place_of_birth?: string | null;
  father_name?: string | null;
  mother_name?: string | null;
  nationality?: string | null;
  marital_status?: string | null;
  dependent_children?: number | null;
  id_document_type?: string | null;
  id_document_number?: string | null;
  id_document_issued_on?: string | null;
  id_document_issued_at?: string | null;
  id_document_expires_on?: string | null;

  /* ── Contact card (12763) ── */
  phone_desk?: string | null;
  phone_mobile?: string | null;
  phone_whatsapp?: string | null;
  personal_email?: string | null;
  residence_address?: string | null;
  residence_city?: string | null;
  emergency_contact_name?: string | null;
  emergency_contact_relationship?: string | null;
  emergency_contact_phone?: string | null;

  /* ── Standing terms a contract is drafted from (12763) ── */
  hired_on?: string | null;
  probation_months?: number | null;
  place_of_work?: string | null;
  /** The line a contract prints. DERIVED by the API from `work_schedule` on
   *  every write that carries one — never edit it alongside the grid. */
  working_hours?: string | null;
  /** The week per day (13775). Null on every record created before it existed,
   *  which is "no schedule recorded", not "works no days". */
  work_schedule?: WorkSchedule | null;
  payment_method?: string | null;
  salary_currency?: string | null;
  bank_block?: Record<string, string | number | boolean> | null;
  risk_class_rate?: number | string | null;
  signatory_name?: string | null;

  /* ── Lifecycle (12763). `is_active` stays, derived from `status` by a DB
   * trigger, so every screen that reads the boolean keeps working. */
  status?: EmployeeStatus | null;
  /** The last working day (15640): past or today with TERMINATED, still to come
   *  on anybody else. `termination_reason` is a code from @praxis/shared
   *  employeeLeaving, or free text on older records. */
  terminated_on?: string | null;
  termination_reason?: string | null;
  termination_note?: string | null;
  leaving_close_login?: boolean | null;
  leaving_end_contract?: boolean | null;

  /* ── The login, joined on the read (employees.repo.get). This is what lets
   * an employee record answer "does this person have a way in?" without
   * opening the Users screen to find out. */
  account_user_id?: string | null;
  /** Where this person's must-have papers stand (15280). Null for a leaver. */
  papers_state?: PapersState | null;
  account_email?: string | null;
  account_username?: string | null;
  account_status?: string | null;
  account_last_login_at?: string | null;
  /** The day somebody last changed it: the grey line on its row. */
  changed_at?: string | null;
};

/** The wizard asks for a maiden name only where one exists: a woman whose name
 *  changed. The API accepts it unconditionally — an imported record must still
 *  be storable — so this rule lives in the form, not the schema. */
export const employeeUsesMaidenName = (
  gender?: string | null,
  maritalStatus?: string | null,
) =>
  gender === "FEMALE" &&
  ["MARRIED", "DIVORCED", "WIDOWED", "SEPARATED"].includes(maritalStatus || "");

/** Every field the create/update endpoints accept. One type, so the wizard and
 *  the sectioned edit form cannot drift apart on what an employee is. */
export type EmployeeInput = Partial<
  Omit<
    Employee,
    | "employee_id"
    | "entity_name"
    | "entity_code"
    | "manager_name"
    | "manager_job_title"
    | "staff_no"
    | "account_user_id"
    | "account_email"
    | "account_username"
    | "account_status"
    | "account_last_login_at"
  >
> & { full_name?: string };

/* ── Staff file (12764) ──────────────────────────────────────────────────── */
export type EmployeeDocumentType = {
  document_type_id: string;
  code: string;
  name: string;
  requires_expiry?: boolean | null;
  requires_issuing_authority?: boolean | null;
};
export type EmployeeDocument = {
  document_id: string;
  employee_id: string;
  document_type_id?: string | null;
  document_type_code?: string | null;
  document_type_name?: string | null;
  title?: string | null;
  document_number?: string | null;
  issuing_authority?: string | null;
  issued_on?: string | null;
  expires_on?: string | null;
  physical_ref?: string | null;
  vault_id?: string | null;
  has_file?: boolean | null;
  original_name?: string | null;
  scan_status?: string | null;
  verification_status?: string | null;
  /** HR filed it, or the EMPLOYEE sent it through a request link (15280). */
  source?: "HR" | "EMPLOYEE" | null;
  rejection_reason?: string | null;
  notes?: string | null;
  created_at?: string | null;
  /** This Passport photograph is the person's HR photo (Use as Avatar). */
  is_avatar?: boolean | null;
  /** The file states a pay this reader's role does not see: it does not open for them. */
  pay_hidden?: boolean;
};
/** What the wizard and the documents tab post. `file_data_url` is optional on
 *  purpose: a scan is a verification gate, not a creation gate (12764), so a
 *  document held on paper is recorded with a `physical_ref` and no bytes. */
export type EmployeeDocumentInput = {
  document_type_id?: string | null;
  document_type_code?: string | null;
  title?: string | null;
  document_number?: string | null;
  issuing_authority?: string | null;
  issued_on?: string | null;
  expires_on?: string | null;
  physical_ref?: string | null;
  notes?: string | null;
  file_data_url?: string | null;
  file_name?: string | null;
  /** A file already in the vault (uploaded through the engine first). */
  vault_id?: string | null;
};

/* ── Standing pay lines (12765) ──────────────────────────────────────────── */
export type EmployeeAllowance = {
  employee_allowance_id: string;
  employee_id: string;
  label: string;
  kind?: string | null;
  amount: number | string | null;
  currency?: string | null;
  periodicity?: string | null;
  is_taxable?: boolean | null;
  in_cnps_base?: boolean | null;
  in_gross?: boolean | null;
  effective_on?: string | null;
  ends_on?: string | null;
  notes?: string | null;
};
export type EmployeeAllowanceInput = Omit<
  EmployeeAllowance,
  "employee_allowance_id" | "employee_id" | "amount"
> & { amount: number };

/** Article 3 of a contract, computed: base + the live monthly cash lines. */
export type EmployeePay = {
  base_salary: number;
  currency?: string | null;
  lines: EmployeeAllowance[];
  monthly_gross: number;
};

/* ── Contract readiness ──────────────────────────────────────────────────── */
export type ReadinessGap = {
  key: string;
  label: string;
  group: "identity" | "employment" | "documents";
  severity: "required" | "recommended";
  kind: "field" | "document";
};
export type EmployeeReadiness = {
  ready: boolean;
  complete: number;
  total: number;
  percent: number;
  missing: ReadinessGap[];
  missing_required: ReadinessGap[];
};

/* ── The login behind the Provision-account affordance ───────────────────── */
export type EmployeeAccount = {
  employee_id: string;
  provisioned: boolean;
  accounts: {
    user_id: string;
    email?: string | null;
    username?: string | null;
    full_name?: string | null;
    status?: string | null;
    last_login_at?: string | null;
    /** A work email an administrator has not confirmed for signing in yet. */
    new_work_email?: string | null;
  }[];
  suggested: { full_name: string; email: string; employee_id: string } | null;
};
/** Somebody on file carrying the same ID card or CNPS number. */
export type SamePerson = {
  employee_id: string;
  full_name: string | null;
  staff_no: string | null;
  job_title: string | null;
  status: string | null;
  same_id: boolean;
  same_cnps: boolean;
};
/** Is somebody with one of these numbers on file already? A warning, never a refusal. */
export const samePerson = (body: {
  id_document_number: string | null;
  cnps_number: string | null;
  except: string | null;
}) => tenant<SamePerson[]>("/employees/same-person", { method: "POST", body });
/**
 * The roster list.
 *
 * `entity_id` is what the corporate-entity dossier's Employees drill reads: the
 * HR master already filtered by entity server-side (repo.list), the client just
 * had no way to ask. `limit` is clamped to 200 by the shared `page()` helper —
 * the drill asks for 200 and says so when it gets that many back.
 */
export type EmployeeListQuery = {
  entity_id?: string;
  scope_id?: string;
  department?: string;
  status?: string;
  employment_type?: string;
  q?: string;
  active?: boolean;
  limit?: number;
};
export const listEmployees = (params: EmployeeListQuery = {}) =>
  tenant<Employee[]>(
    "/employees" +
      qs({
        entity_id: params.entity_id,
        scope_id: params.scope_id,
        department: params.department,
        status: params.status,
        employment_type: params.employment_type,
        q: params.q,
        active: params.active === undefined ? undefined : String(params.active),
        limit: params.limit === undefined ? undefined : String(params.limit),
      }),
  );
/** Everybody, however many: the list route answers at most 200 at a time, and
 *  50 when nobody says. For a picker or a group that must miss nobody. */
export async function listAllEmployees(params: Omit<EmployeeListQuery, "limit"> = {}): Promise<Employee[]> {
  const all: Employee[] = [];
  for (;;) {
    const page = await tenantPaged<Employee[]>(
      "/employees" +
        qs({
          entity_id: params.entity_id,
          scope_id: params.scope_id,
          department: params.department,
          status: params.status,
          employment_type: params.employment_type,
          q: params.q,
          active: params.active === undefined ? undefined : String(params.active),
          limit: "200",
          offset: String(all.length),
        }),
    );
    const rows = page.data || [];
    all.push(...rows);
    if (rows.length < 200 || (page.total !== null && all.length >= page.total)) return all;
  }
}
export const getEmployee = (id: string) => tenant<Employee>(`/employees/${id}`);
// `scope_id` is the department reference (0490); `department` is the display
// snapshot the API keeps in step with it.
/** The whole hire in one call — the person, their papers and their standing pay
 *  lines. One transaction on the server, so a failure part-way cannot leave an
 *  employee with no documents and nothing saying so. */
export const createEmployee = (
  body: EmployeeInput & {
    full_name: string;
    documents?: EmployeeDocumentInput[];
    allowances?: EmployeeAllowanceInput[];
  },
  onProgress?: (percent: number) => void,
) =>
  onProgress
    ? tenantWithProgress<Employee>("/employees", body, onProgress)
    : tenant<Employee>("/employees", { method: "POST", body });
export const setEmployeeActive = (id: string, is_active: boolean) =>
  tenant<Employee>(`/employees/${id}/active`, {
    method: "POST",
    body: { is_active },
  });
export const updateEmployee = (id: string, body: EmployeeInput) =>
  tenant<Employee>(`/employees/${id}`, { method: "PATCH", body });
/** The lifecycle transition (12763) — an event, not a field edit, so it has its
 *  own endpoint and its own audit action. */
export const setEmployeeStatus = (
  id: string,
  body: {
    status: EmployeeStatus;
    terminated_on?: string | null;
    termination_reason?: string | null;
  },
) => tenant<Employee>(`/employees/${id}/status`, { method: "POST", body });

/* End Employment (15640): what it will touch, doing it, and staying after all. */
export type LeavingPreview = {
  /** Today at the company, which the server judges "now" or "later" by. */
  today: string;
  employee: Pick<Employee, "employee_id" | "full_name" | "status" | "hired_on" | "terminated_on" | "termination_reason" | "termination_note" | "leaving_close_login" | "leaving_end_contract">;
  /** The reader's own record: a colleague ends it. */
  is_self: boolean;
  /** False in TEST, which holds only a copy of the logins. */
  logins_here: boolean;
  logins: { user_id: string; email?: string | null; username?: string | null }[];
  contracts: { hr_contract_id: string; doc_number?: string | null; kind?: string | null; status: string; end_on?: string | null }[];
  reports: { employee_id: string; full_name: string }[];
  heads: { scope_id: string; name: string }[];
};
export type EndEmploymentResult = {
  employee: Employee;
  when: "now" | "scheduled";
  logins_closed: number;
  contracts_ended: number;
};
export const getLeavingPreview = (id: string) => tenant<LeavingPreview>(`/employees/${id}/end-employment`);
export const endEmployment = (id: string, body: employeeLeaving.EndEmploymentInput) =>
  tenant<EndEmploymentResult>(`/employees/${id}/end-employment`, { method: "POST", body });
export const cancelEndEmployment = (id: string) =>
  tenant<Employee>(`/employees/${id}/end-employment`, { method: "DELETE" });

/* Staff file (12764) */
export const employeeDocumentTypes = () =>
  tenant<EmployeeDocumentType[]>("/employees/document-types");
export const employeeDocuments = (id: string) =>
  tenant<EmployeeDocument[]>(`/employees/${id}/documents`);
export const addEmployeeDocument = (
  id: string,
  body: EmployeeDocumentInput,
  onProgress?: (percent: number) => void,
) =>
  onProgress
    ? tenantWithProgress<EmployeeDocument>(
        `/employees/${id}/documents`,
        body,
        onProgress,
      )
    : tenant<EmployeeDocument>(`/employees/${id}/documents`, {
        method: "POST",
        body,
      });
/** Amend a row already in the staff file — used when a document the record
 *  already holds is re-stated (a renewed driving licence, a corrected number)
 *  rather than a second row being opened for the same card. */
export const updateEmployeeDocument = (
  id: string,
  documentId: string,
  body: EmployeeDocumentInput,
  onProgress?: (percent: number) => void,
) =>
  onProgress
    ? tenantWithProgress<EmployeeDocument>(
        `/employees/${id}/documents/${documentId}`,
        body,
        onProgress,
        "PATCH",
      )
    : tenant<EmployeeDocument>(`/employees/${id}/documents/${documentId}`, {
        method: "PATCH",
        body,
      });
export const removeEmployeeDocument = (id: string, documentId: string) =>
  tenant<EmployeeDocument>(`/employees/${id}/documents/${documentId}`, {
    method: "DELETE",
  });

/** The Passport photograph is a staff document of this type. */
export const PASSPORT_PHOTO_CODE = "EMP_PHOTO";

/**
 * Whether a staff document can become the HR photo: a Passport photograph
 * with its scan that HR has not turned down, and not one the person sent that
 * waits for HR's check. The server applies the same rule (employees.avatar.js).
 */
export function canUseAsAvatar(d: EmployeeDocument): boolean {
  if (d.document_type_code !== PASSPORT_PHOTO_CODE) return false;
  if (!d.vault_id || !d.has_file) return false;
  if (d.verification_status === "REJECTED" || d.verification_status === "EXPIRED") return false;
  if (d.source === "EMPLOYEE" && d.verification_status === "PENDING") return false;
  return true;
}

export type UseAsAvatarResult = {
  employee_id: string;
  avatar_ref: string;
  shown_avatar_ref: string;
  /** They have a picture of their own, which still shows first. */
  has_own_picture: boolean;
};

/** Use as Avatar: the Passport photograph becomes the person's HR photo. */
export const avatarFromDocument = (id: string, documentId: string) =>
  tenant<UseAsAvatarResult>(`/employees/${id}/documents/${documentId}/use-as-avatar`, {
    method: "POST",
  });

/* Employee papers (15280): the must-have list, requests and checks */
export type PapersState = "COMPLETE" | "MISSING" | "TO_CHECK" | "EXPIRING";
export type PaperScope = "ALL" | "DRIVERS" | "FOREIGN";
/** WAIVED: somebody waived its flag on Compliance Flags, with a reason; it counts as done. */
export type PaperStatus = "OK" | "EXPIRING" | "TO_CHECK" | "EXPIRED" | "REQUESTED" | "REJECTED" | "MISSING" | "WAIVED";
export type PapersSettingRow = {
  document_type_id: string;
  code: string;
  name: string;
  requires_expiry: boolean;
  is_required: boolean;
  employee_scope: PaperScope;
};
export type PaperItem = {
  document_type_id: string;
  code: string;
  name: string;
  scope: PaperScope;
  requires_expiry: boolean;
  status: PaperStatus;
  document_id: string | null;
  expires_on: string | null;
  request_id: string | null;
  request_status: string | null;
  review_note: string | null;
};
/** A file they sent: what Accept opens with, and whether it completes a paper already recorded. */
export type PaperToCheck = {
  document_id: string;
  document_type_id: string | null;
  name: string;
  requires_expiry: boolean;
  completes: boolean;
  document_number: string | null;
  issued_on: string | null;
  expires_on: string | null;
};
export type PaperRequest = {
  request_id: string;
  document_type_id: string;
  document_type_code: string;
  document_type_name: string;
  status: "OPEN" | "SUBMITTED" | "ACCEPTED" | "REJECTED" | "CANCELLED";
  note: string | null;
  due_on: string | null;
  review_note: string | null;
  employee_document_id: string | null;
  created_at: string;
  submitted_at: string | null;
  reviewed_at: string | null;
};
export type EmployeePapers = {
  state: PapersState | null;
  items: PaperItem[];
  to_check: PaperToCheck[];
  /** Papers listed twice, once with the file and once with the number and dates. */
  doubles: { document_type_id: string; name: string }[];
  requests: PaperRequest[];
  email: string | null;
  link_expires_at: string | null;
};
export type PapersRequestResult = {
  requests: PaperRequest[];
  link_url: string | null;
  link_expires_at: string;
  emailed_to: string | null;
};
export const papersSettings = () => tenant<PapersSettingRow[]>("/employees/papers/settings");
export const savePapersSettings = (items: Pick<PapersSettingRow, "document_type_id" | "is_required" | "employee_scope">[]) =>
  tenant<{ items: PapersSettingRow[]; recomputed: { people: number; changed: number } }>("/employees/papers/settings", {
    method: "PUT",
    body: { items },
  });
export const papersCounts = () => tenant<Partial<Record<PapersState, number>>>("/employees/papers/counts");
export const employeePapers = (id: string) => tenant<EmployeePapers>(`/employees/${id}/papers`);
/** What the Request Documents window opens on; `to` is empty when no address is on file. */
export type PapersRequestOptions = EmailOpening & { to: string };
export const papersRequestOptions = (id: string) => tenant<PapersRequestOptions>(`/employees/${id}/papers/requests/options`);
export const requestEmployeePapers = (
  id: string,
  body: { document_type_ids: string[]; note?: string | null; due_on?: string | null; to?: string; mail?: EmailChoice },
) => tenant<PapersRequestResult>(`/employees/${id}/papers/requests`, { method: "POST", body });
export const newPapersLink = (id: string) =>
  tenant<{ link_url: string | null; link_expires_at: string }>(`/employees/${id}/papers/link`, { method: "POST" });
export const cancelPapersRequest = (id: string, requestId: string) =>
  tenant<{ cancelled: boolean }>(`/employees/${id}/papers/requests/${requestId}/cancel`, { method: "POST" });
/** One line for each paper listed twice. */
export const mergeEmployeePapers = (id: string) => tenant<EmployeePapers>(`/employees/${id}/papers/merge`, { method: "POST" });
export const reviewEmployeeDocument = (
  id: string,
  documentId: string,
  body: {
    decision: "ACCEPT" | "REJECT";
    note?: string | null;
    document_number?: string | null;
    issued_on?: string | null;
    expires_on?: string | null;
  },
) => tenant<EmployeePapers>(`/employees/${id}/documents/${documentId}/review`, { method: "POST", body });

/* My HR › Documents: the signed-in employee's own papers (employees.papers.self) */
export type MyPaperStatus = "ACCEPTED" | "TO_CHECK" | "SENT_BACK" | "EXPIRING" | "EXPIRED";
export type MyPaper = {
  document_id: string;
  name: string;
  status: MyPaperStatus;
  expires_on: string | null;
  filed_on: string | null;
  sent_by_me: boolean;
  sent_back_reason: string | null;
  has_file: boolean;
  filename: string | null;
};
export type MyPaperRequest = {
  request_id: string;
  document_type_id: string;
  name: string;
  status: "OPEN" | "SUBMITTED" | "REJECTED" | "ACCEPTED" | "CANCELLED";
  note: string | null;
  due_on: string | null;
  sent_back_reason: string | null;
  asks_expiry: boolean;
  document_id: string | null;
  asked_on: string | null;
};
export type MyPapers = {
  documents: MyPaper[];
  requests: MyPaperRequest[];
  types: { document_type_id: string; name: string; asks_expiry: boolean }[];
};
export const myPapers = () => tenant<MyPapers>("/employees/mine/papers");
/** Send one paper: against a request, or unasked by its type. Answers the refreshed list. */
export const sendMyPaper = (
  file: File,
  fields: { request_id?: string; document_type_id?: string; expires_on?: string | null },
  ctx?: { onProgress?: (percent: number) => void; signal?: AbortSignal },
) =>
  uploadFile<MyPapers>("/tenant/employees/mine/papers", file, {
    fields,
    onProgress: ctx?.onProgress,
    signal: ctx?.signal,
  });
/** Where the preview dialog reads one of MY files: my own record, no vault grant. */
export const myPaperBase = (documentId: string) => `/api/tenant/employees/mine/papers/${documentId}`;
/** And one of an employee's files, for whoever may accept it (MOD-02 edit). */
export const employeePaperBase = (employeeId: string, documentId: string) => `/api/tenant/employees/${employeeId}/documents/${documentId}`;

/* Standing pay lines (12765) */
export const employeeAllowances = (id: string) =>
  tenant<EmployeeAllowance[]>(`/employees/${id}/allowances`);
export const addEmployeeAllowance = (
  id: string,
  body: EmployeeAllowanceInput,
) =>
  tenant<EmployeeAllowance>(`/employees/${id}/allowances`, {
    method: "POST",
    body,
  });
export const removeEmployeeAllowance = (id: string, allowanceId: string) =>
  tenant<{ deleted: boolean }>(`/employees/${id}/allowances/${allowanceId}`, {
    method: "DELETE",
  });
export const employeePay = (id: string) =>
  tenant<EmployeePay>(`/employees/${id}/pay`);

/** Is this record complete enough to generate a contract from — and if not,
 *  exactly which fields and documents are missing. Same list the contract
 *  module reads, so "ready" here means the generator will accept it. */
export const employeeReadiness = (id: string) =>
  tenant<EmployeeReadiness>(`/employees/${id}/readiness`);
/** The requirement LIST — what the creation wizard scores an unsaved draft
 *  against, so the browser never carries a second opinion of "complete". */
export const employeeReadinessRequirements = () =>
  tenant<{
    fields: { key: string; label: string; group: string; severity: string }[];
    documents: { code: string; label: string; severity: string }[];
  }>("/employees/readiness-requirements");
/** The login(s) this employee can sign in with. Drives Provision account. */
export const employeeAccount = (id: string) =>
  tenant<EmployeeAccount>(`/employees/${id}/account`);

/* ── HR contracts (lifecycle) ── */
export type Contract = {
  hr_contract_id: string;
  employee_id?: string | null;
  employee_name?: string | null;
  kind?: string | null;
  status: string; // DRAFT | ISSUED | SIGNED | ENDED
  effective_on?: string | null;
  end_on?: string | null;
  /** The day it was ended (15640). Before that column, only `end_on` is known. */
  ended_on?: string | null;
  /** This reader's role does not see pay, so the figures came back empty and
   *  the document itself is refused (PEO-07). */
  pay_hidden?: boolean;
  /** Renew found a renewal already open and answered with it (PEO-10). */
  already_renewed?: boolean;
  pdf_vault_id?: string | null; // set once a signed copy is uploaded
  created_at?: string | null;
  /* ── The document, and the terms (0700) ────────────────────────────────
   *
   * `body_md` is the agreed text and the source of truth; the PDF is a
   * rendering of it. Until this existed the renderer had no clauses to draw,
   * so every generated contract was a letterhead with two names on it.
   */
  title?: string | null;
  body_md?: string | null;
  ai_generated?: boolean;
  ai_model?: string | null;
  entity_id?: string | null;
  /**
   * The language the clauses are WRITTEN in (14402) — not a print preference.
   *
   * The contract renders in this language whatever the operator picks at
   * download time, because the body is the agreement and it does not translate
   * itself. Null for a contract issued before the column existed; those fall
   * back to the entity default at render time.
   */
  language?: "en" | "fr" | null;
  /** Category and echelon under the applicable collective agreement. */
  professional_category?: string | null;
  job_title?: string | null;
  gross_salary?: number | string | null;
  salary_currency?: string | null;
  probation_months?: number | null;
  probation_ends_on?: string | null;
  notice_days?: number | null;
  working_hours?: string | null;
  place_of_work?: string | null;
  signed_on?: string | null;
  signed_by_name?: string | null;
  vacancy_id?: string | null;
  /** The contract's own reference, allocated at ISSUED (11743/12743). */
  doc_number?: string | null;
  /** Set on a renewal: the contract this one supersedes. */
  renews_contract_id?: string | null;
  /**
   * What a human should look at before issuing this contract, returned by the
   * DRAFT endpoint only.
   *
   * Not a column and never stored: it is a reading of the terms as they stand,
   * so it changes the moment somebody fills in the category or shortens the
   * fixed term. Warnings only, nothing is blocked, and nothing here was
   * corrected on the tenant's behalf — every one of these is a term the
   * parties set.
   */
  review?: ContractWarning[];
};

/** One finding from the contract review. `code` is stable; `message` is the
 *  sentence an HR officer reads; `field` is the field it is about, so the
 *  editor can take the reader to it. An `error` blocks issuing. */
export type ContractWarning = {
  code: string;
  message: string;
  level?: "error" | "warning" | "info";
  field?: string | null;
  /** A company fact the contract reads from its entity: where it is entered. */
  fix?: { entity_id: string; tab: string } | null;
};

/** A contract whose term or probation runs out soon — the question nothing
 *  could answer before 0700, because nothing had ever read `end_on`. */
export type LapsingContract = {
  hr_contract_id: string;
  employee_id?: string | null;
  employee_name?: string | null;
  kind?: string | null;
  status: string;
  end_on?: string | null;
  probation_ends_on?: string | null;
  days_left: number;
};
/** Delete a draft nobody has been given. Anything issued is refused by the server. */
export const deleteContract = (id: string) => tenant<Contract>(`/contracts/${id}`, { method: "DELETE" });
export const listContracts = (params?: {
  employee_id?: string;
  status?: string;
}) => tenant<Contract[]>("/contracts" + qs(params));
export const createContract = (body: {
  employee_id?: string;
  kind: string;
  effective_on?: string;
  end_on?: string;
  /** Omitted: the hiring entity's own language. */
  language?: "en" | "fr";
  /** An AMENDMENT's contract. Required for that kind, refused for the others. */
  amends_contract_id?: string;
}) => tenant<Contract>("/contracts", { method: "POST", body });
export const setContractStatus = (id: string, status: string) =>
  tenant<Contract>(`/contracts/${id}/status`, {
    method: "POST",
    body: { status },
  });
/**
 * Renew a contract (10708): creates a NEW DRAFT that supersedes it — terms
 * carried, dates defaulting to the day after the old term ends, same length.
 * Both dates are overridable for a term that was renegotiated before the
 * button was pressed. The signed text is never copied; the new DRAFT is
 * exactly the state redrafting exists for.
 */
export const renewContract = (
  id: string,
  body: { effective_on?: string; end_on?: string } = {},
) =>
  tenant<Contract>(`/contracts/${id}/renew`, { method: "POST", body });
/**
 * Draft ONE field with the model (14830): an employee's duties, an intern's
 * objectives or a consultant's scope. The agreement itself is never drafted:
 * it is the company's wording. The value is saved on the contract by the
 * server and returned so the editor can show it at once. `value` is null when
 * nothing could be written (no AI vendor and no written fallback).
 */
export const draftContractField = (id: string, body: { field?: ContractDraftField; current?: string } = {}) =>
  tenant<{ field: ContractDraftField | null; value: string | null; ai_generated: boolean; ai_model: string | null }>(
    `/contracts/${id}/draft`,
    { method: "POST", body },
  );
export type ContractDraftField = "duties" | "objectives" | "scope";

export const getContract = (id: string) => tenant<Contract>(`/contracts/${id}`);

export const updateContract = (id: string, body: Partial<Contract> | ContractDraftState) =>
  tenant<Contract>(`/contracts/${id}`, { method: "PATCH", body });

/* ── The contracts engine (14830) ─────────────────────────────────────── */

/** A field of the catalog: what a `{token}` in the wording stands for. */
export type ContractFieldDef = {
  key: string;
  group: string;
  type: "text" | "markdown" | "date" | "money" | "decimal" | "integer" | "days" | "probation" | "select";
  label: { en: string; fr: string };
  /** The contract column it is stored in, when it is not in `fields`. */
  column: string | null;
  computed: boolean;
  options?: { value: string; label: { en: string; fr: string } }[];
};

/** Where a field's value came from. `frozen` once the contract is issued. */
export type ContractFieldSource = "contract" | "employee" | "company" | "settings" | "default" | "computed" | "frozen" | null;

export type ContractFieldState = {
  key: string;
  raw: unknown;
  text: string | null;
  source: ContractFieldSource;
  /** Typed on this contract (in `fields`), so it can be reset to the file. */
  typed: boolean;
  editable: boolean;
  /** Shown in the Details panel for this kind of document. */
  shown: boolean;
  /** Pay, for a reader whose role does not see it. */
  hidden?: boolean;
};

/** A clause as stored on a contract or a template: the editable parts. */
export type ContractClause = {
  key: string;
  title: string;
  body: string;
  enabled?: boolean;
  term?: "any" | "fixed" | "indefinite";
};

/** A clause as the editor shows it: with what the standard says about it. */
export type ContractClauseState = ContractClause & {
  statutory: boolean;
  requires?: string[];
  custom: boolean;
  /** Prints on this contract (its term and its facts allow it). */
  applies?: boolean;
  changed: boolean;
  standard: { title: string; body: string } | null;
};

export type ContractWorkspace = {
  contract: Contract & {
    fields?: Record<string, unknown> | null;
    clauses?: ContractClause[] | null;
    acceptance?: string | null;
    probation_days?: number | null;
    amends_contract_id?: string | null;
    fields_frozen_at?: string | null;
  };
  kind: string;
  language: "en" | "fr";
  layout: "contract" | "letter" | "certificate";
  title: string;
  editable: boolean;
  frozen: boolean;
  /** Drafted before the engine: its text is read from `body_md`. */
  legacy: boolean;
  fields: ContractFieldState[];
  catalog: ContractFieldDef[];
  clauses: ContractClauseState[];
  acceptance: string | null;
  standard_acceptance: string | null;
  review: ContractWarning[];
  /** The figures are empty and the page is not drawn: this role does not see pay. */
  pay_hidden?: boolean;
  template_source: string | null;
  template_version: number | null;
};

/** Everything the contract editor opens on. */
export const contractWorkspace = (id: string) => tenant<ContractWorkspace>(`/contracts/${id}/workspace`);

/** The editor's unsaved state, the same shape a PATCH carries. */
export type ContractDraftState = {
  fields?: Record<string, unknown>;
  clauses?: ContractClause[];
  acceptance?: string | null;
  language?: "en" | "fr";
  job_title?: string | null;
  gross_salary?: number | null;
  salary_currency?: string;
  effective_on?: string | null;
  end_on?: string | null;
  place_of_work?: string | null;
  professional_category?: string | null;
  notice_days?: number | null;
  probation_months?: number | null;
  probation_days?: number | null;
};

/** The unsaved state laid over the saved contract, as real pages (components/document-preview.tsx). */
export const contractPreviewPages = (id: string, body: ContractDraftState, signal?: AbortSignal) =>
  tenantBlobPost(`/contracts/${id}/preview/pdf`, body, signal);

/** What the unsaved state resolves to: the fields, the clauses that apply, the review. */
export const previewContract = (id: string, body: ContractDraftState, signal?: AbortSignal) =>
  tenant<{
    review: ContractWarning[];
    title: string;
    /** Every field as the unsaved state resolves it. */
    fields: ContractFieldState[];
    /** Whether each clause prints, by key, for the unsaved state. */
    applies: Record<string, boolean | undefined>;
  }>(`/contracts/${id}/preview?html=0`, {
    method: "POST",
    body,
    signal,
  });

/** Who the signing link went to, and until when (EMP-04). */
export type ContractSendResult = {
  request_id: string;
  sent_to: string;
  full_name: string;
  expires_at: string | null;
};

/** An address the link can go to, and where it is written. */
export type ContractSendAddress = { email: string; where: ("CONTRACT" | "WORK" | "PERSONAL")[] };
/** Whether the company has signing by emailed link on, and the addresses, the
 *  one printed on the contract first. */
export type ContractSendOptions = EmailOpening & { external_signing: boolean; addresses: ContractSendAddress[] };
export const contractSendOptions = (id: string) =>
  tenant<ContractSendOptions>(`/contracts/${id}/send-to-sign`);

/** Email the person a link to sign, no account needed. Sending again replaces the earlier link. */
export const sendContractToSign = (id: string, body: { email?: string; message?: string | null; mail?: EmailChoice } = {}) =>
  tenant<ContractSendResult>(`/contracts/${id}/send-to-sign`, {
    method: "POST",
    body: { ...(body.email ? { email: body.email } : {}), message: body.message || null, ...(body.mail ? { mail: body.mail } : {}) },
  });

/** The Company signs (AGREED): the signatory's own signature and the company seal. */
export const signContractForCompany = (id: string, proof: unknown) =>
  tenant<{ signature: ContractSignature; contract: Contract }>(`/contracts/${id}/sign`, {
    method: "POST",
    body: { proof },
  });

/* ── Contracts › Configure ── */

export type ContractTemplateRow = {
  kind: string;
  language: "en" | "fr";
  title: string;
  customised: boolean;
  version: number | null;
  updated_at: string | null;
  updated_by_name: string | null;
};
export type ContractTemplate = {
  kind: string;
  language: "en" | "fr";
  customised: boolean;
  version: number | null;
  clauses: ContractClauseState[];
  acceptance: string | null;
  standard_acceptance: string | null;
  catalog: ContractFieldDef[];
  review: ContractWarning[];
};
export const contractTemplates = () => tenant<ContractTemplateRow[]>("/contracts/templates");
export const contractTemplate = (kind: string, language: string) =>
  tenant<ContractTemplate>(`/contracts/templates/${kind}/${language}`);
export const saveContractTemplate = (kind: string, language: string, body: { clauses: ContractClause[]; acceptance: string | null }) =>
  tenant<ContractTemplate>(`/contracts/templates/${kind}/${language}`, { method: "PUT", body });
export const restoreContractTemplate = (kind: string, language: string) =>
  tenant<ContractTemplate>(`/contracts/templates/${kind}/${language}`, { method: "DELETE" });
export const previewContractTemplate = (
  kind: string,
  language: string,
  body: { clauses: ContractClause[]; acceptance: string | null },
  signal?: AbortSignal,
) =>
  tenant<{ review: ContractWarning[] }>(`/contracts/templates/${kind}/${language}/preview?html=0`, {
    method: "POST",
    body,
    signal,
  });

/** A template's unsaved wording on the sample contract, as real pages. */
export const contractTemplatePages = (
  kind: string,
  language: string,
  body: { clauses: ContractClause[]; acceptance: string | null },
  signal?: AbortSignal,
) => tenantBlobPost(`/contracts/templates/${kind}/${language}/preview/pdf`, body, signal);

/** The company's contract defaults: what a field falls back to. */
/** One entity's collective agreement (EMP-03): each entity is governed by its own. */
export type ContractEntityConfig = {
  entity_id: string;
  legal_name: string;
  collective_agreement: { en: string; fr: string };
};
export type ContractConfig = {
  entities: ContractEntityConfig[];
  weekly_hours: number | null;
  leave_days_per_month: number | null;
};
export const contractConfig = () => tenant<ContractConfig>("/contracts/config");
export const saveContractConfig = (body: ContractConfig) =>
  tenant<ContractConfig>("/contracts/config", { method: "PUT", body });

/* ── My HR: the person's own contract ── */
export type MyContract = {
  contract: {
    hr_contract_id: string;
    kind: string;
    status: string;
    doc_number: string | null;
    title: string | null;
    language: "en" | "fr" | null;
    effective_on: string | null;
    end_on: string | null;
  };
  acceptance: string | null;
  signed: { company: boolean; person: boolean; person_at: string | null };
};
export const myContract = (id: string) => tenant<MyContract>(`/contracts/mine/${id}?html=0`);
export const myContractPages = (id: string, signal?: AbortSignal) => tenantBlob(`/contracts/mine/${id}/pdf`, signal);
export const signMyContract = (id: string, body: { proof: unknown; mark_image_b64?: string }) =>
  tenant<{ signature: ContractSignature; contract: Contract }>(`/contracts/mine/${id}/sign`, {
    method: "POST",
    body,
  });
/** The ref every signature on a contract is made under. */
export const contractSignRef = (id: string) => `employment_contract:${id}`;

/** Where a contract sits relative to its neighbours. */
export type ContractChainRow = {
  hr_contract_id: string;
  kind?: string | null;
  status: string;
  doc_number?: string | null;
  title?: string | null;
  effective_on?: string | null;
  end_on?: string | null;
  signed_on?: string | null;
  gross_salary?: number | string | null;
  salary_currency?: string | null;
  job_title?: string | null;
  /** `renews` is the one this supersedes, `superseded_by` the one that
   *  supersedes it, `sibling` any other contract the employee has. */
  relation: "renews" | "superseded_by" | "sibling";
};

/** A signature as the page shows it. Deliberately not the whole row — the
 *  canonical payload and the base64 mark stay on the server. */
export type ContractSignature = {
  signature_id: string;
  signer_name?: string | null;
  signer_role?: string | null;
  party?: string | null;
  assurance_level?: string | null;
  sign_reason?: string | null;
  signed_at?: string | null;
  /** Set when the signature was withdrawn. A revoked signature still shows:
   *  "nobody signed this" and "somebody signed it and it was revoked" are
   *  different facts. */
  revoked_at?: string | null;
};

/** A salary signed in this contract that the staff record, which payroll reads,
 *  does not have yet (PEO-16). */
export type SalaryBehind = {
  employee_id: string;
  effective_on?: string | null;
  signed_on?: string | null;
  on_contract: number;
  on_file: number | null;
  currency?: string | null;
};
/** The page's furniture: the chain, the siblings and the signatures, in one
 *  read rather than three round trips against a 12-connection ceiling. */
export const contractDossier = (id: string) =>
  tenant<{ chain: ContractChainRow[]; signatures: ContractSignature[]; salary_behind?: SalaryBehind | null }>(
    `/contracts/${id}/dossier`,
  );

export const lapsingContracts = (days?: number) =>
  tenant<{ expiring: LapsingContract[]; probation: LapsingContract[]; past_end?: LapsingContract[] }>(
    "/contracts/lapsing" + qs({ days: days ? String(days) : undefined }),
  );

/** Email the drafted contract (rendered from the template) to a recipient. */
export const sendContract = (id: string, to: string) =>
  tenant(`/document-templates/EMPLOYMENT_CONTRACT/${id}/send`, {
    method: "POST",
    body: { to },
  });
/** Upload an already-signed contract PDF (base64 data URL): vault it and tie the
 *  vault doc to the contract row via pdf_vault_id. */
export const uploadContractSigned = async (
  id: string,
  dataUrl: string,
  onProgress?: (percent: number) => void,
) => {
  const body = {
    data_url: dataUrl,
    doc_type: "EMPLOYMENT_CONTRACT",
    entity_ref: `hr_contract:${id}`,
  };
  // Progress covers the upload call only — the PATCH that follows it is a few
  // hundred bytes, so reporting it would add a second bar for no information.
  const doc = onProgress
    ? await tenantWithProgress<{ doc_id?: string; vault_id?: string }>(
        "/documents",
        body,
        onProgress,
      )
    : await tenant<{ doc_id?: string; vault_id?: string }>("/documents", {
        method: "POST",
        body,
      });
  const vaultId = doc.doc_id || doc.vault_id;
  return tenant<Contract>(`/contracts/${id}`, {
    method: "PATCH",
    body: { pdf_vault_id: vaultId },
  });
};

/* ── Vacancies + applicant pipeline (recruitment kanban) ── */
export type Vacancy = {
  vacancy_id: string;
  title?: string | null;
  department?: string | null;
  description?: string | null;
  status: string; // DRAFT | OPEN | CLOSED
  posted_to_website?: boolean | null;
  created_at?: string | null;
  // 0525 — the structured shape the scorer compares candidates against.
  employment_type?: string | null;
  location?: string | null;
  experience_years_min?: number | null;
  skills_required?: string[] | null;
  salary_min?: number | string | null;
  salary_max?: number | string | null;
  salary_currency?: string | null;
  closes_on?: string | null;
  /** The public careers credential. NULL = not published. */
  public_token?: string | null;
  published_at?: string | null;
  /** The department REFERENCE (0490); `department` is the display snapshot.
   *  The editor has to read it back or a save would clear it — see there. */
  scope_id?: string | null;
  // 0684 — the detail a candidate reads before deciding to apply.
  work_mode?: string | null;
  working_hours?: string | null;
  days_on_site?: number | null;
  days_off_site?: number | null;
  days_off?: number | null;
  probation_months?: number | null;
  location_city?: string | null;
  location_state?: string | null;
  location_country?: string | null;
  target_start_date?: string | null;
  /** The band stays on the row; the PUBLIC payload omits it when this is set. */
  salary_hidden?: boolean | null;
  apply_config?: { require_cover_letter?: boolean; require_portfolio?: boolean } | null;
  /** 14720: the careers photograph, a website image in the vault. NULL = none. */
  cover_vault_id?: string | null;
  // 0526 — who is hiring, how many, and where the advert came from.
  entity_id?: string | null;
  headcount?: number | null;
  /** The model that drafted this, or `template` when none was reachable.
   *  NULL on a hand-written vacancy. Shown in the editor, because a template
   *  draft that looks model-written is how boilerplate gets published. */
  ai_provider?: string | null;
  ai_generated?: boolean | null;
  /** The interview answers, verbatim — kept so a draft can be regenerated
   *  without re-interviewing anybody. Open by shape: the later questions are
   *  generated from the earlier answers. */
  intake_json?: Record<string, unknown> | null;
  /** The day somebody last changed it: the grey line on its row. */
  changed_at?: string | null;
};
export type Applicant = {
  applicant_id: string;
  vacancy_id: string;
  full_name: string;
  email?: string | null;
  phone?: string | null;
  status: string; // APPLIED | SHORTLISTED | INTERVIEWED | HIRED | REJECTED | TALENT_POOL
  /** The employee record a hire made, or found. It stays if they leave Hired. */
  employee_id?: string | null;
  /** The next interview still to be held, for the "Interview Booked" mark. */
  next_interview_at?: string | null;
  // 0525
  address?: string | null;
  skills?: string[] | null;
  experience_years?: number | string | null;
  expected_salary?: number | string | null;
  portfolio_url?: string | null;
  cover_note?: string | null;
  cv_vault_id?: string | null;
  source?: string | null;
  applied_at?: string | null;
  ai_score?: number | null;
  ai_breakdown?: AiBreakdown | null;
  ai_summary?: string | null;
  /**
   * TRUE = a cheap estimate from the fields the candidate typed; THE CV HAS NOT
   * BEEN READ. FALSE = a full model read of the résumé.
   *
   * Never render `ai_score` without this. The two numbers live in one column and
   * are not comparable — showing "97% match" without saying which kind it is is
   * how somebody gets rejected on a score that never opened their CV.
   */
  ai_provisional?: boolean;
  ai_scored_at?: string | null;
  ai_model?: string | null;
  /** The interviewer's average, 0–5. Derived from the per-question ratings and
   *  deliberately NEVER folded into ai_score — the point of a scorecard is that
   *  a human may disagree with the model. */
  rating?: number | string | null;
  /** Only present on talent-pool results. */
  vacancy_title?: string | null;
};
export type AiCriterionScore = {
  label: string;
  weight?: number;
  score: number | null;
  note?: string | null;
};
export type AiBreakdown = {
  skills?: number | null;
  experience?: number | null;
  salary_fit?: number | null;
  portfolio?: number | null;
  criteria?: AiCriterionScore[];
  /** False when the CV could not be opened — the score stands, with a dimension
   *  missing, and the panel must say so rather than implying a full read. */
  cv_read?: boolean;
  /** WHY it was not read, when it was not. `no_provider` is an administrator's
   *  problem and says nothing about the candidate's file; `ai_unavailable`
   *  passes by itself and leaves the score an estimate; `unreadable` is the
   *  file itself. The panel says something different for each. */
  cv_unread_reason?: "no_provider" | "ai_unavailable" | "unreadable";
  /** An open application (no role of its own) is scored against a role the
   *  recruiter picked: which one, so the score is never read as a match for
   *  something else (REC-01). Absent for a candidate on a role. */
  against_vacancy_id?: string;
  against_title?: string | null;
};
export type VacancyCriterion = {
  vacancy_criterion_id: string;
  vacancy_id: string;
  label: string;
  guidance?: string | null;
  weight: number | string;
  position?: number;
};
export type VacancyQuestion = {
  vacancy_question_id: string;
  vacancy_id: string;
  position: number;
  question: string;
  rationale?: string | null;
  ai_generated: boolean;
  /** How many candidates have a rating on this question. */
  rated_count?: number;
  /** How many candidates have a rating on ANY question of the set (the same
   *  figure on every row). */
  rated_candidates?: number;
};
/** One pass of "Re-score All with AI" over a role (15660). */
export type ScoreRun = {
  vacancy_score_run_id: string;
  vacancy_id: string;
  status: "RUNNING" | "DONE" | "STOPPED";
  stop_reason?: "ai_paused" | "interrupted" | null;
  total: number;
  scored: number;
  failed: number;
  started_at: string;
  finished_at?: string | null;
};
export type ApplicantAnswer = {
  applicant_answer_id: string;
  applicant_id: string;
  vacancy_question_id: string;
  rating?: number | string | null;
  notes?: string | null;
};
/**
 * Every role, for a picker. `limit` asks for the paged route, whose ceiling is
 * 200; the board itself reads a page at a time (`/vacancies?limit=25`).
 */
export const listVacancies = () => tenant<Vacancy[]>("/vacancies?limit=200&offset=0");
export type VacancyBoardCounts = {
  all: number;
  draft: number;
  open: number;
  published: number;
  paused: number;
  closed: number;
};
/** How many vacancies each filter on the board holds, in the caller's scope. */
export const vacancyBoardCounts = () => tenant<VacancyBoardCounts>("/vacancies/board-counts");
// `scope_id` is the department reference (0490), carried onto the employee
// record at hire; `department` is the display snapshot stored beside it.
export const createVacancy = (body: {
  title: string;
  scope_id?: string;
  department?: string;
  description?: string;
  /** Who is hiring. Optional — a single-entity tenant is resolved server-side. */
  entity_id?: string;
}) => tenant<Vacancy>("/vacancies", { method: "POST", body });
/** Edit the advert itself. The wizard drafts straight into a saved DRAFT row,
 *  so this — not `createVacancy` — is what the editor writes through. */
/* ── The careers photograph (14720) ───────────────────────────────────────
 *
 * Uploaded the moment it is picked (like every website image), so it never
 * half-saves with the editor's text fields. Public only once the role is OPEN
 * and published; the editor reads it back through the staff route below,
 * which answers for drafts too. */
export type CoverProvenance = "owned" | "licensed" | "generated";

/** The careers slot's own caps, stated before the file dialog opens. The
 *  server enforces the same numbers (`site_settings.media`, `vacancy-cover`). */
export const VACANCY_COVER_LIMITS = { maxBytes: 10 * 1024 * 1024, minWidth: 960 };

export const uploadVacancyCover = (
  id: string,
  body: { provenance: CoverProvenance; data_url: string; original_name?: string },
  onProgress: (percent: number) => void,
) =>
  tenantWithProgress<{ vacancy_id: string; cover_vault_id: string }>(
    `/vacancies/${encodeURIComponent(id)}/cover`,
    body,
    onProgress,
  );

export const removeVacancyCover = (id: string) =>
  tenant<{ vacancy_id: string; cover_vault_id: null }>(
    `/vacancies/${encodeURIComponent(id)}/cover`,
    { method: "DELETE" },
  );

/** The staff copy's address. The vault id rides in the query so a replaced
 *  photograph is a new URL, never a day-old cached picture. */
export const vacancyCoverPath = (id: string, coverId: string) =>
  `/tenant/vacancies/${encodeURIComponent(id)}/cover?v=${encodeURIComponent(coverId)}`;

export const updateVacancy = (
  id: string,
  patch: {
    title?: string;
    scope_id?: string | null;
    department?: string;
    // Nullable for the same reason as the 0684 fields below: the editor sends
    // null for one the operator emptied (see features/hr/clear-on-edit).
    description?: string | null;
    employment_type?: string | null;
    location?: string | null;
    headcount?: number;
    experience_years_min?: number | null;
    salary_min?: number | null;
    salary_max?: number | null;
    skills_required?: string[];
    closes_on?: string | null;
    // 0684. Nullable, not just optional: clearing a working pattern is as real
    // an edit as setting one, and `undefined` would leave the old value.
    work_mode?: string | null;
    working_hours?: string | null;
    days_on_site?: number | null;
    days_off_site?: number | null;
    days_off?: number | null;
    probation_months?: number | null;
    location_city?: string | null;
    location_state?: string | null;
    location_country?: string | null;
    target_start_date?: string | null;
    salary_hidden?: boolean;
    apply_config?: { require_cover_letter?: boolean; require_portfolio?: boolean };
  },
) => tenant<Vacancy>(`/vacancies/${id}`, { method: "PATCH", body: patch });
export const setVacancyStatus = (id: string, status: string) =>
  tenant<Vacancy>(`/vacancies/${id}/status`, {
    method: "POST",
    body: { status },
  });
export const listApplicants = (vacancyId: string) =>
  tenant<Applicant[]>(`/vacancies/${vacancyId}/applicants`);
/**
 * Add a candidate by hand.
 *
 * The same shape the public careers form posts, minus the CV upload: somebody
 * who arrived by referral or walked in should end up as the same KIND of record
 * as somebody who applied online — the AI scorer reads `skills`,
 * `expected_salary` and `cover_note`, and a hand-entered applicant that carries
 * only a name and a phone number is one it can say almost nothing about.
 */
export const addApplicant = (
  vacancyId: string,
  body: {
    full_name: string;
    email?: string;
    phone?: string;
    address?: string;
    skills?: string[];
    experience_years?: number;
    expected_salary?: number;
    portfolio_url?: string;
    cover_note?: string;
    source?: string;
    /** A CV read into a base64 data URL — the same road the careers form uses. */
    cv_data_url?: string;
    cv_filename?: string;
  },
  onProgress?: (percent: number) => void,
) =>
  onProgress
    ? tenantWithProgress<Applicant>(
        `/vacancies/${vacancyId}/applicants`,
        body,
        onProgress,
      )
    : tenant<Applicant>(`/vacancies/${vacancyId}/applicants`, {
        method: "POST",
        body,
      });
export const setApplicantStatus = (
  vacancyId: string,
  applicantId: string,
  status: string,
  hire?: HireFields,
) =>
  tenant<Applicant & Partial<HireResult>>(`/vacancies/${vacancyId}/applicants/${applicantId}`, {
    method: "PATCH",
    body: { status, ...hire },
  });

/* ── The drafting interview (0526) ───────────────────────────────────────────
 *
 * "New vacancy" is an interview, not a form: the recruiter answers questions in
 * their own words and the model writes the advert. Two calls rather than one,
 * because the later questions are generated FROM the earlier answers — that is
 * what makes them specific to the role rather than generic. */
export type IntakeQuestion = {
  key: string;
  /** text | number | textarea | salary | entity — drives which control is
   *  rendered. Unknown kinds fall back to a text box rather than to nothing. */
  type: string;
  question: string;
  hint?: string | null;
  optional?: boolean;
  min?: number;
  max?: number;
  /** `entity` questions only: who could be hiring, and in which currency. The
   *  currency rides along so picking one relabels the salary question without
   *  another round trip. */
  options?: { value: string; label: string; currency?: string | null }[];
};
/** One company a vacancy can be opened under. */
export type HiringEntity = { entity_id: string; name: string; currency?: string | null };
export type IntakeStart = {
  questions: IntakeQuestion[];
  /** Fixed + generated + the entity question when there is a choice to make, so
   *  the wizard's "Question 1 of N" is whatever the server says it is. */
  total: number;
  /** The salary label BEFORE anything is answered. On a tenant with several
   *  entities it is a fallback: the entity question's options carry the real
   *  one, and the wizard relabels once that question is answered. */
  currency: string;
  /** Already settled — a single-entity tenant, or an `entity_id` that was
   *  passed in. Null when the interview is going to ask. */
  entity: { entity_id: string; name?: string | null } | null;
};
/** Answers are open by shape: the generated questions bring their own keys. */
export type IntakeAnswers = Record<string, string | number | boolean | null>;

export const intakeQuestions = (entityId?: string) =>
  tenant<IntakeStart>("/vacancies/intake/questions" + qs({ entity_id: entityId }));
/** The choosable employers. Served by the recruitment module, not master data,
 *  so posting a role does not require the grant to browse the group structure. */
export const hiringEntities = () =>
  tenant<HiringEntity[]>("/vacancies/hiring-entities");
/** City lookup for the advert's address. Same Geoapify provider as the worksite
 *  picker, mounted on the recruitment grant — see the route's comment. Reuses
 *  `PlaceSearch` / `PLACE_SEARCH_MESSAGE` below, including the reason a search
 *  came back empty. */
export const vacancyPlaceSearch = (q: string, limit = 6) =>
  tenant<PlaceSearch>(
    "/vacancies/place-search" + qs({ q, limit: String(limit) }),
  );
export const intakeFollowUps = (body: { entity_id?: string | null; answers: IntakeAnswers }) =>
  tenant<{ questions: IntakeQuestion[] }>("/vacancies/intake/follow-ups", { method: "POST", body });
/** Drafts AND saves, as a DRAFT vacancy — four minutes of answers must survive
 *  a closed tab, and DRAFT is invisible to the careers page. */
export const draftVacancy = (body: { entity_id?: string | null; answers: IntakeAnswers }) =>
  tenant<Vacancy>("/vacancies/draft", { method: "POST", body });
export const transcribeAnswer = (audioDataUrl: string) =>
  tenant<{ text: string }>("/vacancies/intake/transcribe", { method: "POST", body: { audio_data_url: audioDataUrl } });

/* ── AI scoring, criteria, questions, scorecard, publishing (0525) ── */

/** The FULL read — opens the CV and scores it against the JD and criteria.
 *  Seconds, not milliseconds, and it spends the tenant's AI budget: this is
 *  never called on render, only when somebody presses Score. An open
 *  application (no role) passes the role it is to be scored against. */
export const scoreApplicant = (vacancyId: string, applicantId: string) =>
  tenant<Applicant>(`/vacancies/${vacancyId}/applicants/${applicantId}/score`, {
    method: "POST",
    body: {},
  });

/** Re-score everyone still in the running, after the criteria or the advert
 *  changed. Answers at once with the run; the server works through it in the
 *  background and `scoreRun` says how far it is. */
export const startScoreRun = (vacancyId: string) =>
  tenant<ScoreRun>(`/vacancies/${vacancyId}/score-all`, { method: "POST", body: { background: true } });
/** The run in progress on this role, else the last one, else null. */
export const scoreRun = (vacancyId: string) =>
  tenant<ScoreRun | null>(`/vacancies/${vacancyId}/score-all`);

/**
 * Open the candidate's CV in a new tab.
 *
 * Served by the recruitment module, not the vault's own download: that one
 * demands MOD-64 plus a per-document grant, so a recruiter working a pipeline
 * would have needed rights over the whole document vault to read the file a
 * candidate sent them. A plain `<a href>` cannot carry the bearer token, so the
 * bytes are fetched and handed to the tab as a blob URL — the same shape
 * `openVaultDoc` uses.
 */
export async function openApplicantCv(
  vacancyId: string,
  applicantId: string,
): Promise<void> {
  const token = tokenStore.getAccess();
  const res = await send(
    `/api/tenant/vacancies/${vacancyId}/applicants/${applicantId}/cv`,
    {
      headers: {
        "X-Praxis-Env": tokenStore.getEnv(),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    },
  );
  if (!res.ok) {
    throw new Error(
      res.status === 404
        ? tr("There is no CV on this application.")
        : res.status === 409
          ? tr("The file is still being stored. Try again in a moment.")
          : tr("Couldn't open the CV."),
    );
  }
  const url = URL.createObjectURL(await readBody(() => res.blob()));
  window.open(url, "_blank", "noopener");
  // Revoked late: the new tab has to finish loading from it first.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export const listCriteria = (vacancyId: string) =>
  tenant<VacancyCriterion[]>(`/vacancies/${vacancyId}/criteria`);
export const addCriterion = (
  vacancyId: string,
  body: { label: string; guidance?: string; weight?: number },
) =>
  tenant<VacancyCriterion>(`/vacancies/${vacancyId}/criteria`, {
    method: "POST",
    body,
  });
export const removeCriterion = (vacancyId: string, criterionId: string) =>
  tenant(`/vacancies/${vacancyId}/criteria/${criterionId}`, {
    method: "DELETE",
  });

export const listQuestions = (vacancyId: string) =>
  tenant<VacancyQuestion[]>(`/vacancies/${vacancyId}/questions`);
export const addQuestion = (
  vacancyId: string,
  body: { question: string; rationale?: string },
) =>
  tenant<VacancyQuestion>(`/vacancies/${vacancyId}/questions`, {
    method: "POST",
    body,
  });
export const removeQuestion = (vacancyId: string, questionId: string) =>
  tenant(`/vacancies/${vacancyId}/questions/${questionId}`, {
    method: "DELETE",
  });
/** Redrafts the AI-written questions. Hand-written ones survive, and so does
 *  any question a candidate has already been rated on. */
export const generateQuestions = (vacancyId: string) =>
  tenant<VacancyQuestion[]>(`/vacancies/${vacancyId}/questions/generate`, {
    method: "POST",
    body: {},
  });

export const listAnswers = (vacancyId: string, applicantId: string) =>
  tenant<ApplicantAnswer[]>(
    `/vacancies/${vacancyId}/applicants/${applicantId}/answers`,
  );
export const rateAnswer = (
  vacancyId: string,
  applicantId: string,
  body: { vacancy_question_id: string; rating: number | null; notes?: string },
) =>
  tenant<ApplicantAnswer & { overall_rating?: number | null }>(
    `/vacancies/${vacancyId}/applicants/${applicantId}/answers`,
    { method: "POST", body },
  );

/** Everyone previously seen who wasn't hired — across every vacancy, which is
 *  the whole point: the right person for this role applied for another one. */
export const searchTalentPool = (params?: { q?: string; limit?: number }) =>
  tenant<Applicant[]>(
    "/vacancies/talent-pool" +
      qs({
        q: params?.q,
        limit: params?.limit ? String(params.limit) : undefined,
      }),
  );
// The Past applicants panel reads it a page at a time instead:
// `useListPaged("/vacancies/talent-pool", { page, pageSize, q })`.

/**
 * Where this tenant's careers page lives.
 *
 * Fetched, never built from `window.location.origin`. The ERP is served on the
 * WORKSPACE host, and a tenant who brought their own domain has their careers
 * page on that instead — the row that decides lives in the platform database.
 * Building it here would print the company's internal ERP hostname on every job
 * advert they post, which is what it used to do.
 *
 * `base` is "" when no host could be resolved. Show no link rather than a
 * guessed one.
 */
export type CareersLink = { base: string; url: string | null };
export const getCareersLink = () =>
  tenant<CareersLink>("/vacancies/careers-link");

/** Publishing MINTS a token; unpublishing DISCARDS it. Re-publishing produces a
 *  DIFFERENT link — every URL handed out under the old one stops working. */
export const setVacancyPublished = (id: string, published: boolean) =>
  tenant<Vacancy>(`/vacancies/${id}/publish`, {
    method: "POST",
    body: { published },
  });

/* ── Trainings: sessions, live capture, requirements (0702) ──────────────────
 * `scheduled_on` is the legacy date column and is still sent by the API. Read
 * `starts_at`; the server derives the other from it. */
export type Training = {
  training_id: string;
  title?: string | null;
  description?: string | null;
  /** LEGACY (0360) — the date half of starts_at. Kept for older readers. */
  scheduled_on?: string | null;
  starts_at?: string | null;
  ends_at?: string | null;
  /** When the session actually opened/closed, as opposed to when it was booked. */
  opened_at?: string | null;
  closed_at?: string | null;
  mode?: "IN_PERSON" | "ONLINE" | "HYBRID" | null;
  location?: string | null;
  join_url?: string | null;
  capacity?: number | null;
  facilitator?: string | null;
  facilitator_employee_id?: string | null;
  facilitator_name?: string | null;
  training_requirement_id?: string | null;
  requirement_title?: string | null;
  requirement_valid_months?: number | null;
  ai_summary?: string | null;
  ai_model?: string | null;
  minutes_vault_id?: string | null;
  /** The running words captured by live dictation during the session (10708).
   *  Source material for the minutes drafter, exactly like the typed notes. */
  transcript?: string | null;
  booked_count?: number | string | null;
  attended_count?: number | string | null;
  status: string; // SCHEDULED | LIVE | DONE | CANCELLED
};

/** What `GET /trainings/:id` adds on top of a list row — state the server
 *  derives so the screen and the scheduler cannot compute it differently. */
export type TrainingDetail = Training & {
  attendees: TrainingAttendee[];
  notes: TrainingNote[];
  planned_minutes?: number | null;
  actual_minutes?: number | null;
  join_state?: {
    can_join: boolean;
    reason: string;
    message: string;
    minutes_until?: number;
  };
  capacity_state?: {
    capacity: number | null;
    booked: number;
    remaining: number | null;
    is_full: boolean;
    is_over: boolean;
  };
};

export type TrainingAttendee = {
  training_attendance_id: string;
  training_id: string;
  employee_id?: string | null;
  /** Joined server-side (0702). The screen no longer holds a roster of the
   *  whole company to render five rows — see listTrainingAttendees. */
  employee_name?: string | null;
  department?: string | null;
  job_title?: string | null;
  attended?: boolean | null;
  /** True when `attended` came from an actual join rather than a tick. */
  attendance_observed?: boolean | null;
  joined_at?: string | null;
  left_at?: string | null;
  certificate_vault_id?: string | null;
  certificate_issued_on?: string | null;
  certificate_expires_on?: string | null;
  /** Until when the pass holds, counted from the session's day. Null when it
   *  never lapses, or when they did not attend. */
  valid_until?: string | null;
  notes?: string | null;
};

export type TrainingNote = {
  training_note_id: string;
  training_id: string;
  author_id?: string | null;
  author_name?: string | null;
  body: string;
  is_minutes?: boolean | null;
  created_at?: string | null;
};

export type TrainingRequirement = {
  training_requirement_id: string;
  title: string;
  description?: string | null;
  department?: string | null;
  job_title?: string | null;
  valid_months?: number | null;
  warn_days?: number | null;
  is_mandatory?: boolean | null;
  is_active?: boolean | null;
};

export type ComplianceStatus = "CURRENT" | "EXPIRING" | "EXPIRED" | "NEVER";

export type TrainingCompliance = {
  requirement: TrainingRequirement;
  covered: number;
  counts: Record<ComplianceStatus, number>;
  people: {
    employee_id: string;
    full_name?: string | null;
    department?: string | null;
    job_title?: string | null;
    attended_on?: string | null;
    training_id?: string | null;
    training_title?: string | null;
    certificate_vault_id?: string | null;
    status: ComplianceStatus;
    days_remaining: number | null;
    expires_on: string | null;
    is_compliant: boolean;
  }[];
};

export type TrainingInput = {
  title: string;
  description?: string | null;
  starts_at?: string | null;
  ends_at?: string | null;
  mode?: "IN_PERSON" | "ONLINE" | "HYBRID";
  location?: string | null;
  join_url?: string | null;
  capacity?: number | null;
  facilitator?: string | null;
  training_requirement_id?: string | null;
};

export const listTrainings = (params?: { status?: string }) =>
  tenant<Training[]>(
    `/trainings${params?.status ? `?status=${encodeURIComponent(params.status)}` : ""}`,
  );
export const getTraining = (id: string) =>
  tenant<TrainingDetail>(`/trainings/${id}`);
export const createTraining = (body: TrainingInput) =>
  tenant<Training>("/trainings", { method: "POST", body });
export const updateTraining = (id: string, body: Partial<TrainingInput>) =>
  tenant<Training>(`/trainings/${id}`, { method: "PATCH", body });
export const setTrainingStatus = (
  id: string,
  status: string,
  /** When it really ran, for one ended here without having been started here. */
  ran?: { opened_at?: string | null; closed_at?: string | null },
) =>
  tenant<Training>(`/trainings/${id}/status`, {
    method: "POST",
    body: { status, ...ran },
  });

/** The signed-in person's own sessions: coming, held, and until when a pass
 *  from one is good. */
export type MyTraining = {
  training_attendance_id: string;
  training_id: string;
  title?: string | null;
  description?: string | null;
  requirement_title?: string | null;
  facilitator_name?: string | null;
  status: string;
  mode?: "IN_PERSON" | "ONLINE" | "HYBRID" | null;
  location?: string | null;
  join_url?: string | null;
  starts_at?: string | null;
  ends_at?: string | null;
  session_on?: string | null;
  attended?: boolean | null;
  is_upcoming?: boolean;
  valid_until?: string | null;
  validity?: ComplianceStatus | null;
};
export const listMyTrainings = () => tenant<MyTraining[]>("/trainings/mine");

export const listTrainingAttendees = (trainingId: string) =>
  tenant<TrainingAttendee[]>(`/trainings/${trainingId}/attendees`);
export const addTrainingAttendee = (trainingId: string, employee_id: string) =>
  tenant<TrainingAttendee>(`/trainings/${trainingId}/attendees`, {
    method: "POST",
    body: { employee_id },
  });
export const setTrainingAttendee = (
  trainingId: string,
  attendeeId: string,
  patch: Partial<
    Pick<
      TrainingAttendee,
      | "attended"
      | "certificate_vault_id"
      | "certificate_issued_on"
      | "certificate_expires_on"
      | "notes"
    >
  >,
) =>
  tenant<TrainingAttendee>(`/trainings/${trainingId}/attendees/${attendeeId}`, {
    method: "PATCH",
    body: patch,
  });
/** Take a booking off the roster. Refused (409) once the person is marked
 *  attended or the session is over: the row is then a record. */
export const removeTrainingAttendee = (trainingId: string, attendeeId: string) =>
  tenant<TrainingAttendee>(`/trainings/${trainingId}/attendees/${attendeeId}`, {
    method: "DELETE",
  });

/* Live session. Join is idempotent server-side — the FIRST join is the one
 * that counts, so a flaky connection does not shorten somebody's presence. */
export const joinTraining = (trainingId: string, employee_id: string) =>
  tenant<TrainingAttendee>(`/trainings/${trainingId}/join`, {
    method: "POST",
    body: { employee_id },
  });
export const leaveTraining = (trainingId: string, employee_id: string) =>
  tenant<TrainingAttendee>(`/trainings/${trainingId}/leave`, {
    method: "POST",
    body: { employee_id },
  });
export const addTrainingNote = (
  trainingId: string,
  body: string,
  is_minutes = false,
) =>
  tenant<TrainingNote>(`/trainings/${trainingId}/notes`, {
    method: "POST",
    body: { body, is_minutes },
  });
/**
 * Send one ~30s chunk of the live meeting recording for transcription. The
 * words are appended to the session's running transcript server-side — the
 * recorder slices the stream and calls this per slice, so a ninety-minute
 * session is a series of small uploads rather than one that cannot fit
 * through the door (10708).
 */
export const dictateTraining = (trainingId: string, audioDataUrl: string) =>
  tenant<{ text: string; transcript_length: number }>(
    `/trainings/${trainingId}/dictate`,
    { method: "POST", body: { audio_data_url: audioDataUrl } },
  );
/** Draft and file the minutes. Files the raw notes when no model answered —
 *  `ai_model` says which, so nobody reads notes as a reviewed summary. */
export const summariseTraining = (trainingId: string) =>
  tenant<TrainingDetail>(`/trainings/${trainingId}/summarise`, {
    method: "POST",
  });

/* Requirements — the rule about a ROLE, as opposed to a session. */
export const listTrainingRequirements = (includeInactive = false) =>
  tenant<TrainingRequirement[]>(`/trainings/requirements${includeInactive ? "?include_inactive=true" : ""}`);
export const createTrainingRequirement = (
  body: Omit<TrainingRequirement, "training_requirement_id">,
) =>
  tenant<TrainingRequirement>("/trainings/requirements", {
    method: "POST",
    body,
  });
export const updateTrainingRequirement = (
  id: string,
  body: Partial<TrainingRequirement>,
) =>
  tenant<TrainingRequirement>(`/trainings/requirements/${id}`, {
    method: "PATCH",
    body,
  });
export const getTrainingCompliance = (requirementId: string) =>
  tenant<TrainingCompliance>(
    `/trainings/requirements/${requirementId}/compliance`,
  );

/* ── Onboarding: templates, dated items, and the checklist a hire raises (0703) ──
 *
 * A checklist used to be a list of strings and a tick. Nothing could be late,
 * nothing had an owner, and nothing raised one — hiring provisioned an employee
 * row and stopped. */
export type OnboardingItemState = "DONE" | "OVERDUE" | "DUE_SOON" | "PENDING" | "UNDATED";

export type OnboardingItem = {
  onboarding_item_id: string;
  onboarding_checklist_id: string;
  label: string;
  description?: string | null;
  is_done: boolean;
  done_at?: string | null;
  done_by?: string | null;
  done_by_name?: string | null;
  due_on?: string | null;
  owner_role?: string | null;
  assigned_to?: string | null;
  assignee_name?: string | null;
  sop_document_id?: string | null;
  sop_title?: string | null;
  /** Blocks completion of the whole checklist while outstanding. */
  is_mandatory?: boolean | null;
  sort_order?: number | null;
  notes?: string | null;
  /** Derived server-side so the screen and the completion guard agree. */
  state?: OnboardingItemState;
  days_remaining?: number | null;
};

export type OnboardingChecklist = {
  onboarding_checklist_id: string;
  employee_id?: string | null;
  employee_name?: string | null;
  department?: string | null;
  job_title?: string | null;
  status: string;
  starts_on?: string | null;
  completed_at?: string | null;
  cancelled_at?: string | null;
  cancel_reason?: string | null;
  onboarding_template_id?: string | null;
  template_name?: string | null;
  applicant_id?: string | null;
  created_at?: string | null;
  total_items: number;
  done_items: number;
  overdue_items?: number;
  mandatory_outstanding?: number;
  /** The day somebody last changed it: the grey line on its row. */
  changed_at?: string | null;
};

export type OnboardingChecklistDetail = OnboardingChecklist & {
  items: OnboardingItem[];
  progress: {
    total: number; done: number; outstanding: number;
    overdue: number; due_soon: number; undated: number; percent: number;
  };
  /** What Complete will refuse on — shown BEFORE it is pressed, because a gate
   *  you discover by being rejected is a gate you work around. */
  blockers: { onboarding_item_id: string; label: string; due_on?: string | null }[];
};

export type OnboardingTemplateItem = {
  onboarding_template_item_id: string;
  onboarding_template_id: string;
  label: string;
  description?: string | null;
  /** Offset in DAYS from the hire's start date. Negative = before they start. */
  due_days: number;
  owner_role?: string | null;
  sop_document_id?: string | null;
  sop_title?: string | null;
  is_mandatory?: boolean | null;
  sort_order?: number | null;
};

export type OnboardingTemplate = {
  onboarding_template_id: string;
  name: string;
  description?: string | null;
  department?: string | null;
  job_title?: string | null;
  priority?: number | null;
  is_active?: boolean | null;
  item_count?: number;
};

export type OnboardingTemplateDetail = OnboardingTemplate & {
  items: OnboardingTemplateItem[];
};

export const listChecklists = (status?: string) =>
  tenant<OnboardingChecklist[]>(
    `/onboarding${status ? `?status=${encodeURIComponent(status)}` : ""}`,
  );
export const getChecklist = (id: string) =>
  tenant<OnboardingChecklistDetail>(`/onboarding/${id}`);
export const createChecklist = (body: {
  employee_id: string;
  template_id?: string;
  starts_on?: string | null;
  items?: string[];
}) => tenant<OnboardingChecklistDetail>("/onboarding", { method: "POST", body });
export const addChecklistItem = (
  id: string,
  body: Partial<Omit<OnboardingItem, "onboarding_item_id" | "onboarding_checklist_id">> & {
    label: string;
    due_days?: number;
  },
) => tenant<OnboardingItem>(`/onboarding/${id}/items`, { method: "POST", body });
/** Tick, untick, reassign or re-date. Supersedes the old `{ is_done }`-only
 *  call on the same route, which still works. */
export const updateChecklistItem = (
  itemId: string,
  body: Partial<Pick<OnboardingItem,
    "label" | "due_on" | "owner_role" | "assigned_to" | "sop_document_id" |
    "is_mandatory" | "sort_order" | "notes">> & { is_done?: boolean },
) => tenant<OnboardingItem>(`/onboarding/items/${itemId}`, { method: "PATCH", body });
/** Moves every dated item that is still open. A deliberate act, never a side
 *  effect of editing a start date elsewhere. */
export const rescheduleChecklist = (id: string, starts_on: string) =>
  tenant<OnboardingChecklistDetail>(`/onboarding/${id}/reschedule`, {
    method: "POST",
    body: { starts_on },
  });
/** Refuses with MANDATORY_ITEMS_OUTSTANDING, naming the items. */
export const completeChecklist = (id: string) =>
  tenant<OnboardingChecklistDetail>(`/onboarding/${id}/complete`, { method: "POST" });
/** Called off, with the reason. The steps already done stay on record. */
export const cancelChecklist = (id: string, reason?: string) =>
  tenant<OnboardingChecklistDetail>(`/onboarding/${id}/cancel`, { method: "POST", body: { reason: reason || null } });
/** Raised by mistake. Refused (CHECKLIST_HAS_WORK) once a step is ticked. */
export const deleteChecklist = (id: string) =>
  tenant<{ deleted: boolean }>(`/onboarding/${id}`, { method: "DELETE" });
export const listOutstandingOnboarding = (days = 14) =>
  tenant<{
    onboarding_item_id: string;
    onboarding_checklist_id: string;
    label: string;
    due_on: string;
    owner_role?: string | null;
    is_mandatory?: boolean | null;
    employee_name?: string | null;
  }[]>(`/onboarding/outstanding?days=${days}`);

export const listOnboardingTemplates = (includeInactive = false) =>
  tenant<OnboardingTemplate[]>(
    `/onboarding/templates${includeInactive ? "?include_inactive=true" : ""}`,
  );
export const getOnboardingTemplate = (id: string) =>
  tenant<OnboardingTemplateDetail>(`/onboarding/templates/${id}`);
export const createOnboardingTemplate = (
  body: Omit<OnboardingTemplate, "onboarding_template_id" | "item_count">,
) => tenant<OnboardingTemplateDetail>("/onboarding/templates", { method: "POST", body });
export const updateOnboardingTemplate = (
  id: string,
  body: Partial<OnboardingTemplate>,
) => tenant<OnboardingTemplateDetail>(`/onboarding/templates/${id}`, { method: "PATCH", body });
export const addOnboardingTemplateItem = (
  templateId: string,
  body: Omit<OnboardingTemplateItem, "onboarding_template_item_id" | "onboarding_template_id" | "due_days"> & {
    due_days?: number;
  },
) => tenant<OnboardingTemplateItem>(`/onboarding/templates/${templateId}/items`, {
  method: "POST",
  body,
});
export const updateOnboardingTemplateItem = (
  itemId: string,
  body: Partial<OnboardingTemplateItem>,
) => tenant<OnboardingTemplateItem>(`/onboarding/templates/items/${itemId}`, {
  method: "PATCH",
  body,
});
export const removeOnboardingTemplateItem = (itemId: string) =>
  tenant<OnboardingTemplateItem>(`/onboarding/templates/items/${itemId}`, {
    method: "DELETE",
  });

/* ── Putting a bench candidate in front of a vacancy (0703) ──────────────────
 *
 * The action 0525's searchable pool was missing. The previous SCORE is
 * deliberately not carried across: a score is against a job description, so
 * last year's number on a different role means nothing — and it would sort. */
export const considerForVacancy = (
  vacancyId: string,
  source: { applicant_id?: string; talent_pool_id?: string },
) =>
  tenant<Applicant & { already_on_vacancy?: boolean }>(
    `/vacancies/${vacancyId}/consider`,
    { method: "POST", body: source },
  );

/* ── Worksite place search (Geoapify, via the HR endpoint) ──────────────────
 * Not /geo-places/search: that one is gated on MOD-29 + the `operations`
 * feature because it WRITES the ports catalogue. Placing a geofence pin is a
 * read, and HR admins have neither grant. */
export type PlaceHit = {
  provider_place_id?: string | null;
  name?: string | null;
  formatted?: string | null;
  country?: string | null;
  region?: string | null;
  latitude: number;
  longitude: number;
  confidence?: number | null;
};
export type PlaceSearch = {
  /** OK | QUERY_TOO_SHORT | NO_KEY | TIMEOUT | UNAUTHORISED | RATE_LIMITED | PROVIDER_ERROR */
  status: string;
  results: PlaceHit[];
  query: string;
};
/** Why the search came back empty, in words the person reading it can act on.
 *  A bare "no results" turns a missing provider key into a user who believes
 *  their own yard does not exist. */
export const PLACE_SEARCH_MESSAGE: Record<string, string> = {
  QUERY_TOO_SHORT: "Type at least 3 characters.",
  NO_KEY:
    "Location search is not set up. Ask your administrator to set the Geoapify key.",
  TIMEOUT:
    "The location provider didn't answer in time. Try again, or enter coordinates by hand.",
  UNAUTHORISED:
    "The location provider rejected our key. Ask your administrator to check it.",
  RATE_LIMITED:
    "Today's location-search quota is used up. Enter coordinates by hand for now.",
  PROVIDER_ERROR:
    "The location provider failed. Enter coordinates by hand, or try again shortly.",
};
export const searchPlaces = (
  q: string,
  opts: { country?: string; limit?: number } = {},
) =>
  tenant<PlaceSearch>(
    "/attendance/place-search" +
      qs({
        q,
        country: opts.country,
        limit: opts.limit ? String(opts.limit) : undefined,
      }),
  );

export const listSites = () => tenant<WorkSite[]>("/attendance/work-sites");
export const createSite = (body: {
  name: string;
  latitude: number;
  longitude: number;
  radius_m?: number;
}) => tenant<WorkSite>("/attendance/work-sites", { method: "POST", body });
export const updateSite = (
  id: string,
  body: Partial<
    Pick<WorkSite, "name" | "latitude" | "longitude" | "radius_m" | "is_active">
  >,
) =>
  tenant<WorkSite>(`/attendance/work-sites/${id}`, { method: "PATCH", body });

/** Best-effort device GPS fix (browser Geolocation). Rejects on denial/timeout. */
export function getFix(): Promise<Fix> {
  return new Promise((resolve, reject) => {
    if (!("geolocation" in navigator))
      return reject(new Error("Location isn't available on this device"));
    navigator.geolocation.getCurrentPosition(
      (p) =>
        resolve({
          latitude: p.coords.latitude,
          longitude: p.coords.longitude,
          accuracy: p.coords.accuracy,
        }),
      (e) => reject(new Error(e.message || "Location permission denied")),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
    );
  });
}

/* ── Reporting line (0493) ─────────────────────────────────────────────────
 * `role.is_line_manager` is seeded as "approves for own team"; until 0493 there
 * was no team to resolve. `managers` is nearest-first — escalation reads [0].
 */
export const employeeReports = (id: string) =>
  tenant<Employee[]>(`/employees/${id}/reports`);
export const employeeTeam = (id: string) =>
  tenant<Employee[]>(`/employees/${id}/team`);
export const employeeManagers = (id: string) =>
  tenant<Employee[]>(`/employees/${id}/managers`);

/* ── Employee bulk import ──────────────────────────────────────────────────
 * Download the template, preview a filled one (writes nothing), then load.
 * Load sends the FILE again with the reviewer's choices, never the previewed
 * values: the server re-plans, so it can only write what the preview showed. */
export type EmployeeImportAction =
  | "create"
  | "update"
  | "unchanged"
  | "review"
  | "skip"
  | "blocked";
export type EmployeeImportChange = {
  key: string;
  column: string;
  before: string | number | boolean | null;
  after: string | number | boolean | null;
  /** The reader's role may not see this field's values (salary, identity). */
  masked?: boolean;
};
export type EmployeeImportCandidate = {
  employee_id: string;
  staff_no: string | null;
  full_name: string;
  job_title: string | null;
  date_of_birth: string | null;
};
export type EmployeeImportRow = {
  row: number;
  action: EmployeeImportAction;
  employee_id: string | null;
  staff_no: string | null;
  full_name: string | null;
  changes: EmployeeImportChange[];
  errors: string[];
  warnings: string[];
  candidates: EmployeeImportCandidate[];
};
export type EmployeeImportPreview = {
  summary: Record<EmployeeImportAction | "total" | "fields_changed", number>;
  rows: EmployeeImportRow[];
  unknown_headers: string[];
};
/** Sheet row number → an employee id, "new" or "skip". */
export type EmployeeImportDecisions = Record<string, string>;
export type EmployeeImportResult = {
  summary: {
    created: number;
    updated: number;
    unchanged: number;
    skipped: number;
    not_loaded: number;
    failed: number;
  };
  results: {
    row: number;
    status: string;
    employee_id?: string;
    staff_no?: string | null;
    full_name?: string | null;
    message?: string | null;
  }[];
};
export const downloadEmployeeImportTemplate = () =>
  tenantDownload("/employees/import/template", "employee-import-template.xlsx");
export const previewEmployeeImport = (
  file: string,
  filename: string,
  onProgress: (percent: number) => void,
) =>
  tenantWithProgress<EmployeeImportPreview>(
    "/employees/import/preview",
    { file, filename },
    onProgress,
  );
export const commitEmployeeImport = (
  file: string,
  filename: string,
  decisions: EmployeeImportDecisions,
) =>
  tenant<EmployeeImportResult>("/employees/import/commit", {
    method: "POST",
    body: { file, filename, decisions },
  });
