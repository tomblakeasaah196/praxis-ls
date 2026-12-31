"use strict";
/** SQL for Ask to Read (16370): who may be asked, what was asked, and who has read it. */

/**
 * The people `me` may ask, each in their department. `all`: everybody who signs
 * in; otherwise those under them, by the reporting line or in a department they
 * head, however deep. Somebody with no login cannot be asked: they are counted, so
 * the screen can say so.
 */
async function people(c, { me, employeeId, all }) {
  const { rows } = await c.query(
    `WITH RECURSIVE team AS (
       SELECT employee_id FROM employee WHERE reports_to = $2::uuid
       UNION
       SELECT e.employee_id FROM employee e JOIN team ON e.reports_to = team.employee_id
     ), headed AS (
       SELECT scope_id FROM scope WHERE head_employee_id = $2::uuid
       UNION
       SELECT s.scope_id FROM scope s JOIN headed ON s.parent_scope_id = headed.scope_id
     ), staff AS (
       SELECT e.employee_id, e.full_name, e.job_title, e.is_active, d.scope_id
         FROM employee e
         -- A department typed by hand, before it was picked from the list (0490), counts as the one it names.
         LEFT JOIN LATERAL (
           SELECT s.scope_id FROM scope s
            WHERE s.scope_id = e.scope_id OR (e.scope_id IS NULL AND lower(s.name) = lower(btrim(e.department::text)))
            ORDER BY s.scope_id LIMIT 1
         ) d ON true
     )
     SELECT u.user_id, COALESCE(st.full_name, u.full_name) AS name, st.job_title, st.scope_id
       FROM app_user u LEFT JOIN staff st ON st.employee_id = u.employee_id
      WHERE u.status = 'ACTIVE' AND u.user_id <> $1
        AND ($3 OR st.employee_id IN (SELECT employee_id FROM team) OR st.scope_id IN (SELECT scope_id FROM headed))
     UNION ALL
     SELECT NULL, st.full_name, st.job_title, st.scope_id
       FROM staff st
      WHERE st.is_active AND NOT EXISTS (SELECT 1 FROM app_user u WHERE u.employee_id = st.employee_id AND u.status = 'ACTIVE')
        AND ($3 OR st.employee_id IN (SELECT employee_id FROM team) OR st.scope_id IN (SELECT scope_id FROM headed))
      ORDER BY name`,
    [me, employeeId || null, all],
  );
  return rows;
}

const departments = async (c) => (await c.query("SELECT scope_id, name, parent_scope_id FROM scope ORDER BY name")).rows;

async function insert(c, r) {
  const { rows } = await c.query(
    `INSERT INTO reading_request (shelf, document_id, edition_id, file_id, page_from, page_to, title_en, title_fr, due_on, note, again, asked_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [r.shelf, r.document_id, r.edition_id, r.file_id || null, r.page_from || null, r.page_to || null, r.title_en, r.title_fr, r.due_on, r.note || null, r.again === true, r.asked_by],
  );
  return rows[0];
}
const addPerson = (c, { requestId, userId, taskId }) =>
  c.query("INSERT INTO reading_request_person (request_id, user_id, task_id) VALUES ($1,$2,$3)", [requestId, userId, taskId]);

const one = async (c, id) => (await c.query("SELECT * FROM reading_request WHERE request_id = $1", [id])).rows[0] || null;
const person = async (c, id, userId) => (await c.query("SELECT * FROM reading_request_person WHERE request_id = $1 AND user_id = $2", [id, userId])).rows[0] || null;

/** Who still has this to read, among these people: the same text, the same pages. */
async function stillReading(c, { shelf, document_id: doc, file_id: file, page_from: from, page_to: to }, userIds) {
  const { rows } = await c.query(
    `SELECT DISTINCT p.user_id FROM reading_request_person p JOIN reading_request r USING (request_id)
      WHERE r.shelf = $1 AND r.document_id = $2 AND r.file_id IS NOT DISTINCT FROM $3::uuid AND r.page_from IS NOT DISTINCT FROM $4::int
        AND r.page_to IS NOT DISTINCT FROM $5::int AND r.stopped_at IS NULL AND r.replaced_at IS NULL AND p.read_at IS NULL AND p.user_id = ANY($6::uuid[])`,
    [shelf, doc, file || null, from || null, to || null, userIds],
  );
  return rows.map((r) => r.user_id);
}

/** What this person has been asked to read and has not marked as read, the nearest date first. */
async function toRead(c, userId) {
  const { rows } = await c.query(
    `SELECT r.request_id, r.shelf, r.document_id, r.file_id, r.page_from, r.page_to, r.due_on, r.note, r.again, b.full_name AS asked_by_name
       FROM reading_request_person p JOIN reading_request r USING (request_id) LEFT JOIN person_seen b ON b.user_id = r.asked_by
      WHERE p.user_id = $1 AND p.read_at IS NULL AND r.stopped_at IS NULL AND r.replaced_at IS NULL
      ORDER BY r.due_on, r.created_at`,
    [userId],
  );
  return rows;
}

/** More than one screen of asks: the newest, each with everybody asked. */
const SHOWN = 200;

/** Asks with who has read them: one of them, those about one text, or all; `by` keeps those of one person. */
async function asked(c, { id = null, by = null, shelf = null, documentId = null }) {
  const { rows } = await c.query(
    `SELECT r.request_id, r.shelf, r.document_id, r.file_id, r.page_from, r.page_to, r.title_en, r.title_fr, r.due_on, r.note, r.again,
            r.created_at, r.replaced_at, r.asked_by, b.full_name AS asked_by_name, w.people
       FROM reading_request r
       LEFT JOIN person_seen b ON b.user_id = r.asked_by
       JOIN LATERAL (
         SELECT jsonb_agg(jsonb_build_object('user_id', p.user_id, 'name', COALESCE(e.full_name, u.full_name), 'read_at', p.read_at)
                          ORDER BY p.read_at NULLS FIRST, COALESCE(e.full_name, u.full_name)) AS people
           FROM reading_request_person p
           LEFT JOIN person_seen u ON u.user_id = p.user_id LEFT JOIN staff_seen e ON e.employee_id = u.employee_id
          -- Somebody who left before reading it is no longer waited for.
          WHERE p.request_id = r.request_id AND (p.read_at IS NOT NULL OR u.status = 'ACTIVE')
       ) w ON w.people IS NOT NULL
      WHERE r.stopped_at IS NULL AND ($1::uuid IS NULL OR r.request_id = $1) AND ($2::uuid IS NULL OR r.asked_by = $2)
        AND ($3::text IS NULL OR r.shelf = $3) AND ($4::uuid IS NULL OR r.document_id = $4)
      ORDER BY r.replaced_at IS NOT NULL, r.created_at DESC LIMIT ${SHOWN}`,
    [id, by, shelf, documentId],
  );
  return rows;
}

/** Read, once: null when it was already. */
const markRead = async (c, id, userId) =>
  (await c.query("UPDATE reading_request_person SET read_at = now() WHERE request_id = $1 AND user_id = $2 AND read_at IS NULL RETURNING *", [id, userId])).rows[0] || null;
const unread = (c, id, userId) => c.query("UPDATE reading_request_person SET read_at = NULL WHERE request_id = $1 AND user_id = $2", [id, userId]);

const close = (c, id, how) => c.query(`UPDATE reading_request SET ${how === "replaced" ? "replaced_at" : "stopped_at"} = now() WHERE request_id = $1`, [id]);
/** The tasks of an ask nobody has finished. */
const openTasks = async (c, id) =>
  (await c.query("SELECT p.task_id FROM reading_request_person p WHERE p.request_id = $1 AND p.read_at IS NULL AND p.task_id IS NOT NULL", [id])).rows.map((r) => r.task_id);

/** The asks of a text that still stand; with `edition`, those about another edition than this one. */
async function standing(c, { shelf, documentId = null, edition = null }) {
  const { rows } = await c.query(
    `SELECT * FROM reading_request
      WHERE shelf = $1 AND ($2::uuid IS NULL OR document_id = $2) AND ($3::uuid IS NULL OR edition_id <> $3) AND stopped_at IS NULL AND replaced_at IS NULL
      ORDER BY created_at DESC, request_id`,
    [shelf, documentId, edition],
  );
  return rows;
}

/** Everybody these asks were sent to, who still signs in: `{ request_id, user_id }`. */
async function askedPeople(c, requestIds) {
  const { rows } = await c.query(
    `SELECT p.request_id, p.user_id FROM reading_request_person p JOIN app_user u ON u.user_id = p.user_id AND u.status = 'ACTIVE' WHERE p.request_id = ANY($1::uuid[])`,
    [requestIds],
  );
  return rows;
}

module.exports = { people, departments, insert, addPerson, one, person, stillReading, toRead, asked, markRead, unread, close, openTasks, standing, askedPeople };
