/**
 * Hiring a candidate: the employee record, once, with what we already know.
 *
 * ── WHAT WAS WRONG (Empower QA HIR-03, 11, 12, 13, 14) ──────────────────────
 *
 * Every move into Hired inserted an employee directly: a name, a title and a
 * department. No staff number (only the employees service allocates one), no
 * company, no email, no phone, often no start date, and Active at once, so on
 * the payroll list before their first day. Nothing kept the pair together, so
 * a second move into Hired made a second person. And the status was written
 * before the employee, with no transaction: a failure left somebody reading
 * Hired who had no record, and pressing Hired again did nothing.
 *
 * ── NOW ─────────────────────────────────────────────────────────────────────
 *
 * The caller (`vacancy.service.setApplicantStatus`) holds one transaction. This
 * file creates the record through the employees service, the one road that
 * allocates a staff number and checks the papers, or REUSES the record this
 * person already has.
 *
 * The start date is asked for and required, here and not only on the screen:
 * leave builds up from it, the checklist is dated from it, and it decides
 * whether they are Active today or Pending until it comes (owner decision 2,
 * 22/12/2026).
 *
 * An applicant's email is their private one, so it is filed as the personal
 * email. The work email is what a login is sent to, and nobody has one yet.
 */
"use strict";

const { AppError } = require("../../../utils/errors");
const { emitEvent, audit } = require("../../../shared/events/emit");
const { timezoneOf } = require("../../dashboard/workspace/workspace.time");
const { localDate } = require("../attendance/attendance.rules");
const employees = require("../../master/employees/employees.service");
const onboarding = require("../onboarding/onboarding.service");
const onboardingRepo = require("../onboarding/onboarding.repo");
const repo = require("./vacancy.repo");
const events = require("./vacancy.events");

const ymd = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : v ? String(v).slice(0, 10) : null);
const text = (v, max) => { const s = String(v ?? "").trim(); return s ? s.slice(0, max) : null; };

/**
 * The company the new employee works for: the one the role was opened under,
 * then the one picked in the Hire dialog, then the only one there is. Several
 * companies and none of those is a question for the person, never a guess: it
 * decides the staff number series, the payroll and the contract's employer.
 */
async function companyFor(client, { vacancy, entityId }) {
  const known = (vacancy && vacancy.entity_id) || entityId;
  if (known) return known;
  const choices = await repo.listHiringEntities(client);
  if (choices.length > 1) {
    throw new AppError("COMPANY_REQUIRED", "Choose the company they are joining.", 422, { entity_id: ["Choose the company"] });
  }
  return choices.length ? choices[0].entity_id : null;
}

/**
 * The employee record this person already has, or null.
 *
 * Their own link first. Then somebody in service with the same email AND the
 * same name: the same person hired from another of their applications. The email
 * alone is not enough, because a family can share one.
 */
async function existingEmployee(client, applicant) {
  const { rows } = await client.query(
    `SELECT e.* FROM employee e
      WHERE e.employee_id = $1
         OR ($2::citext IS NOT NULL
             AND e.status <> 'TERMINATED'
             AND $2::citext IN (e.personal_email, e.email)
             AND lower(btrim(e.full_name)) = lower(btrim($3::text)))
      ORDER BY (e.employee_id = $1) DESC NULLS LAST, e.created_at
      LIMIT 1`,
    [applicant.employee_id || null, applicant.email || null, applicant.full_name],
  );
  return rows[0] || null;
}

/**
 * @returns the pieces the screen says back: which record, whether it is new,
 *   and the checklist (null when no onboarding template is switched on).
 */
async function hire(client, { applicant, vacancy = null, startsOn, entityId = null, jobTitle = null, employmentType = null, actor = {} }) {
  if (!startsOn) {
    throw new AppError("START_DATE_REQUIRED", "Choose the start date before you hire. The candidate's page asks for it.", 422, { starts_on: ["Choose the start date"] });
  }
  // The role's title, unless the dialog says otherwise. An open application has
  // no role, so the dialog asks; the record may be saved without one all the same.
  const title = text(jobTitle, 200) || (vacancy && vacancy.title) || null;

  let employee = await existingEmployee(client, applicant);
  const reused = Boolean(employee);
  if (reused) {
    // Not in service yet, or never dated: the day just chosen is the right one.
    // Anybody already working keeps the date their leave is counted from.
    if ((employee.status === "PENDING" || !employee.hired_on) && ymd(employee.hired_on) !== startsOn) {
      employee = await employees.update(client, { id: employee.employee_id, patch: { hired_on: startsOn }, actor });
    }
  } else {
    const today = localDate(new Date(), await timezoneOf(client));
    employee = await employees.create(client, {
      data: {
        full_name: applicant.full_name,
        job_title: title,
        // The department is a reference (0490) with its text beside it, so the
        // new hire lands in the node the vacancy named.
        department: (vacancy && vacancy.department) || null,
        scope_id: (vacancy && vacancy.scope_id) || null,
        entity_id: await companyFor(client, { vacancy, entityId }),
        hired_on: startsOn,
        status: startsOn > today ? "PENDING" : "ACTIVE",
        personal_email: applicant.email || null,
        phone_mobile: text(applicant.phone, 40),
        residence_address: text(applicant.address, 400),
        employment_type: employmentType || null,
        probation_months: vacancy && vacancy.probation_months !== undefined ? vacancy.probation_months : null,
      },
      actor,
    });
    const entityRef = `employee:${employee.employee_id}`;
    await emitEvent(client, {
      eventTypeKey: events.APPLICANT_UPDATED, moduleKey: events.MODULE, entityRef, actorUserId: actor.user_id || null,
      payload: { provisioned_from_applicant: applicant.applicant_id, vacancy_id: vacancy ? vacancy.vacancy_id : null },
    });
    await audit(client, {
      actorUserId: actor.user_id || null, action: "employee_provisioned", moduleKey: events.MODULE, entityRef,
      after: { employee_id: employee.employee_id, full_name: applicant.full_name, source: "vacancy_hire" },
    });
  }
  await repo.updateApplicant(client, applicant.applicant_id, { employee_id: employee.employee_id });

  /* The checklist (0703). `raiseForEmployee` gives null both when there is one
   * already and when no template is switched on, and the person hiring has to be
   * told which: a company starts with its template off. */
  const had = await onboardingRepo.checklistForEmployee(client, employee.employee_id);
  const checklist = had || (await onboarding.raiseForEmployee(client, { employee, applicantId: applicant.applicant_id, startsOn, actor }));

  return {
    provisioned_employee_id: employee.employee_id,
    employee_staff_no: employee.staff_no || null,
    employee_status: employee.status || null,
    employee_reused: reused,
    onboarding_checklist_id: checklist ? checklist.onboarding_checklist_id : null,
  };
}

module.exports = { hire, companyFor, existingEmployee };
