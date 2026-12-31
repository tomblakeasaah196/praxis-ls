/**
 * A record's details, for those who approve in its module (record_details.routes.js).
 *
 *   created         { at, by, system }    by: null when nobody here is known to have entered it.
 *                                         system: the app did, by itself: a file opened from an accepted quotation
 *   changed         { at, by, outside }   outside: somebody without an account here did it, from a link
 *   decided         { says, at, by }      APPROVED or POSTED, while it stands; null otherwise
 *   last_activity   { what, at }, or null when there was none. Of a client or a supplier alone,
 *                   and left out when nothing was found and the reader may not open every source:
 *                   "none" would then be a guess
 *
 * A record nobody has touched since it was entered was last changed the day it
 * was entered, by whoever entered it: the same day its register says.
 */
"use strict";

const { AppError } = require("../../utils/errors");
const { isKind, KINDS } = require("../../shared/records/kinds");
const { allowedModules } = require("../../services/search/search.service");
const candidates = require("../hr/candidate/candidate.service");
const threads = require("../mail/mail/thread.repo");
const activity = require("./record_details.activity");
const repo = require("./record_details.repo");

/**
 * Two kinds say this another way. The Library shows who added a document, and
 * who opened it, by a rule of its own for each document; and people are managed
 * where their access is, not on a 360.
 */
const NOT_HERE = new Set(["document_vault", "app_user"]);
const hasDetails = (kind) => isKind(kind) && !NOT_HERE.has(kind);

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const notFound = () => new AppError("NOT_FOUND", "Record not found", 404);

/** A reader kept to some branches is not told of a candidate for another one's vacancy: the candidate's page decides. */
async function assertInScope(client, { kind, id, scopeIds }) {
  if (kind === "applicant") await candidates.must(client, id, { scopeIds });
}

async function lastEmail(identityDb, { kind, id, user }) {
  const at = await identityDb((c) => threads.lastOnEntity(c, `${kind}:${id}`, { userId: user.user_id }));
  return at ? { what: "MESSAGE", at } : null;
}

/**
 * @param {object} asked
 *   kind, id      the record
 *   user          who asks. Their right to approve was checked by the route
 *   scopeIds      the branches they are kept to, or null
 *   tenantDb      runs on LIVE or TEST, where the record is
 *   identityDb    runs on LIVE, where rights and email are
 */
async function details({ kind, id: asked, user, scopeIds = null, tenantDb, identityDb }) {
  const { module, pk } = KINDS[kind];
  // A code is a code; anything else is a uuid, and one that is not names no record.
  if (pk !== "code" && !UUID.test(asked)) throw notFound();
  // The trail writes an id in small letters, whatever the address of the page says.
  const id = pk === "code" ? asked : asked.toLowerCase();

  // What they may open at all: the record's own module, unless it is switched off
  // for the company, and those a client's last activity is read from.
  const sources = activity.modulesOf(kind);
  const seen = await identityDb((c) => allowedModules(c, user, [module, ...sources]));
  if (!seen.has(module)) throw new AppError("PERMISSION_DENIED", `No permission for ${module}.view`, 403);

  const found = await tenantDb(async (c) => {
    const record = await repo.record(c, { kind, id });
    if (!record) throw notFound();
    await assertInScope(c, { kind, id, scopeIds });
    const places = await repo.placesOf(c, kind);
    const created = record.created_at
      ? { at: record.created_at, ...(await repo.enteredBy(c, { kind, id, at: record.created_at, author: record.entered_by, places })) }
      : null;
    const change = await repo.lastChange(c, { kind, id, places });
    const changed = change && !(created && change.at < created.at) ? change : created && { ...created, outside: false };
    return {
      created, changed,
      decided: record.decided ? await repo.decision(c, { kind, id, places }) : null,
      paper: sources.length ? await activity.lastPaper(c, { kind, id, seen }) : null,
    };
  });
  const { paper, ...answer } = found;
  if (!sources.length) return answer;
  const last = seen.has(activity.EMAIL_MODULE) ? activity.latest(paper, await lastEmail(identityDb, { kind, id, user })) : paper;
  return last || sources.every((m) => seen.has(m)) ? { ...answer, last_activity: last } : answer;
}

module.exports = { hasDetails, details };
