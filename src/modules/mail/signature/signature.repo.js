"use strict";

const { acrossTheWall } = require("../../../shared/db/viewer");
const statutory = require("./signature.statutory");

const listTemplates = (client, { includeInactive = false } = {}) =>
  client.query(
    `SELECT * FROM signature_template
      WHERE ($1::boolean OR is_active)
      ORDER BY is_system DESC, scope_kind, name`,
    [includeInactive],
  ).then((r) => r.rows);

const getTemplate = (client, id) =>
  client.query(`SELECT * FROM signature_template WHERE signature_template_id = $1`, [id])
    .then((r) => r.rows[0] || null);

const getTemplateByKey = (client, key) =>
  client.query(`SELECT * FROM signature_template WHERE key = $1`, [key])
    .then((r) => r.rows[0] || null);

/**
 * The template a person's signature is drawn from.
 *
 * ── ONE SIGNATURE FOR THE COMPANY (tenant decision, 17 Nov 2026) ────────────
 *
 * This used to look for a DEPARTMENT default first: Customer Support, HR,
 * Operations and Sales were seeded onto copies of the classic layout and
 * Finance onto Formal / legal, so only people outside those five departments
 * ever got the layout the company had chosen. Nobody had decided that; it was
 * a seed, and the screen that showed it was a list of eight templates the
 * tenant asked to have taken away.
 *
 * So a department no longer changes the answer. `department` is still
 * accepted, because every caller passes the person it is resolving for, and
 * it is deliberately not read. The DEPARTMENT rows stay in the table untouched:
 * this is a rule in code, not a rewrite of tenant data, and putting the lookup
 * back is all it takes to reverse it.
 *
 * An ENTITY default still wins over the company's. A second legal entity has a
 * different name, address and registration, which is not a matter of taste.
 */
// eslint-disable-next-line no-unused-vars -- see the note above: accepted, not read
async function defaultTemplate(client, { department = null, entityId = null } = {}) {
  if (entityId) {
    const e = await client.query(
      `SELECT * FROM signature_template
        WHERE is_active AND is_default AND scope_kind = 'ENTITY' AND scope_value = $1
        LIMIT 1`,
      [String(entityId)],
    );
    if (e.rows[0]) return e.rows[0];
  }
  const t = await client.query(
    `SELECT * FROM signature_template
      WHERE is_active AND is_default AND scope_kind = 'TENANT'
      ORDER BY is_system DESC LIMIT 1`,
  );
  return t.rows[0] || null;
}

async function updateTemplate(client, id, fields) {
  const allowed = ["name", "description", "layout", "copy_en", "copy_fr", "scope_kind", "scope_value", "is_default", "is_active"];
  const sets = [];
  const vals = [];
  for (const k of allowed) {
    if (fields[k] === undefined) continue;
    vals.push(fields[k]);
    sets.push(`${k} = $${vals.length}`);
  }
  if (!sets.length) return getTemplate(client, id);
  vals.push(id);
  const { rows } = await client.query(
    `UPDATE signature_template SET ${sets.join(", ")}, updated_at = now()
      WHERE signature_template_id = $${vals.length}
      RETURNING *`,
    vals,
  );
  return rows[0] || null;
}

/**
 * Make one template THE company layout.
 *
 * `ux_signature_template_default` allows one default per scope and is not
 * deferrable, so setting `is_default` on a second TENANT row while the first
 * still holds it is refused by the database. That is what the plain PATCH did,
 * which is why "Make default" could never have worked. The old default is
 * cleared first and the two statements are one transaction: between them the
 * company has no default at all, and a signature resolved in that gap would
 * come back empty.
 *
 * The scope is set too. Formal / legal is seeded as Finance's department
 * template, and a company that wants it for everyone is choosing a layout, not
 * a department.
 */
async function setCompanyDefault(client, id) {
  await client.query("BEGIN");
  try {
    await client.query(
      `UPDATE signature_template SET is_default = false, updated_at = now()
        WHERE scope_kind = 'TENANT' AND scope_value IS NULL AND is_default
          AND signature_template_id <> $1`,
      [id],
    );
    const { rows } = await client.query(
      `UPDATE signature_template
          SET is_default = true, scope_kind = 'TENANT', scope_value = NULL, updated_at = now()
        WHERE signature_template_id = $1
        RETURNING *`,
      [id],
    );
    await client.query("COMMIT");
    return rows[0] || null;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  }
}

const getProfile = (client, userId) =>
  client.query(`SELECT * FROM user_signature_profile WHERE user_id = $1`, [userId])
    .then((r) => r.rows[0] || null);

async function upsertProfile(client, userId, fields) {
  const { rows } = await client.query(
    `INSERT INTO user_signature_profile (
       user_id, signature_template_id, phone_desk, phone_mobile, whatsapp,
       pronouns, credentials, booking_url, language, extra, is_enabled, updated_at
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,COALESCE($10,'{}'::jsonb),COALESCE($11,true), now())
     ON CONFLICT (user_id) DO UPDATE SET
       signature_template_id = COALESCE(EXCLUDED.signature_template_id, user_signature_profile.signature_template_id),
       phone_desk  = COALESCE(EXCLUDED.phone_desk,  user_signature_profile.phone_desk),
       phone_mobile= COALESCE(EXCLUDED.phone_mobile,user_signature_profile.phone_mobile),
       whatsapp    = COALESCE(EXCLUDED.whatsapp,    user_signature_profile.whatsapp),
       pronouns    = COALESCE(EXCLUDED.pronouns,    user_signature_profile.pronouns),
       credentials = COALESCE(EXCLUDED.credentials, user_signature_profile.credentials),
       booking_url = COALESCE(EXCLUDED.booking_url, user_signature_profile.booking_url),
       language    = COALESCE(EXCLUDED.language,    user_signature_profile.language),
       extra       = CASE WHEN $10 IS NULL THEN user_signature_profile.extra ELSE EXCLUDED.extra END,
       is_enabled  = COALESCE(EXCLUDED.is_enabled,  user_signature_profile.is_enabled),
       updated_at  = now()
     RETURNING *`,
    [
      userId,
      fields.signature_template_id || null,
      fields.phone_desk ?? null,
      fields.phone_mobile ?? null,
      fields.whatsapp ?? null,
      fields.pronouns ?? null,
      fields.credentials ?? null,
      fields.booking_url ?? null,
      fields.language || null,
      fields.extra || null,
      fields.is_enabled,
    ],
  );
  return rows[0];
}

async function loadPerson(client, userId) {
  const { rows } = await client.query(
    `SELECT u.user_id, u.full_name AS user_full_name, u.email AS user_email,
            e.employee_id, e.full_name AS employee_full_name, e.job_title, e.department,
            e.signatory_name,
            e.entity_id, e.avatar_ref,
            e.email        AS employee_email,
            e.phone_desk   AS employee_phone_desk,
            e.phone_mobile AS employee_phone_mobile
       FROM app_user u
       LEFT JOIN employee e ON e.employee_id = u.employee_id
      WHERE u.user_id = $1`,
    [userId],
  );
  return rows[0] || null;
}

/**
 * The entity, WITH its address.
 *
 * `decorateEntity` used to read `row.po_box`, `row.city` and `row.postal_code`
 * straight off `corporate_entity`. That table has none of those columns — they
 * live on `entity_address` (migration 0515), which nothing here joined. So the
 * three fields were `undefined || null` on every render since the engine
 * shipped: every signature in the system has been missing its P.O. Box and city,
 * silently, and `address_line` has been the legacy free-text `address` column
 * alone. The letterhead already learned this and prefers the REGISTERED row
 * (0513 §5); signatures now do the same.
 *
 * REGISTERED first, then the primary row, then any row — matching the
 * letterhead's precedence so the two documents cannot disagree about where the
 * company is.
 */
const ENTITY_SELECT = `
  SELECT ce.*,
         -- Carried so a "no P.O. Box" gap can open THAT address row's modal
         -- rather than the tab it sits on (signature.gaps).
         a.address_id   AS addr_id,
         a.line1        AS addr_line1,
         a.line2        AS addr_line2,
         a.city         AS addr_city,
         a.region       AS addr_region,
         a.postal_code  AS addr_postal_code,
         a.po_box       AS addr_po_box,
         a.country_code AS addr_country_code
    FROM corporate_entity ce
    LEFT JOIN LATERAL (
      SELECT * FROM entity_address ea
       WHERE ea.entity_id = ce.entity_id AND ea.is_active
       ORDER BY (ea.type = 'REGISTERED') DESC, ea.is_primary DESC, ea.created_at
       LIMIT 1
    ) a ON true`;

async function loadEntity(client, entityId) {
  const { rows } = entityId
    ? await client.query(`${ENTITY_SELECT} WHERE ce.entity_id = $1`, [entityId])
    : await client.query(
      `${ENTITY_SELECT} WHERE ce.is_active IS DISTINCT FROM false ORDER BY ce.created_at LIMIT 1`,
    );
  // EMP-08: the legal line's RCCM and NIU come from Registrations.
  const entity = decorateEntity(await require("../../master/entity-facts").withFacts(client, rows[0] || null));
  if (entity) {
    // Only the rows somebody ticked for the signature. None ticked is the
    // ordinary case, and the card then shows the canonical address above,
    // exactly as it always has.
    entity.offices = (await listAddresses(client, entity.entity_id))
      .filter((a) => a.on_signature)
      .map((a) => ({ ...a, country: a.country_code }));
    // Only a company the law asks it of costs the two reads.
    if (statutory.formOf(entity)) entity.statutory = await loadStatutory(client, entity);
  }
  return entity;
}

/** The roles the website's legal notice publishes too (site_brand.repo legalEntities). */
const DIRECTORS = `FROM entity_person p
      WHERE p.entity_id = $1 AND p.is_active AND p.holder_type = 'PERSON'
        AND (p.effective_from IS NULL OR p.effective_from <= (SELECT company_today()))
        AND (p.effective_to IS NULL OR p.effective_to >= (SELECT company_today()))
        AND (p.role IN ('DIRECTOR', 'LEGAL_REPRESENTATIVE')
             OR p.role_tags && ARRAY['DIRECTOR', 'LEGAL_REPRESENTATIVE']::text[])`;

/**
 * Every current managing director of a company, by name, whoever is reading.
 *
 * ACROSS THE WALL ON PURPOSE, AND THE NAME ONLY (doc/COMPANY_WALL.md). The law
 * has the company print all of them on every letter it sends, so the name is a
 * public fact of that company. One who works for the other company would
 * otherwise be left off by whoever may not see them. Nothing else about the
 * person is read here: not their id, their post, nor their staff record.
 */
const directorNames = acrossTheWall((client, entityId) =>
  client.query(`SELECT p.full_name ${DIRECTORS} ORDER BY p.full_name`, [entityId]).then((r) => r.rows.map((x) => x.full_name)));

/** What a German company prints on every letter (signature.statutory). */
async function loadStatutory(client, entity) {
  // The SEAT is the registered office's town. Any other address, however
  // primary, is not it: better a gap somebody fills than a wrong legal fact.
  const offices = (await require("../../master/entity-facts").addressesFor(client, [entity.entity_id]))
    .filter((a) => a.type === "REGISTERED" && (!a.country_code || a.country_code === "DE"));
  const office = require("../../master/entity-letterhead.service").registeredAddressRow(offices);
  const names = await directorNames(client, entity.entity_id);
  // Read again as the reader: the row a missing first name links to, if they may see it.
  const seen = (await client.query(`SELECT p.person_id, p.full_name ${DIRECTORS}`, [entity.entity_id])).rows;
  return statutory.particulars(entity, {
    seat: office && office.city,
    seat_id: office && office.address_id,
    directors: names.map((name) => ({ name, person_id: (seen.find((s) => s.full_name === name) || {}).person_id || null })),
  });
}

/**
 * Every active address of an entity, in the letterhead's order (REGISTERED,
 * then primary, then oldest), with its signature marker and labels.
 */
async function listAddresses(client, entityId) {
  if (!entityId) return [];
  try {
    const { rows } = await client.query(
      `SELECT address_id, type, line1, line2, city, postal_code, po_box, country_code,
              on_signature, signature_label_en AS label_en, signature_label_fr AS label_fr
         FROM entity_address
        WHERE entity_id = $1 AND is_active
        ORDER BY (type = 'REGISTERED') DESC, is_primary DESC, created_at`,
      [entityId],
    );
    return rows;
  } catch {
    /* @silent:storage before 14740 there is no marker, and the card falls back
       to the canonical address, which is what it drew before the marker existed. */
    return [];
  }
}

/** Write the signature marker and labels on an entity's own address rows. */
async function saveAddressMarks(client, entityId, marks) {
  for (const m of marks) {
    await client.query(
      `UPDATE entity_address
          SET on_signature = $3, signature_label_en = $4, signature_label_fr = $5, updated_at = now()
        WHERE address_id = $1 AND entity_id = $2`,
      [m.address_id, entityId, Boolean(m.on_signature), m.label_en || null, m.label_fr || null],
    );
  }
}

function decorateEntity(row) {
  if (!row) return null;
  // The structured address row wins; the legacy free-text `address` column is
  // the fallback, so an entity nobody has migrated still renders a street line.
  const street = [row.addr_line1, row.addr_line2].filter(Boolean).join(", ") || row.address || null;
  return {
    ...row,
    address_line: street,
    street_line: street,
    po_box: row.addr_po_box || null,
    postal_code: row.addr_postal_code || null,
    city: row.addr_city || null,
    region: row.addr_region || null,
    country: row.addr_country_code || row.country_code || row.country || null,
    logo_url: row.logo_url || null,
  };
}

/**
 * The tenant's appearance settings — the card's parametric palette (see
 * signature.palette.js). Read from the same `setting` rows the branding module
 * writes rather than through that module's service, because this runs on the
 * send path and wants one query, not a module boundary.
 *
 * Returns camelCase to match branding.service.getBranding()'s shape, which is
 * what signature.palette.resolve expects.
 */
async function loadBranding(client) {
  // FIELD → setting key, the same direction branding.service.js's own KEYS map
  // runs. Written this way round for a second reason: the reverse (`font_body:
  // "fontBody"`) reads to `check:fonts` as a font_body setting being assigned
  // the family "fontBody", and it failed the build for it. The gate was right to
  // look — that pattern is exactly how a stray family name gets persisted — so
  // this avoids the shape rather than exempting the file.
  const KEYS = {
    primary: "primary_color",
    secondary: "secondary_color",
    accent: "accent",
    accentDeep: "accent_deep",
    accentGlow: "accent_glow",
    logoUrl: "logo_url",
  };
  try {
    const { rows } = await client.query(
      // LIVE whatever the environment: one look for TEST and LIVE (D2, audit X-04).
      `SELECT key, value FROM live.setting WHERE section = 'appearance' AND key = ANY($1)`,
      [Object.values(KEYS)],
    );
    const byKey = new Map(rows.map((r) => [r.key, r.value]));
    const out = {};
    for (const [field, key] of Object.entries(KEYS)) {
      const v = byKey.get(key);
      out[field] = v === undefined || v === null ? null : (typeof v === "string" ? v : String(v));
    }
    return out;
  } catch {
    /* @silent:storage a tenant with no appearance rows renders the Praxis
       fallback palette, which is exactly what signature.palette does with {}. */
    return {};
  }
}

/**
 * Staff who can have a signature rendered: an active user linked to an
 * employee, which is what supplies the name and job title. A user with no
 * employee row would render a card with an empty title bar, so they are not
 * offered rather than offered and broken.
 */
async function listSignatureStaff(client, { search = null, limit = 500 } = {}) {
  // `full_name` here is the name the SIGNATURE prints: the signatory name HR
  // typed for paper when there is one, the full name otherwise (the same
  // pick `signature.service` nameOf makes). Search matches every spelling,
  // so "Essama" still finds the person whose card reads "Joel EFALA".
  const { rows } = await client.query(
    `SELECT u.user_id,
            COALESCE(NULLIF(btrim(e.signatory_name), ''), e.full_name, u.full_name) AS full_name,
            e.job_title, e.department, u.email,
            (p.user_id IS NOT NULL) AS has_profile
       FROM app_user u
       JOIN employee e ON e.employee_id = u.employee_id
       LEFT JOIN user_signature_profile p ON p.user_id = u.user_id
      WHERE u.status = 'ACTIVE'
        AND ($1::text IS NULL
             OR COALESCE(e.full_name, u.full_name) ILIKE '%' || $1 || '%'
             OR e.signatory_name ILIKE '%' || $1 || '%')
      ORDER BY COALESCE(NULLIF(btrim(e.signatory_name), ''), e.full_name, u.full_name)
      LIMIT $2`,
    [search || null, Math.min(Number(limit) || 500, 2000)],
  );
  return rows;
}

const getCached = (client, { userId = null, identityKey = null, language, format, scale }) =>
  client.query(
    `SELECT * FROM signature_render
      WHERE COALESCE(user_id::text, identity_key) = COALESCE($1::text, $2)
        AND language = $3 AND format = $4 AND scale = $5`,
    [userId, identityKey, language, format, scale],
  ).then((r) => r.rows[0] || null);

/**
 * One render per (subject, language, format, scale): the newest is kept. Said
 * in one statement, over the expression of `ux_signature_render` itself: two
 * emails of one person signed at the same moment take turns. A DELETE and an
 * INSERT refused the second one, which left unsigned (01/01/2027).
 */
async function putCached(client, row) {
  const { rows } = await client.query(
    `INSERT INTO signature_render (
       user_id, identity_key, language, format, scale, content, storage_path, source_hash, generated_at
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8, now())
     ON CONFLICT (COALESCE(user_id::text, identity_key), language, format, scale) DO UPDATE SET
       content = EXCLUDED.content, storage_path = EXCLUDED.storage_path,
       source_hash = EXCLUDED.source_hash, generated_at = EXCLUDED.generated_at
     RETURNING *`,
    [
      row.user_id || null, row.identity_key || null, row.language, row.format,
      row.scale, row.content || null, row.storage_path || null, row.source_hash,
    ],
  );
  return rows[0];
}

/** One person's signature over one company, for the documents they send (E2E-26). */
const documentKey = (entityId, userId) => `document:${entityId}:${userId || "anon"}`;

/** Every render of one person: their own signature, and the ones on the documents they send. */
const deleteCachedForUser = (client, userId) =>
  client.query(
    `DELETE FROM signature_render WHERE user_id = $1 OR identity_key LIKE 'document:%:' || $1::text`,
    [userId],
  );

const deleteCachedForIdentity = (client, identityKey) =>
  client.query(`DELETE FROM signature_render WHERE identity_key = $1`, [identityKey]);

/**
 * Every SYSTEM render, whatever its identity.
 *
 * `identity_key IS NOT NULL` is what makes this the system half — a personal
 * render carries a `user_id` and no identity key. Used when the company itself
 * changes, since every corporate block derives from the same entity row. The
 * team and document renders go with them: they print that row too.
 */
const deleteAllIdentityCached = (client) =>
  client.query(`DELETE FROM signature_render WHERE identity_key IS NOT NULL`)
    .then((r) => r.rowCount);

const deleteAllCached = (client) =>
  client.query(`DELETE FROM signature_render`);

const usersForEntity = (client, entityId) =>
  client.query(
    `SELECT u.user_id FROM app_user u
       JOIN employee e ON e.employee_id = u.employee_id
      WHERE e.entity_id = $1`,
    [entityId],
  ).then((r) => r.rows.map((x) => x.user_id));

/** Everybody of the company, those the reader may not see too: whoever corrects its address leaves no old one behind. */
const deleteCachedForEntity = acrossTheWall((client, entityId) =>
  client.query(
    `DELETE FROM signature_render WHERE user_id IN (
       SELECT u.user_id FROM app_user u JOIN employee e ON e.employee_id = u.employee_id WHERE e.entity_id = $1)`,
    [entityId],
  ).then(() => undefined));

/**
 * With the company wall on (ACC-09): do ordinary people of more than one company
 * work in this mailbox? A name under an email there would reach the other side.
 * A CEO does not count: they are seen by both. Yes or no, and never who.
 */
const sharedAcrossTheWall = acrossTheWall((client, connectionId) =>
  client.query(
    `SELECT live.company_wall_on() AND count(DISTINCT COALESCE(e.entity_id, u.user_id)) > 1 AS mixed
       FROM app_user u
       LEFT JOIN employee e ON e.employee_id = u.employee_id
      WHERE u.status = 'ACTIVE' AND NOT u.user_id = ANY (live.company_wall_ceos())
        AND (EXISTS (SELECT 1 FROM email_connection_member m
                      WHERE m.email_connection_id = $1 AND m.user_id = u.user_id AND m.revoked_at IS NULL)
             OR EXISTS (SELECT 1 FROM email_connection c WHERE c.email_connection_id = $1 AND c.owner_user_id = u.user_id))`,
    [connectionId],
  ).then((r) => Boolean(r.rows[0] && r.rows[0].mixed)));

module.exports = {
  sharedAcrossTheWall,
  listTemplates, getTemplate, getTemplateByKey, defaultTemplate, updateTemplate,
  setCompanyDefault,
  getProfile, upsertProfile, loadPerson, loadEntity, loadStatutory, loadBranding, listSignatureStaff,
  listAddresses, saveAddressMarks,
  getCached, putCached, documentKey, deleteCachedForUser, deleteCachedForIdentity,
  deleteAllIdentityCached, deleteAllCached,
  usersForEntity, deleteCachedForEntity,
};
