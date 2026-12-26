"use strict";
const { z } = require("zod");
const { AppError } = require("../../../utils/errors");

const lat = z.number().min(-90).max(90);
const lng = z.number().min(-180).max(180);

const create = z.object({
  employee_id: z.string().guid().optional(),
  clock_in_at: z.string().optional(),
  clock_out_at: z.string().optional(),
  location: z.record(z.string(), z.any()).optional(),
});

/**
 * The device presented with a punch (0524).
 *
 * `fingerprint` is client-generated and OPAQUE — nothing here parses it, and it
 * is capped at both ends so a hostile client can neither send a one-character
 * token that collides with everybody else's nor use the column as free storage.
 * The strings that follow are self-reported and go straight into a table a
 * manager reads, so they are length-capped for the same reason.
 */
const deviceInfo = z.object({
  fingerprint: z.string().min(8).max(200),
  label: z.string().max(80).optional(),
  user_agent: z.string().max(400).optional(),
  platform: z.string().max(80).optional(),
  // 14403: what the browser says about location permission, so HR can see
  // which phones will punch without one. Self-reported and only advisory.
  location_permission: z.enum(["granted", "denied", "prompt", "unsupported"]).optional(),
});

/**
 * The moment of the tap, from the phone (14403). An ISO instant with a zone,
 * because a punch held offline across a timezone boundary must not move.
 * Never trusted blindly: `attendance.review.resolveTapTime` bounds it.
 */
const tappedAt = z.string().datetime({ offset: true });

const clockIn = z.object({
  employee_id: z.string().guid().optional(), // omitted = self (from the auth'd user)
  latitude: lat.optional(),
  longitude: lng.optional(),
  accuracy: z.number().nonnegative().optional(),
  // Optional: the tenant's `hr.device_policy` decides whether its absence
  // matters, not this schema. Making it required here would have broken every
  // client that predates the register, including the installed PWA people are
  // already clocking in from.
  device: deviceInfo.optional(),
  // 14403. Why the phone had no location at the tap, the phone's own id for
  // this punch (how a late reading finds it), and when the tap happened.
  location_error: z.enum(["denied", "os_off", "unavailable", "timeout", "unsupported"]).optional(),
  client_ref: z.string().guid().optional(),
  tapped_at: tappedAt.optional(),
});

/**
 * A location reading that arrived after its punch (14403). Addressed by the
 * phone's `client_ref`, or by the server id when the phone has one.
 */
const attachFix = z
  .object({
    client_ref: z.string().guid().optional(),
    attendance_id: z.string().guid().optional(),
    phase: z.enum(["in", "out"]).optional(),
    latitude: lat,
    longitude: lng,
    accuracy: z.number().nonnegative().optional(),
    fix_at: tappedAt.optional(),
  })
  .refine((v) => !!v.client_ref || !!v.attendance_id, {
    path: ["client_ref"],
    message: "Say which punch this reading belongs to.",
  });

/** A write that takes nothing: undo acts on the caller's own punch, so a body
 *  that carries anything is refused. */
const noBody = z.object({}).strict();

/** Correcting how a shift ended (TIM-05). With a time, the shift ended then;
 *  without one it runs again, which the service allows for a shift of today. */
const reopen = z.object({ clock_out_at: z.string().datetime({ offset: true }).nullable().optional() }).strict();

/** A manager's decision on a held punch. A rejection says why. */
const reviewDecision = z
  .object({
    decision: z.enum(["APPROVED", "REJECTED"]),
    note: z.string().max(1000).optional(),
  })
  .refine((v) => v.decision !== "REJECTED" || !!(v.note && v.note.trim()), {
    path: ["note"],
    message: "Say why this punch is rejected.",
  });

const deviceRegister = z.object({
  employee_id: z.string().guid().optional(),
  device: deviceInfo,
});

/** Rename and/or decide. TRUSTED and REVOKED only — nothing may be pushed BACK
 *  to PENDING, which would erase the fact that somebody had already decided. */
const deviceUpdate = z.object({
  label: z.string().min(1).max(80).optional(),
  status: z.enum(["TRUSTED", "REVOKED"]).optional(),
}).refine((v) => v.label !== undefined || v.status !== undefined, {
  message: "Nothing to change",
});

const clockOut = z.object({
  id: z.string().guid().optional(), // omitted = the caller's open shift
  employee_id: z.string().guid().optional(),
  latitude: lat.optional(),
  longitude: lng.optional(),
  tapped_at: tappedAt.optional(),
});

const workSite = z.object({
  name: z.string().min(1),
  latitude: lat,
  longitude: lng,
  radius_m: z.coerce.number().int().positive().max(50000).optional(),
  entity_id: z.string().guid().optional().nullable(),
  is_active: z.boolean().optional(),
});

/**
 * Worksite place search (query string, not a body).
 *
 * `country` is capped at two letters HERE rather than passed through, because it
 * lands in the provider's own `filter=countrycode:` grammar — the one place in
 * this module where an unconstrained string could smuggle a second filter clause
 * upstream. geoapify.service re-checks it; this is the outer of the two.
 */
const placeSearch = z.object({
  q: z.string().min(1).max(200),
  country: z.string().regex(/^[A-Za-z]{2}$/).optional(),
  limit: z.coerce.number().int().min(1).max(10).optional(),
});

/* ── Reconciled days (0697), widened for history + analytics (PR2) ─────────
 *
 * The window is REQUIRED, and bounded. `daysFor` returns one row per employee
 * per day, so an unbounded range on a 300-person roster is six figures of rows
 * and an open-ended default is how that happens by accident. Both of those
 * remain true. What changed is the ceiling and WHY it sits where it does.
 *
 * IT WAS 92 DAYS — a quarter — on the reasoning that a quarter was the longest
 * window any screen asked for, and that anything longer was "a report, not a
 * page". The first half of that has stopped being true: My HR and the HR
 * history tab both offer a YEAR chip, and the payroll-shaped download exists
 * precisely to answer "the last twelve months". Under a 92-day cap the year
 * view was not merely absent, it was a 422 — the screen could offer a button
 * the API refused.
 *
 * The second half was always the real argument, and it is now enforced where
 * it belongs instead of by a date arithmetic that could not tell the two apart:
 *
 *   · 366 days, not 365 — a leap year asked for as 2028-01-01 → 2028-12-31 is
 *     366 days inclusive, and a cap that rejects one calendar year in four is
 *     a bug that surfaces once and confusingly.
 *   · The ROW ceiling moved to `daysFor` (DAYS_LIMIT) and to the export, which
 *     is where the cost actually is. A year for one employee is 366 rows; a
 *     year for a whole company is capped and reports that it was.
 *
 * So the window is a bound on the QUESTION, and the row cap is the bound on the
 * ANSWER. Keeping only the first is what made a legitimate year illegal.
 */
const d = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date in the form YYYY-MM-DD");
/** The longest window any surface offers: one year, leap years included. */
const MAX_WINDOW_DAYS = 366;
const windowShape = (shape) =>
  z
    .object({ from: d, to: d, ...shape })
    .refine((v) => v.to >= v.from, { path: ["to"], message: "The end of the window must not precede its start." })
    .refine(
      (v) => (Date.parse(v.to) - Date.parse(v.from)) / 86400000 <= MAX_WINDOW_DAYS,
      { path: ["to"], message: "Ask for at most a year at a time." },
    );

const dayWindow = windowShape({ employee_id: z.string().guid().optional() });

/**
 * `employee_ids` off a query string.
 *
 * Express hands this over as a bare string for one value, an array for
 * `?employee_ids=a&employee_ids=b`, and people paste comma-separated lists into
 * URLs regardless. All three normalise to an array here so the SQL builder only
 * ever sees one shape — and each element is still checked as a uuid, because
 * the array reaches Postgres as a `uuid[]` bind and a non-uuid in it is a 500
 * from the driver rather than a 422 the caller can read.
 *
 * CAPPED AT 50. It is the compare set on a table a person reads across, not a
 * bulk selector, and it bounds the `= ANY($n)` array.
 */
const MAX_EMPLOYEE_IDS = 50;
const employeeIds = z
  .preprocess((v) => {
    if (v === undefined || v === null || v === "") return undefined;
    const list = Array.isArray(v) ? v : String(v).split(",");
    return list.map((x) => String(x).trim()).filter(Boolean);
  }, z.array(z.string().guid()).max(MAX_EMPLOYEE_IDS, `Compare at most ${MAX_EMPLOYEE_IDS} employees at a time.`))
  .optional();

/** Free text on the employee row (0490 keeps it as the display snapshot beside
 *  `scope_id`), matched case-insensitively downstream. Capped so it cannot be
 *  used as a large bind value. */
const department = z.string().trim().min(1).max(120).optional();

/** History + analytics: a window, a compare set, a department. */
const analyticsWindow = windowShape({
  employee_id: z.string().guid().optional(),
  employee_ids: employeeIds,
  department,
});

/**
 * The download. `format` decides the file; `sheet` only means anything for csv,
 * which cannot carry two sheets — the xlsx always carries both (see
 * attendance.export). Defaults render the Days sheet as xlsx, which is what
 * payroll asks for.
 */
const exportWindow = windowShape({
  employee_id: z.string().guid().optional(),
  employee_ids: employeeIds,
  department,
  format: z.enum(["csv", "xlsx"]).optional(),
  sheet: z.enum(["days", "punches"]).optional(),
});

/** The caller's own punches over a range — no selector at all, by construction:
 *  there is nothing on this schema that could name another employee. */
const punchWindow = windowShape({});

/**
 * The map window (PR3). Deliberately the same shape as `punchWindow` — NO
 * employee selector of any kind.
 *
 * The map's scope is decided in the controller from the caller's grants, and a
 * selector here would be a second, contradictory answer to the same question:
 * a schema that accepts `employee_id` invites a handler that honours it, and
 * the first one that does hands an ungated route somebody else's coordinates.
 * There is nothing to forget to check if there is nothing to check.
 */
const mapWindow = windowShape({});

/**
 * The weekly backfill body. Both dates optional — omitted means "the last
 * completed week in the tenant's zone", which is what the nightly job runs and
 * therefore what "run it now" should mean without arguments.
 *
 * `week_end` alone is enough to name a week (the composer derives the start
 * from it), so `week_start` is only honoured alongside it; a start without an
 * end would be an open-ended window, and this writes queries.
 */
const weeklyRun = z
  .object({ week_start: d.optional(), week_end: d.optional() })
  .refine((v) => !v.week_start || !!v.week_end, {
    path: ["week_end"],
    message: "Give the end of the week too, or neither.",
  })
  .refine((v) => !v.week_start || !v.week_end || v.week_end >= v.week_start, {
    path: ["week_end"],
    message: "The end of the week must not precede its start.",
  });

/** Waiving keeps the deduction figure (see 0697) — this only decides whether
 *  payroll counts it. A waiver takes a reason; upholding does not need one. */
const justify = z
  .object({ justified: z.boolean(), justification: z.string().max(1000).optional() })
  .refine((v) => !v.justified || !!(v.justification && v.justification.trim()), {
    path: ["justification"],
    message: "Say why this day is being waived.",
  });

const reconcileRun = z.object({ date: d.optional() });

/** HR correcting one person's day (14960). `status: null` hands the day back
 *  to the reconciler; setting one needs a reason, as a waiver does. LATE is not
 *  offered: lateness is a fact about a punch, not a decision. */
const correctDay = z
  .object({
    status: z.enum(["PRESENT", "ABSENT", "ON_LEAVE", "OFF"]).nullable(),
    reason: z.string().max(1000).optional(),
  })
  .refine((v) => v.status === null || !!(v.reason && v.reason.trim()), {
    path: ["reason"],
    message: "Say why this day is being changed.",
  });

/** Self-service rename. LABEL ONLY — there is deliberately no `status` key, so
 *  the employee-facing grant this rides on can never approve a device. */
const deviceRename = z.object({ label: z.string().trim().min(1).max(80) });

/** "Still Working": 30 minutes or an hour, nothing else (TIM-02). */
const snoozeReminder = z.object({ minutes: z.union([z.literal(30), z.literal(60)]) }).strict();

/** The company-wide switch for lateness and absence charges. */
const chargesSwitch = z.object({ enabled: z.boolean() }).strict();
/** off = count it · warn = count it and flag it · block = hold it for a manager. Either rule, or both. */
const clockRule = z.enum(["off", "warn", "block"]);
const clockRules = z.object({ away: clockRule.optional(), device: clockRule.optional() }).strict()
  .refine((b) => b.away !== undefined || b.device !== undefined, { message: "Choose a rule", path: ["away"] });

/** The attendance bonus (PPL-04): two marks out of 100 and one amount in francs. What is left out keeps its value. */
const mark = z.number().min(1).max(100);
const bonusRule = z.object({
  enabled: z.boolean().optional(),
  attendance_pct: mark.optional(),
  punctuality_pct: mark.optional(),
  amount: z.number().int().positive().max(100_000_000).optional(),
}).strict();
const bonusMonthCode = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use YYYY-MM");
const bonusMonth = z.object({ month: bonusMonthCode });
/** The names HR ticked, one by one. */
const bonusConfirm = z.object({ month: bonusMonthCode, employee_ids: z.array(z.string().guid()).min(1).max(2000) }).strict();
const bonusWithdraw = z.object({ month: bonusMonthCode, employee_id: z.string().guid() }).strict();

const update = create.partial();
const workSiteUpdate = workSite.partial();
// AI-facing: the record id travels IN the payload — the copilot has no route param.
const aiUpdate = update.extend({ attendance_id: z.string().guid() });
const schemas = { create, update, clockIn, clockOut, attachFix, reviewDecision, noBody, reopen, snoozeReminder, chargesSwitch, clockRules, bonusRule, bonusMonth, bonusConfirm, bonusWithdraw, workSite, workSiteUpdate, placeSearch, deviceRegister, deviceUpdate, deviceRename, dayWindow, analyticsWindow, exportWindow, punchWindow, mapWindow, weeklyRun, justify, reconcileRun, correctDay, aiUpdate };

const mw = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.body);
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid body", 422, p.error.flatten().fieldErrors));
  req.body = p.data;
  return next();
};

/** Same as `mw`, against req.query — the body middleware would reject every GET. */
const qmw = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.query);
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid query", 422, p.error.flatten().fieldErrors));
  req.validatedQuery = p.data;
  return next();
};

module.exports = {
  create: mw("create"),
  update: mw("update"),
  clockIn: mw("clockIn"),
  clockOut: mw("clockOut"),
  attachFix: mw("attachFix"),
  reviewDecision: mw("reviewDecision"),
  noBody: mw("noBody"),
  reopen: mw("reopen"),
  snoozeReminder: mw("snoozeReminder"),
  chargesSwitch: mw("chargesSwitch"),
  clockRules: mw("clockRules"),
  bonusRule: mw("bonusRule"),
  bonusMonth: qmw("bonusMonth"),
  bonusConfirm: mw("bonusConfirm"),
  bonusWithdraw: mw("bonusWithdraw"),
  workSite: mw("workSite"),
  workSiteUpdate: mw("workSiteUpdate"),
  placeSearch: qmw("placeSearch"),
  deviceRegister: mw("deviceRegister"),
  deviceUpdate: mw("deviceUpdate"),
  deviceRename: mw("deviceRename"),
  dayWindow: qmw("dayWindow"),
  analyticsWindow: qmw("analyticsWindow"),
  exportWindow: qmw("exportWindow"),
  punchWindow: qmw("punchWindow"),
  mapWindow: qmw("mapWindow"),
  weeklyRun: mw("weeklyRun"),
  justify: mw("justify"),
  reconcileRun: mw("reconcileRun"),
  correctDay: mw("correctDay"),
  schemas,
  MAX_WINDOW_DAYS,
  MAX_EMPLOYEE_IDS,
};
