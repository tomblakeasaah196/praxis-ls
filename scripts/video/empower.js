"use strict";
/**
 * What the four People & HR videos share (scenes emp1 to emp4): the day they stand on, the ground under them,
 * how a take is put back, and how a person's record, a row or a window is found on these screens.
 *
 * They film on the records the Help Center's pictures stand on (people-ground, hiring-ground, time-ground,
 * pay-ground), so a chapter, its pictures and its video always show the same people. Those records were written for
 * the morning of 1 December 2026, and the browser's clock stands there (film.js `clock`).
 */
const ground = require("./ground");
const { emailOf } = require("./cast");
const { keepRecords, putRecordsBack } = require("./takes");
const { localTarget } = require("./quiet-reminder");

const CLOCK = "2026-12-01T10:00:00+01:00";
const PEOPLE = ["clarisse", "patrick"].map(emailOf);

/** Branding, company, cast, TEST's sample data and People & HR's own, then a copy of it all to come back to. */
async function prepare({ log }) {
  await putRecordsBack(log);
  await ground.applyBranding(log);
  await ground.ensureCast({ log });
  await ground.ensureSandboxData(log);
  const people = await require("./people-ground").ensurePeopleData(log);
  await require("./hiring-ground").ensureHiringData(log, { people });
  await require("./time-ground").ensureTimeData(log, { people });
  await require("./pay-ground").ensurePayData(log, { people });
  const test = await ground.tenantClient(ground.SLUG, "sandbox");
  try {
    // The sample candidate's address is on a domain somebody could own: no such address is ever filmed.
    await test.query("UPDATE job_applicant SET email = replace(email, '@example.cm', '@example.com') WHERE email LIKE '%@example.cm'");
  } finally {
    await test.end();
  }
  await ground.ready(PEOPLE);
  await ground.resetSecurity(PEOPLE);
  await keepRecords(log);
  log("ground ready");
}

/** Every take starts from the same records. */
const fresh = () => putRecordsBack();

/**
 * The same, with a leave request at the last answer of its chain, given by `who` on film. The sample's chain asks the
 * manager, then the director: somebody whose manager IS the director is asked for twice, and the first answer changes
 * nothing a person sees. It is given here, through the engine that takes it in the app.
 */
async function atLastAnswer(name, who) {
  await putRecordsBack();
  const test = await ground.tenantClient(ground.SLUG, "sandbox");
  try {
    const { rows } = await test.query(
      `SELECT t.approval_task_id, (SELECT user_id FROM live.app_user WHERE email = $2) AS user_id
         FROM approval_task t
         JOIN leave_request r ON t.entity_ref = 'leave_allowance:' || r.leave_request_id
         JOIN employee e ON e.employee_id = r.employee_id
        WHERE t.status = 'PENDING' AND e.full_name = $1`,
      [name, emailOf(who)],
    );
    if (rows.length !== 1) throw new Error(`${name} has ${rows.length} leave requests waiting, not one.`);
    const [{ approval_task_id: approvalTaskId, user_id }] = rows;
    const { advanced } = await require("../../src/services/workflow/executor").act(test, { approvalTaskId, action: "approve", actor: { user_id, is_ceo: true, role_ids: [], scope_ids: [] } });
    if (!advanced) throw new Error(`${name}'s request had one answer left already.`);
  } finally {
    await test.end();
  }
}

/**
 * The same, for a shot whose clock stands on a later day (Discipline's cases): the sample's shifts are still open on
 * 1 December, and three weeks on the bar at the top would read 529 hours. They end that evening, as they would have.
 */
async function freshLater() {
  await putRecordsBack();
  const live = await ground.tenantClient(ground.SLUG, "live");
  try {
    await live.query("UPDATE attendance_log SET clock_out_at = date_trunc('day', clock_in_at) + interval '16 hours' WHERE clock_out_at IS NULL");
  } finally {
    await live.end();
  }
}

const btn = (s, name, within) => (within || s.page).getByRole("button", { name, exact: true }).first();
const top = (s) => s.page.getByRole("dialog").last();
const row = (s, name) => s.page.getByRole("row", { name: new RegExp(name) }).first();
const box = (within, name) => within.getByRole("textbox", { name, exact: true }).first();
const pick = (within, name) => within.getByRole("combobox", { name, exact: true }).first();
const words = (s, text) => s.page.getByText(text, { exact: true }).first();
/** A screen's name in the row of People & HR screens. */
const screen = (s, name) => s.page.getByRole("navigation", { name: "People & HR sections" }).getByRole("link", { name, exact: true });

/** Choose in a list: a browser's own list takes the choice when the pointer reaches it, the app's own is opened and pressed. */
async function choose(s, list, label) {
  await s.hover(list);
  if (await list.evaluate((el) => el.tagName === "SELECT")) await list.selectOption({ label });
  else {
    await s.click(list);
    // An option may carry a second line ("Salaries in XAF"), which is part of its name.
    await s.click(s.page.getByRole("option").filter({ has: s.page.getByText(label, { exact: true }) }).first());
  }
  await s.wait(0.4);
}

/** Press a file drop's own button and answer the picker with `file` (doc/TRAINING_VIDEOS.md §6.29). */
async function pickFile(s, trigger, file) {
  await s.hover(trigger);
  const [chooser] = await Promise.all([s.page.waitForEvent("filechooser"), trigger.click()]);
  await chooser.setFiles(file);
}

/** "Not In Yet" on Attendance: who is expected today and has not clocked in. */
const ABSENCE = /\/api\/tenant\/attendance\/absence(\?|$)/;

/**
 * A `setup` for a shot that approves a clock-in on the scene's own morning. The server's clock is later than the
 * browser's: to it 1 December is over, so as soon as one person's day is settled it answers "Nobody was absent" and
 * drops who has not come yet. On the day itself that list stays (`absence` in attendance.service.js), so this
 * browser keeps the answer the page opened with. The app and the server are not touched.
 */
async function morningGoesOn(s) {
  let opened = null;
  await s.page.route(ABSENCE, async (route) => {
    if (!opened) {
      const req = route.request();
      const target = localTarget(req.url(), require("../../src/config/env").config.PORT);
      const res = await route.fetch({ url: target.url, headers: { ...req.headers(), host: target.host }, maxRetries: 3 });
      const answer = { status: res.status(), contentType: "application/json", body: await res.text() };
      // A refusal is passed on, and never kept: the next read asks again.
      if (!res.ok()) return route.fulfill(answer);
      opened = answer;
    }
    return route.fulfill(opened);
  });
  await s.page.reload();
  await s.page.getByRole("heading", { name: /^Not In Yet/ }).waitFor();
  await s.clearOffers();
}

module.exports = { CLOCK, prepare, fresh, freshLater, atLastAnswer, morningGoesOn, btn, top, row, box, pick, words, screen, choose, pickFile };
