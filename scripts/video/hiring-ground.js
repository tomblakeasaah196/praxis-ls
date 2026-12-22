"use strict";
/**
 * What the Hiring and Training chapter is pictured on (doc/manual/hr-hiring.md): two roles with their candidates,
 * a talent pool, a safety course people hold or have let lapse, a written procedure with an older version, and the
 * first weeks of a new colleague.
 *
 * It comes after people-ground.js, whose people sit in these departments and on these courses. The same rules hold:
 * TEST only, through the product's own services, made once, and every person, number and document is invented. An
 * interview and a session still to come are counted from the day the ground runs, since the server decides what is
 * ahead on its own clock; what already happened keeps its own date in November 2026.
 *
 * No AI answers in the filming copy, so the one assessment pictured is written here in the shape the scoring service
 * stores (vacancy.scoring.js assess()).
 */
const ground = require("./ground");
const { ensurePeopleData, silently, colleague, ahead, mondayAfter } = require("./people-ground");

/** The pages the pictures open by their own address. */
const CANDIDATES = Object.freeze({
  hortense: "5e0a11ed-7e1e-4c00-8a11-0000000ca001",
  blaise: "5e0a11ed-7e1e-4c00-8a11-0000000ca002",
  aline: "5e0a11ed-7e1e-4c00-8a11-0000000ca003",
  cyrille: "5e0a11ed-7e1e-4c00-8a11-0000000ca004",
  prisca: "5e0a11ed-7e1e-4c00-8a11-0000000ca005",
  didier: "5e0a11ed-7e1e-4c00-8a11-0000000ca006",
});
const SESSIONS = Object.freeze({
  lapsing: "5e0a11ed-7e1e-4c00-8a11-0000000cb001",
  recent: "5e0a11ed-7e1e-4c00-8a11-0000000cb002",
  today: "5e0a11ed-7e1e-4c00-8a11-0000000cb003",
  next: "5e0a11ed-7e1e-4c00-8a11-0000000cb004",
});

const DRIVER_ADVERT = [
  "## The Role",
  "You move containers between Douala Port, our depot and our clients' sites, on time and undamaged.",
  "## What You Will Do",
  "- Check the truck and the seal before every trip\n- Carry the file's papers and bring back the signed delivery note\n- Report a delay or damage from the road, the same hour",
  "## What We Ask",
  "- A heavy goods licence, category CE\n- Five years on containers, two of them at the port\n- You can read a delivery note in English and in French",
].join("\n\n");

const ROLES = Object.freeze([
  {
    title: "Heavy Goods Driver", seat: "OPS-FLT", department: "Fleet", open: true, publish: true,
    data: {
      description: DRIVER_ADVERT, employment_type: "CDI", work_mode: "On-site", working_hours: "7am to 5pm, Monday to Saturday", headcount: 2,
      location_city: "Douala", location_state: "Littoral", location_country: "Cameroon", experience_years_min: 5, probation_months: 3,
      skills_required: ["Category CE licence", "Container transport", "Port procedures"], salary_min: 230000, salary_max: 300000, salary_currency: "XAF",
      closes_on: "2027-01-29", target_start_date: "2027-02-01",
    },
  },
  {
    title: "Warehouse Supervisor", seat: "OPS-WHS", department: "Warehouse", open: false, publish: false,
    data: {
      description: "## The Role\n\nYou run the Douala depot: what comes in, where it stands, and what leaves.\n\n## What We Ask\n\n- Three years in a warehouse, one of them leading a team\n- You can count, label and find any load the same day",
      employment_type: "CDI", work_mode: "On-site", working_hours: "8am to 5pm, Monday to Friday", headcount: 1,
      location_city: "Douala", location_state: "Littoral", location_country: "Cameroon", experience_years_min: 3, probation_months: 3,
      skills_required: ["Stock counts", "Forklift", "Team planning"], salary_min: 320000, salary_max: 400000, salary_currency: "XAF",
    },
  },
]);

/** Who applied for the driver's role: [key, the day, the stage, the details]. */
const APPLICANTS = Object.freeze([
  ["hortense", "2026-11-17T09:20:00+01:00", "INTERVIEWED", {
    full_name: "Hortense Kamga", email: "hortense.kamga@example.com", phone: "+237 699 04 18 52", address: "Bépanda, Douala", source: "careers",
    skills: ["Category CE licence", "Container transport", "Port procedures"], experience_years: 8, expected_salary: 280000,
    cover_note: "I have driven containers out of Douala Port for eight years, the last four without a single damaged load. I know the gates, the scanner and the night slots, and I would like to work for a company that plans its trips.",
  }],
  ["blaise", "2026-11-19T14:05:00+01:00", "SHORTLISTED", {
    full_name: "Blaise Ndongo", email: "blaise.ndongo@example.com", phone: "+237 677 53 90 14", address: "Logbessou, Douala", source: "Referral",
    skills: ["Category CE licence", "Container transport"], experience_years: 6, expected_salary: 260000,
    cover_note: "A colleague of your fleet told me about the role. I drive a tractor unit on the Douala to Yaoundé road.",
  }],
  ["aline", "2026-11-24T11:40:00+01:00", "APPLIED", {
    full_name: "Aline Mbida", email: "aline.mbida@example.com", phone: "+237 655 22 71 08", source: "careers",
    skills: ["Category CE licence", "Refrigerated transport"], experience_years: 5, expected_salary: 300000,
  }],
  ["cyrille", "2026-11-26T08:15:00+01:00", "APPLIED", {
    full_name: "Cyrille Abega", email: "cyrille.abega@example.com", phone: "+237 691 47 36 20", source: "LinkedIn", skills: ["Light vehicles"], experience_years: 2, expected_salary: 200000,
  }],
  ["prisca", "2026-11-18T16:30:00+01:00", "REJECTED", {
    full_name: "Prisca Lobe", email: "prisca.lobe@example.com", phone: "+237 670 65 29 41", source: "careers",
    skills: ["Dispatch", "Route planning", "Port procedures"], experience_years: 7, expected_salary: 420000,
    cover_note: "I plan routes and shifts for a fleet of twelve trucks, and I hold a driving licence, category B.",
  }],
  ["didier", "2026-11-20T10:10:00+01:00", "TALENT_POOL", {
    full_name: "Didier Mvogo", email: "didier.mvogo@example.com", phone: "+237 698 13 84 57", source: "Walk-in", skills: ["Forklift", "Container transport"], experience_years: 4, expected_salary: 240000,
  }],
]);

/** Hortense's assessment, as the scoring service would store it once her CV was read. */
const ASSESSED = Object.freeze({
  ai_score: 88, ai_provisional: false, ai_model: "gemini", ai_scored_at: "2026-11-18T08:30:00+01:00",
  ai_summary: "Eight years on container trucks, four of them on the Douala Port run, which the CV supports with two employers and dates. The licence is stated but its expiry is not shown, so ask to see it. Expects 280,000, inside the band.",
  ai_breakdown: {
    skills: 95, experience: 100, salary_fit: 90, portfolio: 67, cv_read: true,
    criteria: [{ label: "Night driving at the port", weight: 2, score: 85, note: "Names the night slots and the gates used." }],
  },
});

const QUESTIONS = Object.freeze([
  ["The seal number on the container does not match your papers. What do you do before you leave the port?", "Shows whether they stop and call, or drive on."],
  ["Tell us about a delivery that went wrong. What did you report, and when?", "A driver who reports late costs the client a day."],
  ["How do you check the truck before a night trip?", "Looks for a habit, not a list."],
]);

/** A CV or a certificate, as the data URL an upload sends. */
async function paper(title) {
  const pdf = await ground.samplePdf(title);
  return `data:application/pdf;base64,${pdf.toString("base64")}`;
}

async function ensureRoles(client, { actor, departments, entityId, log }) {
  const vacancies = require("../../src/modules/hr/vacancy/vacancy.service");
  const made = {};
  for (const r of ROLES) {
    const known = (await client.query("SELECT vacancy_id FROM vacancy WHERE title = $1 AND entity_id = $2", [r.title, entityId])).rows[0];
    if (known) { made[r.title] = known.vacancy_id; continue; }
    log(`TEST data: the ${r.title} role`);
    const row = await vacancies.create(client, { data: { title: r.title, department: r.department, scope_id: departments[r.seat], entity_id: entityId, ...r.data }, actor });
    if (r.open) await vacancies.setStatus(client, { id: row.vacancy_id, status: "OPEN", actor });
    if (r.publish) await vacancies.setPublished(client, { id: row.vacancy_id, published: true, actor });
    made[r.title] = row.vacancy_id;
  }
  return made;
}

async function ensureCandidates(client, { actor, vacancyId, log }) {
  const vacancies = require("../../src/modules/hr/vacancy/vacancy.service");
  const candidates = require("../../src/modules/hr/candidate/candidate.service");
  const already = new Set((await client.query("SELECT applicant_id FROM job_applicant WHERE vacancy_id = $1", [vacancyId])).rows.map((r) => r.applicant_id));
  if (!already.size) {
    await vacancies.addCriterion(client, { vacancyId, data: { label: "Night driving at the port", guidance: "Count only trips driven at night.", weight: 2, position: 0 }, actor });
  }
  const questions = await vacancies.listQuestions(client, vacancyId);
  for (const [i, [question, rationale]] of questions.length ? [] : QUESTIONS.entries()) {
    questions.push(await vacancies.addQuestion(client, { vacancyId, data: { question, rationale, position: i }, actor }));
  }
  for (const [key, at, stage, details] of APPLICANTS) {
    const id = CANDIDATES[key];
    if (already.has(id)) continue;
    log(`TEST data: ${details.full_name}, candidate`);
    const { source, ...rest } = details;
    await vacancies.addApplicant(client, {
      vacancyId, slug: ground.SLUG, actor: { user_id: null },
      data: { ...rest, applicant_id: id, source, applied_at: at, cv_data_url: await paper(`Curriculum vitae: ${details.full_name}`), cv_filename: "cv.pdf" },
    });
    if (stage !== "APPLIED") await vacancies.setApplicantStatus(client, { vacancyId, applicantId: id, status: stage, actor });
    if (key === "hortense") await followHortense(client, { id, vacancyId, actor, candidates, vacancies, questions });
    // Told in the order it happened, a day apart, from the day they applied.
    await client.query(
      `UPDATE candidate_activity a SET at = $2::timestamptz + (n.n * interval '1 day')
         FROM (SELECT candidate_activity_id, row_number() OVER (ORDER BY at) AS n FROM candidate_activity WHERE applicant_id = $1) n
        WHERE n.candidate_activity_id = a.candidate_activity_id`,
      [id, at],
    );
  }
}

/** Hortense, all the way: read by AI, noted, interviewed once and rated, booked again, and asked for her papers. */
async function followHortense(client, { id, vacancyId, actor, candidates, vacancies, questions }) {
  const { user_id: nadege, full_name: nadegeName } = await colleague(client, "nadege");
  await client.query(
    `UPDATE job_applicant SET ai_score = $2, ai_provisional = $3, ai_model = $4, ai_scored_at = $5, ai_summary = $6, ai_breakdown = $7 WHERE applicant_id = $1`,
    [id, ASSESSED.ai_score, ASSESSED.ai_provisional, ASSESSED.ai_model, ASSESSED.ai_scored_at, ASSESSED.ai_summary, ASSESSED.ai_breakdown],
  );
  const note = await candidates.addNote(client, { id, bodyHtml: "<p>Two references called. Both would hire her again.</p>", actor });
  await client.query("UPDATE candidate_note SET created_at = '2026-11-20T15:10:00+01:00', updated_at = '2026-11-20T15:10:00+01:00' WHERE candidate_note_id = $1", [note.candidate_note_id]);
  const panel = [{ user_id: nadege, full_name: nadegeName }, { user_id: actor.user_id, full_name: actor.display_name }];
  const held = await candidates.scheduleInterview(client, {
    id, panel, actor, input: { starts_at: "2026-11-25T10:00:00+01:00", duration_minutes: 45, format: "IN_PERSON", location: "Head office, 2nd floor" },
  });
  await candidates.saveFeedback(client, {
    id, interviewId: held.candidate_interview_id, actor: { user_id: nadege, display_name: nadegeName },
    input: { rating: 4.5, verdict: "HIRE", remarks_html: "<p>Calm, exact, and knows the port. Would trust her with night slots.</p>" },
  });
  await candidates.updateInterview(client, { id, interviewId: held.candidate_interview_id, patch: { status: "DONE" }, actor });
  await candidates.scheduleInterview(client, {
    id, panel: panel.slice(0, 1), actor, input: { starts_at: `${ahead(21)}T09:30:00+01:00`, duration_minutes: 60, format: "IN_PERSON", location: "Douala depot, for the driving test", title: "Driving test: Hortense Kamga" },
  });
  for (const [i, rating] of [5, 4, 5].entries()) {
    if (questions[i]) await vacancies.rateAnswer(client, { vacancyId, applicantId: id, questionId: questions[i].vacancy_question_id, rating, actor });
  }
  const request = await candidates.createRequest(client, {
    id, actor, input: { items: ["National ID card", "Driving licence, category CE", "Medical certificate"], due_on: ahead(14), language: "en" },
  });
  await client.query("UPDATE candidate_document_request SET created_at = '2026-11-26T10:00:00+01:00' WHERE candidate_document_request_id = $1", [request.candidate_document_request_id]);
  const item = request.items[0];
  const doc = await candidates.addDocument(client, { id, actor, slug: ground.SLUG, input: { label: item.label, filename: "id-card.pdf", data_url: await paper("National ID card: Hortense Kamga") } });
  await client.query("UPDATE candidate_document SET source = 'CANDIDATE', uploaded_by = NULL, uploaded_by_name = 'Hortense Kamga', request_item_id = $2, created_at = '2026-11-28T18:22:00+01:00' WHERE candidate_document_id = $1", [doc.candidate_document_id, item.candidate_document_request_item_id]);
  await client.query("UPDATE candidate_document_request_item SET received_at = '2026-11-28T18:22:00+01:00', candidate_document_id = $2 WHERE candidate_document_request_item_id = $1", [item.candidate_document_request_item_id, doc.candidate_document_id]);
}

async function ensureTalentPool(client, { actor }) {
  const pool = require("../../src/modules/hr/talent_pool/talent_pool.service");
  if ((await client.query("SELECT 1 FROM talent_pool WHERE full_name = 'Patricia Eyenga'")).rows[0]) return;
  await pool.create(client, {
    data: {
      full_name: "Patricia Eyenga", email: "patricia.eyenga@example.com", phone: "+237 696 30 77 15", job_title: "Customs Declarant",
      skills: "Customs clearance, English, French", notes: "Met at the port open day in October. Free from January.",
    },
    actor,
  });
  await client.query("UPDATE talent_pool SET created_at = '2026-10-14T11:00:00+01:00' WHERE full_name = 'Patricia Eyenga'");
}

/** The forklift course: who holds it, who is about to lose it, one session running today and one to come. */
async function ensureTrainings(client, { actor, log }) {
  const trainings = require("../../src/modules/hr/training/training.service");
  if ((await client.query("SELECT 1 FROM training WHERE training_id = $1", [SESSIONS.recent])).rows[0]) return;
  log("TEST data: training sessions");
  const who = async (names) => (await client.query("SELECT employee_id, full_name FROM employee WHERE full_name = ANY($1) ORDER BY full_name", [names])).rows;
  const requirement = await trainings.createRequirement(client, { data: { title: "Forklift Safety", valid_months: 12, warn_days: 45, department: "Fleet" }, actor });
  await trainings.createRequirement(client, { data: { title: "Safety Induction", valid_months: null, department: null }, actor });
  const { employee_id: trainer } = await colleague(client, "nadege");
  const session = async (id, data) => {
    const row = await trainings.create(client, { data: { mode: "IN_PERSON", location: "Training room, Douala depot", capacity: 12, facilitator: "Nadège Tchouameni", ...data }, actor });
    await client.query("UPDATE training SET training_id = $2, facilitator_employee_id = $3 WHERE training_id = $1", [row.training_id, id, trainer]);
    return id;
  };
  const book = async (trainingId, names, came) => {
    for (const e of await who(names)) {
      const a = await trainings.addAttendee(client, { trainingId, data: { employee_id: e.employee_id }, actor });
      if (came.includes(e.full_name)) await trainings.updateAttendee(client, { trainingId, attendeeId: a.training_attendance_id, patch: { attended: true }, actor });
    }
  };
  const fleet = ["Emmanuel Tchoua", "Francis Ekwalla", "Grace Abena", "Rodrigue Talla"];
  const forklift = { title: "Forklift Safety", training_requirement_id: requirement.training_requirement_id, description: "Driving, loading and parking a forklift, then a practical test." };
  // Held last January: the pass runs out in a few weeks.
  const lapsing = `${ahead(30 - 365)}`;
  await session(SESSIONS.lapsing, { ...forklift, starts_at: `${lapsing}T09:00:00+01:00`, ends_at: `${lapsing}T12:00:00+01:00` });
  await book(SESSIONS.lapsing, ["Francis Ekwalla", "Grace Abena"], ["Francis Ekwalla", "Grace Abena"]);
  await trainings.setStatus(client, { id: SESSIONS.lapsing, status: "DONE", actor });
  await session(SESSIONS.recent, { ...forklift, starts_at: "2026-11-12T09:00:00+01:00", ends_at: "2026-11-12T12:00:00+01:00" });
  await book(SESSIONS.recent, ["Emmanuel Tchoua", "Francis Ekwalla", "Rodrigue Talla"], ["Emmanuel Tchoua"]);
  await trainings.setStatus(client, { id: SESSIONS.recent, status: "DONE", actor });
  // The one running on the pictures' own day, the trainer half way through ticking who came.
  await session(SESSIONS.today, { title: "First Aid at Work", starts_at: "2026-12-01T09:00:00+01:00", ends_at: "2026-12-01T12:00:00+01:00", description: "What to do in the first ten minutes, and who to call." });
  await book(SESSIONS.today, [...fleet, "Estelle Manga"], ["Emmanuel Tchoua", "Grace Abena"]);
  await trainings.setStatus(client, { id: SESSIONS.today, status: "LIVE", actor });
  await client.query("UPDATE training SET opened_at = '2026-12-01T09:05:00+01:00' WHERE training_id = $1", [SESSIONS.today]);
  const note = await trainings.addNote(client, { trainingId: SESSIONS.today, body: "Covered: calling for help, bleeding, burns. The depot's kit is short of dressings.", actor });
  await client.query("UPDATE training_note SET created_at = '2026-12-01T09:50:00+01:00' WHERE training_note_id = $1", [note.training_note_id]);
  await session(SESSIONS.next, { ...forklift, starts_at: `${ahead(28)}T09:00:00+01:00`, ends_at: `${ahead(28)}T12:00:00+01:00` });
  await book(SESSIONS.next, ["Francis Ekwalla", "Grace Abena", "Rodrigue Talla"], []);
}

const RECEIVING = [
  "## Purpose",
  "Every container that reaches the Douala depot is checked, photographed and recorded before it is opened.",
  "## Before the Truck Is Unloaded",
  "1. Read the seal number aloud and compare it with the delivery note.\n2. Photograph the four sides, the doors and the seal.\n3. Note any dent, hole or missing seal, and call the Operations Manager before going on.",
  "## Once It Is Open",
  "1. Count the packages against the packing list.\n2. Put damaged goods aside and photograph them.\n3. Sign the receiving sheet with the driver.",
  "## Who Is Told",
  "The file's owner, the same day, with the photographs.",
].join("\n\n");

/** A procedure in its second version, with a PDF, and one whose text is still to be written. */
async function ensureProcedures(client, { actor, log }) {
  const sops = require("../../src/modules/hr/sop_onboarding/sop_onboarding.service");
  const known = (await client.query("SELECT sop_document_id FROM sop_document WHERE title = 'Container Receiving' AND is_active")).rows[0];
  if (known) return known.sop_document_id;
  log("TEST data: procedures");
  const base = { category: "Warehouse", scope: "DEPARTMENT", department: "Warehouse", owner_role: "Operations Manager" };
  const first = await sops.create(client, { data: { ...base, title: "Container Receiving", effective_on: "2025-06-02", summary: "Nothing is opened before it is checked and photographed.", body_md: RECEIVING.replace(/\n\n## Who Is Told[\s\S]*$/, "") }, actor });
  const second = await sops.newVersion(client, { id: first.sop_document_id, data: { effective_on: "2026-12-01" }, actor });
  await sops.update(client, { id: second.sop_document_id, patch: { body_md: RECEIVING }, actor });
  await sops.create(client, { data: { ...base, title: "Forklift Daily Check", effective_on: "2027-01-04", summary: "The driver checks the forklift before the first load of the day." }, actor });
  return second.sop_document_id;
}

const DRIVER_STEPS = Object.freeze([
  ["Prepare the contract and send it for signature", -7, "Human Resources Manager", true],
  ["Order the uniform and the safety shoes", -5, "Administration", false],
  ["Read and sign the Container Receiving procedure", 0, "Operations Manager", true],
  ["Safety induction at the depot", 1, "Operations Manager", true],
  ["First trip with a colleague", 3, "Operations Manager", false],
  ["End of probation review", 85, "Human Resources Manager", true],
]);

/** The drivers' checklist template, and Estelle's own checklist, half done, dated from her first day. */
async function ensureOnboarding(client, { actor, staff, procedureId, log }) {
  const onboarding = require("../../src/modules/hr/onboarding/onboarding.service");
  let template = (await client.query("SELECT onboarding_template_id FROM onboarding_template WHERE name = 'First Three Months'")).rows[0];
  if (!template) {
    log("TEST data: an onboarding template");
    template = await onboarding.createTemplate(client, { data: { name: "First Three Months", is_active: true }, actor });
    for (const [label, due_days, owner_role, is_mandatory] of DRIVER_STEPS) {
      await onboarding.addTemplateItem(client, {
        templateId: template.onboarding_template_id, actor,
        data: { label, due_days, owner_role, is_mandatory, sop_document_id: /Container Receiving/.test(label) ? procedureId : null },
      });
    }
  }
  if ((await client.query("SELECT 1 FROM onboarding_checklist WHERE employee_id = $1", [staff.estelle])).rows[0]) return;
  const { rows: [{ hired_on: first }] } = await client.query("SELECT to_char(hired_on, 'YYYY-MM-DD') AS hired_on FROM employee WHERE employee_id = $1", [staff.estelle]);
  const checklist = await onboarding.create(client, { employee_id: staff.estelle, template_id: template.onboarding_template_id, starts_on: first || mondayAfter(10), actor });
  for (const item of checklist.items.slice(0, 2)) await onboarding.toggleItem(client, { itemId: item.onboarding_item_id, isDone: true, actor });
}

async function ensureSuccession(client, { actor }) {
  const succession = require("../../src/modules/hr/succession/succession.service");
  if ((await client.query("SELECT 1 FROM succession_plan WHERE role_title = 'Operations Manager'")).rows[0]) return;
  const id = async (key) => (await colleague(client, key)).employee_id;
  await succession.create(client, { data: { role_title: "Operations Manager", incumbent_id: await id("nadege"), successor_id: await id("brice"), readiness: "1_2_years", notes: "To lead one export file end to end before the summer." }, actor });
  await succession.create(client, { data: { role_title: "Finance Manager", incumbent_id: await id("serge"), successor_id: await id("lydie"), readiness: "ready_now" }, actor });
}

/** Hiring and Training, on top of Your People's ground. */
async function ensureHiringData(log = console.warn, { people = null } = {}) {
  const staff = people || (await ensurePeopleData(log));
  const client = await ground.tenantClient(ground.SLUG, "sandbox");
  try {
    return await silently(async () => {
      const { user_id: userId, entity_id: entityId, full_name: name } = await colleague(client, "clarisse");
      const actor = { user_id: userId, display_name: name };
      const departments = Object.fromEntries((await client.query("SELECT code, scope_id FROM scope")).rows.map((r) => [r.code, r.scope_id]));
      const roles = await ensureRoles(client, { actor, departments, entityId, log });
      await ensureCandidates(client, { actor, vacancyId: roles["Heavy Goods Driver"], log });
      await ensureTalentPool(client, { actor });
      await ensureTrainings(client, { actor, log });
      const procedureId = await ensureProcedures(client, { actor, log });
      await ensureOnboarding(client, { actor, staff, procedureId, log });
      await ensureSuccession(client, { actor });
      return roles;
    });
  } finally {
    await client.end();
  }
}

module.exports = { ensureHiringData, CANDIDATES, SESSIONS, ROLES, APPLICANTS };
