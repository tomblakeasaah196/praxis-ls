/**
 * Training to suggest from a low score (owner, 5 Dec 2026).
 *
 * A KPI line rated under `LOW_SHARE` of its scale is a low score. When a review
 * has any, it carries a suggestion: the metrics that came out low, and the next
 * scheduled training sessions the person is not already rostered on.
 *
 * What this does NOT do is match a session to a metric. A training has a title,
 * a date and a facilitator and no topic, so "Punctuality" cannot be paired with
 * anything honestly. The sessions are therefore "what is coming up", beside the
 * metrics that need work, and the manager decides which fits. When there are no
 * upcoming sessions the metrics are still named, so the line is never empty.
 */
"use strict";

/** Under 60% of the scale is a low score: 3 on a scale of 5. */
const LOW_SHARE = 0.6;

const num = (v) => (v === null || v === undefined || v === "" ? null : Number(v));

/** The rating that counts for a line: the manager's, else the evidence. */
function effectiveRating(line) {
  const human = num(line.rating);
  return human !== null ? human : num(line.ai_rating);
}

/** Lines whose effective rating is under the low share of their own scale. Pure. */
function lowLines(lines = []) {
  return lines.filter((l) => {
    const r = effectiveRating(l);
    const scale = num(l.scale_max) || 5;
    return r !== null && r < scale * LOW_SHARE;
  });
}

/**
 * The suggestion for one person, or null when nothing scored low.
 * `lines` are the review's KPI lines (manager view or employee view).
 */
async function suggestFor(client, { employeeId, lines }) {
  const low = lowLines(lines);
  if (!low.length) return null;
  const { rows } = await client.query(
    `SELECT t.training_id, t.title, t.scheduled_on, t.facilitator
       FROM training t
      WHERE t.status = 'SCHEDULED'
        AND (t.scheduled_on IS NULL OR t.scheduled_on >= (SELECT company_today()))
        AND NOT EXISTS (SELECT 1 FROM training_attendance ta
                         WHERE ta.training_id = t.training_id AND ta.employee_id = $1)
      ORDER BY t.scheduled_on NULLS LAST, t.title
      LIMIT 3`,
    [employeeId],
  );
  return { metrics: low.map((l) => l.metric).filter(Boolean), sessions: rows };
}

module.exports = { LOW_SHARE, effectiveRating, lowLines, suggestFor };
