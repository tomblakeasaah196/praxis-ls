// search:none — attendance is daily rows per employee, read on the employee or by date.
"use strict";
const { makeController } = require("../../../shared/crud/resource");
const { asyncHandler, AppError } = require("../../../utils/errors");
const { sendListOrPage } = require("../../../shared/http/paged");
const service = require("./attendance.service");
const bonus = require("./attendance.bonus");
const reconcile = require("./attendance.reconcile");
const weekly = require("./attendance.weekly");
const geoapify = require("../../../services/geoapify.service");
const mapTiles = require("../../../services/map-tiles.service");
const identityCache = require("../../../shared/cache/identity-cache");
const { resolveContext } = require("../../../services/spreadsheet");
const { canSeeRegistrations } = require("../../master/_shared/confidential");
const { dayFirst } = require("./attendance.text");

/**
 * The clock always works in LIVE (owner's decision, 16 Oct 2026).
 *
 * TEST is where a tenant tries things on a copy of its data, and every other
 * handler here follows the header. The time clock must not: a punch made with
 * the TEST chip on landed in the sandbox, LIVE still said "Clock in", and the
 * shift payroll pays on was never recorded. One person, one shift, one record,
 * whatever the rest of the screen is showing — so the employee's own clock
 * reads and writes LIVE.
 *
 * Since 15 Dec 2026 the manager screens do too: the router pins `req.tenantDb`
 * to LIVE for every attendance route and refuses manager changes in TEST
 * (attendance.env `oneClock`). `clockDb` stays explicit here so the clock does
 * not depend on the router to be right.
 */
const clockDb = (req, fn) => req.tenantDbIn("live", fn);

const base = makeController(service, "Attendance");
const actor = (req) => req.user || { user_id: null };

/**
 * Does this caller hold a grant — asked INSIDE a handler rather than by
 * `requirePermission` in front of it.
 *
 * The map is the one attendance route that cannot be a single middleware. Its
 * matrix (guide §3.6) is not "allowed or 403": an employee with no HR grant at
 * all is entitled to their OWN pins, and a Control Tower user with no MOD-14
 * grant is entitled to the commercial lanes and to nothing of HR's. A
 * `requirePermission("MOD-14", "view")` in front of it would turn both of those
 * into a 403 and there would be no map for either of them; leaving the route
 * ungated and answering with the whole payload would hand every employee the
 * company's movements. So the route is authenticated only, and the ANSWER is
 * narrowed here, per grant, which is what "the controller strips subjects the
 * actor cannot see" means.
 *
 * Mirrors `requirePermission`'s own resolution exactly — the CEO bypass, the
 * cached `getGrants` read on `identityDb`, and `=== true` rather than truthy —
 * because two paths that disagree about what a grant is are worse than one
 * that is wrong.
 */
async function hasGrant(req, moduleKey, column = "can_read") {
  if (!req || !req.user) return false;
  if (req.user.is_ceo === true) return true;
  if (!req.identityDb || !Array.isArray(req.user.role_ids)) return false;
  const grants = await req.identityDb((c) =>
    identityCache.getGrants(c, { role_ids: req.user.role_ids, module: moduleKey }),
  );
  return grants.some((g) => g[column] === true);
}

/**
 * Who may read WHY somebody was on leave (TIM-35). "Sick" and "Maternity" are
 * the Leave module's to show: an attendance reader without it sees On Leave,
 * and everyone sees the type on their own days.
 */
async function leaveReader(req) {
  return { leaveTypes: await hasGrant(req, "MOD-15"), own: req.user ? req.user.employee_id || null : null };
}

/** Ship a built export. The filename is the guide's contract
 *  (`attendance-{from}-{to}.{ext}`); `X-Praxis-Truncated` says so out loud when
 *  the row cap cut the window short, so a caller downloading a year for the
 *  whole company is not silently handed a prefix of it. */
function sendFile(res, file) {
  res.setHeader("Content-Type", file.contentType);
  res.setHeader("Content-Disposition", `attachment; filename="${file.filename}"`);
  if (file.truncated) res.setHeader("X-Praxis-Truncated", "1");
  res.send(file.buffer);
}

module.exports = {
  ...base,

  // `limit` asks for a page and its true count (X-Total-Count); without it the
  // answer is the log as it always was, for the callers that read it whole.
  list: asyncHandler((req, res) => sendListOrPage(req, res, {
    whole: () => req.tenantDb((c) => service.list(c, req.query)),
    page: () => req.tenantDb((c) => service.listPage(c, req.query)),
  })),

  // ── Self-service time clock ──
  clockIn: asyncHandler(async (req, res) => {
    // Same rule as registerDevice: the header is the browser's own claim and
    // wins over anything the body says about itself.
    //
    // `employee_id` is dropped: the route takes no grant, so the punch is the
    // CALLER's, always. (The service never read the snake_case key anyway; this
    // makes that a rule rather than an accident of naming.)
    const rest = { ...req.body };
    delete rest.employee_id;
    const body = rest.device
      ? { ...rest, device: { ...rest.device, user_agent: req.get("user-agent") || rest.device.user_agent || null } }
      : rest;
    const row = await clockDb(req, (c) => service.clockIn(c, { ...body, actor: actor(req) }));
    res.status(201).json({ data: row });
  }),
  /**
   * Clock out. The caller's own open shift needs no grant; naming a shift
   * (`id`) or an employee asks for MOD-14 `edit` first, because closing
   * somebody else's shift is a correction to their attendance, the same
   * authority as Reopen. Without this the ungated route would let anyone close
   * any shift whose id they held.
   */
  clockOut: asyncHandler(async (req, res) => {
    const { id = null, employee_id: employeeId = null, ...rest } = req.body;
    if ((id || employeeId) && !(await hasGrant(req, "MOD-14", "can_update"))) {
      throw new AppError(
        "PERMISSION_DENIED",
        "Only your own shift can be clocked out here. Closing someone else's needs the Attendance edit permission.",
        403,
      );
    }
    const row = await clockDb(req, (c) => service.clockOut(c, { ...rest, id, employeeId, actor: actor(req) }));
    res.json({ data: row });
  }),
  attachFix: asyncHandler(async (req, res) => {
    const row = await clockDb(req, (c) => service.attachFix(c, { ...req.body, actor: actor(req) }));
    res.json({ data: row });
  }),
  reviewQueue: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.reviewQueue(c)) })),
  reviewPunch: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => service.reviewPunch(c, {
      id: req.params.id, decision: req.body.decision, note: req.body.note || null, actor: actor(req),
    }));
    res.json({ data: row });
  }),
  /**
   * `?device=` is this browser's device id, so the clock knows BEFORE the tap
   * whether to ask for a name. Bounded the way the punch's `fingerprint` is;
   * anything else is treated as no device rather than refused, because this
   * read decides whether the clock is drawn at all.
   */
  me: asyncHandler(async (req, res) => {
    const d = req.query && typeof req.query.device === "string" ? req.query.device.trim() : "";
    const fingerprint = d.length >= 8 && d.length <= 200 ? d : null;
    res.json({ data: await clockDb(req, (c) => service.me(c, { actor: actor(req), fingerprint })) });
  }),
  // "Still Working" (TIM-02). The caller's own open shift, in LIVE like the clock.
  snoozeReminder: asyncHandler(async (req, res) =>
    res.json({ data: await clockDb(req, (c) => service.snoozeReminder(c, { minutes: req.body.minutes, actor: actor(req) })) })),
  // The company-wide switch for lateness and absence charges.
  charges: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.charges(c)) })),
  setCharges: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.setCharges(c, { enabled: req.body.enabled, actor: actor(req) })) })),
  // What a clock-in away from a worksite, or from an unapproved device, does.
  clockRules: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.clockRules(c)) })),
  setClockRules: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.setClockRules(c, { away: req.body.away, device: req.body.device, actor: actor(req) })) })),
  // The attendance bonus (PPL-04): its rule, the month's list, and HR's ticks.
  bonusRule: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => bonus.rule(c)) })),
  setBonusRule: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => bonus.setRule(c, { ...req.body, actor: actor(req) })) })),
  bonusMonth: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => bonus.month(c, { month: req.validatedQuery.month, actor: actor(req) })) })),
  confirmBonus: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => bonus.confirm(c, { ...req.body, actor: actor(req) })) })),
  withdrawBonus: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => bonus.withdraw(c, { ...req.body, actor: actor(req) })) })),
  undoClockOut: asyncHandler(async (req, res) =>
    res.json({ data: await clockDb(req, (c) => service.undoClockOut(c, { actor: actor(req) })) })),
  reopen: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.reopen(c, { id: req.params.id, clock_out_at: req.body.clock_out_at || null, actor: actor(req) })) })),
  open: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => service.open(c, { employeeId: req.query.employee_id || null, actor: actor(req) }));
    res.json({ data: row });
  }),

  // Manager view: who hasn't clocked in on a given day.
  absence: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.absence(c, { date: req.query.date || null })) });
  }),

  /**
   * Geoapify place search for the worksite form.
   *
   * NOT wrapped in `req.tenantDb`. The other handlers here take a connection
   * because they read or write; this one only calls an HTTP provider, and the
   * geoapify service's contract is explicit that callers must be OUTSIDE a
   * transaction so the round trip never holds a pooled connection open — on a
   * topology with a 12-connection-per-tenant ceiling, a stalled provider would
   * otherwise take the tenant's whole pool with it.
   */
  placeSearch: asyncHandler(async (req, res) => {
    const { q, country, limit } = req.validatedQuery;
    res.json({ data: await service.searchPlaces(q, { country, limit }) });
  }),

  // ── Registered devices ──
  listDevices: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.listDevices(c, { employee_id: req.query.employee_id || null })) })),
  registerDevice: asyncHandler(async (req, res) => {
    // The user agent is taken from the REQUEST HEADER, not from the body, even
    // though the body may carry one: the header is what the browser actually
    // sent. A self-reported string is still stored when the header is absent
    // (some installed-PWA webviews), but it never overrides the real one.
    const device = { ...req.body.device, user_agent: req.get("user-agent") || req.body.device.user_agent || null };
    const row = await req.tenantDb((c) => service.registerDevice(c, { employeeId: req.body.employee_id || null, device, actor: actor(req) }));
    res.status(201).json({ data: row });
  }),
  renameOwnDevice: asyncHandler(async (req, res) =>
    res.json({ data: await clockDb(req, (c) => service.renameOwnDevice(c, { id: req.params.deviceId, label: req.body.label, actor: actor(req) })) })),
  updateDevice: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.setDeviceStatus(c, { id: req.params.deviceId, patch: req.body, actor: actor(req) })) })),

  // ── Worksites (geofence centres) ──
  listSites: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.listSites(c)) })),
  createSite: asyncHandler(async (req, res) => res.status(201).json({ data: await req.tenantDb((c) => service.createSite(c, { data: req.body, actor: actor(req) })) })),
  updateSite: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => service.updateSite(c, { id: req.params.siteId, patch: req.body, actor: actor(req) }));
    if (!row) throw new AppError("NOT_FOUND", "Worksite not found", 404);
    res.json({ data: row });
  }),

  /* ── Reconciled days (0697) ──────────────────────────────────────────────
   *
   * `daysFor` is the month a manager reviews and the month an employee sees;
   * `setJustified` is the ONE place a lateness decision changes money, called
   * by both the query inbox and the payroll review sheet so the two can never
   * show different answers.
   */
  days: asyncHandler(async (req, res) => {
    const { from, to, employee_id: employeeId } = req.validatedQuery;
    const reader = await leaveReader(req);
    const rows = await req.tenantDb((c) => reconcile.daysFor(c, { employeeId: employeeId || null, from, to }));
    res.json({ data: reconcile.forReader(rows, reader) });
  }),
  myDays: asyncHandler(async (req, res) => {
    const eid = req.user.employee_id;
    if (!eid) return res.json({ data: [] });
    const { from, to } = req.validatedQuery;
    return res.json({ data: await req.tenantDb((c) => reconcile.daysFor(c, { employeeId: eid, from, to })) });
  }),
  justifyDay: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => reconcile.setJustified(c, {
      id: req.params.dayId, justified: req.body.justified,
      justification: req.body.justification ?? null, actor: actor(req),
    }));
    if (!row) throw new AppError("NOT_FOUND", "Attendance day not found", 404);
    res.json({ data: row });
  }),
  correctDay: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => reconcile.correctDay(c, {
      id: req.params.dayId, status: req.body.status, reason: req.body.reason ?? null, actor: actor(req),
    }));
    if (!row) throw new AppError("NOT_FOUND", "Attendance day not found", 404);
    res.json({ data: row });
  }),
  // Re-run a date by hand — after a punch is corrected, a leave is approved
  // late, or a rule is switched on. Idempotent by construction (see the
  // reconciler), so this is safe to press twice.
  runReconcile: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => reconcile.rerunDate(c, { date: req.body.date || null, actor: actor(req) })) })),

  /* ── History, analytics and the download (PR2) ───────────────────────────
   *
   * `/mine` takes NO grant — an employee is always entitled to their own
   * attendance — and reaches a different service function from the HR one, so
   * an unresolved employee can never fall through to the whole company. See
   * attendance.service's note on the self variants.
   */
  analytics: asyncHandler(async (req, res) => {
    const { from, to, employee_id: employeeId, employee_ids: employeeIds, department } = req.validatedQuery;
    const reader = await leaveReader(req);
    res.json({
      data: await req.tenantDb((c) => service.analytics(c, {
        from, to, employeeId: employeeId || null, employeeIds: employeeIds || null, department: department || null, reader,
      })),
    });
  }),
  myAnalytics: asyncHandler(async (req, res) => {
    const { from, to } = req.validatedQuery;
    // The street-map tiles for My HR's own-pins map ride on the report the page
    // already loads, resolved OUTSIDE the tenant connection like `map` below.
    const tileUrl = await mapTiles.tileTemplate();
    const data = await req.tenantDb((c) => service.myAnalytics(c, { from, to, actor: actor(req) }));
    res.json({ data: { ...data, tile_url: tileUrl } });
  }),

  myPunches: asyncHandler(async (req, res) => {
    const { from, to } = req.validatedQuery;
    res.json({ data: await req.tenantDb((c) => service.myPunches(c, { from, to, actor: actor(req) })) });
  }),

  /**
   * The download.
   *
   * `resolveContext` runs INSIDE `req.tenantDb`, alongside the rows, because
   * that is the contract services/spreadsheet states: production callers
   * resolve the tenant's brand/currency context on their tenant connection and
   * hand it to the builder, which stays pure. Skipping it would ship an
   * unbranded file, which the toolkit permits only so unit tests can build
   * without a database.
   */
  exportWindow: asyncHandler(async (req, res) => {
    const { from, to, employee_id: employeeId, employee_ids: employeeIds, department, format, sheet } = req.validatedQuery;
    const reader = await leaveReader(req);
    const file = await req.tenantDb(async (c) => {
      // registrationNumbers (PR-04): the cover's RCCM/NIU follow the caller's
      // MOD-01 view grant — an HR export is a way to obtain them like any other.
      const context = await resolveContext(c, { title: `Attendance, ${dayFirst(from)} to ${dayFirst(to)}`, env: req.env, actor: req.user || null, registrationNumbers: await canSeeRegistrations(req) });
      return service.exportWindow(c, {
        from, to,
        employeeId: employeeId || null,
        employeeIds: employeeIds || null,
        department: department || null,
        format: format || "xlsx",
        sheet: sheet || "days",
        context,
        env: req.env,
        reader,
      });
    });
    sendFile(res, file);
  }),
  myExport: asyncHandler(async (req, res) => {
    const { from, to, format, sheet } = req.validatedQuery;
    const file = await req.tenantDb(async (c) => {
      const context = await resolveContext(c, { title: `My attendance, ${dayFirst(from)} to ${dayFirst(to)}`, env: req.env, actor: req.user || null, registrationNumbers: await canSeeRegistrations(req) });
      return service.myExport(c, {
        from, to, format: format || "xlsx", sheet: sheet || "days", context, env: req.env, actor: actor(req),
      });
    });
    sendFile(res, file);
  }),

  /* ── The map (PR3, guide §3.6) ───────────────────────────────────────────
   *
   * FIVE outcomes from two grants, and the negative rows are the ones that
   * matter: attendance-only HR must never see commercial lanes, ops-only users
   * must never see HR pins, and an employee sees themselves and nobody else.
   *
   *   MOD-14 view + MOD-00A view → team pins, worksites, lanes
   *   MOD-14 view                → team pins, worksites, no lanes
   *   MOD-00A view only          → lanes, and no HR pins but the caller's own
   *   neither                    → the caller's own pins, nothing else
   *   neither, and no employee   → nothing at all
   *
   * The ops-only row keeps the caller's OWN pins because decision 8 states it
   * without a condition: "own pins always visible to the employee". Somebody in
   * dispatch is still an employee who clocks in, and "no HR pins" is a rule
   * about OTHER people — the row it forbids is a colleague's coordinates, which
   * this cannot produce: `scope` is `self`, and `mapLayer` builds
   * `al.employee_id = $n` from the token. An ops user with no employee record
   * gets the empty map, which is the fifth row.
   *
   * The lanes themselves are NOT in this payload. They are the Control Tower's
   * own model, drawn by the client from `/dashboard/control-tower` — which is
   * MOD-00A-gated in its own right, so `ops.allowed` here is the client's cue
   * to fetch rather than a second copy of the ops query living in HR. That also
   * keeps the guide's "do not rewrite the Control Tower projection" honest:
   * this endpoint adds a layer, it does not restate the map.
   */
  map: asyncHandler(async (req, res) => {
    const { from, to } = req.validatedQuery;
    const [canTeam, canOps] = await Promise.all([
      hasGrant(req, "MOD-14"),
      hasGrant(req, "MOD-00A"),
    ]);
    /*
     * OUTSIDE `req.tenantDb`, like `placeSearch` above. `hasKey` makes no HTTP
     * call — it is a memoised platform-settings read — but the rule this module
     * follows is that nothing provider-shaped resolves while a tenant
     * connection is held, and a rule with an exception is a rule people forget.
     */
    const tiles = (await geoapify.hasKey()) ? "geoapify" : null;
    // The street-map tiles, through our own route so the key stays on the
    // server (routes/map-tiles.js). Null without a provider key.
    const tileUrl = tiles ? mapTiles.template() : null;
    const scope = canTeam ? "team" : "self";
    const data = await req.tenantDb((c) => service.mapLayer(c, { from, to, scope, actor: actor(req) }));
    res.json({
      data: {
        ...data,
        /* Static/preview tiles only with a platform key; without one the client
         * degrades to coordinates and an OSM link rather than an empty grey
         * box that looks like a broken map. */
        tiles,
        tile_url: tileUrl,
        ops: { allowed: canOps },
      },
    });
  }),

  /**
   * Run the weekly summariser now — the backfill, and the sandbox rehearsal the
   * rollout plan asks for before the job is trusted on live.
   *
   * `edit`, not `approve`: it raises a question, it does not decide anything or
   * move money. Idempotent by construction, so pressing it twice — or pressing
   * it for a week the nightly job already covered — upserts the same rows
   * rather than asking anybody twice.
   */
  runWeekly: asyncHandler(async (req, res) => {
    const out = await req.tenantDb(async (c) => {
      const timeZone = await reconcile.timezoneOf(c);
      return weekly.runWeekly(c, {
        weekStart: req.body.week_start || null,
        weekEnd: req.body.week_end || null,
        timeZone,
      });
    });
    res.json({ data: out });
  }),

  // Admin clock-out on a specific row (kept for corrections).
  clockOutById: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => service.clockOut(c, { id: req.params.id, actor: actor(req) }));
    if (!row) throw new AppError("NOT_FOUND", "Attendance not found", 404);
    res.json({ data: row });
  }),
};
