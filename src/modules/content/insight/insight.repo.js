"use strict";
const { officialAvatar } = require("../../../shared/people/shown-avatar");
const { sortable } = require("../../../shared/records/changed-at");
const { page, focusFirst, listed, TOTAL_COL } = require("../../../shared/db/query-helpers");
const { countByStatus } = require("../../../shared/records/status-counts");

/**
 * Articles (migration 12757). Parameterised SQL only.
 */

const TABLE = "insight_article";

/**
 * The columns a caller may write. The list is the boundary — `published_at`,
 * `published_by` and `is_published` are absent on purpose and are set by
 * `setPublished`, which stamps who and when in the same statement.
 */
const WRITABLE = [
  "slug_fr", "slug_en",
  "title_fr", "title_en",
  "excerpt_fr", "excerpt_en",
  "body_fr", "body_en",
  "meta_title_fr", "meta_title_en",
  "meta_description_fr", "meta_description_en",
  "cover_vault_id",
  "gallery_vault_ids",
  "tags",
  "author_user_id",
  // 14680. The byline as printed, and the article's date. `published_at` was
  // absent from this list on purpose until a library had to carry pieces dated
  // to the events they discuss; it is still never MOVED by publishing (see
  // `setPublished`), only by an editor who sets it.
  "byline_name",
  "byline_role",
  // Written only by `setBylinePhoto` (the validator does not accept it on a
  // PATCH, so a request body cannot bind a vault document to a public page).
  "byline_photo_vault_id",
  "published_at",
  "sort_order",
  // 13784. `kind` is writable because it is a property of the piece — a writer
  // decides they are writing an announcement — whereas `pinned_until` is NOT:
  // it is set by `setPinned`, which is its own endpoint for the reason
  // `setPublished` is. Putting a pin on the homepage is a deliberate act with a
  // stated expiry, not a field somebody brushes past while fixing a typo.
  "kind",
];

/**
 * The author is joined, never denormalised.
 *
 * A copy of the name on the article would be the name as it was on the day it
 * was written — which is how a colleague who marries appears under two names on
 * one website. The join costs nothing at these row counts and the answer is
 * always current.
 *
 * TWO joins, because the two facts live in two places: `app_user` is the login
 * and carries `full_name`, while the job title is HR data on `employee`, reached
 * through `app_user.employee_id`. This is the "free win" WS5 names — their site
 * keeps author names inside translation keys, and the same five people are in
 * this database already with their titles and their photographs.
 *
 * Both joins are LEFT: an author who was never an employee (a founder posting
 * under a platform account) still gets their name, and an article whose author
 * has left gets neither rather than an error.
 */
/**
 * What "a visitor may see this" means, in one place (14680).
 *
 * Published AND dated no later than now. The second half is what makes a
 * future date a schedule: the row is published, every public read skips it
 * until its moment, and nothing has to wake up at midnight to flip a flag.
 * `published_at IS NULL` is admitted only so a row published before this rule
 * existed, and somehow never stamped, is not silently hidden.
 */
const LIVE = "(a.is_published = true AND (a.published_at IS NULL OR a.published_at <= now()))";

/** The calendar year a piece files under: the year its date prints in. */
const YEAR_OF = "EXTRACT(YEAR FROM a.published_at AT TIME ZONE 'UTC')::int";

const selectList = (more = "") => `
  SELECT a.*,
         u.full_name  AS author_name,
         e.job_title  AS author_title,
         ${officialAvatar("u", "e")} AS author_avatar_ref${more}
    FROM insight_article a
    LEFT JOIN person_seen u ON u.user_id = a.author_user_id
    LEFT JOIN staff_seen e ON e.employee_id = u.employee_id
`;
const SELECT_LIST = selectList();

const ORDER = sortable("insight_article", "a", { published_at: "a.published_at" });

async function list(client, { publishedOnly = false, tag = null, kind = null, year = null, limit = null, offset = 0, sort } = {}) {
  const params = [publishedOnly, tag, kind, year];
  // The day of the last change is for the people who write the articles: no visitor reads it.
  let sql = `${publishedOnly ? SELECT_LIST : selectList(`, ${ORDER.changed}`)}
     WHERE ($1::boolean = false OR ${LIVE})
       AND ($2::text IS NULL OR a.tags @> ARRAY[$2]::text[])
       AND ($3::text IS NULL OR a.kind = $3)
       AND ($4::int IS NULL OR ${YEAR_OF} = $4)
     ORDER BY ${ORDER.by({ sort }, "a.published_at DESC NULLS LAST, a.sort_order ASC, a.created_at DESC")}`;
  if (limit !== null) {
    params.push(limit, offset);
    sql += ` LIMIT $${params.length - 1} OFFSET $${params.length}`;
  }
  const { rows } = await client.query(sql, params);
  return rows;
}

/** Where a piece stands, as the writers' list says it: a published one dated ahead is not on the site yet. */
const STATE = "CASE WHEN a.is_published IS NOT TRUE THEN 'DRAFT' WHEN a.published_at > now() THEN 'SCHEDULED' ELSE 'PUBLISHED' END";
const STATES = ["PUBLISHED", "SCHEDULED", "DRAFT"];
const SEARCHED = ["a.title_fr", "a.title_en", "a.slug_fr", "a.slug_en", "a.byline_name", "array_to_string(a.tags, ' ')"];

/**
 * One page of the writers' list, newest date first, with how many pieces stand
 * at each state under the same search and kind.
 *
 * @param {{q?: string, kind?: string, tag?: string, state?: string, sort?: string, focus?: string, limit?: number, offset?: number}} q
 */
async function register(client, q = {}) {
  const params = [];
  const where = [];
  const text = String(q.q || "").trim();
  if (q.kind) { params.push(q.kind); where.push(`a.kind = $${params.length}`); }
  if (q.tag) { params.push(q.tag); where.push(`a.tags @> ARRAY[$${params.length}]::text[]`); }
  if (text) {
    params.push(`%${text}%`);
    where.push("(" + SEARCHED.map((col) => `${col} ILIKE $${params.length}`).join(" OR ") + ")");
  }
  const figures = await countByStatus(client, {
    column: STATE, from: "insight_article a", where: [...where], params: [...params], statuses: STATES,
  });
  if (q.state) { params.push(q.state); where.push(`${STATE} = $${params.length}`); }
  const at = page(q);
  const first = focusFirst(q, params, "a.insight_article_id");
  params.push(at.limit, at.offset);
  const { rows } = await client.query(
    `${selectList(`, ${ORDER.changed}, ${TOTAL_COL}`)}
     ${where.length ? "WHERE " + where.join(" AND ") : ""}
     ORDER BY ${first}${ORDER.by(q, "a.published_at DESC NULLS LAST, a.sort_order ASC, a.created_at DESC")}, a.insight_article_id
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  const out = listed(rows, at);
  return { rows: out, total: out._total, figures };
}

/** The count the paginated list reports, under the same filter. */
async function count(client, { publishedOnly = false, tag = null, kind = null, year = null } = {}) {
  const { rows } = await client.query(
    `SELECT COUNT(*)::int AS n
       FROM insight_article a
      WHERE ($1::boolean = false OR ${LIVE})
        AND ($2::text IS NULL OR a.tags @> ARRAY[$2]::text[])
        AND ($3::text IS NULL OR a.kind = $3)
        AND ($4::int IS NULL OR ${YEAR_OF} = $4)`,
    [publishedOnly, tag, kind, year],
  );
  return rows[0].n;
}

/**
 * The live pins — what the homepage band draws.
 *
 * THE CAP IS AN ARGUMENT AND IT IS APPLIED IN SQL. §6.4 requires the pinned
 * collection to be capped server-side, and the only cap worth having is one a
 * caller cannot raise: a `LIMIT` here means a tenant who pins everything gets a
 * band, and a client that asks for more gets the same five rows.
 *
 * `pinned_until > now()` is what makes the expiry real rather than decorative.
 * A pin whose date has passed is not a pin, so nothing has to sweep the table
 * and nobody has to remember — which is the whole reason 13784 stored a
 * timestamp instead of a boolean.
 *
 * Ordered by the expiry DESCENDING: the pin the tenant expects to matter
 * longest leads the band. That is also the direction `ix_insight_pinned` is
 * built in, so this reads the partial index rather than the table.
 */
async function listPinned(client, { limit = 5, kind = null } = {}) {
  const { rows } = await client.query(
    `${SELECT_LIST}
      WHERE ${LIVE}
        AND a.pinned_until IS NOT NULL
        AND a.pinned_until > now()
        AND ($1::text IS NULL OR a.kind = $1)
      ORDER BY a.pinned_until DESC, a.published_at DESC NULLS LAST
      LIMIT $2`,
    [kind, limit],
  );
  return rows;
}

/**
 * Set or clear the pin. Its own write, for the reason `setPublished` has one:
 * `pinned_until` is deliberately absent from WRITABLE, so an ordinary PATCH
 * cannot put an article on the homepage.
 */
async function setPinned(client, id, pinnedUntil) {
  await client.query(
    `UPDATE ${TABLE} SET pinned_until = $2 WHERE insight_article_id = $1`,
    [id, pinnedUntil],
  );
  // Re-read through SELECT_LIST rather than RETURNING *, so a pin answers with
  // the same shape every other write does — author joins included. A caller
  // that got a thinner row from one endpoint than from its neighbours is a
  // caller that grows a special case.
  return get(client, id);
}

/**
 * Every tag actually in use, with how many articles carry it.
 *
 * This is the fix for the bug WS5 names: their filter bar is a hardcoded list of
 * four while the articles carry six tags, so two articles are unreachable by any
 * filter. Deriving the list means a tag cannot exist without a way to reach it,
 * and a tag nobody uses cannot linger in the bar.
 */
async function tagsInUse(client, { publishedOnly = true } = {}) {
  const { rows } = await client.query(
    `SELECT tag, COUNT(*)::int AS count
       FROM insight_article a, unnest(a.tags) AS tag
      WHERE ($1::boolean = false OR ${LIVE})
      GROUP BY tag
      ORDER BY COUNT(*) DESC, tag ASC`,
    [publishedOnly],
  );
  return rows;
}

/**
 * The year archive (14680): every calendar year that has a live article, newest
 * first, with its count. Derived for the reason the tag bar is: a year with no
 * articles cannot appear, and a year that has them cannot be missing.
 */
async function yearsInUse(client, { kind = null } = {}) {
  const { rows } = await client.query(
    `SELECT ${YEAR_OF} AS year, COUNT(*)::int AS count
       FROM insight_article a
      WHERE ${LIVE} AND a.published_at IS NOT NULL
        AND ($1::text IS NULL OR a.kind = $1)
      GROUP BY 1
      ORDER BY 1 DESC`,
    [kind],
  );
  return rows;
}

/**
 * Related reading (14680): live ARTICLES other than this one, ranked by how
 * many tags they share with it, then newest. Announcements are left out: a
 * reader at the end of a piece on Kribi wants the next piece, not a notice.
 * An article sharing no tag still qualifies, ranked last, so a piece with a
 * unique tag still ends on something to read rather than on nothing.
 */
async function related(client, { id, tags = [], limit = 3 }) {
  const { rows } = await client.query(
    `${SELECT_LIST}
      WHERE ${LIVE}
        AND a.insight_article_id <> $1
        AND a.kind = 'article'
      ORDER BY cardinality(ARRAY(SELECT unnest(a.tags) INTERSECT SELECT unnest($2::text[]))) DESC,
               a.published_at DESC NULLS LAST
      LIMIT $3`,
    [id, Array.isArray(tags) ? tags : [], limit],
  );
  return rows;
}

async function get(client, id) {
  const { rows } = await client.query(
    `${SELECT_LIST} WHERE a.insight_article_id = $1`,
    [id],
  );
  return rows[0] || null;
}

/**
 * By slug, in EITHER language.
 *
 * A reader who follows a French link and switches to English must land on the
 * same article, and the two slugs differ. Matching both columns is what makes
 * one URL per language work without a redirect table.
 */
async function getBySlug(client, slug, { publishedOnly = false } = {}) {
  const { rows } = await client.query(
    `${SELECT_LIST}
      WHERE (a.slug_fr = $1 OR a.slug_en = $1)
        AND ($2::boolean = false OR ${LIVE})
      LIMIT 1`,
    [slug, publishedOnly],
  );
  return rows[0] || null;
}

async function slugTaken(client, slug, exceptId = null) {
  if (!slug) return false;
  const { rowCount } = await client.query(
    `SELECT 1 FROM insight_article
      WHERE (slug_fr = $1 OR slug_en = $1)
        AND ($2::uuid IS NULL OR insight_article_id <> $2)
      LIMIT 1`,
    [slug, exceptId],
  );
  return rowCount > 0;
}

async function insert(client, patch) {
  const cols = WRITABLE.filter((c) => Object.prototype.hasOwnProperty.call(patch, c));
  const params = cols.map((_, i) => `$${i + 1}`).join(", ");
  const { rows } = await client.query(
    `INSERT INTO insight_article (${cols.join(", ")}) VALUES (${params})
       RETURNING insight_article_id`,
    cols.map((c) => patch[c]),
  );
  return get(client, rows[0].insight_article_id);
}

/** Omitted keys unchanged. Publish state is NOT settable here. */
async function update(client, id, patch) {
  const cols = WRITABLE.filter((c) => Object.prototype.hasOwnProperty.call(patch, c));
  if (cols.length === 0) return get(client, id);
  const set = cols.map((c, i) => `${c} = $${i + 2}`).join(", ");
  await client.query(
    `UPDATE insight_article SET ${set} WHERE insight_article_id = $1`,
    [id, ...cols.map((c) => patch[c])],
  );
  return get(client, id);
}

/**
 * Publishing stamps who and when, in the statement that sets the flag.
 *
 * `published_at` is NOT re-stamped on a re-publish: it is the article's date,
 * shown on every card and sent as `article:published_time`, and moving it every
 * time somebody fixes a typo would make an old piece look new each time it was
 * corrected. Unpublishing clears the publisher but KEEPS the date, so bringing
 * an article back does not silently re-date it either.
 */
async function setPublished(client, id, actorUserId, published) {
  await client.query(
    `UPDATE insight_article
        SET is_published = $3,
            published_at = CASE WHEN $3 THEN COALESCE(published_at, now()) ELSE published_at END,
            published_by = CASE WHEN $3 THEN $2::uuid ELSE NULL END
      WHERE insight_article_id = $1`,
    [id, actorUserId, published],
  );
  return get(client, id);
}

async function remove(client, id) {
  const { rows } = await client.query(
    "DELETE FROM insight_article WHERE insight_article_id = $1 RETURNING insight_article_id",
    [id],
  );
  return rows[0] || null;
}

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * The fail-closed allowlist re-check for a public cover, mirroring
 * `service_type_web.repo.publicMediaForServe` (which §3.5 says to read first).
 *
 * A bare doc id NEVER grants public access. Every one of these conditions is a
 * separate way the answer must be no:
 *
 *   · a non-UUID is refused at the boundary, before a connection is used;
 *   · the document must be VERIFIED, scoped INSIGHT, and an image;
 *   · the owning article must be PUBLISHED — so an unannounced piece's cover
 *     cannot be fetched at a guessed URL before its date; and
 *   · the doc must still be bound to the article's `cover_vault_id` — so a
 *     cover swapped out is not served from a stale URL, and a doc scoped to
 *     article A cannot be streamed by asking for article B's media.
 */
async function publicCoverForServe(client, docId) {
  if (!UUID_RE.test(String(docId || ""))) return null;
  const { rows } = await client.query(
    `SELECT v.doc_id, v.public_media_content_type, v.storage_path
       FROM document_vault v
       JOIN insight_article a ON a.cover_vault_id = v.doc_id
      WHERE v.doc_id = $1
        AND v.status = 'VERIFIED'
        AND v.public_media_scope = 'INSIGHT'
        AND v.public_media_role = 'COVER'
        AND v.public_media_content_type = ANY($2::text[])
        AND ${LIVE}`,
    [docId, IMAGE_TYPES],
  );
  return rows[0] || null;
}

/**
 * A gallery image, for the public media route.
 *
 * Same fail-closed shape as `publicCoverForServe` and one clause different: the
 * doc must be a member of the owning article's `gallery_vault_ids`, which is
 * what `= ANY(a.gallery_vault_ids)` asserts. A doc removed from the array stops
 * being servable on the next request even though its vault row still exists —
 * which is the property that lets removal archive rather than delete.
 */
async function publicGalleryForServe(client, docId) {
  if (!UUID_RE.test(String(docId || ""))) return null;
  const { rows } = await client.query(
    `SELECT v.doc_id, v.public_media_content_type, v.storage_path
       FROM document_vault v
       JOIN insight_article a ON v.doc_id = ANY(a.gallery_vault_ids)
      WHERE v.doc_id = $1
        AND v.status = 'VERIFIED'
        AND v.public_media_scope = 'INSIGHT'
        AND v.public_media_role = 'GALLERY'
        AND v.public_media_content_type = ANY($2::text[])
        AND ${LIVE}`,
    [docId, IMAGE_TYPES],
  );
  return rows[0] || null;
}

/**
 * The byline photograph (14680), same fail-closed shape: VERIFIED, scoped
 * INSIGHT with the vault's portrait role (LEADER), still bound to the article's
 * `byline_photo_vault_id`, and the article live.
 */
async function publicBylineForServe(client, docId) {
  if (!UUID_RE.test(String(docId || ""))) return null;
  const { rows } = await client.query(
    `SELECT v.doc_id, v.public_media_content_type, v.storage_path
       FROM document_vault v
       JOIN insight_article a ON a.byline_photo_vault_id = v.doc_id
      WHERE v.doc_id = $1
        AND v.status = 'VERIFIED'
        AND v.public_media_scope = 'INSIGHT'
        AND v.public_media_role = 'LEADER'
        AND v.public_media_content_type = ANY($2::text[])
        AND ${LIVE}`,
    [docId, IMAGE_TYPES],
  );
  return rows[0] || null;
}

/** The cover, a gallery image or a byline photo — the public media route
 *  serves one URL space and does not know which an id is until it asks. Cover
 *  first: it is the one most articles have. */
async function publicMediaForServe(client, docId) {
  return (
    (await publicCoverForServe(client, docId)) ||
    (await publicGalleryForServe(client, docId)) ||
    (await publicBylineForServe(client, docId))
  );
}

module.exports = {
  TABLE, WRITABLE, IMAGE_TYPES, UUID_RE, LIVE,
  publicCoverForServe, publicGalleryForServe, publicBylineForServe, publicMediaForServe,
  list, register, count, tagsInUse, yearsInUse, related, get, getBySlug, slugTaken,
  listPinned, setPinned,
  insert, update, setPublished, remove,
};
