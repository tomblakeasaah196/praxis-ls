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
// A `date` column read as the server reads it, "2021-06-14" and not a Date at local midnight. The server's pools
// install this; the ground's own clients did not, so a service called from here (issuing a contract numbers it by
// the year of its start date) read "Mon Jun 14" as a year and wrote NaN.
require("../../src/shared/db/pg-date-types");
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
  // The ground finds its records by the sample's own names: after pictures, they still carry the invented ones.
  await require("../guide/names").putNames("sample", log);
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
  await switchOnAssistant(log);
}

/**
 * Praxis AI switched on, as the tenant has it. A freshly provisioned copy has the company's
 * assistant switch off, and since 09/12/2026 the shell withdraws Praxis AI from the Monitor row,
 * the phone's sheet and the command palette while it is off: every picture of the ribbon lost it
 * with nothing failing. Set through the platform's own feature override, which projects into both
 * schemas, as the platform console's switch does.
 */
async function switchOnAssistant(log = console.warn) {
  guard();
  const tenants = require("../../src/services/platform/tenants.service");
  for (const key of ["ai.assistant", "ai.assistant.backend"]) await tenants.setFeature(SLUG, key, "on", null);
  log("praxis ai: switched on");
}

/**
 * Settings & Admin's pictures (15/12/2026, audit G-01). The Website package is
 * off on a fresh copy, and Website Pages then shows only "The public site is
 * off": the cards, Proof and Wording cannot be pictured. The tenant has it on,
 * so the filming copy does too. Nothing else here: the look is applyBranding's,
 * and Document Numbering, Templates, Calls and the Catalogue read what the
 * sandbox already holds.
 */
async function ensureSettingsData(log = console.warn) {
  guard();
  const tenants = require("../../src/services/platform/tenants.service");
  await tenants.setFeature(SLUG, "website", "on", null);
  log("settings: the website package on");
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
    // The pictures and the films are in English: whoever pressed FR by hand on this copy is put back. (Nobody
    // is given a choice they never made: an invitation is still written in the company's language.)
    await client.query(
      `UPDATE user_preference SET value = '"en"'::jsonb WHERE section = 'language' AND key = 'code' AND user_id = ANY($1::uuid[])`,
      [Object.values(made).map((m) => m.user_id)],
    );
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
  if (n === 0) {
    log("TEST data: loading the sandbox seed");
    require("node:child_process").execFileSync("node", [path.join(__dirname, "..", "tenant", "seed-sandbox.js"), `--slug=${SLUG}`], { stdio: "inherit" });
  }
  await orderSampleLeads();
}

/**
 * The seed writes its companies in one instant, so the newest-first Leads list came out in any order, and with
 * it the record open beside it. An hour apart, by name: the same company is open in every retake.
 */
async function orderSampleLeads() {
  const client = await tenantClient(SLUG, "sandbox");
  try {
    await client.query(
      `UPDATE lead l SET created_at = o.first + o.n * interval '1 hour'
         FROM (SELECT lead_id, min(date_trunc('day', created_at)) OVER () AS first,
                      array_position(ARRAY['Prometal', 'SABC Boissons', 'Chococam SA', 'Nestlé Cameroun'], company_name) AS n
                 FROM lead WHERE company_name IN ('Prometal', 'SABC Boissons', 'Chococam SA', 'Nestlé Cameroun')) o
        WHERE l.lead_id = o.lead_id`,
    );
  } finally {
    await client.end();
  }
}

/**
 * Who adds clients and suppliers, as a company created today starts (seed 909993, owner decision 10/12/2026):
 * Sales adds and corrects clients, Finance adds suppliers. The seed runs only on an organisation with no login
 * yet, so a filming copy provisioned before it kept the old split, and Arlette (Sales) had no **New Client**: the
 * Master Data video and pictures show a new company's roles (master-data-parties.md, Who Can Do What). The seed's
 * own statement is run without its guard, in both schemas, so the two cannot drift. JBS Praxis chose this over
 * provisioning the filming tenant again (15/12/2026).
 */
/** Seed 909993's grant statement, without its "nobody has signed in yet" guard (§6.33). */
function newCompanyGrantStatement() {
  const sql = fs.readFileSync(path.join(__dirname, "..", "..", "migrations", "seeds", "909993_seed_client_supplier_defaults.sql"), "utf8");
  const statement = /UPDATE permission p[\s\S]*?AND p\.module_key = v\.module_key/.exec(sql);
  if (!statement) throw new Error("Seed 909993 no longer has the statement the ground runs: read it again.");
  return statement[0];
}

async function newCompanyPartyGrants(log = console.warn) {
  const statement = [newCompanyGrantStatement()];
  for (const schema of ["live", "sandbox"]) {
    const client = await tenantClient(SLUG, schema);
    try {
      const { rowCount } = await client.query(statement[0]);
      if (rowCount) log(`grants: ${schema}, clients and suppliers as a new company starts (${rowCount} rows)`);
    } finally {
      await client.end();
    }
  }
}

/**
 * Master Data's parties, made complete enough to photograph (doc/manual/master-data-parties.md, audit G-03).
 * The sandbox seed gives each client and supplier a name and a NIU and nothing else, so every 360 read
 * "Documents Missing" and every tab was empty. This fills ONE of each the way a careful operator would:
 *
 *   - Brasseries du Cameroun SA: legal name, a buyer to talk to, its address, its two registrations, the
 *     three papers the corridor asks for (scanned and verified), and Arlette as its account manager.
 *   - Maersk Cameroun: the same for a supplier, plus the bank account it is paid on.
 *   - Mbanga Fruits & Légumes SARL, an invented client still in Draft with its papers missing, so the
 *     chapter can show Activate refusing and naming what is missing (decision D2).
 *   - Smart Logistics Sandbox SARL: its VAT registration and a primary bank account (Tax & Jurisdiction
 *     and Banking & Treasury were empty).
 *
 * The real company names stay (decision D4); the people and the numbers on them are invented. TEST only,
 * idempotent: a record already filled is left as it is.
 */
async function ensureMasterDataParties(log = console.warn) {
  await newCompanyPartyGrants(log);
  const c = await tenantClient(SLUG, "sandbox");
  const vault = require("../../src/modules/vault/document_vault/document_vault.service");
  const sharp = require("sharp");
  // A plain page standing in for a scan: what a 360 lists is the record, never the picture.
  const scan = async (title, number) => ({
    buffer: await sharp(Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="620" height="877"><rect width="100%" height="100%" fill="#fbfaf7"/>` +
      `<text x="60" y="110" font-family="sans-serif" font-size="26" fill="#222">${title}</text>` +
      `<text x="60" y="160" font-family="sans-serif" font-size="18" fill="#555">${number}</text></svg>`,
    )).png().toBuffer(),
    mimetype: "image/png",
  });
  const types = Object.fromEntries((await c.query("SELECT code, document_type_id, name FROM party_document_type")).rows.map((r) => [r.code, r]));
  // A verified scan on file, through the vault's own upload so the hash is the stored master's.
  async function paper(kind, partyId, code, number, issuedOn, expiresOn, authority) {
    const table = `${kind}_document`;
    const pk = `${kind}_id`;
    const had = await c.query(`SELECT 1 FROM ${table} WHERE ${pk} = $1 AND document_type_id = $2`, [partyId, types[code].document_type_id]);
    if (had.rows[0]) return;
    const doc = await vault.createDocument(c, {
      file: await scan(types[code].name, number),
      entityRef: `${kind}:${partyId}`, docType: kind === "client" ? "CLIENT_DOCUMENT" : "SUPPLIER_DOCUMENT",
      originalName: `${code.toLowerCase()}.png`, title: types[code].name, expiresOn,
      ...(kind === "client" ? { clientId: partyId } : { supplierId: partyId }),
      slug: SLUG, actor: {},
    });
    await c.query(
      `INSERT INTO ${table} (${pk}, document_type_id, document_number, issuing_authority, issued_on, expires_on,
                             vault_id, scan_status, verification_status, verified_at, content_hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'VERIFIED','VERIFIED',now(),$8)`,
      [partyId, types[code].document_type_id, number, authority, issuedOn, expiresOn, doc.doc_id, doc.content_hash],
    );
  }
  try {
    // ── The client ────────────────────────────────────────────────────────────
    const cl = (await c.query("SELECT client_id, legal_name FROM client_master WHERE ref = 'SBX-CL-0001'")).rows[0];
    if (cl && !cl.legal_name) {
      await c.query(
        `UPDATE client_master SET legal_name = 'Société Anonyme des Brasseries du Cameroun', trading_name = 'Brasseries du Cameroun',
                rccm = 'RC/DLA/1948/B/0012', email = 'achats@brasseries-cm.example', phone = '+237 233 42 20 00',
                address = 'Rue Prince Bell, Bassa', city = 'Douala', country_code = 'CM', industry = 'Brewing and beverages',
                default_currency = 'XAF', preferred_language = 'fr', verification_status = 'VERIFIED', compliance_state = 'OK',
                updated_at = now()
          WHERE client_id = $1`, [cl.client_id]);
      await c.query(`INSERT INTO client_contact (client_id, name, title, email, phone, role_tags, is_primary, language)
                     VALUES ($1,'Hervé Kamga','Responsable Achats','h.kamga@brasseries-cm.example','+237 677 21 43 65','{BILLING,OPERATIONS}',true,'fr')`, [cl.client_id]);
      await c.query(`INSERT INTO client_address (client_id, type, line1, line2, city, region, country_code, po_box, is_primary)
                     VALUES ($1,'BILLING','Rue Prince Bell','Bassa, zone industrielle','Douala','Littoral','CM','BP 4036',true)`, [cl.client_id]);
      await c.query(`INSERT INTO party_registration (client_id, country_code, kind, number, issuing_authority, issued_on, verified, verified_at)
                     VALUES ($1,'CM','NIU','M0100CL0001','Direction Générale des Impôts','2003-05-12',true,now()),
                            ($1,'CM','RCCM','RC/DLA/1948/B/0012','Greffe du Tribunal de Première Instance de Douala','1948-11-02',true,now())`, [cl.client_id]);
      await paper("client", cl.client_id, "BUSINESS_LICENSE", "RC/DLA/1948/B/0012", "2025-07-01", "2028-06-30", "Greffe du Tribunal de Première Instance de Douala");
      await paper("client", cl.client_id, "FISCAL_COMPLIANCE", "ACF/DGI/2026/08812", "2026-10-01", "2027-03-31", "Direction Générale des Impôts");
      await paper("client", cl.client_id, "TAXPAYER_CARD", "M0100CL0001", "2003-05-12", null, "Direction Générale des Impôts");
      log("parties: Brasseries du Cameroun SA, complete");
    }
    // ── A client still in Draft, its papers missing ───────────────────────────
    const draft = (await c.query("SELECT 1 FROM client_master WHERE ref = 'SBX-CL-0007'")).rows[0];
    if (!draft) {
      const ent = (await c.query("SELECT entity_id FROM corporate_entity WHERE code = 'SBX'")).rows[0];
      await c.query(
        `INSERT INTO client_master (ref, entity_id, name, niu, payment_terms_days, credit_limit, registration_status, country_code, city, email, default_currency)
         VALUES ('SBX-CL-0007',$1,'Mbanga Fruits & Légumes SARL','M0423MFL0007',30,5000000,'DRAFT','CM','Mbanga','contact@mbanga-fruits.example','XAF')`,
        [ent.entity_id]);
      log("parties: Mbanga Fruits & Légumes SARL, a draft");
    }
    // ── The supplier ──────────────────────────────────────────────────────────
    const su = (await c.query("SELECT supplier_id, legal_name FROM supplier_master WHERE ref = 'SBX-SS-0001'")).rows[0];
    if (su && !su.legal_name) {
      await c.query(
        `UPDATE supplier_master SET legal_name = 'Maersk Cameroun SA', trading_name = 'Maersk', niu = 'M0198MSK0001',
                rccm = 'RC/DLA/1998/B/0331', email = 'cm.import@maersk-cm.example',
                address = 'Boulevard de la Liberté, Akwa', city = 'Douala', country_code = 'CM', industry = 'Shipping line',
                default_currency = 'XAF', verification_status = 'VERIFIED', avl_status = 'APPROVED', compliance_state = 'OK', updated_at = now()
          WHERE supplier_id = $1`, [su.supplier_id]);
      await c.query(`INSERT INTO supplier_contact (supplier_id, name, title, email, phone, is_primary, language)
                     VALUES ($1,'Prisca Ewane','Customer Service Lead','p.ewane@maersk-cm.example','+237 699 87 65 43',true,'en')`, [su.supplier_id]);
      await c.query(`INSERT INTO supplier_address (supplier_id, type, line1, line2, city, region, country_code, po_box, is_primary)
                     VALUES ($1,'REGISTERED','Boulevard de la Liberté','Immeuble Victoria, 4e étage','Douala','Littoral','CM','BP 12755',true)`, [su.supplier_id]);
      await c.query(`INSERT INTO supplier_bank_account (supplier_id, beneficiary_name, bank_name, branch, account_number, swift_bic, currency, is_primary, is_verified, verified_at)
                     VALUES ($1,'Maersk Cameroun SA','Société Générale Cameroun','Douala Akwa','10003 00100 05012345678 41','SGCMCMCX','XAF',true,true,now())`, [su.supplier_id]);
      await c.query(`INSERT INTO party_registration (supplier_id, country_code, kind, number, issuing_authority, issued_on, verified, verified_at)
                     VALUES ($1,'CM','NIU','M0198MSK0001','Direction Générale des Impôts','1998-06-02',true,now()),
                            ($1,'CM','RCCM','RC/DLA/1998/B/0331','Greffe du Tribunal de Première Instance de Douala','1998-05-20',true,now())`, [su.supplier_id]);
      await paper("supplier", su.supplier_id, "BUSINESS_LICENSE", "RC/DLA/1998/B/0331", "2025-09-01", "2028-08-31", "Greffe du Tribunal de Première Instance de Douala");
      await paper("supplier", su.supplier_id, "TAXPAYER_CARD", "M0198MSK0001", "1998-06-02", null, "Direction Générale des Impôts");
      log("parties: Maersk Cameroun, complete");
    }
    // ── The company's tax registration and its primary bank account ──────────
    const ent = (await c.query("SELECT entity_id FROM corporate_entity WHERE code = 'SBX'")).rows[0];
    if (ent) {
      const tax = (await c.query("SELECT 1 FROM entity_tax_registration WHERE entity_id = $1", [ent.entity_id])).rows[0];
      if (!tax) {
        const jur = (await c.query("SELECT jurisdiction_id FROM tax_jurisdiction WHERE country_code = 'CM' ORDER BY name LIMIT 1")).rows[0];
        await c.query(
          `INSERT INTO entity_tax_registration (entity_id, jurisdiction_id, country_code, tax_kind, tax_number, regime, filing_frequency,
                                                filing_due_day, currency, is_withholding_agent, registered_on, is_primary)
           VALUES ($1,$2,'CM','VAT','M0209SBX0001','Réel','MONTHLY',15,'XAF',true,'2019-03-20',true)`,
          [ent.entity_id, jur ? jur.jurisdiction_id : null]);
        log("parties: Smart Logistics Sandbox SARL, VAT registration");
      }
      // Its papers: articles with no expiry, and a tax clearance that runs out in the new year, so Renewals has
      // something approaching on the pictures' day (01/12/2026, 40 days out).
      const entPapers = [
        ["ARTICLES", "Statuts de Smart Logistics Sandbox SARL", "STAT/2019/0314", "Notaire Maître Ekwalla, Douala", "2019-03-01", null],
        ["TAX_CLEARANCE", "Attestation de non-redevance 2026", "ANR/DGI/2026/14402", "Direction Générale des Impôts", "2026-01-10", "2027-01-10"],
      ];
      for (const [code, title, number, authority, issuedOn, expiresOn] of entPapers) {
        const had = await c.query("SELECT 1 FROM entity_document WHERE entity_id = $1 AND document_number = $2", [ent.entity_id, number]);
        if (had.rows[0]) continue;
        const doc = await vault.createDocument(c, {
          file: await scan(title, number), entityRef: `entity:${ent.entity_id}`, docType: "ENTITY_DOCUMENT",
          originalName: `${code.toLowerCase()}.png`, title, expiresOn, slug: SLUG, actor: {},
        });
        await c.query(
          `INSERT INTO entity_document (entity_id, document_type_id, title, document_number, issuing_authority, issued_on, expires_on,
                                        country_code, vault_id, scan_status, verification_status, verified_at, content_hash)
           VALUES ($1,$2,$3,$4,$5,$6,$7,'CM',$8,'VERIFIED','VERIFIED',now(),$9)`,
          [ent.entity_id, types[code].document_type_id, title, number, authority, issuedOn, expiresOn, doc.doc_id, doc.content_hash]);
      }
      // The filing calendar its VAT registration owes, as of the pictures' day (it is otherwise made overnight).
      await require("../../src/modules/master/corporate_entity/corporate_entity.tax-calendar")
        .generateForEntity(c, ent.entity_id, { today: WORKSPACE_DAY });
      await c.query(
        `UPDATE treasury_account SET bank_name = 'Afriland First Bank', branch = 'Douala Akwa',
                account_number = '10005 00001 01234567801 52', swift_bic = 'CCEICMCX', holder_name = 'Smart Logistics Sandbox SARL'
          WHERE entity_id = $1 AND kind = 'BANK' AND label = 'Afriland First Bank 521-1' AND bank_name IS NULL`,
        [ent.entity_id]);
      await c.query(
        `UPDATE treasury_account SET is_primary = true, show_on_documents = true
          WHERE entity_id = $1 AND kind = 'BANK' AND NOT EXISTS (SELECT 1 FROM treasury_account WHERE entity_id = $1 AND is_primary)
            AND treasury_account_id = (SELECT treasury_account_id FROM treasury_account WHERE entity_id = $1 AND kind = 'BANK' ORDER BY created_at LIMIT 1)`,
        [ent.entity_id]);
    }
  } finally {
    await c.end();
  }
  // LIVE: one client whose credit limit change waits for the CEO, the register's default chain (D1).
  // Only LIVE holds a change for approval; TEST applies it at once.
  const live = await tenantClient(SLUG, "live");
  try {
    const raiser = (await live.query("SELECT user_id FROM app_user WHERE lower(email::text) = $1", [emailOf("josiane")])).rows[0];
    const had = (await live.query("SELECT client_id FROM client_master WHERE legal_name = 'Société Anonyme des Brasseries du Cameroun'")).rows[0];
    if (!had && raiser) {
      const ref = await require("../../src/modules/master/_shared/party-write.service").allocateRef(live, { moduleKey: "MOD-03" });
      const cl = (await live.query(
        `INSERT INTO client_master (ref, name, legal_name, trading_name, niu, rccm, credit_limit, payment_terms_days, city, country_code,
                                    default_currency, phone, registration_status, verification_status, compliance_state, is_active)
         VALUES ($1, 'Brasseries du Cameroun SA', 'Société Anonyme des Brasseries du Cameroun', 'Brasseries du Cameroun', 'M0100CL0001',
                 'RC/DLA/1948/B/0012', 50000000, 30, 'Douala', 'CM', 'XAF', '+237 233 42 20 00', 'ACTIVE', 'VERIFIED', 'OK', true)
         RETURNING client_id`, [ref])).rows[0];
      await require("../../src/modules/master/_shared/change-request.service").raise(live, {
        kind: "client", partyId: cl.client_id, changeType: "CREDIT_LIMIT", payload: { credit_limit: 75000000 },
        reason: "Volumes up for the 2027 brewing season", actor: { user_id: raiser.user_id },
      });
      log("LIVE data: a client credit limit change waiting for approval");
    }
  } finally {
    await live.end();
  }
}

/**
 * Master Data's money screens, made complete enough to photograph (doc/manual/master-data-money.md, audit G-01).
 * The sandbox seed made its three treasury accounts with no category and, for the cash box and the Mobile Money
 * wallet, on ledger codes that are headings nobody can post to (571, 5381). Every chip read (0), every row "—",
 * Readiness asked forever for a category, and the 360 had no statement to show. This puts them as a company
 * that set up its treasury would have them:
 *
 *   - each account in its category, the cash box and the wallet on their own ledger accounts (minted the way
 *     the product mints one), so entries can post to them;
 *   - Afriland First Bank 521-1, the primary account: verified, an opening balance, two signatories (Patrick
 *     alone, Serge jointly above a limit), its RIB and the bank's account letter on file, and a few entries
 *     in November and on the pictures' day;
 *   - MTN Mobile Money: its number, a receipt, and still to be verified, so Verify can be shown;
 *   - the US dollar back in the currencies, if a take deleted it (audit G-02).
 *
 * TEST only, idempotent: what is already there is left as it is.
 */
async function ensureMasterDataMoney(log = console.warn) {
  const c = await tenantClient(SLUG, "sandbox");
  const vault = require("../../src/modules/vault/document_vault/document_vault.service");
  const journal = require("../../src/modules/finance/journal_entry/journal_entry.service");
  const sharp = require("sharp");
  const scan = async (title, number) => ({
    buffer: await sharp(Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="620" height="877"><rect width="100%" height="100%" fill="#fbfaf7"/>` +
      `<text x="60" y="110" font-family="sans-serif" font-size="26" fill="#222">${title}</text>` +
      `<text x="60" y="160" font-family="sans-serif" font-size="18" fill="#555">${number}</text></svg>`,
    )).png().toBuffer(),
    mimetype: "image/png",
  });
  try {
    const ent = (await c.query("SELECT entity_id FROM corporate_entity WHERE code = 'SBX'")).rows[0];
    if (!ent) return;
    const cat = Object.fromEntries((await c.query("SELECT code, treasury_category_id FROM treasury_category")).rows
      .map((r) => [r.code, r.treasury_category_id]));
    const acct = async (label) => (await c.query(
      "SELECT * FROM treasury_account WHERE entity_id = $1 AND label = $2", [ent.entity_id, label])).rows[0];

    // ── Categories, and a ledger account each can post to ──────────────────────
    const leaf = async (code, parent, label) => {
      await c.query(
        `INSERT INTO chart_of_accounts (code, parent_code, label_fr, label_en, class, normal_balance, is_postable,
                                        requires_analytic, entity_id, is_system, is_active)
         VALUES ($1, $2, $3, $3, 5, 'D', true, false, $4, false, true) ON CONFLICT (code) DO NOTHING`,
        [code, parent, label, ent.entity_id]);
    };
    for (const [label, code, coa, parent] of [
      ["Afriland First Bank 521-1", "BANK", "5211", null],
      ["Caisse siège Douala", "CASH", "571101", "571"],
      ["MTN Mobile Money", "MTN_MOMO", "538110", "5381"],
    ]) {
      const a = await acct(label);
      if (!a || a.category_id) continue;
      if (parent) await leaf(coa, parent, label);
      await c.query("UPDATE treasury_account SET category_id = $2, coa_code = $3, updated_at = now() WHERE treasury_account_id = $1",
        [a.treasury_account_id, cat[code], coa]);
      log(`money: ${label} in ${code}, on ${coa}`);
    }

    // ── The primary bank account, complete ─────────────────────────────────────
    const bank = await acct("Afriland First Bank 521-1");
    if (bank && !bank.opening_date) {
      await c.query(
        `UPDATE treasury_account SET iban = 'CM21 10005 00001 01234567801 52', opening_balance = 18500000,
                opening_date = '2026-01-01', statement_day = 31, is_verified = true, verified_at = now(), updated_at = now(),
                -- Verified needs a verifier (chk_treasury_verified_stamped): Serge, who runs Finance.
                verified_by = (SELECT user_id FROM app_user WHERE lower(email::text) = $2)
          WHERE treasury_account_id = $1`, [bank.treasury_account_id, emailOf("serge")]);
      log("money: Afriland First Bank 521-1, verified with its opening balance");
    }
    if (bank && !(await c.query("SELECT 1 FROM treasury_account_signatory WHERE treasury_account_id = $1", [bank.treasury_account_id])).rows[0]) {
      await c.query(
        `INSERT INTO treasury_account_signatory (treasury_account_id, full_name, email, role_title, signatory_type, rule_type,
                                                 limit_amount, currency, effective_from)
         VALUES ($1, $2, $3, $4, 'PRIMARY', 'SINGLE_SIGNATURE', NULL, 'XAF', '2026-01-01'),
                ($1, $5, $6, $7, 'JOINT', 'JOINT_REQUIRED', 5000000, 'XAF', '2026-01-01')`,
        [bank.treasury_account_id, CAST.patrick.full_name, emailOf("patrick"), CAST.patrick.job_title,
          CAST.serge.full_name, emailOf("serge"), CAST.serge.job_title]);
      log("money: Afriland First Bank 521-1, two signatories");
    }
    if (bank) {
      for (const [type, title, number, issued, verified] of [
        ["BANK_RIB", "Relevé d'identité bancaire", "RIB 10005 00001 01234567801 52", "2026-01-05", true],
        ["ACCOUNT_LETTER", "Lettre de confirmation de compte", "AFB/DLA/2026/00417", "2026-01-08", false],
      ]) {
        const had = await c.query("SELECT 1 FROM treasury_account_document WHERE treasury_account_id = $1 AND document_type = $2",
          [bank.treasury_account_id, type]);
        if (had.rows[0]) continue;
        const doc = await vault.createDocument(c, {
          file: await scan(title, number), entityRef: `treasury_account:${bank.treasury_account_id}`, docType: "TREASURY_DOCUMENT",
          originalName: `${type.toLowerCase()}.png`, title, slug: SLUG, actor: {},
        });
        await c.query(
          `INSERT INTO treasury_account_document (treasury_account_id, document_type, title, document_number, vault_id, file_name,
                                                  mime_type, issue_date, is_verified, verified_at)
           VALUES ($1, $2, $3, $4, $5, $6, 'image/png', $7, $8, CASE WHEN $8 THEN now() END)`,
          [bank.treasury_account_id, type, title, number, doc.doc_id, `${type.toLowerCase()}.png`, issued, verified]);
      }
    }

    // ── The wallet's number, left to verify ────────────────────────────────────
    await c.query(
      `UPDATE treasury_account SET momo_number = '+237 677 41 20 58', opening_balance = 0, opening_date = '2026-01-01', updated_at = now()
        WHERE entity_id = $1 AND label = 'MTN Mobile Money' AND momo_number IS NULL`, [ent.entity_id]);
    await c.query(
      `UPDATE treasury_account SET opening_balance = 250000, opening_date = '2026-01-01', updated_at = now()
        WHERE entity_id = $1 AND label = 'Caisse siège Douala' AND opening_date IS NULL`, [ent.entity_id]);

    // ── A few entries, so the statement and the month have something in them ──
    // Entry by entry, so a run stopped halfway finishes the set instead of skipping it.
    const done = new Set((await c.query(
      "SELECT description FROM journal_entry WHERE source_doc_ref LIKE '%GUIDE-TR-%' OR source_doc_ref LIKE 'cash_request:%'")).rows
      .map((r) => r.description));
    if (done.size < 6) {
      /*
       * Money leaves only through a payment request (BUILD_CONVENTIONS §1.1), and the ledger trigger of
       * 15530 refuses anything else, fixtures included. The move to the cash box goes through 585 under
       * the transfer's name, inside class 5; the bank's charge is a payment request recorded after the
       * fact, as Record as Payment makes one at reconciliation.
       */
      const { rows: [charge] } = done.has("Frais de tenue de compte, novembre") ? { rows: [{}] } : await c.query(
        `INSERT INTO cash_request (category, cost_center, overhead_justification, beneficiary, amount, amount_xaf,
                                   disbursed_amount, status, source_kind, is_cash_advance, paid_after_the_fact, paid_on,
                                   treasury_account_id, remarks)
         VALUES ('OVH', 'Banque', 'Frais de tenue de compte, novembre', 'Afriland First Bank', 18500, 18500,
                 18500, 'DISBURSED', 'BANK_CHARGE', false, true, '2026-11-30', $1, 'Prélevé par la banque')
         RETURNING cash_request_id`,
        [bank.treasury_account_id]);
      const entries = [
        ["2026-11-04", "BQ", "GUIDE-TR-001", "Règlement Brasseries du Cameroun, facture SBX-FA-0012", [["5211", 12500000, 0], ["4111", 0, 12500000]]],
        ["2026-11-10", "BQ", "treasury_transfer:GUIDE-TR-002", "Retrait pour la caisse siège", [["585", 500000, 0], ["5211", 0, 500000]]],
        ["2026-11-10", "CA", "treasury_transfer:GUIDE-TR-003", "Approvisionnement caisse siège", [["571101", 500000, 0], ["585", 0, 500000]]],
        ["2026-11-18", "BQ", "GUIDE-TR-004", "Encaissement MTN Mobile Money, client comptoir", [["538110", 750000, 0], ["4111", 0, 750000]]],
        ["2026-11-30", "BQ", `cash_request:${charge.cash_request_id}`, "Frais de tenue de compte, novembre", [["631", 18500, 0], ["5211", 0, 18500]]],
        ["2026-12-01", "BQ", "GUIDE-TR-006", "Règlement CIMENCAM, facture SBX-FA-0015", [["5211", 4200000, 0], ["4111", 0, 4200000]]],
      ];
      for (const [day, code, ref, description, lines] of entries) {
        if (done.has(description)) continue;
        await journal.post(c, {
          journalCode: code, entityId: ent.entity_id, entryDate: day, description, sourceDocRef: ref, source: "HUMAN_MANUAL",
          lines: lines.map(([account_code, debit, credit]) => ({ account_code, debit, credit })), actor: {},
        });
      }
      log(`money: ${entries.length} entries on the treasury accounts`);
    }

    // ── The dollar, if a take deleted it ───────────────────────────────────────
    await c.query(
      `INSERT INTO currency (code, name, symbol, decimals, is_base, is_active)
       VALUES ('USD', 'US Dollar', '$', 2, false, true) ON CONFLICT (code) DO NOTHING`);

    // ── Currencies as a working company sees them ──────────────────────────────
    // The register was added at the start of the year, not on the day of filming.
    await c.query(
      `UPDATE currency SET created_at = '2026-01-05 09:00+01', updated_at = '2026-01-05 09:00+01'
        WHERE created_at > '2026-12-01'`);
    // A week of the nightly feed against the base (stored as the provider gives it:
    // 1 XAF = n of the quote). The euro is at fixed parity and is never synced.
    const FEED = { USD: 1 / 603.4, CNY: 1 / 84.6, NGN: 2.61 };
    const DAYS = ["2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29", "2026-11-30", "2026-12-01"];
    for (const [i, day] of DAYS.entries()) {
      const drift = 1 + ((i % 5) - 2) * 0.0015;
      for (const [quote, rate] of Object.entries(FEED)) {
        await c.query(
          `INSERT INTO fx_rate_daily (base_code, quote_code, rate, as_of_date, source, is_override, fetched_at)
           SELECT 'XAF', $1, $2, $3::date, 'exchangerate-api', false, ($3::date + time '00:00') AT TIME ZONE 'Africa/Douala'
            WHERE NOT EXISTS (SELECT 1 FROM fx_rate_daily WHERE base_code = 'XAF' AND quote_code = $1 AND as_of_date = $3::date)`,
          [quote, (rate * drift).toFixed(10), day]);
      }
    }
    // The last sync is the night's, and it worked: a failed run left by a filming
    // copy with no provider key is not what the company sees.
    await c.query("DELETE FROM fx_sync_run WHERE status = 'error' OR started_at > '2026-12-01 01:00+01'");
    // The video brings the feed up to its own day (resetMasterDataMoneyTakes); the pictures' clock is the 1st.
    await c.query("DELETE FROM fx_rate_daily WHERE base_code = 'XAF' AND source = 'exchangerate-api' AND as_of_date > '2026-12-01'");
    // ...and a rate the video set by hand (and released) is no part of the pictures' day either.
    await c.query("DELETE FROM fx_rate_daily WHERE source = 'manual'");
    await c.query(
      `INSERT INTO fx_sync_run (base_code, trigger, status, updated_count, reason, started_at, finished_at)
       SELECT 'XAF', 'cron', 'ok', 3, 'EUR (BEAC) at fixed parity: not synced', '2026-12-01 00:00:04+01', '2026-12-01 00:00:06+01'
        WHERE NOT EXISTS (SELECT 1 FROM fx_sync_run)`);
  } finally {
    await c.end();
  }
  // LIVE: the company's bank account, its Verify waiting for the CEO on the Treasury chain (decision D2).
  // Made through the product's own service, so the ledger account is minted and the request is a real one.
  const live = await tenantClient(SLUG, "live");
  try {
    const treasury = require("../../src/modules/master/treasury_account/treasury_account.service");
    const raiser = (await live.query("SELECT user_id FROM app_user WHERE lower(email::text) = $1", [emailOf("serge")])).rows[0];
    const ent = (await live.query("SELECT entity_id FROM corporate_entity WHERE is_active ORDER BY created_at LIMIT 1")).rows[0];
    const bankCat = (await live.query("SELECT treasury_category_id FROM treasury_category WHERE code = 'BANK'")).rows[0];
    const had = (await live.query("SELECT 1 FROM treasury_account WHERE label = 'Société Générale Cameroun 521-1'")).rows[0];
    if (!had && raiser && ent && bankCat) {
      const actor = { user_id: raiser.user_id };
      const acc = await treasury.create(live, {
        entityId: ent.entity_id, categoryId: bankCat.treasury_category_id, actor,
        label: "Société Générale Cameroun 521-1", currency: "XAF", bank_name: "Société Générale Cameroun",
        branch: "Douala Joss", account_number: "10003 00200 05023456789 17", swift_bic: "SGCMCMCX",
        holder_name: "Smart Logistics & Services Ltd", opening_balance: 0, opening_date: "2026-12-01",
      });
      await treasury.verify(live, { id: acc.treasury_account_id, actor, env: "live" });
      log("LIVE data: a bank account whose Verify waits for the CEO");
    }
    // Raised the day before the pictures' clock (01/12/2026), not on the day of filming.
    await live.query(
      `UPDATE party_change_request SET requested_at = '2026-11-30 16:20+01', created_at = '2026-11-30 16:20+01'
        WHERE party_kind = 'treasury_account' AND status = 'PENDING' AND requested_at > '2026-12-01'`);
  } finally {
    await live.end();
  }
}

/** The clients the Master Data video adds on camera (Arlette's, and the import's), taken away before a take. */
const MASTER_DATA_TAKE_CLIENTS = [
  "Bonabéri Emballages SARL",
  "Kribi Agro Export SARL", "Edéa Matériaux de Construction SA", "Garoua Textiles SARL", "Bafoussam Café Torréfaction SARL",
];

/**
 * Put Master Data back as `ensureMasterDataParties` left it, so any shot of the Master Data videos can be filmed
 * again on its own (doc/TRAINING_VIDEOS.md §6.32). A take adds a client and imports four, completes and activates
 * the draft, fills the brewer's website, approves the LIVE credit limit, edits the company's headcount and assigns,
 * files and waives its VAT returns. Clients go through the product's own discard (a draft with no history), so
 * their papers, contacts and registrations go with them; the draft is then made again as the ground makes it.
 */
async function resetMasterDataTakes(log = () => {}) {
  const clients = require("../../src/modules/master/client_master/client_master.service");
  const c = await tenantClient(SLUG, "sandbox");
  try {
    const gone = (await c.query(
      `SELECT client_id FROM client_master WHERE ref = 'SBX-CL-0007' OR name = ANY($1) OR legal_name = ANY($1)`,
      [MASTER_DATA_TAKE_CLIENTS])).rows;
    for (const { client_id: id } of gone) {
      // An activated take is a draft again first: discard refuses anything else, by design.
      await c.query("UPDATE client_master SET registration_status = 'DRAFT' WHERE client_id = $1", [id]);
      await clients.discard(c, { id, actor: {} });
    }
    await c.query("UPDATE client_master SET website = NULL WHERE ref = 'SBX-CL-0001'");
    const ent = (await c.query("SELECT entity_id FROM corporate_entity WHERE code = 'SBX'")).rows[0];
    if (ent) {
      await c.query("UPDATE corporate_entity SET headcount = 48 WHERE entity_id = $1", [ent.entity_id]);
      await c.query(
        `UPDATE tax_calendar SET status = 'PENDING', responsible_user_id = NULL, status_reason = NULL, status_changed_by = NULL, status_changed_at = NULL
          WHERE entity_id = $1`, [ent.entity_id]);
    }
    if (gone.length) log(`master data: ${gone.length} clients from earlier takes discarded`);
  } finally {
    await c.end();
  }
  // LIVE: the credit limit change waits for the CEO again.
  const live = await tenantClient(SLUG, "live");
  try {
    const cl = (await live.query("SELECT client_id FROM client_master WHERE legal_name = 'Société Anonyme des Brasseries du Cameroun'")).rows[0];
    const raiser = (await live.query("SELECT user_id FROM app_user WHERE lower(email::text) = $1", [emailOf("josiane")])).rows[0];
    if (cl && raiser) {
      const waiting = (await live.query(
        "SELECT 1 FROM party_change_request WHERE party_id = $1 AND change_type = 'CREDIT_LIMIT' AND status = 'PENDING'", [cl.client_id])).rows[0];
      if (!waiting) {
        await live.query("UPDATE client_master SET credit_limit = 50000000 WHERE client_id = $1", [cl.client_id]);
        await require("../../src/modules/master/_shared/change-request.service").raise(live, {
          kind: "client", partyId: cl.client_id, changeType: "CREDIT_LIMIT", payload: { credit_limit: 75000000 },
          reason: "Volumes up for the 2027 brewing season", actor: { user_id: raiser.user_id },
        });
        log("LIVE data: the credit limit change waits for approval again");
      }
    }
  } finally {
    await live.end();
  }
  await ensureMasterDataParties(log);
}

/**
 * Put Treasury and Currencies back as `ensureMasterDataMoney` left them, so any shot of the Master Data video on
 * money can be filmed again on its own (doc/TRAINING_VIDEOS.md §6.32). A take verifies MTN Mobile Money in TEST,
 * sets a manual dollar rate and releases it, and in LIVE the CEO approves the Verify waiting on the Société
 * Générale account: the wallet is unverified again, manual rates go, and the LIVE Verify is raised again by Serge
 * through the product's own service. A video is filmed on its own day, not on the pictures' 01/12/2026 (§6.25), so
 * the nightly feed is brought up to today, or the screen says the rates may be out of date.
 */
async function resetMasterDataMoneyTakes(log = () => {}) {
  const c = await tenantClient(SLUG, "sandbox");
  try {
    await c.query(
      `UPDATE treasury_account SET is_verified = false, verified_by = NULL, verified_at = NULL, updated_at = now()
        WHERE label = 'MTN Mobile Money' AND is_verified`);
    await c.query("DELETE FROM fx_rate_daily WHERE source = 'manual'");
    const FEED = { USD: 1 / 603.4, CNY: 1 / 84.6, NGN: 2.61 };
    const today = (await c.query("SELECT (now() AT TIME ZONE 'Africa/Douala')::date::text AS d")).rows[0].d;
    const days = (await c.query(
      "SELECT d::date::text AS d FROM generate_series('2026-12-02'::date, $1::date, interval '1 day') d", [today])).rows.map((r) => r.d);
    for (const [i, day] of days.entries()) {
      const drift = 1 + (((i + 3) % 5) - 2) * 0.0015;
      for (const [quote, rate] of Object.entries(FEED)) {
        await c.query(
          `INSERT INTO fx_rate_daily (base_code, quote_code, rate, as_of_date, source, is_override, fetched_at)
           SELECT 'XAF', $1, $2, $3::date, 'exchangerate-api', false, ($3::date + time '00:00') AT TIME ZONE 'Africa/Douala'
            WHERE NOT EXISTS (SELECT 1 FROM fx_rate_daily WHERE base_code = 'XAF' AND quote_code = $1 AND as_of_date = $3::date)`,
          [quote, (rate * drift).toFixed(10), day]);
      }
    }
    await c.query("DELETE FROM fx_sync_run WHERE status = 'error'");
    await c.query(
      `INSERT INTO fx_sync_run (base_code, trigger, status, updated_count, reason, started_at, finished_at)
       SELECT 'XAF', 'cron', 'ok', 3, 'EUR (BEAC) at fixed parity: not synced',
              ($1::date + time '00:00:04') AT TIME ZONE 'Africa/Douala', ($1::date + time '00:00:06') AT TIME ZONE 'Africa/Douala'
        WHERE NOT EXISTS (SELECT 1 FROM fx_sync_run WHERE started_at >= ($1::date + time '00:00') AT TIME ZONE 'Africa/Douala')`,
      [today]);
  } finally {
    await c.end();
  }
  const live = await tenantClient(SLUG, "live");
  try {
    const acc = (await live.query("SELECT treasury_account_id, is_verified FROM treasury_account WHERE label = 'Société Générale Cameroun 521-1'")).rows[0];
    const raiser = (await live.query("SELECT user_id FROM app_user WHERE lower(email::text) = $1", [emailOf("serge")])).rows[0];
    if (acc && raiser) {
      const waiting = (await live.query(
        "SELECT 1 FROM party_change_request WHERE party_kind = 'treasury_account' AND party_id = $1 AND status = 'PENDING'",
        [acc.treasury_account_id])).rows[0];
      if (!waiting) {
        await live.query(
          "UPDATE treasury_account SET is_verified = false, verified_by = NULL, verified_at = NULL WHERE treasury_account_id = $1",
          [acc.treasury_account_id]);
        await require("../../src/modules/master/treasury_account/treasury_account.service")
          .verify(live, { id: acc.treasury_account_id, actor: { user_id: raiser.user_id }, env: "live" });
        log("LIVE data: the Société Générale Verify waits for the CEO again");
      }
    }
  } finally {
    await live.end();
  }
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
  // The letterhead of an email links to the site first: the invitation is the link that carries a token.
  const link = /href="([^"]+[?&]token=[^"]+)"/.exec(caught.html)[1];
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
      // The sweep that tells somebody a task is late goes by this machine's date, which is after the pictures':
      // every task here is marked as told already, so nobody's bell fills with alerts from a day that has not come.
      await client.query("UPDATE task SET overdue_told_for = due_at WHERE due_at IS NOT NULL AND overdue_told_for IS DISTINCT FROM due_at");
      await client.query("DELETE FROM notification WHERE event_type_key = 'task.overdue'");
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
      // Attendance is ONE clock, the same in Live and Test (attendance.env `oneClock`, 15 Dec 2026): every
      // attendance screen reads LIVE, so the month is written there.
      const live = await tenantClient(SLUG, "live");
      try {
        await live.query(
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
      } finally {
        await live.end();
      }
    }
  } finally {
    emailService.send = realSend;
    await client.end();
  }
}

/** `iso` (YYYY-MM-DD) moved by `n` days. */
const plusDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
/** The working day (Monday to Friday) on or before `iso`. */
function weekdayOnOrBefore(iso) {
  let d = iso;
  while ([0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay())) d = plusDays(d, -1);
  return d;
}
/** "Wednesday 2 December", as a person writes a day in a letter. */
function spokenDay(iso) {
  const d = new Date(`${iso}T00:00:00Z`);
  return `${d.toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" })} ${d.getUTCDate()} ${d.toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" })}`;
}

/**
 * The day of the late arrival HR asks Brice about (ensureMyHrData), a working day about a week before `day`.
 * The scene reads it too, so the narration and the query agree.
 */
const lateDay = (day) => weekdayOnOrBefore(plusDays(day, -6));

/**
 * The rest of Brice's HR record in TEST, so every tab of My HR has something true to show
 * (doc/manual/my-workspace.md, My HR): what the working week (ensureWorkspaceData) does not give him.
 *
 *   - attendance from the first of this month to yesterday, with the late arrival below;
 *   - a query from HR about that late arrival, waiting for his answer (Waiting on You, Discipline);
 *   - this year's appraisal round, released, his manager's ratings waiting for his answer (Reviews);
 *   - his employment contract, signed when he was hired, and an amendment raising his pay from January,
 *     issued and waiting for his signature (Contracts);
 *   - a salary advance HR agreed in the autumn, half repaid (Advances and Deductions, Advance Owed);
 *   - August's leave counted as taken in the ledger, so the balance and his requests agree.
 *
 * Through the product's own services wherever one exists (the query, the round, its ratings and release, the
 * contracts and their numbers, the advance), so the notifications they send are the ones a person would get;
 * written as the sample data writes them where none does (a month of attendance, a repayment taken by payroll).
 * What it notified arrived yesterday and is unread. Brice has no signature: the video draws it.
 *
 * Loaded once (a TEST where Brice has a query is left alone); the attendance is topped up to yesterday on every
 * run, so a retake tomorrow still has this month. Nothing is mailed. Returns { lateDay }.
 */
async function ensureMyHrData(log = console.warn, { day = WORKSPACE_DAY } = {}) {
  const emailService = require("../../src/services/email.service");
  const client = await tenantClient(SLUG, "sandbox");
  const realSend = emailService.send;
  emailService.send = async () => ({ suppressed: true });
  const late = lateDay(day);
  try {
    const who = async (key) => (await client.query(
      "SELECT u.user_id, u.email, u.full_name, u.employee_id, e.entity_id FROM app_user u LEFT JOIN employee e ON e.employee_id = u.employee_id WHERE lower(u.email::text) = lower($1)",
      [emailOf(key)],
    )).rows[0];
    const brice = await who("brice");
    const nadege = await who("nadege");
    const patrick = await who("patrick");
    if (!brice || !brice.employee_id) throw new Error(`${emailOf("brice")} is not in TEST with an employee record: run the prepare step first.`);

    // Attendance is ONE clock, the same in Live and Test (attendance.env `oneClock`, 15 Dec 2026): every
    // attendance screen reads LIVE, so his month, its punches and the port's geofence are written there.
    // The employee is the same record in both (identity is shared, ensureCast makes it in LIVE).
    const live = await tenantClient(SLUG, "live");
    const liveEntity = (await live.query("SELECT entity_id FROM employee WHERE employee_id = $1", [brice.employee_id])).rows[0]?.entity_id;
    if (!liveEntity) throw new Error(`${emailOf("brice")} has no employee record in LIVE: run the prepare step first.`);
    try {
      // His week, as the employee form records it: Monday to Friday, 08:00 to 17:00. Without one the company's
      // calendar decides, and an empty TEST calendar counts Saturday as owed.
      const week = require("@praxis/shared").workSchedule.defaultSchedule();
      for (const d of week.days) Object.assign(d, { start: "08:00", end: "17:00" });
      for (const c of [client, live]) {
        await c.query("UPDATE employee SET work_schedule = $2::jsonb WHERE employee_id = $1 AND work_schedule IS NULL", [brice.employee_id, JSON.stringify(week)]);
      }

      // Attendance, the month yesterday is in, up to yesterday (a run on the 1st still shows a full month): present at 07:5x, gone at 17:10, late once (the query's day).
      await live.query(
        `INSERT INTO attendance_day (employee_id, work_date, status, expected_start_time, grace_minutes, first_clock_in_at, last_clock_out_at, minutes_late)
         SELECT $1, d::date, 'PRESENT', '08:00', 10,
                (d::date + time '07:48' + (extract(day FROM d)::int % 9) * interval '1 minute') AT TIME ZONE 'Africa/Douala',
                (d::date + time '17:10') AT TIME ZONE 'Africa/Douala', 0
           FROM generate_series(least(date_trunc('month', $2::date - 1), $3::date), $2::date - 1, interval '1 day') d
          WHERE extract(isodow FROM d) < 6
         ON CONFLICT DO NOTHING`,
        [brice.employee_id, day, late],
      );
      await live.query(
        `UPDATE attendance_day SET status = 'LATE', minutes_late = 46,
                first_clock_in_at = ($2::date + time '08:46') AT TIME ZONE 'Africa/Douala'
          WHERE employee_id = $1 AND work_date = $2::date`,
        [brice.employee_id, late],
      );
      // The clock-ins behind those days, at the port. Attendance counts a day as expected only from the first
      // real clock-in of the company (attendance.calendar trackingStarts), so settled days with no punches left
      // My HR's "Attendance This Month" a dash and every absence uncounted.
      await live.query(
        `INSERT INTO work_site (entity_id, name, latitude, longitude, radius_m, is_active)
         SELECT $1, 'Douala Port', 4.0450, 9.6930, 600, true
          WHERE NOT EXISTS (SELECT 1 FROM work_site WHERE entity_id = $1 AND name = 'Douala Port')`,
        [liveEntity],
      );
      await live.query(
        `INSERT INTO attendance_log (employee_id, clock_in_at, clock_out_at, latitude, longitude, accuracy_m, work_site_id,
                                     distance_m, within_geofence, geo_label, out_latitude, out_longitude, out_within_geofence,
                                     out_geo_label, location_source, received_at)
         SELECT d.employee_id, d.first_clock_in_at, d.last_clock_out_at,
                4.0450 + (extract(day FROM d.work_date)::int % 7) * 0.0002, 9.6930 + (extract(day FROM d.work_date)::int % 5) * 0.0002,
                12, s.work_site_id, 40, true, 'Douala Port', 4.0452, 9.6931, true, 'Douala Port', 'gps', d.first_clock_in_at
           FROM attendance_day d
           JOIN work_site s ON s.entity_id = $2 AND s.name = 'Douala Port'
          WHERE d.employee_id = $1 AND d.first_clock_in_at IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM attendance_log l WHERE l.employee_id = d.employee_id AND l.clock_in_at = d.first_clock_in_at)`,
        [brice.employee_id, liveEntity],
      );
      // Each day points at its punch, as the reconciler leaves it: the day's On Site pill is read through that link.
      await live.query(
        `UPDATE attendance_day d SET attendance_id = l.attendance_id
           FROM attendance_log l
          WHERE d.employee_id = $1 AND d.attendance_id IS NULL AND l.employee_id = d.employee_id AND l.clock_in_at = d.first_clock_in_at`,
        [brice.employee_id],
      );
    } finally {
      await live.end();
    }

    // August's leave, taken, in the ledger the balance is read from. Before the early return below,
    // and idempotent: a copy grounded before this row existed has Brice's HR record already, and
    // stopping there left its balance reading "0 taken" beside a 5-day leave marked TAKEN.
    const annual = (await client.query("SELECT leave_type_id FROM leave_type WHERE code = 'ANNUAL'")).rows[0];
    if (annual) {
      await client.query(
        `INSERT INTO leave_ledger (employee_id, leave_type_id, period_year, period_month, kind, days, note)
         SELECT $1, $2, 2026, 8, 'TAKEN', -5, 'Family visit in Bafoussam'
          WHERE NOT EXISTS (SELECT 1 FROM leave_ledger WHERE employee_id = $1 AND kind = 'TAKEN' AND period_year = 2026 AND period_month = 8)`,
        [brice.employee_id, annual.leave_type_id],
      );
    }

    const seeded = await client.query("SELECT 1 FROM hr_query WHERE employee_id = $1 LIMIT 1", [brice.employee_id]);
    if (seeded.rows[0]) return { lateDay: late };
    log("TEST data: Brice's HR record (a query, a review, contracts, an advance)");
    const since = (await client.query("SELECT clock_timestamp() AS t")).rows[0].t;
    const hr = { user_id: patrick.user_id, email: patrick.email };
    const year = Number(day.slice(0, 4));

    // The query: the late arrival, answer within two days.
    await require("../../src/modules/hr/hr_query/hr_query.service").create(client, {
      data: {
        employee_id: brice.employee_id,
        subject: `Late arrival on ${spokenDay(late)}`,
        body: `You clocked in at 08:46 on ${spokenDay(late)}, 46 minutes after the start of your day, and no reason was recorded. Please explain what happened.`,
        severity: "INFO", source: "MANUAL", work_date: late, minutes_late: 46,
        due_at: new Date(Date.parse(`${plusDays(day, 2)}T16:00:00Z`)).toISOString(),
      },
      actor: hr,
    });

    // This year's review: three KPIs, rated by Brice while the round was open, then by Nadège, then released.
    const round = require("../../src/modules/hr/appraisal/appraisal.round");
    const review = require("../../src/modules/hr/appraisal/appraisal.review");
    const { cycle } = await round.createRound(client, {
      data: { name: `Annual review ${year}`, starts_on: `${year}-01-01`, ends_on: `${year}-12-31`, scope: { mode: "people", employee_ids: [brice.employee_id] } },
      actor: hr,
    });
    // A round starts with the KPIs of his role or of the company (KPI templates): his own three replace them,
    // or his weights add up to 200 and scoring is refused.
    for (const t of (await client.query("SELECT kpi_target_id FROM kpi_target WHERE appraisal_cycle_id = $1 AND employee_id = $2", [cycle.appraisal_cycle_id, brice.employee_id])).rows) {
      await round.removeTarget(client, { id: t.kpi_target_id, actor: hr });
    }
    const kpis = [
      ["Import files cleared within five days of arrival", 90, 40, [4, "Two files waited on the port in March."], [4, "Steady all year."]],
      ["Delivery orders collected before the vessel berths", 95, 30, [4, "Late only when the line was."], [3.5, "Watch the reefers: three came late."]],
      ["Customs declarations filed without correction", 98, 30, [3, "Two corrections in June."], [4, "Better than he says."]],
    ];
    const lines = [];
    for (const [metric, target, weight, self, manager] of kpis) {
      const t = await round.addTarget(client, { cycleId: cycle.appraisal_cycle_id, employeeId: brice.employee_id, data: { metric, target_value: target, weight, scale_max: 5 }, actor: hr });
      const a = (await client.query("SELECT appraisal_id FROM appraisal WHERE kpi_target_id = $1", [t.kpi_target_id])).rows[0];
      await round.selfRate(client, { appraisalId: a.appraisal_id, rating: self[0], note: self[1], employeeId: brice.employee_id, actor: { user_id: brice.user_id } });
      lines.push([a.appraisal_id, manager]);
    }
    await review.setCycleStatus(client, { id: cycle.appraisal_cycle_id, status: "SCORING", actor: hr });
    const rev = (await client.query("SELECT appraisal_review_id FROM appraisal_review WHERE appraisal_cycle_id = $1 AND employee_id = $2", [cycle.appraisal_cycle_id, brice.employee_id])).rows[0];
    for (const [appraisalId, [rating, comments]] of lines) {
      await review.rateLine(client, { reviewId: rev.appraisal_review_id, appraisalId, rating, comments, actor: { user_id: nadege.user_id } });
    }
    await review.submitReview(client, { id: rev.appraisal_review_id, managerComment: "A solid year on the import desk. Keep the delivery orders ahead of the vessels.", actor: { user_id: nadege.user_id } });
    await review.setCycleStatus(client, { id: cycle.appraisal_cycle_id, status: "RELEASED", actor: hr });

    // His contracts: the one he was hired on, signed, and an amendment from January, issued for his signature.
    const contracts = require("../../src/modules/hr/hr_contract/hr_contract.service");
    const terms = {
      employee_id: brice.employee_id, job_title: "Import Operations Lead", place_of_work: "Douala Port",
      professional_category: "Category 9, Echelon B", probation_months: 3, notice_days: 30, language: "en",
    };
    const company = { representative_name: patrick.full_name, representative_title: "Managing Director" };
    const hired = await contracts.create(client, {
      data: { ...terms, kind: "EMPLOYMENT", effective_on: "2021-06-14", gross_salary: 850000,
        fields: { ...company, duties: "Run the import desk: customs clearance, delivery orders and the shipping lines." } },
      actor: hr,
    });
    await contracts.setStatus(client, { id: hired.hr_contract_id, status: "ISSUED", actor: hr });
    await contracts.setStatus(client, { id: hired.hr_contract_id, status: "SIGNED", actor: hr });
    await client.query(
      `UPDATE hr_contract SET signed_on = '2021-06-10', signed_by_name = $2, countersigned_by_name = $3,
              fields = jsonb_set(fields, '{contract_date}', '"2021-06-10"'), created_at = '2021-06-07T09:00:00Z'
        WHERE hr_contract_id = $1`,
      [hired.hr_contract_id, brice.full_name, patrick.full_name],
    );
    const raise = await contracts.create(client, {
      data: { ...terms, kind: "AMENDMENT", amends_contract_id: hired.hr_contract_id, effective_on: `${year + 1}-01-01`, gross_salary: 920000, fields: company },
      actor: hr,
    });
    await contracts.setStatus(client, { id: raise.hr_contract_id, status: "ISSUED", actor: hr });

    // An advance HR agreed in the autumn: six months of 50,000, three taken by payroll so far.
    const advances = require("../../src/modules/hr/payroll/salary_advance.service");
    const first = monthBefore(day, 3);
    const adv = await advances.create(client, {
      data: { employee_id: brice.employee_id, entity_id: brice.entity_id, amount: 300000, instalments: 6, first_period_code: first,
        kind: "ADVANCE", reason: "School fees for the new term" },
      actor: hr,
    });
    for (const n of [3, 2, 1]) {
      const period = monthBefore(day, n);
      const run = (await client.query("SELECT payroll_run_id FROM payroll_run WHERE period_code = $1 ORDER BY created_at LIMIT 1", [period])).rows[0];
      await client.query(
        `INSERT INTO salary_advance_repayment (salary_advance_id, period_code, payroll_run_id, amount, status)
         VALUES ($1, $2, $3, 50000, 'APPLIED') ON CONFLICT DO NOTHING`,
        [adv.salary_advance_id, period, run ? run.payroll_run_id : null],
      );
    }
    await client.query(`UPDATE salary_advance SET created_at = ($2 || '-05T10:00:00Z')::timestamptz WHERE salary_advance_id = $1`, [adv.salary_advance_id, monthBefore(day, 4)]);

    // What this sent him arrived yesterday afternoon, and he has not read it yet.
    await client.query(
      `UPDATE notification SET created_at = ($1::date - 1 + time '14:00') AT TIME ZONE 'Africa/Douala' + random() * interval '150 minutes'
        WHERE created_at >= $2`,
      [day, since],
    );
    return { lateDay: late };
  } finally {
    emailService.send = realSend;
    await client.end();
  }
}

/** The reasons the part 2 video types on Brice's leave requests: a retake removes the requests it made, and only those. */
const MY_HR_LEAVE_REASONS = ["End of year with the family", "A wedding in Kribi"];

/** Take away Brice's leave requests with these reasons, and only those: a retake of one shot that types one. */
async function forgetLeaveRequests(reasons) {
  const client = await tenantClient(SLUG, "sandbox");
  try {
    await client.query(
      `DELETE FROM leave_request WHERE reason = ANY($2)
          AND employee_id = (SELECT employee_id FROM app_user WHERE lower(email::text) = lower($1))`,
      [emailOf("brice"), reasons],
    );
  } finally {
    await client.end();
  }
}

/** A one-page PDF reading `title`, for a made-up scan: never a real document. */
function samplePdf(title) {
  const PDFDocument = require("pdfkit");
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 72 });
    const parts = [];
    doc.on("data", (c) => parts.push(c));
    doc.on("end", () => resolve(Buffer.concat(parts)));
    doc.on("error", reject);
    doc.fontSize(22).text(title).moveDown().fontSize(12).text("Sample document for the Help Center. Not a real paper.");
    doc.end();
  });
}

/**
 * Brice's staff papers in TEST, so My HR › Documents has something true to show (doc/manual/my-workspace.md,
 * Documents): his CV, filed and checked by HR when he was hired; a diploma he sent himself, waiting for HR's
 * check; and HR's request for his ID card, with a note and a day to send it by. Through the product's own
 * services (the request, what he sent); the HR filing as the 360's Add Document writes it. Nothing is mailed.
 * Loaded once: a TEST where Brice has a papers request is left alone.
 */
async function ensureMyPapers(log = console.warn, { day = WORKSPACE_DAY } = {}) {
  const emailService = require("../../src/services/email.service");
  const client = await tenantClient(SLUG, "sandbox");
  const realSend = emailService.send;
  emailService.send = async () => ({ suppressed: true });
  try {
    const who = async (key) => (await client.query(
      "SELECT u.user_id, u.email, u.employee_id FROM app_user u WHERE lower(u.email::text) = lower($1)",
      [emailOf(key)],
    )).rows[0];
    const brice = await who("brice");
    const patrick = await who("patrick");
    if (!brice || !brice.employee_id) throw new Error(`${emailOf("brice")} is not in TEST with an employee record: run the prepare step first.`);
    const asked = await client.query("SELECT 1 FROM employee_document_request WHERE employee_id = $1 LIMIT 1", [brice.employee_id]);
    if (asked.rows[0]) return;
    log("TEST data: Brice's staff papers (his CV, a diploma he sent, a request for his ID card)");
    const typeId = async (code) => (await client.query("SELECT document_type_id FROM party_document_type WHERE code = $1 AND applies_to = 'EMPLOYEE'", [code])).rows[0]?.document_type_id;
    const hr = { user_id: patrick.user_id };

    const employees = require("../../src/modules/master/employees/employees.service");
    const cv = await samplePdf("Curriculum vitae: Brice Mbarga");
    const filed = await employees.addDocument(client, {
      id: brice.employee_id, slug: SLUG, actor: hr,
      body: { document_type_code: "EMP_CV", file_data_url: `data:application/pdf;base64,${cv.toString("base64")}`, file_name: "cv-brice-mbarga.pdf" },
    });
    await client.query("UPDATE employee_document SET verification_status = 'VERIFIED', created_at = '2021-06-14T09:00:00Z' WHERE document_id = $1", [filed.document_id]);

    const self = require("../../src/modules/master/employees/employees.papers.self");
    const diploma = await samplePdf("Diploma in Transport and Logistics");
    await self.send(client, {
      employeeId: brice.employee_id, slug: SLUG, actor: { user_id: brice.user_id },
      body: { document_type_id: await typeId("EMP_DIPLOMA") },
      file: { buffer: diploma, mimetype: "application/pdf", originalname: "diploma.pdf" },
    });
    // Sent the day before the filming day, not on the day the ground ran: the screen reads "Sent by you on".
    await client.query(
      "UPDATE employee_document SET created_at = ($2::date - 1) + time '16:20' WHERE employee_id = $1 AND source = 'EMPLOYEE' AND is_active",
      [brice.employee_id, day],
    );

    await require("../../src/modules/master/employees/employees.papers.service").requestDocuments(client, {
      employeeId: brice.employee_id, documentTypeIds: [await typeId("EMP_ID_CARD")],
      note: "Your card on file expired in October. Please send the new one.", dueOn: plusDays(day, 14), actor: hr,
    });
  } finally {
    emailService.send = realSend;
    await client.end();
  }
}

/**
 * Put back what a take of My Workspace part 2 changed for Brice, so the next take starts where the first did:
 * no signature and no name stamp (kept in LIVE, with the person), nothing signed, no proof window open, the query unanswered, no advance request
 * waiting, the review unanswered, the leave requests the video typed gone, his alerts unread and his notification settings the defaults.
 * TEST only, and only Brice's own rows.
 */
async function resetMyHrTakes(log = console.warn, { day = WORKSPACE_DAY } = {}) {
  const client = await tenantClient(SLUG, "sandbox");
  try {
    const brice = (await client.query(
      "SELECT user_id, employee_id FROM app_user WHERE lower(email::text) = lower($1)", [emailOf("brice")],
    )).rows[0];
    if (!brice || !brice.employee_id) throw new Error(`${emailOf("brice")} is not in TEST with an employee record: run the prepare step first.`);
    const u = brice.user_id;
    const e = brice.employee_id;
    await client.query("DELETE FROM document_signature WHERE signer_user_id = $1", [u]);
    await client.query("DELETE FROM signing_window WHERE user_id = $1", [u]);
    await client.query("DELETE FROM salary_advance_request WHERE employee_id = $1 AND salary_advance_id IS NULL", [e]);
    await client.query("DELETE FROM leave_request WHERE employee_id = $1 AND reason = ANY($2)", [e, MY_HR_LEAVE_REASONS]);
    await client.query("UPDATE hr_query SET status = 'OPEN', response = NULL, responded_at = NULL, updated_at = now() WHERE employee_id = $1 AND status = 'RESPONDED'", [e]);
    await client.query(
      `UPDATE appraisal_review SET status = 'SUBMITTED', employee_comment = NULL, responded_at = NULL, updated_at = now()
        WHERE employee_id = $1 AND status IN ('ACKNOWLEDGED', 'DISPUTED')`,
      [e],
    );
    await client.query("UPDATE notification SET read_at = NULL WHERE user_id = $1 AND created_at >= $2::date - 7", [u, day]);
    // Alerts the workspace seed made before tasks.service named a move in words ("TO_DO → DONE"): as it writes them now.
    await client.query(
      `UPDATE notification
          SET body = replace(replace(replace(replace(replace(replace(body,
                     'IN_PROGRESS', 'In Progress'), 'IN_REVIEW', 'In Review'), 'TO_DO', 'To Do'),
                     '→ DONE', '→ Done'), 'DONE →', 'Done →'), 'CANCELLED', 'Cancelled')
        WHERE user_id = $1 AND title = 'A task you follow moved' AND body ~ '(TO_DO|IN_PROGRESS|IN_REVIEW|DONE|CANCELLED)'`,
      [u],
    );
    await client.query("DELETE FROM notification_preference WHERE user_id = $1", [u]);
    await client.query("DELETE FROM notification_interrupt_preference WHERE user_id = $1", [u]);
    // A person's signature and name stamp are kept with their identity, in LIVE whichever mode signed with them.
    const identity = await tenantClient(SLUG, "live");
    try {
      await identity.query("DELETE FROM signature_mark WHERE user_id = $1", [u]);
    } finally {
      await identity.end();
    }
    log("my HR takes reset");
  } finally {
    await client.end();
  }
}

/**
 * Smart Comms for the cast (Smart Comms chapter and videos, 09/12/2026): what a working morning leaves
 * in Chat, Calls, Mail, the Client Inbox and Email Setup, dated around the pictures' 01/12/2026 10:00.
 *
 * Chat, Calls and Mail are the LIVE ones in LIVE and TEST alike (owner, 08/12/2026), so they are written
 * on the live side; the Client Inbox follows the mode, so its messages are written in TEST. Written as
 * rows, not through the services: the services tell people (push, email, the bell) and nothing may leave
 * this machine. Nothing here signs in to a mail server: the mailboxes are marked connected and their
 * mail is laid down as if a sync had brought it. Loaded once: a live side that already has the
 * "Kribi Imports" group is left alone.
 *
 * Josiane, the administrator, is given Approve on Mail, edit on Settings and create on Email Setup as
 * her own extra access, as a tenant would for the person who runs its mail.
 */
const TRUCK_CALL_ID = "5c0a11ed-7e1e-4c00-8a11-0000000c0101";
/**
 * The truck call's summary as the transcription wrote it: what a take that edits and sends it is put back to.
 * Key points are short minutes of what was decided or raised, follow-ups a verb-first action with its owner
 * (CALL-06, owner 17/12/2026), as the summary model now writes them.
 */
const TRUCK_SUMMARY = {
  text: "The telex release for the Kribi container has arrived. A truck is booked for Thursday at 07:00, and the client is to be told the time.",
  keyPoints: [
    { text: "Truck booked with Transports Wouri for Thursday at 07:00.", raised_by: "caller" },
    { text: "The driver must carry the delivery order.", raised_by: "callee" },
  ],
  followUps: (day) => [
    { text: "Send the client the delivery time this morning.", owner: "caller", due: day },
    { text: "Ask Serge to confirm the deposit is in before the truck leaves.", owner: "caller", due: null },
  ],
};

/**
 * The moment the comms morning is "now" for: 10:00 on the day it was loaded for, or wherever a video moved it.
 * The Kribi group is made at 08:30 three days before, so the anchor is read back from it.
 */
async function commsAnchor(c) {
  const { rows } = await c.query(
    "SELECT created_at + interval '3 days 1 hour 30 minutes' AS at FROM comms_group WHERE name = 'Kribi Imports' LIMIT 1",
  );
  return rows[0] ? new Date(rows[0].at) : null;
}

/** The sample conversations of the comms morning: the Kribi group and the five direct ones. */
async function commsGroups(live, people) {
  const { brice, nadege, carine, serge, patrick } = people;
  return (await live.query(
    `SELECT g.group_id FROM comms_group g WHERE g.name = 'Kribi Imports'
     UNION
     SELECT g.group_id FROM comms_group g
       JOIN comms_member x ON x.group_id = g.group_id JOIN comms_member y ON y.group_id = g.group_id
      WHERE g.kind = 'DIRECT' AND (x.user_id, y.user_id) IN (($1::uuid, $2::uuid), ($3::uuid, $1::uuid), ($4::uuid, $1::uuid), ($5::uuid, $2::uuid))`,
    [brice.user_id, nadege.user_id, carine.user_id, serge.user_id, patrick.user_id],
  )).rows.map((r) => r.group_id);
}

/**
 * Move every time of the comms morning (live chat, calls and mail; TEST client messages) so that its
 * 10:00 falls on `anchor`. A picture puts it on 01/12/2026; a video, filmed on the real clock, on a few
 * minutes ago, so "12m" in a list and the times in a conversation agree with the clock on screen.
 */
async function moveCommsMorning(live, people, anchor) {
  const from = await commsAnchor(live);
  if (!from) return;
  const secs = Math.round((anchor.getTime() - from.getTime()) / 1000);
  if (Math.abs(secs) < 30) return;
  const by = (col) => `${col} = ${col} + make_interval(secs => $2)`;
  const groups = await commsGroups(live, people);
  const calls = "SELECT call_id FROM comms_call WHERE group_id = ANY($1)";
  const mail = "SELECT email_connection_id FROM email_connection WHERE imap_host = 'mail.smartls.test'";
  await live.query(`UPDATE comms_group SET ${by("created_at")}, ${by("updated_at")} WHERE group_id = ANY($1)`, [groups, secs]);
  await live.query(`UPDATE comms_member SET ${by("joined_at")}, ${by("last_read_at")}, ${by("last_delivered_at")} WHERE group_id = ANY($1)`, [groups, secs]);
  await live.query(`UPDATE comms_message SET ${by("created_at")} WHERE group_id = ANY($1)`, [groups, secs]);
  await live.query(
    `UPDATE comms_call SET ${["started_at", "connected_at", "ended_at", "created_at", "updated_at", "finalised_at"].map(by).join(", ")} WHERE group_id = ANY($1)`,
    [groups, secs],
  );
  await live.query(`UPDATE comms_call_participant SET ${["state_at", "invited_at", "joined_at", "created_at"].map(by).join(", ")} WHERE call_id IN (${calls})`, [groups, secs]);
  await live.query(`UPDATE comms_call_stay SET ${["in_room_at", "left_at", "created_at"].map(by).join(", ")} WHERE call_id IN (${calls})`, [groups, secs]);
  await live.query(`UPDATE comms_call_summary SET ${by("created_at")}, ${by("updated_at")} WHERE call_id IN (${calls})`, [groups, secs]);
  await live.query(`UPDATE comms_call_transcript SET ${by("created_at")} WHERE call_id IN (${calls})`, [groups, secs]);
  // The follow-up due "this morning" is due on the anchor's day.
  await live.query(
    `UPDATE comms_call_summary SET follow_ups = jsonb_set(follow_ups, '{0,due}', to_jsonb(to_char($2::timestamptz AT TIME ZONE 'Africa/Douala', 'YYYY-MM-DD')))
      WHERE call_id = $1 AND jsonb_array_length(follow_ups) > 0`,
    [TRUCK_CALL_ID, anchor.toISOString()],
  );
  await live.query(
    `UPDATE email_thread SET ${["first_message_at", "last_message_at", "created_at", "updated_at"].map(by).join(", ")}
      WHERE email_connection_id IN (${mail}) AND $1::int IS NOT NULL`,
    [0, secs],
  );
  await live.query(`UPDATE email_message SET ${by("received_at")}, ${by("created_at")} WHERE email_connection_id IN (${mail}) AND $1::int IS NOT NULL`, [0, secs]);
  await live.query(
    `UPDATE email_message_state SET ${by("read_at")}
      WHERE email_message_id IN (SELECT email_message_id FROM email_message WHERE email_connection_id IN (${mail})) AND $1::int IS NOT NULL`,
    [0, secs],
  );
  const test = await tenantClient(SLUG, "sandbox");
  try {
    await test.query(
      `UPDATE client_message SET ${by("created_at")}, ${by("staff_read_at")}
        WHERE created_at >= $1::timestamptz - interval '3 days' AND created_at <= $1::timestamptz AND author_email::text LIKE '%.test'`,
      [from.toISOString(), secs],
    );
  } finally {
    await test.end();
  }
}

/**
 * Take away what a video's takes did to the comms morning, before it is moved again: every message sent
 * after the morning's 10:00 in its conversations (a reply, the posted call summary), a direct
 * conversation Brice opened with Patrick, the call summary back to waiting for review, and the TEST
 * client replies. Mail is read-only in the takes and comes back unread through ensureCommsData.
 */
async function resetCommsTakes(log = console.warn) {
  const live = await tenantClient(SLUG, "live");
  let from = null;
  try {
    const people = {};
    for (const key of ["brice", "nadege", "carine", "serge", "patrick"])
      people[key] = (await live.query("SELECT user_id FROM app_user WHERE lower(email::text) = lower($1)", [emailOf(key)])).rows[0];
    from = await commsAnchor(live);
    if (!from) return;
    const groups = await commsGroups(live, people);
    await live.query("BEGIN");
    await live.query(
      `UPDATE comms_call_summary SET draft_status = 'PENDING_REVIEW', sent_message_id = NULL, update_message_id = NULL, update_available = false,
              summary_text = $2, key_points = $3, follow_ups = $4, language = 'en'
        WHERE call_id = $1`,
      [TRUCK_CALL_ID, TRUCK_SUMMARY.text, JSON.stringify(TRUCK_SUMMARY.keyPoints),
        JSON.stringify(TRUCK_SUMMARY.followUps(new Date(from.getTime() + 3600 * 1000).toISOString().slice(0, 10)))],
    );
    const gone = await live.query("DELETE FROM comms_message WHERE group_id = ANY($1) AND created_at > $2", [groups, from.toISOString()]);
    // Brice and Patrick have no conversation in the morning: one a take started goes, with what is in it.
    const opened = (await live.query(
      `SELECT g.group_id FROM comms_group g
         JOIN comms_member x ON x.group_id = g.group_id AND x.user_id = $1
         JOIN comms_member y ON y.group_id = g.group_id AND y.user_id = $2
        WHERE g.kind = 'DIRECT'`,
      [people.brice.user_id, people.patrick.user_id],
    )).rows.map((r) => r.group_id);
    if (opened.length) {
      await live.query("DELETE FROM comms_message WHERE group_id = ANY($1)", [opened]);
      await live.query("DELETE FROM comms_member WHERE group_id = ANY($1)", [opened]);
      await live.query("DELETE FROM comms_group WHERE group_id = ANY($1)", [opened]);
    }
    await live.query("UPDATE comms_member SET is_muted = false WHERE group_id = ANY($1)", [groups]);
    await live.query("DELETE FROM comms_reaction WHERE message_id IN (SELECT message_id FROM comms_message WHERE group_id = ANY($1))", [groups]);
    // A reply typed and closed is kept as a draft: the morning has none, in Chat or in Mail.
    await live.query("DELETE FROM comms_draft WHERE group_id = ANY($1)", [groups]);
    await live.query("DELETE FROM email_draft WHERE email_connection_id IN (SELECT email_connection_id FROM email_connection WHERE imap_host = 'mail.smartls.test')");
    await live.query("COMMIT");
    log(`comms takes undone: ${gone.rowCount} message(s), ${opened.length} conversation(s)`);
  } catch (e) {
    await live.query("ROLLBACK").catch(() => null);
    throw e;
  } finally {
    await live.end();
  }
  const test = await tenantClient(SLUG, "sandbox");
  try {
    // An answer typed in a take: the morning's own answer is the day before its 10:00.
    // A reply sent from the screen carries its author's user, not an address.
    await test.query("DELETE FROM client_message WHERE direction = 'STAFF' AND created_at > $1", [from.toISOString()]);
  } finally {
    await test.end();
  }
}

/** The task Patrick gave Serge in the comms morning (doc/manual/smart-comms.md, sc-chat-task). */
const CHAT_TASK_ID = "7a5c0000-0000-4000-8000-000000000109";

/** The website request nobody has taken yet, and its lead (doc/manual/smart-comms.md, sc-chat-team-task). */
const TEAM_TASK_ID = "7a5c0000-0000-4000-8000-000000000110";
const TEAM_LEAD_ID = "7a5c0000-0000-4000-8000-000000000111";

/** A fresh direct conversation with one message: the one Praxis wrote, and the live card of its task. */
async function layTaskMessage(live, { from, to, taskId, kind, facts, sentAt, joinedAt, readAt }) {
  const words = require("../../src/modules/dashboard/workspace/task-notice.words");
  const old = (await live.query(
    `SELECT g.group_id FROM comms_group g
       JOIN comms_member x ON x.group_id = g.group_id AND x.user_id = $1
       JOIN comms_member y ON y.group_id = g.group_id AND y.user_id = $2
      WHERE g.kind = 'DIRECT'`,
    [from.user_id, to.user_id],
  )).rows.map((r) => r.group_id);
  if (old.length) {
    await live.query("DELETE FROM comms_message WHERE group_id = ANY($1)", [old]);
    await live.query("DELETE FROM comms_member WHERE group_id = ANY($1)", [old]);
    await live.query("DELETE FROM comms_group WHERE group_id = ANY($1)", [old]);
  }
  const { group_id: groupId } = (await live.query(
    "INSERT INTO comms_group (name, kind, created_by, created_at, updated_at) VALUES ('Direct', 'DIRECT', $1, $2, $2) RETURNING group_id",
    [from.user_id, joinedAt],
  )).rows[0];
  for (const p of [from, to])
    await live.query(
      "INSERT INTO comms_member (group_id, user_id, member_role, joined_at, last_read_at, last_delivered_at) VALUES ($1, $2, $3, $4, $4, $4)",
      [groupId, p.user_id, p === from ? "OWNER" : "MEMBER", readAt],
    );
  const { message_id: messageId } = (await live.query(
    `INSERT INTO comms_message (group_id, sender_user_id, body, auto, created_at, delivery)
     VALUES ($1, $2, $3, $4, $5, 'READ') RETURNING message_id`,
    [groupId, from.user_id, words.say({ kind, facts }, "en"), JSON.stringify({ kind, facts }), sentAt],
  )).rows[0];
  await live.query("INSERT INTO comms_attachment (message_id, attachment_kind, task_id, created_at) VALUES ($1, 'TASK', $2, $3)", [messageId, taskId, sentAt]);
}

/**
 * A request from the website, sent to everyone who works on leads (LED-09): Arlette and Josiane both have it
 * from Patrick at 09:20, and nobody has taken it. In the product's own words (lead.step-words.js,
 * team-task.words.js). Marked as reminded and as told it is late, for the reason below.
 */
async function ensureTeamTask(live, { patrick, arlette, josiane }, at) {
  const steps = require("../../src/modules/sales/lead/lead.step-words");
  const { describe } = require("../../src/modules/dashboard/workspace/team-task.words");
  const lead = { company: "Brasserie du Littoral", contact: "Hervé Moudourou", phone: "+237 699 00 41 27", email: "h.moudourou@littoral-sample.test" };
  const facts = {
    ...lead, service: { en: "Sea Freight", fr: "Fret maritime" }, route: "Antwerp → Douala", lines: [],
    note: "Two 40ft containers of bottling equipment, ready mid January.",
  };
  await live.query("BEGIN");
  try {
    await live.query(
      `INSERT INTO lead (lead_id, company_name, contact_name, phone, email, source, status, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, 'WEBSITE', 'OPEN', $6, $6)
       ON CONFLICT (lead_id) DO UPDATE SET status = 'OPEN', owner_user_id = NULL, created_at = EXCLUDED.created_at, updated_at = EXCLUDED.updated_at`,
      [TEAM_LEAD_ID, lead.company, lead.contact, lead.phone, lead.email, at("09:20")],
    );
    await live.query("DELETE FROM task WHERE entity_type = 'lead' AND entity_id = $1 AND task_id <> $2", [TEAM_LEAD_ID, TEAM_TASK_ID]);
    await live.query(
      `INSERT INTO task (task_id, title, description, status, priority, due_at, overdue_told_for, team_reminded_at, entity_type, entity_id,
                         auto_kind, auto_facts, created_by, created_at, updated_at)
       VALUES ($1, $2, $3, 'TO_DO', 'HIGH', $4, $4, $4, 'lead', $5, 'LEAD_NEW', $6, $7, $8, $8)
       ON CONFLICT (task_id) DO UPDATE SET status = 'TO_DO', assigned_to = NULL, completed_at = NULL, due_at = EXCLUDED.due_at,
         overdue_told_for = EXCLUDED.due_at, team_reminded_at = EXCLUDED.due_at, created_at = EXCLUDED.created_at, updated_at = EXCLUDED.updated_at`,
      [TEAM_TASK_ID, steps.write("ANSWER_WEBSITE_FROM", { company: lead.company }), describe("LEAD_NEW", facts, "en"), at("14:20"),
        TEAM_LEAD_ID, JSON.stringify(facts), patrick.user_id, at("09:20")],
    );
    await live.query("UPDATE lead SET next_step_task_id = $2 WHERE lead_id = $1", [TEAM_LEAD_ID, TEAM_TASK_ID]);
    for (const to of [arlette, josiane]) {
      await live.query("INSERT INTO task_offer (task_id, user_id, created_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING", [TEAM_TASK_ID, to.user_id, at("09:20")]);
      await layTaskMessage(live, {
        from: patrick, to, taskId: TEAM_TASK_ID, kind: "OFFERED", facts: { name: to.full_name.split(" ")[0], from: patrick.full_name },
        sentAt: at("09:20"), joinedAt: at("09:20"), readAt: at("09:21"),
      });
    }
    await live.query("COMMIT");
  } catch (e) {
    await live.query("ROLLBACK").catch(() => null);
    throw e;
  }
}

/**
 * A task given in Chat (LED-09): Patrick gave Serge one at 07:45, so their conversation holds the direct
 * message Praxis wrote in his name with the live card under it. Laid down again at every load, in the
 * product's own words (task-notice.words.js), so its due date and its age follow the anchor. It is marked as
 * already told it is late: the picture's day is behind the real one, and the sweep would write about it.
 */
async function ensureChatTask(live, { patrick, serge }, at) {
  await live.query("BEGIN");
  try {
    await live.query(
      `INSERT INTO task (task_id, title, description, status, priority, due_at, overdue_told_for, assigned_to, assigned_by, created_by, created_at, updated_at)
       VALUES ($1, 'Pay the terminal charges for the Kribi container', 'The truck is booked for Thursday morning.', 'TO_DO', 'HIGH', $2, $2, $3, $4, $4, $5, $5)
       ON CONFLICT (task_id) DO UPDATE SET status = 'TO_DO', due_at = EXCLUDED.due_at, overdue_told_for = EXCLUDED.due_at, created_at = EXCLUDED.created_at, updated_at = EXCLUDED.updated_at`,
      [CHAT_TASK_ID, at("17:00", 1), serge.user_id, patrick.user_id, at("07:45")],
    );
    await layTaskMessage(live, {
      from: patrick, to: serge, taskId: CHAT_TASK_ID, kind: "ASSIGNED", facts: { name: "Serge", from: patrick.full_name },
      sentAt: at("07:45"), joinedAt: at("07:45"), readAt: at("07:46"),
    });
    await live.query("COMMIT");
  } catch (e) {
    await live.query("ROLLBACK").catch(() => null);
    throw e;
  }
}

async function ensureCommsData(log = console.warn, { day = WORKSPACE_DAY, anchor = new Date(`${day}T10:00:00+01:00`) } = {}) {
  // A time of the morning, `hhmm` on the anchor's day (10:00 is the anchor), `offset` days before or after.
  const at = (hhmm, offset = 0) => {
    const [h, m] = hhmm.split(":").map(Number);
    return new Date(anchor.getTime() + ((h * 60 + m - 600) * 60 + offset * 86400) * 1000).toISOString();
  };
  day = new Date(anchor.getTime() + 3600 * 1000).toISOString().slice(0, 10);
  const live = await tenantClient(SLUG, "live");
  const people = {};
  try {
    for (const key of Object.keys(CAST)) {
      const { rows } = await live.query("SELECT user_id, full_name FROM app_user WHERE lower(email::text) = lower($1)", [emailOf(key)]);
      if (!rows[0]) throw new Error(`${emailOf(key)} has no login: run the prepare step first.`);
      people[key] = rows[0];
    }
    const { brice, nadege, carine, serge, patrick, josiane } = people;

    // Josiane's own extra access, on both sides (Email Setup follows the mode).
    for (const schema of ["live", "sandbox"]) {
      await live.query(`SET search_path = ${schema}, public`);
      let role = (await live.query("SELECT role_id FROM role WHERE personal_user_id = $1", [josiane.user_id])).rows[0];
      if (!role) {
        role = (await live.query(
          `INSERT INTO role (code, name, description, is_system, personal_user_id) VALUES ($1, $2, $3, false, $4) RETURNING role_id`,
          [`PERSONAL_${josiane.user_id.replace(/-/g, "").slice(0, 16).toUpperCase()}`, `Own access: ${josiane.full_name}`,
            "Access given to this one person on top of their roles.", josiane.user_id],
        )).rows[0];
      }
      await live.query("INSERT INTO user_role (user_id, role_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [josiane.user_id, role.role_id]);
      for (const [mod, flags] of [["MOD-72", "can_read, can_create, can_update, can_approve"], ["MOD-70", "can_read, can_update"], ["MOD-64S", "can_read, can_create, can_update"]]) {
        const cols = flags.split(", ");
        await live.query(
          `INSERT INTO permission (role_id, module_key, ${flags}) VALUES ($1, $2, ${cols.map(() => "true").join(", ")})
           ON CONFLICT (role_id, module_key) DO UPDATE SET ${cols.map((c) => `${c} = true`).join(", ")}`,
          [role.role_id, mod],
        );
      }
    }
    await live.query("SET search_path = live, public");
    // Who may take emails out as a certified copy (Export on Mail) is a company's own choice: here, Management.
    await live.query("UPDATE permission p SET can_export = true FROM role r WHERE r.role_id = p.role_id AND r.code = 'MANAGEMENT' AND p.module_key = 'MOD-72'");

    const seeded = await live.query("SELECT 1 FROM comms_group WHERE name = 'Kribi Imports' LIMIT 1");
    // Loaded for another moment (pictures are 10:00 on 01/12/2026, a video is filmed on the real clock):
    // move the whole morning, every time in it, so its 10:00 is the anchor asked for.
    if (seeded.rows[0]) await moveCommsMorning(live, people, anchor);
    if (!seeded.rows[0]) {
    log("LIVE data: a morning of chat, calls and mail for the cast");
    await live.query("BEGIN"); // all of it or none, so a failed load is simply run again

    // ── Chat ──
    const group = async (kind, name, creator, members, created) => {
      const g = (await live.query(
        `INSERT INTO comms_group (name, kind, created_by, created_at, updated_at) VALUES ($1, $2, $3, $4, $4) RETURNING group_id`,
        [name, kind, creator.user_id, created],
      )).rows[0];
      for (const m of members)
        await live.query(
          `INSERT INTO comms_member (group_id, user_id, member_role, joined_at, last_read_at, last_delivered_at)
           VALUES ($1, $2, $3, $4, $4, $4)`,
          [g.group_id, m.user_id, m === creator ? "OWNER" : "MEMBER", created],
        );
      return g.group_id;
    };
    const say = async (groupId, who, when, body, replyTo = null) => (await live.query(
      `INSERT INTO comms_message (group_id, sender_user_id, body, created_at, reply_to_message_id, delivery)
       VALUES ($1, $2, $3, $4, $5, 'READ') RETURNING message_id`,
      [groupId, who.user_id, body, when, replyTo],
    )).rows[0].message_id;
    // Everyone has read up to `when`, except who is named in `unreadFor`.
    const readUpTo = async (groupId, when, unreadFor = []) => {
      await live.query("UPDATE comms_member SET last_read_at = $2, last_delivered_at = $2 WHERE group_id = $1", [groupId, when]);
      for (const p of unreadFor) await live.query("UPDATE comms_member SET last_read_at = $3 WHERE group_id = $1 AND user_id = $2", [groupId, p.user_id, at("08:00", -1)]);
    };

    const kribi = await group("DEPARTMENT", "Kribi Imports", brice, [brice, nadege, carine, serge], at("08:30", -3));
    await say(kribi, brice, at("08:05"), "Morning all. Kribi container for today: customs inspection, duties, then the truck.");
    await say(kribi, carine, at("08:12"), "The customs inspection is booked for 11:00 at the terminal.");
    const duty = await say(kribi, serge, at("09:20"), "Duties are paid. The receipt is in the file.");
    await say(kribi, nadege, at("09:41"), "Thanks Serge. Brice, can we deliver on Thursday?", duty);
    await say(kribi, carine, at("09:48"), "If the inspection is clear by noon, yes.");
    await readUpTo(kribi, at("09:48"), [brice]);
    await live.query("UPDATE comms_member SET last_read_at = $3 WHERE group_id = $1 AND user_id = $2", [kribi, brice.user_id, at("09:30")]);
    await live.query("UPDATE comms_member SET is_pinned = true WHERE group_id = $1 AND user_id = $2", [kribi, brice.user_id]);

    const withNadege = await group("DIRECT", "Direct", brice, [brice, nadege], at("09:00", -20));
    await say(withNadege, nadege, at("17:40", -1), "Brice, has the shipping line sent the telex release for the Kribi container?");
    await say(withNadege, brice, at("17:52", -1), "Not yet. I chased them this afternoon, they promise it tomorrow morning.");
    await say(withNadege, nadege, at("08:47"), "Any news on the telex release?");
    await say(withNadege, brice, at("09:05"), "It came in at 9:00. I am booking the truck for Thursday morning.");
    await say(withNadege, nadege, at("09:06"), "Perfect, thank you. Call me when you have the truck.");
    await readUpTo(withNadege, at("09:06"));

    const withCarine = await group("DIRECT", "Direct", carine, [carine, brice], at("09:00", -30));
    await say(withCarine, carine, at("14:10", -1), "Can I take your forklift slot at 15:00? Mine moved to tomorrow.");
    await say(withCarine, brice, at("14:12", -1), "Yes, take it.");
    await readUpTo(withCarine, at("14:12", -1));

    const withSerge = await group("DIRECT", "Direct", serge, [serge, brice], at("09:00", -40));
    await say(withSerge, serge, at("09:25"), "The deposit for the Kribi file is paid. You can release the delivery order.");
    await readUpTo(withSerge, at("09:25"), [brice]);

    const withPatrick = await group("DIRECT", "Direct", patrick, [patrick, nadege], at("09:00", -50));
    await say(withPatrick, patrick, at("07:58"), "Nadège, please send me the week's arrivals before the 10:00 meeting.");
    await say(withPatrick, nadege, at("08:20"), "Sent to your mail just now.");
    await readUpTo(withPatrick, at("08:20"));

    // ── Calls ──
    const call = (groupId, caller, callee, status, start, seconds, extra = {}) => live.query(
      `INSERT INTO comms_call (call_id, group_id, caller_id, callee_id, status, started_at, connected_at, ended_at, duration_seconds,
                               end_reason, transcription_state, summary_language, created_at, updated_at, finalised_at)
       VALUES (COALESCE($12::uuid, gen_random_uuid()), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'en', $5, $5, $11) RETURNING call_id`,
      [groupId, caller.user_id, callee.user_id, status, start,
        seconds !== null ? start : null,
        new Date(new Date(start).getTime() + (seconds || 30) * 1000).toISOString(),
        seconds, extra.end_reason || (status === "ENDED" ? "hangup" : status === "NO_ANSWER" ? "no_answer" : null),
        extra.transcription_state || null, extra.transcription_state ? start : null, extra.id || null],
    ).then((r) => r.rows[0].call_id);

    // A fixed id, so a picture can open this call's record directly (doc/manual/smart-comms.md).
    const truckCall = await call(withNadege, brice, nadege, "ENDED", at("09:12"), 252, { transcription_state: "CERTIFIED", id: TRUCK_CALL_ID });
    const lines = [
      ["caller", "Nadège, the telex release is in. I have a truck from Transports Wouri for Thursday at seven."],
      ["callee", "Good. Make sure the driver has the delivery order, and tell the client the time."],
      ["caller", "I will send the client the time this morning, and the delivery order goes with the driver."],
      ["callee", "And ask Serge to confirm the deposit is in before the truck leaves."],
    ];
    for (const [i, [side, text]] of lines.entries())
      await live.query(
        `INSERT INTO comms_call_transcript (call_id, side, part_index, text, language, provider, certified, created_at)
         VALUES ($1, $2, $3, $4, 'en', 'groq', true, $5)`,
        [truckCall, side, Math.floor(i / 2) + 1, text, at("09:17")],
      );
    await live.query(
      `INSERT INTO comms_call_summary (call_id, summary_text, key_points, follow_ups, language, provenance, draft_status, created_at, updated_at)
       VALUES ($1, $2, $3, $4, 'en', 'groq', 'PENDING_REVIEW', $5, $5)`,
      [truckCall, TRUCK_SUMMARY.text, JSON.stringify(TRUCK_SUMMARY.keyPoints), JSON.stringify(TRUCK_SUMMARY.followUps(day)), at("09:18")],
    );
    await call(withCarine, carine, brice, "NO_ANSWER", at("16:40", -1), null);
    const dutyCall = await call(withSerge, serge, brice, "ENDED", at("11:05", -1), 134, { transcription_state: "CERTIFIED" });
    await live.query(
      `INSERT INTO comms_call_summary (call_id, summary_text, key_points, follow_ups, language, provenance, draft_status, created_at, updated_at)
       VALUES ($1, $2, '[]'::jsonb, '[]'::jsonb, 'en', 'groq', 'SENT', $3, $3)`,
      [dutyCall, "Serge confirmed the customs duties for the Kribi file will be paid this afternoon.", at("11:10", -1)],
    );
    await call(withNadege, nadege, brice, "DECLINED", at("16:05", -2), null, { end_reason: "declined" });

    // ── Mail: Nadège's own mailbox, and the team's operations address ──
    const mailbox = async (email, name, owner, kind, lastSync) => (await live.query(
      `INSERT INTO email_connection (email_address, provider, display_name, imap_host, imap_port, imap_secure, smtp_host, smtp_port,
                                     smtp_secure, auth_user, status, last_sync_at, last_success_at, owner_user_id, is_default, kind,
                                     visibility, created_at, updated_at)
       VALUES ($1::text, 'imap_smtp', $2, 'mail.smartls.test', 993, true, 'mail.smartls.test', 465, true, $1::text, 'CONNECTED', $3, $3, $4, $5, $6, $7, $3, $3)
       RETURNING email_connection_id`,
      [email, name, lastSync, owner ? owner.user_id : null, kind === "PERSONAL", kind, kind === "PERSONAL" ? "PRIVATE" : "TEAM"],
    )).rows[0].email_connection_id;
    const mine = await mailbox(emailOf("nadege"), "Nadège Tchouameni", nadege, "PERSONAL", at("09:55"));
    const ops = await mailbox("operations@smartls.test", "Operations", null, "SHARED", at("09:50"));
    for (const [p, r] of [[nadege, "MANAGER"], [brice, "AGENT"], [carine, "AGENT"], [josiane, "MANAGER"]])
      await live.query(
        "INSERT INTO email_connection_member (email_connection_id, user_id, member_role, granted_by, granted_at) VALUES ($1, $2, $3, $4, $5)",
        [ops, p.user_id, r, josiane.user_id, at("09:00", -10)],
      );
    let n = 0;
    const thread = async (conn, subject, { stream = "HUMAN", reason = null, messages, readBy = [], starredBy = [] }) => {
      n += 1;
      const first = messages[0].at;
      const last = messages[messages.length - 1].at;
      const parts = [...new Set(messages.flatMap((m) => [m.from, ...(m.to ? [m.to] : [])]))];
      const t = (await live.query(
        `INSERT INTO email_thread (email_connection_id, thread_key, subject, participants, message_count, has_attachment, stream,
                                   stream_reason, first_message_at, last_message_at, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, false, $6, $7, $8, $9, $8, $9) RETURNING email_thread_id`,
        [conn, `film-${n}`, subject, parts, messages.length, stream, reason, first, last],
      )).rows[0].email_thread_id;
      for (const [i, m] of messages.entries()) {
        const id = (await live.query(
          `INSERT INTO email_message (email_thread_id, email_connection_id, external_message_id, message_id_header, direction, folder,
                                      provider_folder, from_address, from_name, to_address, subject, body_html, body_text, body_preview,
                                      received_at, created_at, has_attachment, auth_verdict, sent_via, origin_user_id)
           VALUES ($1, $2, $3, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $14, false, $15, $16, $17) RETURNING email_message_id`,
          [t, conn, `<film-${n}-${i}@smartls.test>`, m.out ? "OUT" : "IN", m.out ? "SENT" : m.folder || "INBOX", m.out ? "Sent" : "INBOX",
            m.from, m.fromName, m.to ? [m.to] : null, i ? `Re: ${subject}` : subject,
            m.body.split("\n\n").map((p) => `<p>${p.replace(/\n/g, "<br>")}</p>`).join(""), m.body, m.body.slice(0, 140), m.at,
            m.out ? null : m.verdict || "VERIFIED", m.out ? "PRAXIS" : null, m.out ? nadege.user_id : null],
        )).rows[0].email_message_id;
        for (const p of readBy) await live.query("INSERT INTO email_message_state (email_message_id, user_id, is_read, read_at) VALUES ($1, $2, true, $3) ON CONFLICT DO NOTHING", [id, p.user_id, m.at]);
        if (i === messages.length - 1)
          for (const p of starredBy) await live.query(
            "INSERT INTO email_message_state (email_message_id, user_id, is_read, is_starred) VALUES ($1, $2, true, true) ON CONFLICT (email_message_id, user_id) DO UPDATE SET is_starred = true",
            [id, p.user_id],
          );
      }
      return t;
    };
    const client = "Estelle Ngo Bikai";
    const clientAt = "estelle.ngobikai@mont-febe.test";
    await thread(mine, "Deposit invoice: please confirm before Friday", { messages: [
      { from: clientAt, fromName: client, to: emailOf("nadege"), at: at("09:32"),
        body: "Good morning Nadège,\n\nWe have received the deposit invoice for the Kribi container. Can you confirm the amount of 3 781 500 XAF before Friday, so that our finance team can pay it?\n\nThank you,\nEstelle Ngo Bikai\nPurchasing, Brasseries Mont Fébé" },
    ] });
    await thread(mine, "Container pickup confirmed: Douala to Bassa", { readBy: [nadege], starredBy: [nadege], messages: [
      { from: "operations@transit-wouri.test", fromName: "Transit Wouri", to: emailOf("nadege"), at: at("08:15"),
        body: "Hello,\n\nWe confirm the pickup of container MSCU4471820 on Thursday at 07:00 at the Douala terminal, for delivery to Bassa.\n\nThe driver will carry the delivery order.\n\nTransit Wouri, Operations" },
    ] });
    await thread(mine, "Kribi container: telex release", { readBy: [nadege], messages: [
      { out: true, from: emailOf("nadege"), fromName: "Nadège Tchouameni", to: "docs@oceanline.test", at: at("16:20", -1),
        body: "Hello,\n\nCould you send the telex release for the Kribi container today? Our client wants to collect on Thursday.\n\nBest regards,\nNadège Tchouameni" },
      { from: "docs@oceanline.test", fromName: "Ocean Line Documentation", to: emailOf("nadege"), at: at("08:58"),
        body: "Dear Nadège,\n\nPlease find the telex release confirmed for the container. It is effective at the terminal from today.\n\nOcean Line Documentation" },
    ] });
    await thread(mine, "Customs declaration DLA-IMP-2026-0142: documents received", { readBy: [nadege], messages: [
      { from: "declarations@customs-broker.test", fromName: "Customs Broker Desk", to: emailOf("nadege"), at: at("15:02", -1),
        body: "Good afternoon,\n\nWe have received the commercial invoice and the packing list for declaration DLA-IMP-2026-0142. The inspection is booked for tomorrow at 11:00.\n\nCustoms Broker Desk" },
    ] });
    await thread(mine, "Vessel arrival notice: MSC KRIBI, ETA 03/12/2026", { stream: "SYSTEM", reason: "The sending system marked it as automated.", messages: [
      { from: "no-reply@carrier-notices.test", fromName: "Carrier Notices", to: emailOf("nadege"), at: at("06:00"),
        body: "Automated notice. Vessel MSC KRIBI, voyage 248E, is expected at Douala on 03/12/2026 at 14:00." },
    ] });
    await thread(mine, "Week's arrivals", { readBy: [nadege], messages: [
      { out: true, from: emailOf("nadege"), fromName: "Nadège Tchouameni", to: emailOf("patrick"), at: at("08:19"),
        body: "Patrick,\n\nHere are this week's arrivals: two containers at Douala on Wednesday and the Kribi container on Thursday.\n\nNadège" },
    ] });
    await thread(ops, "Booking request: two 40ft containers to Ngaoundéré", { messages: [
      { from: "logistics@sodecoton-sample.test", fromName: "Paul Abanda", to: "operations@smartls.test", at: at("09:10"),
        body: "Hello,\n\nWe need two 40ft containers moved from Douala to Ngaoundéré next week. Can you send us a quote?\n\nPaul Abanda" },
    ] });
    await live.query("COMMIT");
    }
    await ensureChatTask(live, people, at);
    await ensureTeamTask(live, people, at);
    // A picture taken earlier opened these conversations and that mail, which read them; put back
    // what is unread at 10:00, so every retake shows the same morning.
    const pair = async (a, b) => (await live.query(
      `SELECT g.group_id FROM comms_group g
         JOIN comms_member x ON x.group_id = g.group_id AND x.user_id = $1
         JOIN comms_member y ON y.group_id = g.group_id AND y.user_id = $2
        WHERE g.kind = 'DIRECT' LIMIT 1`, [a.user_id, b.user_id])).rows[0].group_id;
    const unread = (groupId, who, since) => live.query("UPDATE comms_member SET last_read_at = $3 WHERE group_id = $1 AND user_id = $2", [groupId, who.user_id, since]);
    // A team mailbox's mail is seen by everyone it is shared with: the product writes its threads as TEAM
    // (triage/visibility.initialFor), and a thread laid down here took the column's default, PRIVATE.
    await live.query("UPDATE email_thread SET visibility = 'TEAM' WHERE visibility = 'PRIVATE' AND email_connection_id IN (SELECT email_connection_id FROM email_connection WHERE imap_host = 'mail.smartls.test' AND kind = 'SHARED')");
    // The folders a first sync would have found, so the folder rail is not empty.
    for (const address of [emailOf("nadege"), "operations@smartls.test"])
      for (const [canonical, pathName] of [["INBOX", "INBOX"], ["SENT", "Sent"], ["DRAFTS", "Drafts"], ["ARCHIVE", "Archive"], ["SPAM", "Junk"], ["TRASH", "Trash"]])
        await live.query(
          `INSERT INTO email_folder (email_connection_id, canonical, provider_path, display_name, is_syncable, last_sync_at)
           SELECT email_connection_id, $2, $3, $3, true, last_sync_at FROM email_connection WHERE email_address = $1::text
           ON CONFLICT DO NOTHING`,
          [address, canonical, pathName],
        );
    const kribiId = (await live.query("SELECT group_id FROM comms_group WHERE name = 'Kribi Imports' LIMIT 1")).rows[0].group_id;
    await unread(kribiId, brice, at("09:30"));
    await unread(await pair(brice, serge), brice, at("08:00", -1));
    await unread(await pair(brice, carine), brice, at("14:12", -1));
    await live.query(
      `DELETE FROM email_message_state s USING email_message m, email_thread t
        WHERE s.email_message_id = m.email_message_id AND m.email_thread_id = t.email_thread_id
          AND t.thread_key IN ('film-1', 'film-7')`,
    );
  } catch (e) {
    await live.query("ROLLBACK");
    throw e;
  } finally {
    await live.end();
  }

  // ── Client Inbox, in TEST ──
  const test = await tenantClient(SLUG, "sandbox");
  try {
    const seeded = await test.query("SELECT 1 FROM client_message LIMIT 1");
    if (seeded.rows[0]) {
      // Opened in an earlier picture: unread again, as at 10:00.
      await test.query(
        `UPDATE client_message SET staff_read_at = NULL WHERE direction = 'CLIENT' AND created_at >= $1 AND created_at < $2`,
        [at("08:00"), at("10:00")],
      );
      return;
    }
    const brice = (await test.query("SELECT user_id, full_name, email FROM app_user WHERE lower(email::text) = lower($1)", [emailOf("brice")])).rows[0];
    const files = (await test.query(
      `SELECT d.dossier_id, d.ref, d.client_id, c.name FROM dossier d JOIN client_master c ON c.client_id = d.client_id
        WHERE d.ref IS NOT NULL ORDER BY d.created_at LIMIT 3`,
    )).rows;
    if (files.length < 3 || !brice) return;
    await test.query("UPDATE client_master SET relationship_manager_user_id = $1 WHERE client_id = ANY($2::uuid[])", [brice.user_id, [files[0].client_id, files[1].client_id]]);
    const msg = (f, dossier, direction, body, when, read = true) => test.query(
      `INSERT INTO client_message (client_id, dossier_id, direction, body, author_user_id, author_email, created_at, staff_read_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [f.client_id, dossier ? f.dossier_id : null, direction, body, direction === "STAFF" ? brice.user_id : null,
        direction === "CLIENT" ? `${f.contact}@${f.name.toLowerCase().split(/[^a-z]+/)[0]}.test` : brice.email,
        when, read ? when : null],
    );
    const [a, b, c] = files;
    // The person at each client who writes (an invented name, as the cast is).
    [a.contact, b.contact, c.contact] = ["m.eyenga", "p.abanda", "s.mbida"];
    await msg(a, true, "CLIENT", `Good morning. When will the container on ${a.ref} be delivered? Our warehouse needs a day's notice.`, at("08:40", 0), false);
    await msg(a, true, "CLIENT", "Also, can the driver call our gatekeeper 30 minutes before arriving?", at("09:15", 0), false);
    await msg(b, false, "CLIENT", "Hello, please send us the latest statement of account.", at("15:30", -1));
    await msg(b, false, "STAFF", "Good afternoon. The statement is attached to your portal under Documents.", at("16:05", -1));
    await msg(c, true, "CLIENT", `Is the customs inspection for ${c.ref} done?`, at("09:52", 0), false);
  } finally {
    await test.end();
  }
}

/**
 * Put back, before each picture or take, what this machine's background jobs change on their own.
 * The sample mailboxes (ensureCommsData) point at an invented mail host, so every scheduled sync on
 * the filming copy fails and, three failures on, Email Setup shows them as Not Working. They are
 * marked connected and freshly synced again: a picture shows a working mailbox, as a tenant's is.
 */
async function steady({ day = WORKSPACE_DAY, anchor = new Date(`${day}T10:00:00+01:00`) } = {}) {
  const live = await tenantClient(SLUG, "live");
  try {
    await live.query(
      `UPDATE email_connection
          SET status = 'CONNECTED', last_error = NULL, consecutive_failures = 0, last_failure_at = NULL,
              last_failure_reason = NULL, last_success_at = now(), last_sync_at = $1
        WHERE imap_host = 'mail.smartls.test'`,
      // Health is judged on the server's clock (last_success_at); what a person reads is the picture's.
      [new Date(anchor.getTime() - 5 * 60000).toISOString()],
    );
    // Signed in for an earlier picture, a colleague was "last seen" on this machine's date, after the picture's.
    await live.query("DELETE FROM comms_user_presence WHERE last_seen_at > $1", [anchor.toISOString()]);
  } finally {
    await live.end();
  }
}

/**
 * Support & Feedback's sample tickets (doc/manual/support-feedback.md, the Monitor videos). Tickets live
 * in the platform database, not the tenant's, so they are the same in LIVE and TEST, as a tenant's are.
 * Every ticket the cast raised is put back to this set, and the notifications a take's answer left are
 * taken away, so each picture and each take starts from the same list: one of each status, a thread
 * with both sides in it, a resolved ticket waiting for its rating and two already rated.
 */
const SUPPORT_TICKETS = [
  { who: "brice", kind: "BUG", status: "SHIPPED", at: -6, title: "The proforma PDF prints the wrong due date",
    body: "On a proforma, the PDF shows a due date one month later than the screen. The client noticed it before we did.",
    replies: [
      { side: "PRAXIS", at: -5.9, body: "Thank you, Brice. We can see it on our side: the PDF used the wrong date. We are fixing it now." },
      { side: "TENANT", who: "brice", at: -5, body: "Thank you. It is on every proforma, not only that one." },
      { side: "PRAXIS", at: -2, body: "Fixed. Every proforma now prints the due date the screen shows. Tell us here if you still see it." },
    ] },
  { who: "carine", kind: "SUPPORT", status: "IN_PROGRESS", at: -2, title: "How do I add a second consignee to an export file?",
    body: "A client ships one container to two consignees in Douala. Where do I add the second one?",
    replies: [{ side: "PRAXIS", at: -1, body: "Good question, Carine. We are checking the best way for export files and will answer you today." }] },
  { who: "nadege", kind: "FEATURE", status: "TRIAGED", at: -3, title: "Show the vessel's arrival time on Live Shipments",
    body: "In the morning meeting we look for the vessel's arrival time first. It would help to see it on each row." },
  { who: "serge", kind: "DATA", status: "NEW", at: -0.04, title: "The bank statement import stops at line 40",
    body: "The November statement has 112 lines. The import stops at line 40 without a message." },
  { who: "patrick", kind: "FEATURE", status: "DECLINED", at: -12, csat: 4, title: "Send the KPI band to Excel every Monday",
    body: "I would like the four figures of the Control Tower in my mailbox every Monday.",
    replies: [{ side: "PRAXIS", at: -10, body: "Thank you, Patrick. We are not planning a weekly email of the band. Meeting View shows the same figures live, and each figure opens its list, which exports to Excel." }] },
  { who: "nadege", kind: "SUPPORT", status: "SHIPPED", at: -20, csat: 5, title: "Where do I find the signed delivery note?",
    body: "The driver says the client signed, but I cannot see the note on the file.",
    replies: [{ side: "PRAXIS", at: -19.8, body: "It is on the file's Documents tab, under Proof of Delivery. It appears there once the driver's phone is back online." }] },
];

/**
 * The questionnaires Praxis sent this company (Feature Feedback, platform 0149; doc/manual/support-feedback.md,
 * Questionnaires From Praxis): one about Mail that Brice has not answered yet, and one about Tasks he has.
 * Fixed ids, so every picture and take starts from the same two. No closing day: the server judges it on
 * its own clock, not the picture's, and a date in the past would close it.
 */
const SUPPORT_SURVEYS = [
  {
    id: "5f0e5f0e-0000-4000-8000-000000000001", at: -1, route: "/comms/mail", feature: ["Mail", "Messagerie"],
    title: ["Mail: Your Feedback", "Messagerie : votre avis"],
    intro: ["A few short questions about Mail. Your answers go straight to the Praxis team.",
      "Quelques questions courtes sur Messagerie. Vos réponses vont directement à l'équipe Praxis."],
    questions: [
      { id: "q1", type: "rating", en: "How useful is Mail in your daily work?", fr: "Quelle est l'utilité de Messagerie dans votre travail au quotidien ?" },
      { id: "q2", type: "yes_no", en: "Do your replies reach your clients on time?", fr: "Vos réponses arrivent-elles à temps chez vos clients ?" },
      { id: "q3", type: "choice", en: "Which part of Mail do you use most?", fr: "Quelle partie de Messagerie utilisez-vous le plus ?",
        options: [{ en: "The shared inbox", fr: "La boîte partagée" }, { en: "Templates", fr: "Les modèles" }, { en: "Linking a mail to a file", fr: "Le lien d'un mail à un dossier" }] },
      { id: "q4", type: "text", en: "What difficulty have you met with it?", fr: "Quelle difficulté avez-vous rencontrée ?", required: false },
      { id: "q5", type: "text", en: "What would make it better for you?", fr: "Qu'est-ce qui l'améliorerait pour vous ?" },
    ],
    named: ["brice", "nadege"],
    answers: {},
  },
  {
    id: "5f0e5f0e-0000-4000-8000-000000000002", at: -8, route: "/workspace/tasks", feature: ["Tasks", "Tâches"],
    title: ["Tasks: Your Feedback", "Tâches : votre avis"],
    intro: ["Three short questions about Tasks.", "Trois questions courtes sur Tâches."],
    questions: [
      { id: "q1", type: "rating", en: "How well do Tasks keep your day in order?", fr: "Tâches vous aide-t-il à organiser votre journée ?" },
      { id: "q2", type: "yes_no", en: "Do you assign tasks to colleagues?", fr: "Assignez-vous des tâches à vos collègues ?" },
      { id: "q3", type: "text", en: "What would make it better for you?", fr: "Qu'est-ce qui l'améliorerait pour vous ?" },
    ],
    named: ["brice"],
    answers: { brice: { at: -7, lang: "en", answers: { q1: 4, q2: true, q3: "A reminder the morning a task is due." } } },
  },
];

async function ensureSupportSurveys(platform, tenantId, when) {
  const ids = SUPPORT_SURVEYS.map((s) => s.id);
  await platform.query("DELETE FROM platform.feature_survey WHERE survey_id = ANY($1::uuid[])", [ids]);
  for (const s of SUPPORT_SURVEYS) {
    const questions = s.questions.map((q) => ({ options: [], required: true, ...q }));
    await platform.query(
      `INSERT INTO platform.feature_survey
         (survey_id, feature_route, feature_title, feature_title_fr, title_en, title_fr, intro_en, intro_fr,
          questions, status, drafted_by_ai, created_by_label, created_at, updated_at, sent_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, 'OPEN', true, 'Praxis', $10, $10, $10)`,
      [s.id, s.route, s.feature[0], s.feature[1], s.title[0], s.title[1], s.intro[0], s.intro[1], JSON.stringify(questions), when(s.at)],
    );
    await platform.query(
      "INSERT INTO platform.feature_survey_target (survey_id, tenant_id, added_at) VALUES ($1, $2, $3)",
      [s.id, tenantId, when(s.at)],
    );
    for (const who of s.named)
      await platform.query(
        // Asked in English, as the films and pictures are (platform 0150).
        `INSERT INTO platform.feature_survey_recipient (survey_id, tenant_id, email, invited_by, emailed, invited_at, language)
         VALUES ($1, $2, $3, 'PRAXIS', true, $4, 'en')`,
        [s.id, tenantId, emailOf(who), when(s.at)],
      );
    for (const [who, a] of Object.entries(s.answers))
      await platform.query(
        `INSERT INTO platform.feature_survey_response (survey_id, tenant_id, email, lang, answers, submitted_at, updated_at)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $6)`,
        [s.id, tenantId, emailOf(who), a.lang, JSON.stringify(a.answers), when(a.at)],
      );
  }
}

async function platformClient() {
  guard();
  const c = config();
  const platform = new Client({ host: c.DB_HOST, port: c.DB_PORT, database: c.DB_NAME, user: c.DB_USER, password: c.DB_PASSWORD });
  await platform.connect();
  return platform;
}

async function ensureSupportData(log = console.warn, { day = WORKSPACE_DAY, anchor = new Date(`${day}T10:00:00+01:00`), extra = [] } = {}) {
  const when = (d) => new Date(anchor.getTime() + d * 86400 * 1000).toISOString();
  const emails = ["patrick", "nadege", "brice", "carine", "serge"].map(emailOf);
  const platform = await platformClient();
  try {
    const tenant = (await platform.query("SELECT tenant_id FROM platform.tenant WHERE slug = $1", [SLUG])).rows[0];
    if (!tenant) throw new Error(`No tenant '${SLUG}': provision it first (doc/TRAINING_VIDEOS.md §4.1).`);
    await platform.query("BEGIN");
    await platform.query(
      "DELETE FROM platform.support_ticket WHERE tenant_id = $1 AND lower(raised_by_email::text) = ANY($2)",
      [tenant.tenant_id, emails.map((e) => e.toLowerCase())],
    );
    for (const t of [...SUPPORT_TICKETS, ...extra]) {
      const { rows } = await platform.query(
        `INSERT INTO platform.support_ticket (tenant_id, raised_by_email, kind, title, body, status, csat, context, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING ticket_id`,
        [tenant.tenant_id, emailOf(t.who), t.kind, t.title, t.body, t.status, t.csat || null,
          JSON.stringify({ route: "/", captured_at: when(t.at) }), when(t.at),
          when(t.replies && t.replies.length ? t.replies[t.replies.length - 1].at : t.at)],
      );
      for (const r of t.replies || [])
        await platform.query(
          `INSERT INTO platform.support_ticket_reply (ticket_id, author_side, author_label, body, created_at)
           VALUES ($1, $2, $3, $4, $5)`,
          [rows[0].ticket_id, r.side, r.side === "PRAXIS" ? "support@praxisls.test" : emailOf(r.who), r.body, when(r.at)],
        );
    }
    await ensureSupportSurveys(platform, tenant.tenant_id, when);
    await platform.query("COMMIT");
  } catch (e) {
    await platform.query("ROLLBACK").catch(() => null);
    throw e;
  } finally {
    await platform.end();
  }
  const live = await tenantClient(SLUG, "live");
  try {
    // What a take's answer rang: the morning's bell has none of it.
    await live.query(
      `DELETE FROM notification WHERE (entity_ref LIKE 'support_ticket:%' OR entity_ref LIKE 'feature_survey:%')
          AND user_id IN (SELECT user_id FROM app_user WHERE lower(email::text) = ANY($1))`,
      [emails.map((e) => e.toLowerCase())],
    );
  } finally {
    await live.end();
  }
  log(`support: ${SUPPORT_TICKETS.length + extra.length} sample tickets, ${SUPPORT_SURVEYS.length} questionnaires`);
}

/**
 * The Praxis team answering on camera, through the platform's own service, so the raiser's bell rings
 * as it does for a real answer: a reply, and a status when one is given.
 */
async function praxisAnswers(title, { body, status } = {}) {
  guard();
  const support = require("../../src/services/platform/support.service");
  const platform = await platformClient();
  let ticket;
  try {
    ticket = (await platform.query(
      `SELECT st.ticket_id FROM platform.support_ticket st JOIN platform.tenant t ON t.tenant_id = st.tenant_id
        WHERE t.slug = $1 AND st.title = $2 ORDER BY st.created_at DESC LIMIT 1`,
      [SLUG, title],
    )).rows[0];
  } finally {
    await platform.end();
  }
  if (!ticket) throw new Error(`No ticket titled "${title}" on the filming copy.`);
  if (body) await support.reply(ticket.ticket_id, { body, authorLabel: "support@praxisls.test" }, null);
  if (status) await support.setStatus(ticket.ticket_id, status, null);
  return ticket.ticket_id;
}


/** The Ocean Freight offered on this copy: our own sale (15815), or the older line paid on behalf. */
const OCEAN_FREIGHT = `(SELECT code FROM dictionary_item WHERE lower(label_en) = 'ocean freight' AND is_active
                          ORDER BY (direction = 'REVENUE') DESC, code LIMIT 1)`;

/**
 * Master Data group 3, Your Services, Costs and Rates (doc/manual/master-data-services.md; services audit
 * G-01). The sandbox seed leaves three Ocean Freight rates, all starting the day it ran, so the rate grid
 * had no history to open, nothing scheduled and only one line priced. This adds, in TEST:
 *
 *   - Ocean Freight, CMA CGM, 20-foot: a rate from two months ago, superseded on the first of this
 *     month, so Rate History shows a closed rate and the one in force.
 *   - Ocean Freight, Maersk, 20-foot: a rate from the first of next month, so the grid shows "From …".
 *   - Terminal Handling Charges (#D114): Maersk 20 and 40-foot and CMA CGM 20-foot, a second line priced.
 *
 * Through the service's own path (expense_rate.service.create), so each rate is written and audited as the
 * grid writes it. Idempotent: a rate already there for a carrier, a container type and a start day is left.
 */
async function ensureMasterDataServices(log = console.warn) {
  const c = await tenantClient(SLUG, "sandbox");
  const rates = require("../../src/modules/master/expense_rate/expense_rate.service");
  const first = (n) => `${monthBefore(new Date().toISOString().slice(0, 10), n)}-01`;
  const ocean = (await c.query(`SELECT ${OCEAN_FREIGHT}::text AS code`)).rows[0].code;
  const plan = [
    [ocean, "CMA_CGM", "FT20", 1480000, first(2)],
    [ocean, "CMA_CGM", "FT20", 1560000, first(0)],
    [ocean, "MAERSK", "FT20", 1720000, first(-1)],
    ["#D114", "MAERSK", "FT20", 145000, first(2)],
    ["#D114", "MAERSK", "FT40", 230000, first(2)],
    ["#D114", "CMA_CGM", "FT20", 150000, first(2)],
  ];
  try {
    let added = 0;
    for (const [code, carrier, container, rate, from] of plan) {
      const ids = (await c.query(
        `SELECT di.dictionary_item_id, rp.rate_provider_id, ct.ref_id
           FROM dictionary_item di, rate_provider rp, dictionary_ref ct
          WHERE di.code::text = $1 AND rp.code = $2 AND ct.kind = 'CONTAINER_TYPE' AND ct.code = $3`,
        [code, carrier, container],
      )).rows[0];
      if (!ids) { log(`services: ${code} ${carrier} ${container} is not on this copy, skipped`); continue; }
      const had = await c.query(
        `SELECT 1 FROM expense_rate WHERE dictionary_item_id = $1 AND rate_provider_id = $2
            AND container_type_ref_id = $3 AND effective_from = $4`,
        [ids.dictionary_item_id, ids.rate_provider_id, ids.ref_id, from],
      );
      if (had.rows[0]) continue;
      await rates.create(c, {
        dictionaryItemId: ids.dictionary_item_id, rateProviderId: ids.rate_provider_id, containerTypeRefId: ids.ref_id,
        rate, currency: "XAF", effectiveFrom: from, actor: {},
      });
      added += 1;
    }
    if (added) log(`services: ${added} expense rates, one superseded and one scheduled`);
  } finally {
    await c.end();
  }
}

/**
 * Quotations already answered, so Sales & CRM, Margins adds up more than two (its Help picture). TEST only,
 * idempotent: each is looked for by its number. Written directly, not through the service, because each one was
 * sent in an earlier month and a send is dated now.
 *
 *   [number, the file it was for, status, days ago, its lines as [label, qty, cost, price, a disbursement]]
 */
const PAST_QUOTATIONS = [
  ["SBX-QUO-0901", "SBX-2026-0002", "ACCEPTED", 97, [["Ocean freight", 4, 1650000, 1650000, true], ["Customs clearance", 1, 420000, 780000, false], ["Delivery", 4, 95000, 140000, false]]],
  ["SBX-QUO-0902", "SBX-2026-0004", "REJECTED", 66, [["Air freight", 1, 2850000, 3420000, false], ["Customs clearance", 1, 180000, 260000, false]]],
  ["SBX-QUO-0903", "SBX-2026-0003", "ACCEPTED", 38, [["Road haulage", 3, 640000, 670000, false], ["Loading", 3, 45000, 45000, false]]],
  ["SBX-QUO-0904", "SBX-2026-0005", "SENT", 9, [["Ocean freight", 2, 1720000, 1720000, true], ["Customs clearance", 1, 390000, 360000, false]]],
];
async function ensurePastQuotations(log = console.warn) {
  const c = await tenantClient(SLUG, "sandbox");
  try {
    let added = 0;
    for (const [number, file, status, ago, lines] of PAST_QUOTATIONS) {
      if ((await c.query("SELECT 1 FROM quotation WHERE doc_number = $1", [number])).rows[0]) continue;
      const price = lines.reduce((sum, [, qty, , unit]) => sum + qty * unit, 0);
      const { rows } = await c.query(
        `INSERT INTO quotation (doc_number, client_id, dossier_id, currency, status, total_ht, total_ttc, sent_at, created_at)
         SELECT $1, client_id, dossier_id, 'XAF', $3, $4, $4, now() - $5 * interval '1 day', now() - $5 * interval '1 day'
           FROM dossier WHERE ref = $2 RETURNING quotation_id`,
        [number, file, status, price, ago],
      );
      if (!rows[0]) { log(`sales: ${file} is not on this copy, ${number} skipped`); continue; }
      for (const [i, [label, qty, cost, unit, disbursement]] of lines.entries()) {
        await c.query(
          `INSERT INTO quotation_line (quotation_id, label, qty, unit_cost, unit_price, is_disbursement, line_no)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [rows[0].quotation_id, label, qty, cost, unit, disbursement, i + 1],
        );
      }
      added += 1;
    }
    if (added) log(`sales: ${added} quotations of earlier months`);
  } finally {
    await c.end();
  }
}

/**
 * The Library chapter's sample (doc/LIBRARY_AUDIT_2026-12-15.md, G-01 and G-02). TEST had nothing the chapter
 * must show: no file filed on the Library itself, no second version, nothing expiring, no operations file's
 * document, nothing in the Trash. TEST only, idempotent: each file is looked for by its title first.
 *
 *   - G-01: the party and entity papers `ensureMasterDataParties` files are filed as `client:<id>`; the product
 *     files them as `client_document:<document_id>`, which is what gives the Library their numbers. Put right
 *     here, after the fact, so that function is left as the Master Data chats know it.
 *   - Port Tariff 2027 (Operations), uploaded by Josiane, then a second version of it.
 *   - Warehouse Insurance Certificate (Company), expiring 20 days after the pictures' day.
 *   - A bill of lading on the first operations file, uploaded by Brice.
 *   - In the Trash since four days before the pictures' day: a superseded tariff (the Library's own) and a
 *     superseded business licence of the company (an entity paper), so Restore and Delete for Good have rows.
 */
async function ensureLibraryData(log = console.warn, { day = WORKSPACE_DAY } = {}) {
  const c = await tenantClient(SLUG, "sandbox");
  const vault = require("../../src/modules/vault/document_vault/document_vault.service");
  try {
    for (const [kind, table] of [["client", "client_document"], ["supplier", "supplier_document"], ["entity", "entity_document"]]) {
      await c.query(
        `UPDATE document_vault dv SET entity_ref = '${table}:' || x.document_id
           FROM ${table} x WHERE x.vault_id = dv.doc_id AND dv.entity_ref LIKE '${kind}:%'`);
    }
    // Files the ground made on the day it ran read as added in the future beside the pictures' clock: they are
    // put on the pictures' day, before the pictures' hour.
    await c.query(
      `UPDATE document_vault SET created_at = $1::date + time '08:30', updated_at = $1::date + time '08:30'
        WHERE created_at > $1::date + 1 AND trashed_at IS NULL`, [day]);
    const who = async (key) => (await c.query("SELECT user_id FROM app_user WHERE lower(email::text) = lower($1)", [emailOf(key)])).rows[0];
    const josiane = await who("josiane");
    const brice = await who("brice");
    if (!josiane || !brice) throw new Error("the cast is not in TEST yet: run the prepare step first.");
    const has = async (title) => (await c.query("SELECT doc_id FROM document_vault WHERE title = $1 ORDER BY version_no DESC LIMIT 1", [title])).rows[0];
    const pdf = async (title, name) => ({ buffer: await samplePdf(title), mimetype: "application/pdf", originalname: name });
    const file = async ({ title, name, actor, at, ...rest }) => {
      const doc = await vault.createDocument(c, { file: await pdf(title, name), originalName: name, title, slug: SLUG, actor, ...rest });
      await c.query("UPDATE document_vault SET created_at = $2, updated_at = $2 WHERE doc_id = $1", [doc.doc_id, at]);
      return doc;
    };
    const at = (days, time) => `${plusDays(day, days)}T${time}:00+01:00`;

    if (!(await has("Port Tariff 2027"))) {
      log("TEST data: the Library's own files, a second version, an expiring certificate");
      const v1 = await file({
        title: "Port Tariff 2027", name: "port-tariff-2027.pdf", area: "operations", tags: ["tariff", "port"],
        actor: { user_id: josiane.user_id }, at: at(-20, "09:10"),
      });
      await file({
        title: "Port Tariff 2027", name: "port-tariff-2027-rev2.pdf", area: "operations", tags: ["tariff", "port"],
        replacesDocId: v1.doc_id, versionNo: 2, actor: { user_id: josiane.user_id }, at: at(-6, "14:35"),
      });
      await file({
        title: "Warehouse Insurance Certificate", name: "warehouse-insurance.pdf", area: "company", tags: ["insurance"],
        expiresOn: plusDays(day, 20), actor: { user_id: josiane.user_id }, at: at(-30, "11:00"),
      });
    }
    const ops = (await c.query("SELECT dossier_id, ref FROM dossier WHERE ref IS NOT NULL ORDER BY created_at LIMIT 1")).rows[0];
    if (ops && !(await has("Bill of Lading MSKU 4471203"))) {
      log("TEST data: a bill of lading on an operations file");
      await file({
        title: "Bill of Lading MSKU 4471203", name: "bl-msku-4471203.pdf", docType: "BILL_OF_LADING",
        entityRef: `dossier:${ops.dossier_id}`, dossierId: ops.dossier_id, actor: { user_id: brice.user_id }, at: at(-2, "10:20"),
      });
    }
    // The Trash, removed by Josiane four days before the pictures' day.
    const trashed = `${plusDays(day, -4)}T16:40:00+01:00`;
    if (!(await has("Port Tariff 2025"))) {
      log("TEST data: the Trash (a superseded tariff and a superseded licence)");
      const old = await file({
        title: "Port Tariff 2025", name: "port-tariff-2025.pdf", area: "operations", actor: { user_id: josiane.user_id }, at: at(-400, "09:00"),
      });
      await c.query(
        `UPDATE document_vault SET trashed_at = $2, trashed_by = $3, trash_payload = jsonb_build_object('kind', 'library', 'status', status)
          WHERE doc_id = $1`, [old.doc_id, trashed, josiane.user_id]);
      const ent = (await c.query("SELECT entity_id FROM corporate_entity WHERE code = 'SBX'")).rows[0];
      const type = (await c.query("SELECT document_type_id FROM party_document_type WHERE code = 'BUSINESS_LICENSE'")).rows[0];
      if (ent && type) {
        const row = (await c.query(
          `INSERT INTO entity_document (entity_id, document_type_id, title, document_number, issuing_authority, issued_on, expires_on,
                                        country_code, scan_status, verification_status, verified_at)
           VALUES ($1,$2,'Business Licence 2023','PAT/DLA/2023/0877','Mairie de Douala 1er','2023-01-15','2025-12-31','CM','VERIFIED','VERIFIED',now())
           RETURNING *`, [ent.entity_id, type.document_type_id])).rows[0];
        const doc = await file({
          title: "Business Licence 2023", name: "business-licence-2023.pdf", docType: "ENTITY_DOCUMENT",
          entityRef: `entity_document:${row.document_id}`, actor: { user_id: josiane.user_id }, at: at(-700, "09:00"),
        });
        await c.query("UPDATE entity_document SET vault_id = $2, content_hash = $3 WHERE document_id = $1", [row.document_id, doc.doc_id, doc.content_hash]);
        // As Remove does it: the record lets the paper go, its file waits in the Trash with a snapshot of it.
        await require("../../src/modules/vault/document_vault/document_vault.trash")
          .moveToTrash(c, { kind: "entity", partyId: ent.entity_id, row: { ...row, vault_id: doc.doc_id }, actor: { user_id: josiane.user_id } });
        await c.query("DELETE FROM entity_document WHERE document_id = $1", [row.document_id]);
        await c.query("UPDATE document_vault SET trashed_at = $2 WHERE doc_id = $1", [doc.doc_id, trashed]);
      }
    }
    // The activity log is written on the real clock, so every glance at the filming copy read "15 Dec" in a
    // picture taken on the 1st. Lines after the pictures' day go; each file's upload (or new version) is put back
    // on the day it was added, and a few downloads by the cast tell the story the Activity view is for.
    await c.query("DELETE FROM document_activity WHERE created_at > $1::date + 1", [day]);
    await c.query(
      `INSERT INTO document_activity (doc_id, user_id, action, created_at)
       SELECT dv.doc_id, dv.uploaded_by, CASE WHEN dv.replaces_doc_id IS NULL THEN 'UPLOADED' ELSE 'NEW_VERSION' END, dv.created_at
         FROM document_vault dv
        WHERE dv.trashed_at IS NULL AND dv.uploaded_by IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM document_activity a WHERE a.doc_id = dv.doc_id AND a.action IN ('UPLOADED', 'NEW_VERSION'))`);
    const reader = { brice, lydie: await who("lydie"), arlette: await who("arlette") };
    // A file is named by its title, or a register paper by the number on its row.
    const byTitle = "dv.title = $1";
    const byPaper = "EXISTS (SELECT 1 FROM client_document x WHERE x.vault_id = dv.doc_id AND x.document_number = $1)";
    const downloads = [
      [byTitle, "Port Tariff 2027", "brice", at(-5, "09:20")],
      [byPaper, "RC/DLA/1948/B/0012", "lydie", at(-3, "10:05")],
      [byPaper, "M0100CL0001", "arlette", at(-2, "11:40")],
      [byTitle, "Bill of Lading MSKU 4471203", "brice", at(-1, "15:12")],
    ];
    for (const [match, value, key, when] of downloads) {
      const u = reader[key];
      if (!u) continue;
      // The newest version is chosen FIRST, then checked: checked first, a second run found the download on
      // version 2 already and put it on version 1, so the Activity view listed it twice.
      await c.query(
        `WITH d AS (SELECT dv.doc_id FROM document_vault dv WHERE ${match} AND dv.trashed_at IS NULL ORDER BY dv.version_no DESC LIMIT 1)
         INSERT INTO document_activity (doc_id, user_id, action, created_at)
         SELECT d.doc_id, $2, 'DOWNLOADED', $3 FROM d
          WHERE NOT EXISTS (SELECT 1 FROM document_activity a WHERE a.doc_id = d.doc_id AND a.user_id = $2 AND a.action = 'DOWNLOADED')`,
        [value, u.user_id, when]);
    }
  } finally {
    await c.end();
  }
}


/**
 * What Control's pictures read that no seed makes (Control audit G-01, 15/12/2026):
 *   TEST  one invited auditor whose access ends in 90 days: Portal Access was empty in both
 *         environments. No client login: the client portal is off on a new company (audit P-04), and
 *         the page says so rather than listing logins nobody can use.
 *   LIVE  one open access review, so Audit Log · Access Reviews is not empty (reviews are kept with the
 *         people they review, in LIVE), and something waiting for the CEO on Approvals: with nothing
 *         pending, the client's credit limit change is raised again as Master Data grounds it.
 * Invented people only, on example addresses. Idempotent: a second run adds nothing.
 */
async function ensureControlData(log = console.warn) {
  const t = await tenantClient(SLUG, "sandbox");
  try {
    const auditor = "c.nana@cabinet-audit.example";
    if (!(await t.query("SELECT 1 FROM portal_access WHERE subject_email = $1 AND is_active", [auditor])).rows[0]) {
      await t.query(
        `INSERT INTO portal_access (portal, subject_email, starts_at, expires_at)
         VALUES ('AUDITOR', $1, now() - interval '3 days', (now() + interval '90 days')::date)`,
        [auditor],
      );
      log("control: an invited auditor, access ending in 90 days");
    }
  } finally {
    await t.end();
  }

  const l = await tenantClient(SLUG, "live");
  let waiting = true;
  try {
    // Approvals reads what waits in LIVE (pending approvals only exist there).
    waiting = !!(await l.query("SELECT 1 FROM approval_task WHERE status = 'PENDING'")).rows[0];
    if (!(await l.query("SELECT 1 FROM access_review WHERE completed_at IS NULL")).rows[0]) {
      const ceo = (await l.query("SELECT user_id FROM app_user WHERE lower(email::text) = $1", [require("./cast").emailOf("patrick")])).rows[0];
      const reviews = require("../../src/modules/security/audit_ledger/audit_ledger.service");
      await reviews.createReview(l, { name: "Year-End Access Review 2026", actor: { user_id: ceo ? ceo.user_id : null } });
      log("control: an open access review in LIVE");
    }
  } finally {
    await l.end();
  }
  // Nothing waiting: the client's credit limit change waits for the CEO again, as Master Data grounds it.
  if (!waiting) await resetMasterDataTakes(log);
}

/** Files the Library video uploads on camera: `resetLibraryTakes` deletes them before every take. */
const LIBRARY_TAKE_TITLES = ["Customs Brokerage Agreement 2027"];

/**
 * The Library video's takes write (doc/TRAINING_VIDEOS.md §6.15): an upload, a removal, a Restore and a Delete
 * for Good. Every shot starts from the same Library: the uploaded file goes, whatever a take removed is put back
 * where it was through the Trash's own Restore, the Trash's two rows are made again as `ensureLibraryData` makes
 * them (wherever a take left them: restored, or deleted for good), and the activity is put back on its days.
 */
async function resetLibraryTakes(log = () => {}, { day = WORKSPACE_DAY } = {}) {
  const trash = require("../../src/modules/vault/document_vault/document_vault.trash");
  const c = await tenantClient(SLUG, "sandbox");
  try {
    await c.query("DELETE FROM document_vault WHERE title = ANY($1)", [LIBRARY_TAKE_TITLES]);
    // The Trash's own two rows, as a take may have left them: back on the company, back in the Library, or gone.
    await c.query("DELETE FROM entity_document WHERE document_number = 'PAT/DLA/2023/0877'");
    await c.query(
      `DELETE FROM document_vault WHERE title IN ('Port Tariff 2025', 'Business Licence 2023')
          OR (trash_payload->'row'->>'document_number') = 'PAT/DLA/2023/0877'`);
    // Anything else a take removed goes back where it was removed from.
    const removed = (await c.query(
      "SELECT doc_id FROM document_vault WHERE trashed_at IS NOT NULL AND (trash_payload->>'deleted_for_good_at') IS NULL")).rows;
    for (const { doc_id: id } of removed) {
      await trash.restore(c, { id, actor: {}, mayRemove: async () => true });
    }
    if (removed.length) log(`library: ${removed.length} removed in earlier takes put back`);
  } finally {
    await c.end();
  }
  await ensureLibraryData(log, { day });
}

/**
 * What the Control videos (ctl1, ctl2) need beyond the pictures' ground, and what every take must find again.
 * The people here are never filmed AS, so they are not in cast.js: they are records the cast meets.
 *
 *   CONTROL_TAKES.newUser   typed in on camera by Josiane, removed on camera (never signed in, so deleted).
 *   CONTROL_TAKES.former    a warehouse supervisor who left in October: he signed in, so Remove archived him,
 *                           and the video restores him. Grounded archived, put back archived after a take.
 *   CONTROL_TAKES.auditor   added on camera on Portal Access (TEST), removed again.
 *   CONTROL_TAKES.role      made on camera by Josiane (Super Admin), given its access by Patrick (CEO).
 *   CONTROL_TAKES.chainNote the reason Josiane gives on the payroll chain; the reset finds the version by it.
 */
const CONTROL_TAKES = Object.freeze({
  newUser: { full_name: "Amina Ndoumbe", email: "amina.ndoumbe@smartls.test" },
  former: { full_name: "Rodrigue Essomba", email: "rodrigue.essomba@smartls.test", role: "WAREHOUSE" },
  auditor: { name: "Estelle Mballa", email: "e.mballa@cabinet-audit.example" },
  role: "Customs Declarant",
  chainNote: "Finance checks before the CEO",
  budgetXaf: 250000,
});

/**
 * The questions Praxis AI was asked this month at the company, as AI Control lists them (LIVE: one ledger for
 * TEST and LIVE). Each is a conversation with the question in it and the calls it cost, on a day of the month
 * before `day`. Costs in XAF, as the ledger keeps them.
 */
const CONTROL_AI_QUESTIONS = [
  ["serge", -13, "09:12", "What do our clients owe us, oldest first?", 3, 640],
  ["patrick", -12, "08:05", "How many operations files are open, by status?", 2, 410],
  ["brice", -11, "10:40", "Which containers are still waiting for customs release?", 3, 520],
  ["serge", -9, "15:22", "Which supplier invoices fall due this week?", 2, 380],
  ["nadege", -8, "11:03", "Which files have been blocked for more than three days?", 3, 590],
  ["arlette", -7, "14:18", "Draft a follow-up to the Brasseries quotation", 4, 870],
  ["patrick", -6, "07:55", "What did we bill in November compared with October?", 3, 720],
  ["serge", -4, "09:48", "Show the cash position by bank account", 2, 450],
  ["brice", -3, "16:05", "Summarise the delays on this week's imports", 3, 610],
  ["serge", -1, "10:30", "Which clients are over their credit limit?", 2, 430],
];

/**
 * The ground the Control videos stand on, on top of `ensureControlData` (the pictures'). Idempotent.
 *   LIVE  the cast have signed in before (Last Sign-in reads a working week, and Remove archives rather than
 *         deletes them); a former colleague, archived; a month of Praxis AI questions.
 *   TEST  Brice's staff papers (`ensureMyPapers`) and the compliance checks run once, so Compliance Flags has
 *         cards before Run Checks is pressed on camera.
 */
async function ensureControlVideoData(log = console.warn, { day = new Date().toISOString().slice(0, 10) } = {}) {
  await ensureControlData(log);
  const live = await tenantClient(SLUG, "live");
  try {
    const at = (days, time) => `${plusDays(day, days)}T${time}:00+01:00`;
    // Signed in over the last days, each at a time of their own; never later than this morning.
    const seen = { patrick: [-1, "08:02"], josiane: [-1, "07:48"], serge: [-1, "08:15"], brice: [-2, "07:31"],
      carine: [-1, "07:40"], nadege: [-3, "08:20"], arlette: [-2, "09:05"], lydie: [-4, "08:44"] };
    for (const [key, [d, t]] of Object.entries(seen)) {
      await live.query(
        "UPDATE app_user SET last_login_at = $2 WHERE lower(email::text) = $1 AND (last_login_at IS NULL OR last_login_at < $2)",
        [emailOf(key), at(d, t)]);
    }
    const ceo = (await live.query("SELECT user_id FROM app_user WHERE lower(email::text) = $1", [emailOf("patrick")])).rows[0];
    const f = CONTROL_TAKES.former;
    if (!(await live.query("SELECT 1 FROM app_user WHERE lower(email::text) = $1", [f.email])).rows[0]) {
      const appUser = require("../../src/modules/security/app_user/app_user.service");
      const role = (await live.query("SELECT role_id FROM role WHERE code = $1", [f.role])).rows[0];
      const made = await appUser.createUser(live, {
        data: { email: f.email, full_name: f.full_name, role_ids: role ? [role.role_id] : [], password: `${PASSWORD}-${Date.now()}` },
        actor: {}, tenantId: null, origin: ORIGIN,
      });
      await live.query(
        `UPDATE app_user SET last_login_at = '2026-10-30T17:10:00+01:00', archived_at = '2026-10-31T10:00:00+01:00',
                             archived_by = $2, status = 'SUSPENDED' WHERE user_id = $1`,
        [made.user_id, ceo ? ceo.user_id : null]);
      log(`control: ${f.full_name}, a former colleague, archived`);
    }
    if (!(await live.query("SELECT 1 FROM ai_conversation WHERE title = $1", [CONTROL_AI_QUESTIONS[0][3]])).rows[0]) {
      const { randomUUID } = require("node:crypto");
      for (const [key, d, t, question, calls, cost] of CONTROL_AI_QUESTIONS) {
        const u = (await live.query("SELECT user_id FROM app_user WHERE lower(email::text) = $1", [emailOf(key)])).rows[0];
        if (!u) continue;
        const asked = at(d, t);
        const conv = (await live.query(
          "INSERT INTO ai_conversation (user_id, title, created_at) VALUES ($1,$2,$3) RETURNING conversation_id",
          [u.user_id, question, asked])).rows[0];
        // The calls come first; the exchange is saved once the model has answered (governance.repo TURNS_SQL).
        await live.query(
          `INSERT INTO ai_message (conversation_id, role, content, created_at)
           VALUES ($1,'user',$2,$3::timestamptz + interval '8 seconds'), ($1,'assistant','(answered)',$3::timestamptz + interval '9 seconds')`,
          [conv.conversation_id, question, asked]);
        const turn = randomUUID();
        for (let i = 0; i < calls; i += 1) {
          const share = i === calls - 1 ? cost - Math.floor(cost / calls) * (calls - 1) : Math.floor(cost / calls);
          await live.query(
            `INSERT INTO ai_usage_ledger (user_id, feature_key, conversation_id, provider, call_type, input_tokens, output_tokens,
                                          total_tokens, cost_xaf, occurred_at, turn_id)
             VALUES ($1,'assistant',$2,'anthropic','chat',$3::int,$4::int,$3::int + $4::int,$5,$6::timestamptz + make_interval(secs => $7::int),$8)`,
            [u.user_id, conv.conversation_id, 2400 + 300 * i, 380 + 40 * i, share, asked, i * 2, turn]);
        }
      }
      log(`control: ${CONTROL_AI_QUESTIONS.length} Praxis AI questions this month`);
    }
  } finally {
    await live.end();
  }
  await ensureMyPapers(log);
  // The takes first: Master Data's reset deletes the clients its takes added, and the checks then run on
  // what is left (a gone client's flags close at the run, compliance_flag.repo closeGoneParties).
  await resetControlTakes(log);
  const t = await tenantClient(SLUG, "sandbox");
  try {
    await require("../../src/modules/vault/compliance_flag/compliance_flag.service").run(t, { actor: {} });
  } finally {
    await t.end();
  }
}

/**
 * Put back everything a Control take writes, so any shot can be filmed again on its own (TRAINING_VIDEOS §6.32).
 * The Audit Log keeps every take's lines: it cannot be changed, which is what it is for.
 */
async function resetControlTakes(log = () => {}) {
  const appUser = require("../../src/modules/security/app_user/app_user.service");
  const live = await tenantClient(SLUG, "live");
  try {
    const one = async (sql, args) => (await live.query(sql, args)).rows[0];
    // Users: the new colleague gone (she never signed in), Carine active, the former colleague archived again.
    const amina = await one("SELECT user_id FROM app_user WHERE lower(email::text) = $1", [CONTROL_TAKES.newUser.email]);
    if (amina) { await appUser.removeUser(live, { id: amina.user_id, actor: {} }).catch(() => null); log("control: the new user from a take, removed"); }
    await live.query("UPDATE app_user SET status = 'ACTIVE' WHERE lower(email::text) = ANY($1) AND archived_at IS NULL",
      [Object.keys(CAST).map(emailOf)]);
    await live.query(
      `UPDATE app_user SET archived_at = '2026-10-31T10:00:00+01:00', status = 'SUSPENDED'
        WHERE lower(email::text) = $1 AND archived_at IS NULL`, [CONTROL_TAKES.former.email]);
    // Nadège's own access, as she started: her roles, no extra access, no signing authority.
    const nadege = await one("SELECT user_id FROM app_user WHERE lower(email::text) = $1", [emailOf("nadege")]);
    if (nadege) {
      await live.query("DELETE FROM user_capability WHERE user_id = $1", [nadege.user_id]);
      await live.query("DELETE FROM permission WHERE role_id IN (SELECT role_id FROM role WHERE personal_user_id = $1)", [nadege.user_id]);
      const roles = (await live.query("SELECT role_id FROM role WHERE code = ANY($1)", [CAST.nadege.roles])).rows.map((r) => r.role_id);
      await live.query(
        `DELETE FROM user_role WHERE user_id = $1 AND NOT (role_id = ANY($2))
            AND role_id NOT IN (SELECT role_id FROM role WHERE personal_user_id = $1)`, [nadege.user_id, roles]);
    }
    // The open access review, undecided again.
    await live.query(
      `UPDATE access_review_entry SET decision = NULL, note = NULL, decided_by = NULL, decided_at = NULL
        WHERE review_id IN (SELECT review_id FROM access_review WHERE completed_at IS NULL)`);
    // AI Control: no budget, as a new company has none.
    await live.query("UPDATE ai_budget_period SET is_active = false WHERE is_active");
  } finally {
    await live.end();
  }
  for (const env of ["live", "sandbox"]) {
    const c = await tenantClient(SLUG, env);
    try {
      // The role a take made, with its access.
      const role = (await c.query("SELECT role_id FROM role WHERE name = $1", [CONTROL_TAKES.role])).rows;
      for (const { role_id: id } of role) {
        await c.query("DELETE FROM permission WHERE role_id = $1", [id]);
        await c.query("DELETE FROM user_role WHERE role_id = $1", [id]);
        await c.query("DELETE FROM field_visibility WHERE role_id = $1", [id]).catch(() => null);
        await c.query("DELETE FROM role WHERE role_id = $1", [id]);
      }
      // The payroll chain, as it was before the take's version: its steps from the snapshot before, the later
      // versions gone.
      const v = (await c.query(
        `SELECT wv.workflow_id, wv.version_no FROM workflow_version wv WHERE wv.change_note = $1 ORDER BY wv.version_no LIMIT 1`,
        [CONTROL_TAKES.chainNote])).rows[0];
      if (v) {
        const before = (await c.query("SELECT snapshot FROM workflow_version WHERE workflow_id = $1 AND version_no < $2 ORDER BY version_no DESC LIMIT 1",
          [v.workflow_id, v.version_no])).rows[0];
        if (before) {
          await c.query("DELETE FROM workflow_step ws WHERE workflow_id = $1 AND NOT EXISTS (SELECT 1 FROM approval_task a WHERE a.workflow_step_id = ws.workflow_step_id)", [v.workflow_id]);
          for (const st of before.snapshot.steps || []) {
            await c.query(
              `INSERT INTO workflow_step (workflow_id, step_seq, step_kind, approver_kind, role_id, scope_id, capability_code, min_amount_xaf, max_amount_xaf)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
              [v.workflow_id, st.step_seq, st.step_kind, st.approver_kind, st.role_id, st.scope_id, st.capability_code, st.min_amount_xaf, st.max_amount_xaf]);
          }
          await c.query("UPDATE workflow SET name = $2, is_active = $3 WHERE workflow_id = $1", [v.workflow_id, before.snapshot.name, before.snapshot.is_active]);
        }
        await c.query("DELETE FROM workflow_version WHERE workflow_id = $1 AND version_no >= $2", [v.workflow_id, v.version_no]);
        log(`control: the payroll chain put back (${env})`);
      }
      if (env === "sandbox") {
        // Portal Access: the auditor a take added. Compliance: every waiver a take gave, gone.
        await c.query("DELETE FROM portal_access WHERE subject_email = $1", [CONTROL_TAKES.auditor.email]);
        const waived = (await c.query("DELETE FROM compliance_waiver RETURNING waiver_id")).rowCount;
        if (waived) {
          await require("../../src/modules/vault/compliance_flag/compliance_flag.service").run(c, { actor: {} });
          log("control: waivers from a take withdrawn, checks run again");
        }
      }
    } finally {
      await c.end();
    }
  }
  // Approvals: the client's credit limit change waits for the CEO again.
  await resetMasterDataTakes(log);
  // That discards and remakes the draft client, so TEST's checks run once more: Compliance Flags opens on
  // the draft by its name, as a take finds it, rather than waiting for Run Checks to list it.
  const t = await tenantClient(SLUG, "sandbox");
  try {
    await require("../../src/modules/vault/compliance_flag/compliance_flag.service").run(t, { actor: {} });
  } finally {
    await t.end();
  }
}

/**
 * Master Data group 3's video sets a CMA CGM rate for a later day on Ocean Freight and withdraws it in the
 * same take. A take stopped between the two leaves the scheduled rate, so every shot that writes calls this first:
 * any CMA CGM 20-foot rate on it starting after today is withdrawn through the product's own rule, which reopens
 * the rate before it. TEST only.
 */
async function resetMasterDataServicesTakes(log = console.warn, { later: setLater = null } = {}) {
  const c = await tenantClient(SLUG, "sandbox");
  const rates = require("../../src/modules/master/expense_rate/expense_rate.service");
  try {
    const later = (await c.query(
      `SELECT er.* FROM expense_rate er
         JOIN dictionary_item di ON di.dictionary_item_id = er.dictionary_item_id
         JOIN rate_provider rp ON rp.rate_provider_id = er.rate_provider_id
         JOIN dictionary_ref ct ON ct.ref_id = er.container_type_ref_id
        WHERE di.code = ${OCEAN_FREIGHT} AND rp.code = 'CMA_CGM' AND ct.code = 'FT20' AND er.effective_from > CURRENT_DATE
        ORDER BY er.effective_from DESC`,
    )).rows;
    for (const rate of later) await rates.withdrawCore(c, rate);
    if (later.length) log(`services: ${later.length} CMA CGM rate(s) set by a take withdrawn`);
    // A take that withdraws a rate needs one set for later to withdraw: `{ later: { rate, from } }`.
    if (setLater) {
      const scope = (await c.query(
        `SELECT di.dictionary_item_id, rp.rate_provider_id, ct.ref_id
           FROM dictionary_item di, rate_provider rp, dictionary_ref ct
          WHERE di.code = ${OCEAN_FREIGHT} AND rp.code = 'CMA_CGM' AND ct.kind = 'CONTAINER_TYPE' AND ct.code = 'FT20'`,
      )).rows[0];
      await rates.create(c, {
        dictionaryItemId: scope.dictionary_item_id, rateProviderId: scope.rate_provider_id, containerTypeRefId: scope.ref_id,
        rate: setLater.rate, currency: "XAF", effectiveFrom: setLater.from, actor: {},
      });
    }
  } finally {
    await c.end();
  }
}

/**
 * Settings & Admin (scenes/set1-settings-admin.js): what a take writes is a starting number for the main
 * company's Final Invoice series in TEST. Take it away, but only while that series has issued nothing
 * (`seq` still one below its start), so a real number is never touched.
 */
async function resetSettingsTakes(log = console.warn) {
  guard();
  const client = await tenantClient(SLUG, "sandbox");
  try {
    const { rowCount } = await client.query(
      `DELETE FROM doc_sequence d USING corporate_entity e
        WHERE d.entity_id = e.entity_id AND e.code = 'SLS' AND d.module_key = 'MOD-51'
          AND d.start_seq IS NOT NULL AND d.seq = d.start_seq - 1`,
    );
    log(`settings takes undone: ${rowCount} starting number(s)`);
  } finally {
    await client.end();
  }
}

module.exports = { SLUG, ORIGIN, PASSWORD, guard, tenantClient, applyBranding, switchOnAssistant, ensureSettingsData, ensureEntity, ensureCast, ensureSandboxData, ensureMasterDataParties, ensureMasterDataMoney, resetMasterDataMoneyTakes, resetMasterDataTakes, MASTER_DATA_TAKE_CLIENTS, newCompanyGrantStatement, ensureWorkspaceData, ensureCommsData, resetCommsTakes, steady, ensureSupportData, praxisAnswers, SUPPORT_TICKETS, SUPPORT_SURVEYS, ensureMyHrData, ensureMyPapers, samplePdf, resetMyHrTakes, forgetLeaveRequests, MY_HR_LEAVE_REASONS, lateDay, spokenDay, WORKSPACE_DAY, shiftDay, byDay, monthBefore, invite, ready, resetSecurity, setQuickPin, enableAuthenticator, codeFor, freshCode, ensureMasterDataServices, ensurePastQuotations, ensureLibraryData, ensureControlData, ensureControlVideoData, resetControlTakes, CONTROL_TAKES, CONTROL_AI_QUESTIONS, resetLibraryTakes, LIBRARY_TAKE_TITLES, resetMasterDataServicesTakes, resetSettingsTakes };
