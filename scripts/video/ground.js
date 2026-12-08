"use strict";
/**
 * The ground a training video is filmed on (doc/TRAINING_VIDEOS.md §4): a throwaway tenant on a
 * development database, wearing the tenant's real public branding, with an invented cast and the
 * invitation the newest colleague opens on camera.
 *
 * Everything here writes through the product's own services (branding, users) wherever one exists,
 * so a video shows what a person would have got, and is refused anywhere but a development
 * database on this machine: filming creates records and signs people in, and it must never be able
 * to touch a real tenant.
 */
const fs = require("node:fs");
const path = require("node:path");
const { Client } = require("pg");
const { CAST, emailOf } = require("./cast");

const SLUG = process.env.VIDEO_TENANT || "smartls";
const BRAND = path.join(__dirname, "brand", SLUG);
/** What the filming browser is told the app's address is: every link on screen reads as the tenant's own. */
const ORIGIN = process.env.VIDEO_ORIGIN || `http://${SLUG}.praxisls.com`;
/** The password filming gives the people it signs in as (never a real person's). */
const PASSWORD = process.env.VIDEO_PASSWORD || "Smart-LS-Demo-2026!";

function config() {
  return require("../../src/config/env").config;
}

/** Refuse anywhere that is not a development database on this machine. */
function guard() {
  const c = config();
  if (c.NODE_ENV === "production" || !["localhost", "127.0.0.1", "::1"].includes(c.DB_HOST))
    throw new Error(`Filming works on a development database on this machine only (NODE_ENV ${c.NODE_ENV}, DB_HOST ${c.DB_HOST}).`);
}

/** A client on the tenant's database with `schema` (live or sandbox) first on the search path. */
async function tenantClient(slug = SLUG, schema = "live") {
  guard();
  const c = config();
  const platform = new Client({ host: c.DB_HOST, port: c.DB_PORT, database: c.DB_NAME, user: c.DB_USER, password: c.DB_PASSWORD });
  await platform.connect();
  const { rows } = await platform.query(
    `SELECT td.db_host, td.db_port, td.db_name, td.live_schema, td.sandbox_schema
       FROM platform.tenant t JOIN platform.tenant_database td ON td.tenant_id = t.tenant_id AND td.is_active
      WHERE t.slug = $1`,
    [slug],
  );
  await platform.end();
  if (!rows[0]) throw new Error(`No tenant '${slug}': provision it first (doc/TRAINING_VIDEOS.md §4.1).`);
  const td = rows[0];
  const client = new Client({
    host: td.db_host, port: td.db_port, database: td.db_name,
    user: c.TENANT_DB_APP_ROLE || c.DB_USER, password: c.DB_PASSWORD,
  });
  await client.connect();
  const name = schema === "sandbox" ? td.sandbox_schema || "sandbox" : td.live_schema || "live";
  await client.query(`SET search_path = ${name}, public`);
  return client;
}

const dataUrl = (file, type) => `data:${type};base64,${fs.readFileSync(path.join(BRAND, file)).toString("base64")}`;

/**
 * The tenant's public branding, as Settings · Appearance and Login would save it from the files in
 * `brand/<slug>/` (logo, favicon, login photograph). The palette and fonts are the ones the real
 * tenant publishes, read from its own `/api/tenant/branding` and committed here as data.
 */
async function applyBranding(log = console.warn) {
  const branding = require("../../src/modules/branding/branding.service");
  const look = JSON.parse(fs.readFileSync(path.join(BRAND, "branding.json"), "utf8"));
  const { logoUrl } = await branding.uploadLogo({ dataUrl: dataUrl("logo.webp", "image/webp"), slug: SLUG });
  const { logoUrl: faviconUrl } = await branding.uploadLogo({ dataUrl: dataUrl("favicon.png", "image/png"), slug: SLUG });
  const { backgroundUrl } = await branding.uploadLoginBackground({ dataUrl: dataUrl("login-background.webp", "image/webp"), slug: SLUG });
  for (const schema of ["live", "sandbox"]) {
    const client = await tenantClient(SLUG, schema);
    try {
      await branding.setBranding(client, { actorId: null, ...look.appearance, logoUrl, faviconUrl });
      await branding.setLogin(client, { actorId: null, ...look.login, backgroundUrl });
    } finally {
      await client.end();
    }
  }
  log(`branding: ${look.appearance.name}, ${look.appearance.primary}, ${look.appearance.fontDisplay.split(",")[0]}`);
}

/** The company record (LIVE), so an invitation names it and every document carries its letterhead. */
async function ensureEntity(log = console.warn) {
  const client = await tenantClient(SLUG, "live");
  try {
    const { rows } = await client.query("SELECT entity_id FROM corporate_entity WHERE is_active ORDER BY created_at LIMIT 1");
    if (rows[0]) return rows[0].entity_id;
    const made = await client.query(
      `INSERT INTO corporate_entity (code, legal_name, trading_name, country_code, doc_prefix, default_language, default_currency, timezone)
       VALUES ('SLS', 'Smart Logistics & Services Ltd', 'Smart LS', 'CM', 'SLS', 'fr', 'XAF', 'Africa/Douala') RETURNING entity_id`,
    );
    log("company: Smart Logistics & Services Ltd");
    return made.rows[0].entity_id;
  } finally {
    await client.end();
  }
}

/**
 * Put the invented cast on the LIVE side: an employee record and a login each, with their roles.
 * The newest colleague (`invite` names them) is sent an invitation, not given a password, so the
 * video can show them accepting it. Idempotent: a person already there is left as they are.
 * Returns { key: { employee_id, user_id } }.
 */
async function ensureCast({ invite: toInvite = [], log = console.warn } = {}) {
  const entityId = await ensureEntity(log);
  const appUser = require("../../src/modules/security/app_user/app_user.service");
  const client = await tenantClient(SLUG, "live");
  // An invitation is mailed as it is made: nothing may leave this machine, and there is no mail server.
  const emailService = require("../../src/services/email.service");
  const realSend = emailService.send;
  emailService.send = async () => ({ suppressed: true });
  const made = {};
  try {
    const roles = Object.fromEntries((await client.query("SELECT code, role_id FROM role")).rows.map((r) => [r.code, r.role_id]));
    let n = 0;
    for (const [key, p] of Object.entries(CAST)) {
      n += 1;
      const email = emailOf(key);
      let emp = (await client.query("SELECT employee_id FROM employee WHERE lower(email::text) = $1", [email])).rows[0];
      if (!emp) {
        emp = (await client.query(
          `INSERT INTO employee (entity_id, full_name, department, job_title, employment_type, staff_no, hired_on,
                                 phone_mobile, place_of_work, gender, civility, nationality, email, status)
           VALUES ($1,$2,$3,$4,'PERMANENT',$5,$6,$7,$8,$9,$10,'Cameroonian',$11,'ACTIVE') RETURNING employee_id`,
          [entityId, p.full_name, p.department, p.job_title, `SLS-${String(n).padStart(3, "0")}`, p.hired_on, p.mobile, p.place_of_work, p.gender, p.civility, email],
        )).rows[0];
      }
      let user = (await client.query("SELECT user_id, employee_id FROM app_user WHERE lower(email::text) = $1", [email])).rows[0];
      if (!user) {
        const created = await appUser.createUser(client, {
          data: {
            email, full_name: p.full_name, employee_id: emp.employee_id,
            role_ids: p.roles.map((c) => roles[c]),
            ...(toInvite.includes(key) ? { invite: true } : { password: PASSWORD }),
          },
          actor: {}, tenantId: null, origin: ORIGIN,
        });
        user = { user_id: created.user_id };
        log(`cast: ${p.full_name}, ${p.job_title}${toInvite.includes(key) ? " (invited)" : ""}`);
      } else if (!user.employee_id) {
        await client.query("UPDATE app_user SET employee_id = $1 WHERE user_id = $2", [emp.employee_id, user.user_id]);
      }
      made[key] = { employee_id: emp.employee_id, user_id: user.user_id };
    }
    // Who reports to whom, once everyone has a record.
    for (const [key, p] of Object.entries(CAST))
      if (p.reports_to) await client.query("UPDATE employee SET reports_to = $1 WHERE employee_id = $2", [made[p.reports_to].employee_id, made[key].employee_id]);
  } finally {
    emailService.send = realSend;
    await client.end();
  }
  return made;
}

/**
 * The TEST sample data (the sandbox seed: clients, operations files, fleet, finance), loaded once.
 * Without it the Control Tower in TEST is as empty as LIVE and nothing on a screen is worth showing.
 */
async function ensureSandboxData(log = console.warn) {
  const client = await tenantClient(SLUG, "sandbox");
  let n = 0;
  try {
    n = (await client.query("SELECT count(*)::int AS n FROM dossier")).rows[0].n;
  } finally {
    await client.end();
  }
  if (n > 0) return;
  log("TEST data: loading the sandbox seed");
  require("node:child_process").execFileSync("node", [path.join(__dirname, "..", "tenant", "seed-sandbox.js"), `--slug=${SLUG}`], { stdio: "inherit" });
}

/**
 * Issue a fresh invitation to one of the cast and keep the message the product would have mailed
 * (nothing leaves the machine). The invitation's link is single use and one live link at a time, so
 * a scene asks for it just before the shot that opens it (`reset` first puts a colleague who has a
 * password back to invited). Returns { to, subject, html, link }.
 */
async function invite(key, out, { reset = false } = {}) {
  const email = emailOf(key);
  const emailService = require("../../src/services/email.service");
  const appUser = require("../../src/modules/security/app_user/app_user.service");
  const client = await tenantClient(SLUG, "live");
  const real = emailService.send;
  let caught = null;
  emailService.send = async (_c, msg) => { caught = msg; return { suppressed: true }; };
  try {
    const { rows } = await client.query("SELECT user_id FROM app_user WHERE lower(email::text) = $1", [email]);
    if (!rows[0]) throw new Error(`No login for ${email}: run the prepare step first.`);
    // A colleague who already chose a password is put back as they were when invited (an unknown
    // password), so a retake of the chapter meets the page a new colleague meets.
    if (reset) {
      const secret = require("node:crypto").randomBytes(48).toString("hex");
      await client.query("UPDATE app_user SET password_hash = $1 WHERE user_id = $2", [await require("argon2").hash(secret, { type: require("argon2").argon2id }), rows[0].user_id]);
    }
    await appUser.issueInvite(client, { userId: rows[0].user_id, origin: ORIGIN, actor: {} });
  } finally {
    emailService.send = real;
    await client.end();
  }
  if (!caught) throw new Error("The invitation was not captured.");
  const link = /href="([^"]+)"/.exec(caught.html)[1];
  const mail = { to: caught.to, subject: caught.subject, html: caught.html, link };
  if (out) {
    fs.mkdirSync(path.join(out, "mail"), { recursive: true });
    fs.writeFileSync(path.join(out, "mail", `${key}.json`), JSON.stringify(mail, null, 1));
  }
  return mail;
}

/** Make sure `email` can sign in with the filming password, without signing in (that would be a new device). */
async function ready(emails) {
  const argon2 = require("argon2");
  const client = await tenantClient(SLUG, "live");
  try {
    for (const email of emails) {
      const { rows } = await client.query("SELECT user_id, password_hash FROM app_user WHERE lower(email::text) = lower($1)", [email]);
      if (!rows[0]) throw new Error(`No login for ${email}: run the prepare step first.`);
      const ok = await argon2.verify(rows[0].password_hash, PASSWORD).catch(() => false);
      if (!ok) {
        await client.query("UPDATE app_user SET password_hash = $1, status = 'ACTIVE' WHERE user_id = $2", [await argon2.hash(PASSWORD, { type: argon2.argon2id }), rows[0].user_id]);
      }
    }
  } finally {
    await client.end();
  }
}

/**
 * Put people back to "no way in but the password". `what` names the ways to take away (all three by
 * default): "passkeys", "pin" and "authenticator" (the app and its recovery codes). A chapter about
 * setting one up films it from this state, so a retake meets what a first time does. Their sessions
 * and the devices the product has seen them on are left alone.
 */
async function resetSecurity(emails, what = ["passkeys", "pin", "authenticator"]) {
  const client = await tenantClient(SLUG, "live");
  try {
    for (const email of emails) {
      const { rows } = await client.query("SELECT user_id FROM app_user WHERE lower(email::text) = lower($1)", [email]);
      if (!rows[0]) throw new Error(`No login for ${email}: run the prepare step first.`);
      const id = rows[0].user_id;
      if (what.includes("passkeys")) await client.query("DELETE FROM webauthn_credential WHERE user_id = $1", [id]);
      if (what.includes("pin")) await client.query("DELETE FROM user_quick_pin WHERE user_id = $1", [id]);
      if (what.includes("authenticator")) {
        await client.query("DELETE FROM user_mfa_recovery_code WHERE user_id = $1", [id]);
        await client.query("UPDATE app_user SET is_2fa_enabled = false, totp_secret_enc = NULL WHERE user_id = $1", [id]);
      }
    }
  } finally {
    await client.end();
  }
}

/** Give someone a Quick PIN through the product's own service (as My Security's form does), off camera. */
async function setQuickPin(email, pin) {
  const appUser = require("../../src/modules/security/app_user/app_user.service");
  const client = await tenantClient(SLUG, "live");
  // Setting a PIN tells the person by notification and email: nothing may leave this machine.
  const emailService = require("../../src/services/email.service");
  const realSend = emailService.send;
  emailService.send = async () => ({ suppressed: true });
  try {
    const { rows } = await client.query("SELECT user_id FROM app_user WHERE lower(email::text) = lower($1)", [email]);
    if (!rows[0]) throw new Error(`No login for ${email}: run the prepare step first.`);
    await appUser.setQuickPin(client, { userId: rows[0].user_id, pin, currentPassword: PASSWORD });
  } finally {
    emailService.send = realSend;
    await client.end();
  }
}

/**
 * Turn the authenticator app on for someone, as if they had scanned the square, so a later shot can
 * show the sign-in that asks for a code. Returns the secret (the key under "No camera?").
 */
async function enableAuthenticator(email, frequency = "always") {
  const { authenticator } = require("otplib");
  const encryption = require("../../src/services/encryption.service");
  const secret = authenticator.generateSecret();
  const client = await tenantClient(SLUG, "live");
  try {
    const { rowCount } = await client.query(
      "UPDATE app_user SET is_2fa_enabled = true, totp_secret_enc = $1, mfa_frequency = $2 WHERE lower(email::text) = lower($3)",
      [encryption.encrypt(secret), frequency, email],
    );
    if (!rowCount) throw new Error(`No login for ${email}: run the prepare step first.`);
  } finally {
    await client.end();
  }
  return secret;
}

/** The six-digit code an authenticator app would show right now for `secret`. */
const codeFor = (secret) => require("otplib").authenticator.generate(secret);

/**
 * A code with at least `margin` seconds left before it changes. A code is typed over several seconds and the
 * product checks it against the current thirty-second step only, so one typed across the change is refused:
 * wait for the next step when too little of this one is left.
 */
async function freshCode(secret, margin = 14) {
  const left = () => require("otplib").authenticator.timeRemaining();
  if (left() < margin) await new Promise((r) => setTimeout(r, (left() + 0.5) * 1000));
  return codeFor(secret);
}

/** The day the pictures are taken on (scripts/guide/shoot.js CLOCK), and the default "today" of the workspace week. */
const WORKSPACE_DAY = "2026-12-01";

/**
 * `iso` (YYYY-MM-DD, or with THH:mm) moved by the days between `from` and `to`, wall-clock time kept: the
 * workspace week built around another "today" (ensureWorkspaceData).
 */
function shiftDay(iso, from, to) {
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
  const [date, time] = iso.split("T");
  const moved = new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
  return time ? `${moved}T${time}` : moved;
}

/** The RRULE weekday of a YYYY-MM-DD(THH:mm) date. */
const byDay = (iso) => ["SU", "MO", "TU", "WE", "TH", "FR", "SA"][new Date(`${iso.slice(0, 10)}T00:00:00Z`).getUTCDay()];

/** The month `n` months before `day`'s, as YYYY-MM (a payroll period). */
function monthBefore(day, n) {
  const d = new Date(`${day.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - n);
  return d.toISOString().slice(0, 7);
}

/**
 * A working week in TEST for the cast, so My Workspace is not a page of empty states
 * (doc/manual/my-workspace.md). Brice Mbarga is the person the pictures follow: his board has work in
 * every column, a task that waits on another, a blocked one, steps with deadlines, a child task for
 * Carine and a weekly one; his calendar has a meeting Nadège organised, a call of his own and a
 * delivery; his bell has what those actions sent; My HR has leave, two payslips and November's
 * attendance.
 *
 * `day` is the "today" the week is built around (YYYY-MM-DD). The pictures are taken on a clock pinned to
 * 01/12/2026 (scripts/guide/shoot.js), which is the default; a video is filmed on the real date, so its scene
 * passes today and every date moves by the same number of days (`shiftDay`), weekly rules included.
 *
 * The tasks and events go through the product's own service, so the notifications and the audit trail
 * are the ones a person's actions would leave. The HR rows are written as the TEST sample data writes
 * them (scripts/tenant/seed-sandbox.sql): a payroll run or a month of attendance has no service a
 * script can call without running the month. Loaded once: a TEST that has any of Brice's tasks is left
 * alone, so a picture retaken tomorrow meets the same week. Nothing is mailed.
 */
async function ensureWorkspaceData(log = console.warn, { day = WORKSPACE_DAY } = {}) {
  const at = (iso) => shiftDay(iso, WORKSPACE_DAY, day);
  const service = require("../../src/modules/dashboard/workspace/tasks.service");
  const emailService = require("../../src/services/email.service");
  const client = await tenantClient(SLUG, "sandbox");
  const realSend = emailService.send;
  emailService.send = async () => ({ suppressed: true });
  try {
    const people = {};
    for (const key of Object.keys(CAST)) {
      const { rows } = await client.query(
        "SELECT user_id, email, full_name, employee_id FROM app_user WHERE lower(email::text) = lower($1)",
        [emailOf(key)],
      );
      if (!rows[0]) throw new Error(`${emailOf(key)} is not in TEST: run the prepare step first.`);
      people[key] = rows[0];
    }
    const { brice, nadege, carine, patrick } = people;
    // The holds on his board date from the pictures' 10:00, not from the moment this ran. "Blocked since" (the
    // blockage's raised_at, a dependency's created_at) is otherwise the real time of the first prepare, and a
    // picture of 01/12 said a task was blocked on 08/12. Run on every prepare, so a copy seeded before this
    // line was added is put right too; only holds on his tasks that are later than that 10:00 move.
    const pinHolds = async () => {
      const ten = "($1::date + time '10:00') AT TIME ZONE 'Africa/Douala'";
      const his = "SELECT task_id FROM task WHERE created_by = $2 OR assigned_to = $2";
      await client.query(`UPDATE task_blockage SET raised_at = ${ten} WHERE raised_at > ${ten} AND task_id IN (${his})`, [day, brice.user_id]);
      await client.query(`UPDATE task_dependency SET created_at = ${ten} WHERE created_at > ${ten} AND task_id IN (${his})`, [day, brice.user_id]);
    };
    const seeded = await client.query("SELECT 1 FROM task WHERE created_by = $1 OR assigned_to = $1 LIMIT 1", [brice.user_id]);
    if (seeded.rows[0]) {
      await pinHolds();
      return;
    }
    log("TEST data: a working week in My Workspace for the cast");

    const ctx = (p) => ({
      user: { user_id: p.user_id, email: p.email, display_name: p.full_name },
      permission_scope: "all", scope_ids: null, audience: "all", can_delete_events: false,
    });
    const files = (await client.query("SELECT dossier_id, ref FROM dossier WHERE ref IS NOT NULL ORDER BY created_at LIMIT 2")).rows;
    const file = files[0] || null;
    const task = (by, input) => service.createTask(client, ctx(by), input);

    // His board: one task in each column, one late, one waiting on another, one blocked.
    const bl = await task(brice, {
      title: "Chase the BL for the Kribi container", priority: "HIGH", status: "TO_DO",
      due_at: at("2026-12-01T11:30"), assigned_to: brice.user_id,
      description: "The shipping line promised the original bill of lading by Tuesday.",
      ...(file ? { dossier_id: file.dossier_id } : {}),
      subtasks: [
        { title: "Call the shipping line", due_at: at("2026-12-01T09:30") },
        { title: "Send the telex release request", due_at: at("2026-12-01T15:00") },
        { title: "File the BL in the vault" },
      ],
      reminders: [{ reminder_minutes: 60 }],
    });
    const steps = (await client.query("SELECT task_subtask_id FROM task_subtask WHERE task_id = $1 ORDER BY display_order", [bl.task_id])).rows;
    if (steps[0]) await service.patchSubtask(client, ctx(brice), bl.task_id, steps[0].task_subtask_id, { is_done: true });
    const inspection = await task(nadege, {
      title: "Book the customs inspection", priority: "URGENT", status: "IN_PROGRESS",
      due_at: at("2026-12-01T16:00"), assigned_to: brice.user_id,
      ...(file ? { dossier_id: file.dossier_id } : {}),
    });
    const notice = await task(brice, {
      title: "Send the arrival notice to the client", priority: "NORMAL", status: "IN_REVIEW",
      due_at: at("2026-12-02T10:00"), assigned_to: brice.user_id,
    });
    await service.addDependency(client, ctx(brice), notice.task_id, { depends_on_task_id: inspection.task_id }, "all");
    await task(brice, { title: "Collect the delivery order", priority: "HIGH", due_at: at("2026-11-28T17:00"), assigned_to: brice.user_id });
    const charges = await task(brice, { title: "Reconcile the port charges", priority: "NORMAL", due_at: at("2026-11-30T17:00"), assigned_to: brice.user_id });
    await service.changeStatus(client, ctx(brice), charges.task_id, "DONE", "all");
    const permit = await task(brice, { title: "Renew the port access badge", priority: "LOW", due_at: at("2026-12-04T12:00"), assigned_to: brice.user_id });
    await service.raiseBlockage(client, ctx(brice), permit.task_id, {
      note: "Waiting for the port authority to reopen the badge office.",
      estimated_resolve_at: at("2026-12-03T09:00"),
    }, "all");
    await task(brice, {
      title: "Send the weekly port status report", priority: "NORMAL", due_at: at("2026-12-07T09:00"),
      assigned_to: brice.user_id, recurrence_rule: `FREQ=WEEKLY;BYDAY=${byDay(at("2026-12-07"))}`,
    });
    // A file's work split between two people: Nadège gives it to Brice, who hands the export side to Carine.
    const clear = await task(nadege, {
      title: "Clear the December reefer shipment", priority: "HIGH", due_at: at("2026-12-05T17:00"), assigned_to: brice.user_id,
      ...(files[1] ? { dossier_id: files[1].dossier_id } : {}),
    });
    await service.addChildTask(client, ctx(brice), clear.task_id, {
      title: "Prepare the export declaration", priority: "NORMAL", due_at: at("2026-12-03T17:00"), assigned_to: carine.user_id,
    }, "all");
    await service.addWatcher(client, ctx(brice), bl.task_id, nadege.user_id, "all");
    await service.pingTask(client, ctx(nadege), inspection.task_id, { user_ids: [brice.user_id], message: "The inspector can come at 14:00." }, "all");

    // His calendar: a meeting Nadège organised, a call of his own, a delivery later in the week.
    const meeting = await service.createEvent(client, ctx(nadege), {
      title: "Weekly operations meeting", event_type: "meeting", location: "Douala office, meeting room",
      start_at: at("2026-12-01T14:00"), end_at: at("2026-12-01T15:00"),
      participants: [{ user_id: brice.user_id }, { user_id: carine.user_id }, { user_id: patrick.user_id }],
      reminders: [{ reminder_minutes: 15 }],
    });
    const mine = (meeting.participants || []).find((p) => p.user_id === brice.user_id);
    if (mine) await service.respondParticipant(client, ctx(brice), meeting.calendar_event_id, mine.calendar_participant_id || mine.participant_id, "ACCEPTED");
    await service.createEvent(client, ctx(brice), {
      title: "Call with the shipping line", event_type: "call",
      start_at: at("2026-12-01T11:00"), end_at: at("2026-12-01T11:30"),
    });
    await service.createEvent(client, ctx(brice), {
      title: "Container delivery to the client", event_type: "delivery", location: "Bonabéri warehouse",
      start_at: at("2026-12-03T08:00"), end_at: at("2026-12-03T12:00"),
    });
    await service.createEvent(client, ctx(brice), {
      title: "Port authority audit", event_type: "visit", all_day: true,
      start_at: at("2026-12-10"), end_at: at("2026-12-10"),
    });

    // A month behind the week, so Analytics has something to count: work the team finished over the last four
    // weeks (Throughput, Cycle Time, Burn-down), a few open tasks on Carine's and Nadège's desks (Workload), and
    // the open work above written over the past days rather than all this morning. Each person's own tasks,
    // assigned to themselves; Brice's were given to him by Nadège and closed by her, so his Recent Activity is
    // this week's work and not a month of it. What that history sent him is read and dated in the past, so his
    // bell is the week's. [title, created days ago, finished days ago]
    const history = {
      brice: [["Collect the delivery order for the November reefers", 27, 25], ["File the November customs declarations", 21, 15],
        ["Chase the inspection report", 16, 14], ["Book the trucks for the Bonabéri delivery", 10, 9], ["Update the import tracker", 6, 5.6]],
      carine: [["Prepare the cocoa export documents", 28, 21], ["Request the phytosanitary certificate", 19, 18],
        ["Confirm the vessel booking for the reefers", 13, 9], ["Check the export declaration draft", 4, 3]],
      nadege: [["Review the November operations report", 23, 19], ["Approve the November overtime rota", 12, 11.7],
        ["Plan the December staffing", 8, 2], ["Check the port charges invoice", 3, 1]],
    };
    const ago = (n) => `($1::date + time '09:00') AT TIME ZONE 'Africa/Douala' - interval '${Number(n) * 24} hours'`;
    const since = (await client.query("SELECT clock_timestamp() AS t")).rows[0].t;
    for (const [key, rows] of Object.entries(history)) {
      const by = key === "brice" ? nadege : people[key];
      for (const [title, made, done] of rows) {
        const t = await task(by, { title, priority: "NORMAL", assigned_to: people[key].user_id });
        await service.changeStatus(client, ctx(by), t.task_id, "DONE", "all");
        await client.query(
          `UPDATE task SET created_at = ${ago(made)}, completed_at = ${ago(done)} + interval '6 hours', updated_at = ${ago(done)} + interval '6 hours'
            WHERE task_id = $2`,
          [day, t.task_id],
        );
      }
    }
    await client.query(
      `UPDATE notification SET created_at = ($1::date + time '10:00') AT TIME ZONE 'Africa/Douala' - (2 + random() * 24) * interval '1 day'
        WHERE created_at >= $2`,
      [day, since],
    );
    await client.query("UPDATE notification SET read_at = created_at + interval '2 hours' WHERE read_at IS NULL AND created_at < $1::date - 1", [day]);
    await task(carine, { title: "Book the reefer plug at the terminal", priority: "HIGH", due_at: at("2026-12-02T12:00"), assigned_to: carine.user_id });
    await task(carine, { title: "Send the packing list to the client", priority: "NORMAL", due_at: at("2026-11-30T17:00"), assigned_to: carine.user_id });
    await task(nadege, { title: "Approve the December overtime rota", priority: "NORMAL", due_at: at("2026-12-03T17:00"), assigned_to: nadege.user_id });
    await client.query(
      `UPDATE task SET created_at = least(${ago(1)} - random() * interval '8 days', coalesce(due_at - interval '2 days', 'infinity'))
        WHERE completed_at IS NULL AND created_at > now() - interval '1 hour'`,
      [day],
    );
    await client.query(`UPDATE task SET created_at = ${ago(6)}, completed_at = ${ago(1)} + interval '8 hours' WHERE task_id = $2`, [day, charges.task_id]);
    await pinHolds();

    // What those actions sent arrived that morning, before the pictures' 10:00.
    await client.query(
      `UPDATE notification SET created_at = ($1::date + time '08:05') AT TIME ZONE 'Africa/Douala' + (random() * interval '100 minutes')
        WHERE created_at > now() - interval '1 hour'`,
      [day],
    );

    // Cash he took for a file and still owes a receipt for (Today's "Cash to Account For"): a disbursed request on
    // the sample costing's THC line, received by him the day before. Written as the sample data writes a costing:
    // a cash request is a workflow of approvals and a treasury payment, which no script can run in one call.
    const costing = (await client.query(
      `SELECT c.costing_id, c.dossier_id, cl.costing_line_id, cl.label FROM costing c
         JOIN costing_line cl ON cl.costing_id = c.costing_id
        WHERE c.status = 'APPROVED_LOCKED' ORDER BY cl.label = 'THC' DESC, cl.line_no LIMIT 1`,
    )).rows[0];
    if (costing) {
      const amount = 720000;
      const cr = await client.query(
        `INSERT INTO cash_request (dossier_id, costing_id, requested_by, amount, status, category, currency, exchange_rate_to_xaf,
                                   amount_xaf, disbursed_amount, disbursement_method, beneficiary, approved_at)
         VALUES ($1, $2, $3, $4::numeric, 'DISBURSED', 'OPS', 'XAF', 1, $4::numeric, $4::numeric, 'CASH', $5, now()) RETURNING cash_request_id`,
        [costing.dossier_id, costing.costing_id, brice.user_id, amount, brice.full_name],
      );
      await client.query(
        `INSERT INTO cash_request_line (cash_request_id, label, budget_amount, justification_required, costing_line_id, qty, unit_cost, line_no, source)
         VALUES ($1, $2, $3::numeric, true, $4, 4, $3::numeric / 4, 1, 'IMPORTED')`,
        [cr.rows[0].cash_request_id, costing.label, amount, costing.costing_line_id],
      );
      await client.query(
        `INSERT INTO cash_request_payment (cash_request_id, amount, paid_on, memo, received_by, received_at, received_ack_kind)
         VALUES ($1, $2, $3::date - 1, 'Terminal handling, four containers', $4, ($3::date - 1 + time '15:20') AT TIME ZONE 'Africa/Douala', 'IN_APP')`,
        [cr.rows[0].cash_request_id, amount, day, brice.user_id],
      );
    }

    // My HR: the year's leave, two payslips, November's attendance.
    if (brice.employee_id) {
      const emp = (await client.query("SELECT entity_id FROM employee WHERE employee_id = $1", [brice.employee_id])).rows[0];
      const annual = (await client.query("SELECT leave_type_id FROM leave_type WHERE code = 'ANNUAL'")).rows[0];
      if (annual) {
        for (let m = 1; m <= 11; m++) {
          await client.query(
            `INSERT INTO leave_ledger (employee_id, leave_type_id, period_year, period_month, kind, days, note)
             VALUES ($1, $2, 2026, $3, 'ACCRUAL', 2.5, 'Monthly accrual') ON CONFLICT DO NOTHING`,
            [brice.employee_id, annual.leave_type_id, m],
          );
        }
        await client.query(
          `INSERT INTO leave_request (employee_id, kind, leave_type_id, starts_on, ends_on, days, status, reason)
           VALUES ($1, 'leave', $2, '2026-08-10', '2026-08-14', 5, 'TAKEN', 'Family visit in Bafoussam'),
                  ($1, 'leave', $2, '2026-12-21', '2026-12-24', 4, 'REQUESTED', 'End of year')`,
          [brice.employee_id, annual.leave_type_id],
        );
      }
      for (const period of [monthBefore(day, 2), monthBefore(day, 1)]) {
        const run = await client.query(
          "INSERT INTO payroll_run (entity_id, period_code, status) VALUES ($1, $2, 'DISBURSED') RETURNING payroll_run_id",
          [emp.entity_id, period],
        );
        await client.query(
          `INSERT INTO payroll_run_item (payroll_run_id, employee_id, gross, net_pay, breakdown)
           VALUES ($1, $2, 850000, 702400, '{"base":850000,"cnps_ee":35700,"irpp":111900}')`,
          [run.rows[0].payroll_run_id, brice.employee_id],
        );
      }
      await client.query(
        `INSERT INTO attendance_day (employee_id, work_date, status, expected_start_time, grace_minutes, first_clock_in_at, last_clock_out_at, minutes_late)
         SELECT $1, d::date,
                CASE WHEN extract(day FROM d) IN (6, 19) THEN 'LATE' ELSE 'PRESENT' END,
                '08:00', 10,
                (d::date + time '07:52' + CASE WHEN extract(day FROM d) IN (6, 19) THEN interval '34 minutes' ELSE interval '0' END) AT TIME ZONE 'Africa/Douala',
                (d::date + time '17:10') AT TIME ZONE 'Africa/Douala',
                CASE WHEN extract(day FROM d) IN (6, 19) THEN 26 ELSE 0 END
           FROM generate_series(date_trunc('month', $2::date) - interval '1 month', date_trunc('month', $2::date) - interval '1 day', interval '1 day') d
          WHERE extract(isodow FROM d) < 6
         ON CONFLICT DO NOTHING`,
        [brice.employee_id, day],
      );
    }
  } finally {
    emailService.send = realSend;
    await client.end();
  }
}

module.exports = { SLUG, ORIGIN, PASSWORD, guard, tenantClient, applyBranding, ensureEntity, ensureCast, ensureSandboxData, ensureWorkspaceData, WORKSPACE_DAY, shiftDay, byDay, monthBefore, invite, ready, resetSecurity, setQuickPin, enableAuthenticator, codeFor, freshCode };
