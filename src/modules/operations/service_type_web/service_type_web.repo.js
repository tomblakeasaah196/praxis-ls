/**
 * service_type_web profile / FAQ / related SQL + the public read queries
 * (guide §4.5). All functions take a tenant client so they join the
 * request's connection.
 *
 * The "public read" queries are kept here rather than in the public module
 * because they are still the application's read path on the same table — the
 * shape differs (slim vs full) but the WHERE clause's source of truth
 * (is_published AND is_active) is the same in both places, and the public
 * module imports from here.
 */
"use strict";

const { quotedTerms } = require("../_shared/standard-fields");

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];

/** UUID format check — the public media route must never run a query on
 *  arbitrary user input (the audit found a route that did a `SELECT …
 *  FROM document_vault WHERE doc_id = $1`; mirror `portfolio_public` and
 *  refuse anything that isn't a UUID before we touch the database). */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Single-row read for the admin GET. Carries every field the dashboard
 * renders. JOIN on service_type so readiness can read name_en in the same
 * round-trip — the readiness object recomputes per GET, never stored, and
 * the FE renders the name_en row of the checklist against it.
 */
async function getProfile(client, serviceTypeId) {
  const { rows } = await client.query(
    `SELECT p.*, st.name_en AS service_type_name_en, st.is_active AS service_type_is_active,
            st.name_fr AS service_type_name_fr
       FROM service_type_web_profile p
       JOIN service_type st ON st.service_type_id = p.service_type_id
      WHERE p.service_type_id = $1`,
    [serviceTypeId],
  );
  return rows[0] || null;
}

/**
 * The shape returned when there is NO profile row yet. The service fills it
 * with defaults so the admin GET can answer 200 every time (guide §3.1,
 * §4.6 readiness) — the tab never branches on a 404.
 */
function emptyProfile(serviceTypeId) {
  return {
    service_type_id: serviceTypeId,
    short_description_fr: null,
    short_description_en: null,
    long_description_fr: null,
    long_description_en: null,
    highlights_fr: [],
    highlights_en: [],
    coverage_fr: null,
    coverage_en: null,
    slug_fr: null,
    slug_en: null,
    meta_title_fr: null,
    meta_title_en: null,
    meta_description_fr: null,
    meta_description_en: null,
    cover_vault_id: null,
    icon_vault_id: null,
    gallery_vault_ids: [],
    video_url: null,
    is_published: false,
    published_at: null,
    published_by: null,
    sort_order: 100,
    web_name_en: null,
    web_name_fr: null,
    is_featured: false,
    created_at: null,
    updated_at: null,
    service_type_name_en: null,
    service_type_is_active: true,
    service_type_name_fr: null,
  };
}

/**
 * Upsert the profile row. CREATE on the first write, UPDATE thereafter —
 * the guide's "one verb, omitted-keys-unchanged" rule is enforced in the
 * service (pick of defined keys) not here; the repo accepts the full patch
 * (only the keys the caller sent). The first INSERT carries the patch so
 * the row is created with the caller's values, not just defaults.
 *
 * Distinguishing "key omitted" from "key explicitly null" matters:
 *   - omitted: `Object.prototype.hasOwnProperty` is false → not in `sent`
 *     → not part of the INSERT, not part of the DO UPDATE; the existing
 *     value is preserved verbatim.
 *   - explicit null: `hasOwnProperty` is true, value is null → in `sent`
 *     with value null → written through verbatim, no `COALESCE`. A PUT
 *     that says `{video_url: null}` clears the field; the previous
 *     `COALESCE(EXCLUDED.col, current)` would have silently no-op'd it.
 *   - the INSERT path coerces `undefined` to NULL (defence against a
 *     caller that builds the patch with `{video_url: undefined}` and
 *     passes it through), but a JSON body never carries `undefined` and
 *     the validator strips unknown keys, so this is the belt to the
 *     `.strict()` braces.
 */
/**
 * The columns the patch may set on either branch.
 *
 * Hoisted and exported so the three lists that must agree — this one, the
 * service's WRITABLE, and the validator's profileFields — can be asserted
 * identical in one test. A key in the schema but missing here is a field the
 * API accepts and can never write; the reverse is a column writable through
 * PUT that no validator ever admits. Both are silent.
 */
/**
 * The jsonb columns on `service_type_web_profile`.
 *
 * A JS array handed to node-postgres becomes a POSTGRES ARRAY LITERAL —
 * `{"a","b"}` — which is not JSON. Casting that to jsonb raises 22P02, which
 * the error handler maps to `400 INVALID_VALUE`, "One of the values is in the
 * wrong format": no field named, no column named, on a request carrying a whole
 * page of copy. Every save that included highlights failed that way.
 *
 * Listed per column rather than "stringify anything that is an array", because
 * `gallery_vault_ids` is `uuid[]` and the raw array is exactly what IT needs.
 * The same distinction is why this cannot be a blanket rule in the query layer.
 */
const JSONB_COLUMNS = new Set(["highlights_fr", "highlights_en"]);

/** Serialise a value for the column it is bound to. */
function bind(col, value) {
  if (value === undefined) return null;
  if (!JSONB_COLUMNS.has(col)) return value;
  // Already a string means a caller has stringified it; sending it twice would
  // store a JSON string containing JSON.
  if (typeof value === "string") return value;
  // `null` on a NOT NULL DEFAULT '[]' column is 23502 — an empty list is how
  // the highlights are cleared, so that is what a null becomes here.
  return JSON.stringify(value ?? []);
}

const PROFILE_COLUMNS = [
  "short_description_fr", "short_description_en",
  "long_description_fr", "long_description_en",
  "highlights_fr", "highlights_en",
  "coverage_fr", "coverage_en",
  "slug_fr", "slug_en",
  "meta_title_fr", "meta_title_en",
  "meta_description_fr", "meta_description_en",
  "cover_vault_id", "icon_vault_id",
  "gallery_vault_ids",
  "video_url",
  "sort_order",
  "group_id", "claim_fr", "claim_en", "accent",
  // 14640 — the website's name for the service, and the homepage band.
  "web_name_en", "web_name_fr", "is_featured",
];

async function upsertProfile(client, serviceTypeId, patch) {
  const COLUMNS = PROFILE_COLUMNS;
  // Build an INSERT with ONLY the keys the patch actually carries (so a
  // first write with one field does not insert NULLs over every other
  // column). The DO UPDATE only touches the columns in `sent` too — no
  // COALESCE, so an explicit null is honoured as a clear.
  const sent = COLUMNS.filter((col) => Object.prototype.hasOwnProperty.call(patch, col));
  if (sent.length === 0) {
    // Pure touch (e.g. the caller only sent an audio field that maps to no
    // column). Create the row if it is absent, return it untouched if it is not.
    //
    // The conflict clause is not decoration. This branch is reached with an
    // EXISTING row on a live path: `removeMedia` builds an empty `fields` when
    // the doc it is unbinding is scoped to this service but is no longer the
    // row's `cover_vault_id` / `icon_vault_id` — which is exactly the state a
    // PUT `{cover_vault_id: null}` leaves behind, and exactly when someone goes
    // to clean the orphaned document up. A bare INSERT there raises 23505 on
    // the primary key, aborts the surrounding transaction, and answers 500 to a
    // request that should have been a no-op. `DO UPDATE` (rather than
    // `DO NOTHING`) so `RETURNING *` still yields the row.
    const { rows } = await client.query(
      `INSERT INTO service_type_web_profile (service_type_id) VALUES ($1)
       ON CONFLICT (service_type_id)
         DO UPDATE SET service_type_id = EXCLUDED.service_type_id
       RETURNING *`,
      [serviceTypeId],
    );
    return rows[0];
  }
  const insertCols = ["service_type_id", ...sent];
  const placeholders = insertCols.map((_, i) => `$${i + 1}`).join(", ");
  const values = [serviceTypeId, ...sent.map((col) => bind(col, patch[col]))];
  // EXCLUDED.<col> = the value the INSERT tried to write (i.e. what the
  // caller sent, including a real null). No COALESCE — explicit null is a
  // clear, omitted keys are not in the SET list at all.
  const updateSet = sent
    .map((col) => `${col} = EXCLUDED.${col}`)
    .join(", ");
  const sql = `
    INSERT INTO service_type_web_profile (${insertCols.join(", ")})
    VALUES (${placeholders})
    ON CONFLICT (service_type_id) DO UPDATE SET ${updateSet}
    RETURNING *`;
  const { rows } = await client.query(sql, values);
  return rows[0];
}

/** SELECT … FOR UPDATE on the profile row, so a publish/slug/media write
 *  can refuse a stale "while published" check after a concurrent unpublish. */
async function lockProfile(client, serviceTypeId) {
  const { rows } = await client.query(
    `SELECT p.*, st.name_en AS service_type_name_en, st.is_active AS service_type_is_active
       FROM service_type_web_profile p
       JOIN service_type st ON st.service_type_id = p.service_type_id
      WHERE p.service_type_id = $1
      FOR UPDATE OF p`,
    [serviceTypeId],
  );
  return rows[0] || null;
}

/**
 * The name_en presence + is_active read the publish gate needs — plus name_fr,
 * which the gate itself does not use but `getTab` returns to the tab.
 *
 * `name_fr` was missing here while `getTab` read `serviceType.name_fr`, so
 * `service_type.name_fr` left every GET as `undefined` and JSON dropped it. The
 * tab uses that name for two visible things: the FR slug SUGGESTION (which then
 * fell back to the SCREAMING_SNAKE key, offering `project-cargo` where the
 * French name gives `cargaison-speciale`) and the meta-title fallback hint,
 * which rendered blank. Both read as the server having no French name for a row
 * that has one.
 */
async function serviceTypeForPublish(client, serviceTypeId) {
  const { rows } = await client.query(
    `SELECT service_type_id, name_en, name_fr, is_active, key, transport_mode
       FROM service_type
      WHERE service_type_id = $1`,
    [serviceTypeId],
  );
  return rows[0] || null;
}

/** Mark the profile published. Caller is responsible for the gate and the
 *  transaction. Sets published_at on the FIRST publish (row was unpublished)
 *  and never clears published_at / published_by on unpublish (historical). */
async function setPublished(client, serviceTypeId, actorUserId) {
  const { rows } = await client.query(
    `UPDATE service_type_web_profile
        SET is_published = true,
            published_at = COALESCE(published_at, now()),
            published_by = COALESCE(published_by, $2)
      WHERE service_type_id = $1
      RETURNING *`,
    [serviceTypeId, actorUserId || null],
  );
  return rows[0] || null;
}

async function setUnpublished(client, serviceTypeId) {
  const { rows } = await client.query(
    `UPDATE service_type_web_profile
        SET is_published = false
      WHERE service_type_id = $1
      RETURNING *`,
    [serviceTypeId],
  );
  return rows[0] || null;
}

/** Archive auto-unpublish hook (guide §4.2 rule 2): the same transaction
 *  that deactivates the service type also clears is_published. Reactivation
 *  never re-publishes — the tenant's job to walk through the checklist again. */
async function autoUnpublishForServiceType(client, serviceTypeId) {
  const { rows } = await client.query(
    `UPDATE service_type_web_profile
        SET is_published = false
      WHERE service_type_id = $1 AND is_published = true
      RETURNING service_type_id`,
    [serviceTypeId],
  );
  return rows[0] || null;
}

/* ── FAQ ──────────────────────────────────────────────────────────────────── */

async function listFaq(client, serviceTypeId) {
  const { rows } = await client.query(
    `SELECT faq_id, service_type_id, question_fr, question_en,
            answer_fr, answer_en, sort_order, created_at, updated_at
       FROM service_type_web_faq
      WHERE service_type_id = $1
      ORDER BY sort_order ASC, faq_id ASC`,
    [serviceTypeId],
  );
  return rows;
}

/** Set-replace the FAQ (the `replaceDossiers` precedent). Done in one
 *  transaction by the caller; the repo only does the delete+insert. */
async function replaceFaq(client, serviceTypeId, rows) {
  await client.query(`DELETE FROM service_type_web_faq WHERE service_type_id = $1`, [serviceTypeId]);
  for (const row of rows) {
    await client.query(
      `INSERT INTO service_type_web_faq
         (service_type_id, question_fr, question_en, answer_fr, answer_en, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        serviceTypeId,
        row.question_fr,
        row.question_en,
        row.answer_fr,
        row.answer_en,
        row.sort_order === null || row.sort_order === undefined ? 100 : row.sort_order,
      ],
    );
  }
  return listFaq(client, serviceTypeId);
}

/* ── RELATED ──────────────────────────────────────────────────────────────── */

async function listRelated(client, serviceTypeId) {
  const { rows } = await client.query(
    `SELECT related_service_type_id
       FROM service_type_web_related
      WHERE service_type_id = $1
      ORDER BY related_service_type_id ASC`,
    [serviceTypeId],
  );
  return rows.map((r) => r.related_service_type_id);
}

/** Set-replace the related picks. Validated at the boundary (no self-pick,
 *  no duplicates) by the validator; the repo enforces the table CHECK
 *  a second time as a defence-in-depth. */
async function replaceRelated(client, serviceTypeId, ids) {
  await client.query(`DELETE FROM service_type_web_related WHERE service_type_id = $1`, [serviceTypeId]);
  for (const id of ids) {
    await client.query(
      `INSERT INTO service_type_web_related (service_type_id, related_service_type_id)
       VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [serviceTypeId, id],
    );
  }
  return listRelated(client, serviceTypeId);
}

/* ── PUBLIC READS (guide §4.6) ────────────────────────────────────────────── */

/**
 * Public list — published AND active only, sort_order then name_fr. The
 * media allowlist is re-checked at read time via EXISTS subqueries so a
 * published profile whose cover was archived can never serve a stale image
 * URL. One round trip total: no N+1.
 *
 * The partial index ix_stwp_public_list covers the WHERE / ORDER BY so
 * EXPLAIN reads as an index scan, not a sort.
 */
/**
 * The pillar join, explained here rather than inside the query.
 *
 * `is_active` is folded into the ON, not the WHERE. In the WHERE it would turn
 * the outer join back into an inner one and silently drop exactly what the LEFT
 * is there to keep: an ungrouped service, or one whose pillar was retired.
 * Both must still be listed.
 *
 * Ungrouped sorts last (NULLS LAST) so the named pillars lead and the leftovers
 * trail, which is the order the renderer assumes.
 *
 * The prose lives out here because scripts/check-response-contract.js parses
 * the SQL literal and reads a `-- ... from the page` comment as a FROM clause
 * against a table called "the".
 */
async function publicList(client) {
  const { rows } = await client.query(
    `SELECT p.service_type_id, p.slug_fr, p.slug_en,
            st.name_fr, st.name_en, st.key AS service_key,
            p.web_name_fr, p.web_name_en, p.is_featured,
            st.enquiry_shape, st.transport_mode, st.territory, ${quotedTerms("st")},
            p.short_description_fr, p.short_description_en,
            p.claim_fr, p.claim_en, p.accent,
            p.cover_vault_id, p.icon_vault_id,
            p.video_url, p.sort_order, p.published_at,
            g.group_id, g.key AS group_key, g.icon AS group_icon,
            g.name_fr AS group_name_fr, g.name_en AS group_name_en,
            g.sort_order AS group_sort_order,
            EXISTS (
              SELECT 1 FROM document_vault v
               WHERE v.doc_id = p.cover_vault_id
                 AND v.status = 'VERIFIED'
                 AND v.doc_type = 'SERVICE_TYPE_MEDIA'
                 AND v.public_media_scope = 'SERVICE_TYPE'
                 AND v.public_media_entity_ref = 'service_type:' || p.service_type_id::text
                 AND v.public_media_role = 'COVER'
                 AND v.public_media_content_type = ANY($1::text[])
            ) AS cover_allowed,
            EXISTS (
              SELECT 1 FROM document_vault v
               WHERE v.doc_id = p.icon_vault_id
                 AND v.status = 'VERIFIED'
                 AND v.doc_type = 'SERVICE_TYPE_MEDIA'
                 AND v.public_media_scope = 'SERVICE_TYPE'
                 AND v.public_media_entity_ref = 'service_type:' || p.service_type_id::text
                 AND v.public_media_role = 'ICON'
                 AND v.public_media_content_type = ANY($1::text[])
            ) AS icon_allowed,
            (p.video_url IS NOT NULL) AS has_video
       FROM service_type_web_profile p
       JOIN service_type st ON st.service_type_id = p.service_type_id
       LEFT JOIN service_type_web_group g
              ON g.group_id = p.group_id AND g.is_active = true
      WHERE p.is_published = true AND st.is_active = true
      ORDER BY g.sort_order ASC NULLS LAST, g.key ASC NULLS LAST,
               p.sort_order ASC, st.name_fr ASC`,
    [IMAGE_TYPES],
  );
  return rows;
}

/**
 * Public detail — matches slug_fr OR slug_en, published AND active. Full
 * bilingual payload. The FAQ + related are fetched in a single follow-up
 * IN-list round trip (not a per-row fan-out), so the per-detail cost is two
 * queries regardless of how many FAQ rows the service has.
 *
 * If the row exists but a cover was archived, the URL is nulled at the
 * read path so the renderer never tries to fetch a dead image.
 */
async function publicDetail(client, slug) {
  const { rows } = await client.query(
    `SELECT p.*, st.name_fr, st.name_en, st.is_active
       FROM service_type_web_profile p
       JOIN service_type st ON st.service_type_id = p.service_type_id
      WHERE p.is_published = true AND st.is_active = true
        AND (p.slug_fr = $1 OR p.slug_en = $1)
      LIMIT 1`,
    [slug],
  );
  const row = rows[0];
  if (!row) return null;
  // Allowlist re-check at read time (cover + icon + gallery), one IN-list
  // round trip. A row's media URLs are derived from the allowlist, not
  // from the profile row alone.
  //
  // The map is doc id → ROLE, and the caller must compare the role to the slot
  // it found the id in. Presence alone is not the allowlist: every other check
  // on this table binds role to slot — `publicList` asserts
  // `public_media_role = 'COVER'` inside its EXISTS, `publicMediaForServe`
  // asserts role AND slot before streaming a byte, and the admin
  // `isCoverAllowed` asserts `role === "COVER"`. Reading presence only would
  // make the detail page the one surface that shows a GALLERY document as the
  // cover, on a row whose card in the list correctly shows none.
  const ids = [row.cover_vault_id, row.icon_vault_id, ...(row.gallery_vault_ids || [])].filter(Boolean);
  const mediaByRole = new Map();
  if (ids.length) {
    const { rows: media } = await client.query(
      `SELECT doc_id, public_media_role
         FROM document_vault
        WHERE doc_id = ANY($1::uuid[]) AND status = 'VERIFIED'
          AND doc_type = 'SERVICE_TYPE_MEDIA'
          AND public_media_scope = 'SERVICE_TYPE'
          AND public_media_entity_ref = $2
          AND public_media_content_type = ANY($3::text[])`,
      [ids, `service_type:${row.service_type_id}`, IMAGE_TYPES],
    );
    for (const m of media) mediaByRole.set(m.doc_id, m.public_media_role);
  }
  return { row, mediaByRole };
}

/**
 * Related services for the public detail. Filtered to published + active
 * so the related list never leaks an unpublished slug.
 */
async function publicRelated(client, serviceTypeId) {
  const { rows } = await client.query(
    `SELECT st.service_type_id,
            COALESCE(NULLIF(p.web_name_fr, ''), st.name_fr) AS name_fr,
            COALESCE(NULLIF(p.web_name_en, ''), st.name_en) AS name_en,
            p.slug_fr, p.slug_en
       FROM service_type_web_related r
       JOIN service_type st ON st.service_type_id = r.related_service_type_id
       JOIN service_type_web_profile p ON p.service_type_id = r.related_service_type_id
      WHERE r.service_type_id = $1
        AND p.is_published = true
        AND st.is_active = true
      ORDER BY p.sort_order ASC, st.name_fr ASC`,
    [serviceTypeId],
  );
  return rows;
}

async function publicFaq(client, serviceTypeId) {
  const { rows } = await client.query(
    `SELECT faq_id, question_fr, question_en, answer_fr, answer_en
       FROM service_type_web_faq
      WHERE service_type_id = $1
      ORDER BY sort_order ASC, faq_id ASC`,
    [serviceTypeId],
  );
  return rows;
}

/* ── ADMIN LOOKUP HELPERS ─────────────────────────────────────────────────── */

/** True if the service_type row exists at all. The admin GET /web answers
 *  200 when the service type exists regardless of whether a profile row
 *  does, so this is the only 404 the route can produce. */
async function serviceTypeExists(client, serviceTypeId) {
  const { rows } = await client.query(
    `SELECT 1 FROM service_type WHERE service_type_id = $1`,
    [serviceTypeId],
  );
  return rows.length > 0;
}

/** Used by the readiness check + the admin cover check. Re-checks the
 *  allowlist at serve time (guide §4.3) — a row that points at a doc id
 *  whose scope/role has been cleared is unreachable.
 *
 *  ADMIN USE ONLY. The public media route is a separate function below:
 *  this one intentionally does NOT verify that the owning profile is
 *  published, because the admin path needs to read the cover row to
 *  decide whether publish should be allowed (the readiness gate). The
 *  public surface must never make that pre-publish check. */
async function vaultMediaForServe(client, docId) {
  const { rows } = await client.query(
    `SELECT v.*
       FROM document_vault v
      WHERE v.doc_id = $1 AND v.status = 'VERIFIED'
        AND v.doc_type = 'SERVICE_TYPE_MEDIA'
        AND v.public_media_scope = 'SERVICE_TYPE'
        AND v.public_media_content_type = ANY($2::text[])`,
    [docId, IMAGE_TYPES],
  );
  return rows[0] || null;
}

/**
 * PUBLIC USE ONLY. Re-checks the allowlist at serve time, end-to-end
 * (guide §4.3 + §6 rules 2 & 9).
 *
 * The portfolio_public precedent (`portfolio_public.service.js:117-139`)
 * joins the owning row and asserts `is_published = true` + the doc is
 * bound to one of the published row's slots. This function does the
 * same for service_type_web:
 *
 *   1. the vault row is VERIFIED + `SERVICE_TYPE` scoped + image-only;
 *   2. its `public_media_entity_ref` matches a service_type whose
 *      web profile is `is_published = true` AND whose service_type is
 *      `is_active = true`;
 *   3. its `public_media_role` is COVER, ICON or GALLERY (the three
 *      roles the §4.3 CHECK accepts);
 *   4. AND the doc is actually bound to the profile on the matching
 *      slot — so a doc scoped to service A cannot be served from a
 *      request for service B's media, and a doc archived out of the
 *      cover slot is not served as a cover from a stale URL.
 *
 * 0 rows ⇒ 404 NOT_FOUND. The function returns the joined row so the
 * caller has both the doc (for streaming) and the parent (for context).
 */
async function publicMediaForServe(client, docId) {
  if (!UUID_RE.test(String(docId || ""))) return null;
  const { rows } = await client.query(
    `SELECT v.doc_id, v.public_media_content_type, v.public_media_role,
            v.public_media_entity_ref, v.storage_path,
            p.service_type_id
       FROM document_vault v
       JOIN service_type_web_profile p
         ON p.service_type_id = NULLIF(
              SUBSTRING(v.public_media_entity_ref FROM 'service_type:(.*)$'),
              '')::uuid
       JOIN service_type st
         ON st.service_type_id = p.service_type_id
      WHERE v.doc_id = $1 AND v.status = 'VERIFIED'
        AND v.doc_type = 'SERVICE_TYPE_MEDIA'
        AND v.public_media_scope = 'SERVICE_TYPE'
        AND v.public_media_role IN ('COVER', 'ICON', 'GALLERY')
        AND v.public_media_content_type = ANY($2::text[])
        AND p.is_published = true
        AND st.is_active = true
        AND (
          (v.public_media_role = 'COVER'  AND v.doc_id = p.cover_vault_id)
          OR (v.public_media_role = 'ICON'  AND v.doc_id = p.icon_vault_id)
          OR (v.public_media_role = 'GALLERY' AND v.doc_id = ANY(p.gallery_vault_ids))
        )`,
    [docId, IMAGE_TYPES],
  );
  return rows[0] || null;
}

/* ── Pillars (12755) ───────────────────────────────────────────────────────
 * The marketing grouping for the public services page. Kept beside the
 * profile queries because they are read together and drift apart otherwise.
 */

/** Admin list — INCLUDES inactive pillars, unlike the public read. */
async function listGroups(client) {
  const { rows } = await client.query(
    `SELECT g.group_id, g.key, g.name_fr, g.name_en, g.icon,
            g.sort_order, g.is_active,
            COUNT(p.service_type_id)::int AS service_count
       FROM service_type_web_group g
       LEFT JOIN service_type_web_profile p ON p.group_id = g.group_id
      GROUP BY g.group_id
      ORDER BY g.sort_order ASC, g.key ASC`,
  );
  return rows;
}

async function getGroup(client, groupId) {
  const { rows } = await client.query(
    "SELECT * FROM service_type_web_group WHERE group_id = $1",
    [groupId],
  );
  return rows[0] || null;
}

async function groupKeyTaken(client, key, exceptId = null) {
  const { rowCount } = await client.query(
    `SELECT 1 FROM service_type_web_group
      WHERE key = $1 AND ($2::uuid IS NULL OR group_id <> $2) LIMIT 1`,
    [key, exceptId],
  );
  return rowCount > 0;
}

async function createGroup(client, patch) {
  const { rows } = await client.query(
    `INSERT INTO service_type_web_group (key, name_fr, name_en, icon, sort_order, is_active)
          VALUES ($1, $2, $3, $4, COALESCE($5, 100), COALESCE($6, true))
       RETURNING *`,
    [patch.key, patch.name_fr, patch.name_en ?? null, patch.icon ?? null,
      patch.sort_order ?? null, patch.is_active ?? null],
  );
  return rows[0];
}

/** Omitted keys unchanged — same contract as upsertProfile. */
async function updateGroup(client, groupId, patch) {
  const COLUMNS = ["key", "name_fr", "name_en", "icon", "sort_order", "is_active"];
  const sent = COLUMNS.filter((c) => Object.prototype.hasOwnProperty.call(patch, c));
  if (sent.length === 0) return getGroup(client, groupId);
  const set = sent.map((c, i) => `${c} = $${i + 2}`).join(", ");
  const { rows } = await client.query(
    `UPDATE service_type_web_group
        SET ${set}, updated_at = now()
      WHERE group_id = $1
      RETURNING *`,
    [groupId, ...sent.map((c) => patch[c])],
  );
  return rows[0] || null;
}

/**
 * The FK is ON DELETE SET NULL, so the services under a deleted pillar are
 * not deleted with it — they fall back to the trailing unnamed group and keep
 * rendering. Deleting a pillar is a layout change, never a content loss.
 */
async function deleteGroup(client, groupId) {
  const { rows } = await client.query(
    "DELETE FROM service_type_web_group WHERE group_id = $1 RETURNING *",
    [groupId],
  );
  return rows[0] || null;
}

/* ── WEBSITE SERVICES: members and routing rules (14640) ─────────────────── */

/**
 * The ERP types each website service quotes for: the profile's own type first,
 * then the members in their order. Inactive types are left out, so an archived
 * service type is never a place a quote can route to.
 */
async function membersOf(client, websiteServiceIds) {
  if (!websiteServiceIds || !websiteServiceIds.length) return [];
  const { rows } = await client.query(
    `SELECT x.website_service_id, st.service_type_id, st.key, st.name_en, st.name_fr,
            st.transport_mode, st.territory, ${quotedTerms("st")}, st.enquiry_shape,
            x.is_anchor, x.sort_order
       FROM (
         SELECT p.service_type_id AS website_service_id, p.service_type_id AS member_id,
                true AS is_anchor, -1 AS sort_order
           FROM service_type_web_profile p
          WHERE p.service_type_id = ANY($1::uuid[])
         UNION ALL
         SELECT m.service_type_id, m.member_service_type_id, false, m.sort_order
           FROM service_type_web_member m
          WHERE m.service_type_id = ANY($1::uuid[])
       ) x
       JOIN service_type st ON st.service_type_id = x.member_id
      WHERE st.is_active = true
      ORDER BY x.website_service_id, x.sort_order, st.name_en`,
    [websiteServiceIds],
  );
  return rows;
}

/** What the quote engine and the quote form read of a service type itself. */
const QUOTABLE_TYPE =
  "st.service_type_id, st.key AS service_key, st.name_en, st.name_fr, " +
  `st.transport_mode, st.territory, ${quotedTerms("st")}, st.enquiry_shape`;

/**
 * Active service types no website service quotes for: neither a published
 * website service nor a member of one (POR-01).
 */
async function unlistedTypes(client) {
  const { rows } = await client.query(
    `SELECT ${QUOTABLE_TYPE}
       FROM service_type st
      WHERE st.is_active = true
        AND NOT EXISTS (
          SELECT 1
            FROM service_type_web_profile p
            JOIN service_type anchor ON anchor.service_type_id = p.service_type_id AND anchor.is_active = true
            LEFT JOIN service_type_web_member m ON m.service_type_id = p.service_type_id
           WHERE p.is_published = true
             AND st.service_type_id IN (p.service_type_id, m.member_service_type_id))
      ORDER BY COALESCE(st.name_en, st.name_fr)`,
  );
  return rows;
}

/** One active service type, website or not. */
async function activeType(client, id) {
  const { rows } = await client.query(
    `SELECT ${QUOTABLE_TYPE} FROM service_type st WHERE st.service_type_id = $1 AND st.is_active = true`,
    [id],
  );
  return rows[0] || null;
}

/** The members a website service lists (not its own type), for the admin tab. */
async function listMembers(client, websiteServiceId) {
  const { rows } = await client.query(
    `SELECT m.member_service_type_id AS service_type_id, m.sort_order,
            st.key, st.name_en, st.name_fr, st.territory, st.transport_mode, st.is_active
       FROM service_type_web_member m
       JOIN service_type st ON st.service_type_id = m.member_service_type_id
      WHERE m.service_type_id = $1
      ORDER BY m.sort_order, st.name_en`,
    [websiteServiceId],
  );
  return rows;
}

/**
 * Who already holds a type: as another website service's member, or as a
 * website service of its own. A type belongs to one website service at most.
 */
async function memberHolders(client, ids, exceptWebsiteServiceId) {
  if (!ids.length) return [];
  const { rows } = await client.query(
    `SELECT m.member_service_type_id AS service_type_id, 'MEMBER' AS held_as,
            st.name_en AS holder_name_en
       FROM service_type_web_member m
       JOIN service_type st ON st.service_type_id = m.service_type_id
      WHERE m.member_service_type_id = ANY($1::uuid[]) AND m.service_type_id <> $2
     UNION ALL
     SELECT p.service_type_id, 'WEBSITE_SERVICE', st.name_en
       FROM service_type_web_profile p
       JOIN service_type st ON st.service_type_id = p.service_type_id
      WHERE p.service_type_id = ANY($1::uuid[]) AND p.is_published = true`,
    [ids, exceptWebsiteServiceId],
  );
  return rows;
}

async function replaceMembers(client, websiteServiceId, ids) {
  await client.query("DELETE FROM service_type_web_member WHERE service_type_id = $1", [websiteServiceId]);
  for (const [i, id] of ids.entries()) {
    await client.query(
      `INSERT INTO service_type_web_member (service_type_id, member_service_type_id, sort_order)
            VALUES ($1, $2, $3)`,
      [websiteServiceId, id, (i + 1) * 10],
    );
  }
  return listMembers(client, websiteServiceId);
}

const RULE_COLUMNS = "rule_id, website_service_id, direction, span, outcome, service_type_id, note, updated_at";

/** The generic rules and, when ids are given, those services' own. */
async function routeRules(client, websiteServiceIds = []) {
  const { rows } = await client.query(
    `SELECT ${RULE_COLUMNS}
       FROM quote_route_rule
      WHERE website_service_id IS NULL OR website_service_id = ANY($1::uuid[])
      ORDER BY website_service_id NULLS FIRST, direction, span`,
    [websiteServiceIds],
  );
  return rows;
}

/** Set-replace one scope's rules: the generic set (null) or one service's. */
async function replaceRules(client, websiteServiceId, rows) {
  if (websiteServiceId) {
    await client.query("DELETE FROM quote_route_rule WHERE website_service_id = $1", [websiteServiceId]);
  } else {
    await client.query("DELETE FROM quote_route_rule WHERE website_service_id IS NULL");
  }
  for (const r of rows) {
    await client.query(
      `INSERT INTO quote_route_rule (website_service_id, direction, span, outcome, service_type_id, note, updated_by)
            VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [websiteServiceId || null, r.direction, r.span, r.outcome, r.service_type_id || null, r.note || null, r.updated_by || null],
    );
  }
  return routeRules(client, websiteServiceId ? [websiteServiceId] : []);
}

module.exports = {
  IMAGE_TYPES,
  PROFILE_COLUMNS,
  listGroups,
  getGroup,
  groupKeyTaken,
  createGroup,
  updateGroup,
  deleteGroup,
  getProfile,
  emptyProfile,
  upsertProfile,
  lockProfile,
  serviceTypeForPublish,
  setPublished,
  setUnpublished,
  autoUnpublishForServiceType,
  listFaq,
  replaceFaq,
  listRelated,
  replaceRelated,
  publicList,
  publicDetail,
  publicRelated,
  publicFaq,
  serviceTypeExists,
  vaultMediaForServe,
  publicMediaForServe,
  UUID_RE,
  membersOf,
  listMembers,
  memberHolders,
  replaceMembers,
  routeRules,
  unlistedTypes,
  activeType,
  replaceRules,
};
