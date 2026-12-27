"use strict";

/**
 * A client's KYC through the portal, against a real schema (tenant review of
 * 29 Sep 2026, PR 1, items 1.1–1.3; definition of done 1 and 2):
 *
 *   - the portal asks for the client's ACTIVATION types — the Attestation de
 *     conformité fiscale included, for a Cameroonian client — plus the
 *     remaining rule types, and never for bank details;
 *   - an RCCM the client sends and staff accept is a VERIFIED document on the
 *     Client 360, filed under its type with the expiry and authority the
 *     Accept dialog asked for; "Missing Business Licence / RCCM" is gone from
 *     the compliance read; and the client sees the file in the portal's own
 *     Library.
 *
 * The services commit their own transactions, so every row this suite makes
 * is removed afterwards. Runs only with DATABASE_URL pointing at a provisioned
 * tenant (search_path = the tenant schema); self-skips otherwise, like every
 * suite in this directory.
 */

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

d("Client KYC through the portal: asked, sent, accepted, filed, visible", () => {
  let pool;
  let c;
  let clientId;
  const svc = require("../../src/modules/portal/portal_client.service");
  const portalRepo = require("../../src/modules/portal/portal.repo");
  const compliance = require("../../src/modules/master/compliance/compliance.service");
  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  // The smallest file the vault's content sniff accepts as a PDF.
  const pdf = () => {
    const buffer = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n", "latin1");
    return { buffer, originalname: "rccm.pdf", mimetype: "application/pdf", size: buffer.length };
  };

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    c = await pool.connect();
    clientId = (
      await one(
        "INSERT INTO client_master (name, legal_name, country_code) VALUES ($1, $1, 'CM') RETURNING client_id",
        [`KYC portal trial ${Date.now()}`],
      )
    ).client_id;
  });

  afterAll(async () => {
    if (!c) return;
    if (clientId) {
      // Children first: the requests point at the vault rows, the documents
      // at the client.
      await c.query("DELETE FROM client_request WHERE client_id = $1", [clientId]);
      await c.query("DELETE FROM client_document WHERE client_id = $1", [clientId]);
      await c.query("DELETE FROM document_vault WHERE client_id = $1", [clientId]);
      await c.query("DELETE FROM client_master WHERE client_id = $1", [clientId]);
    }
    c.release();
    await pool.end();
  });

  /* What each open request FILES AS on the Client 360 — its party document
     type (14260). The portal's own `doc_type_code` is the dictionary's code
     ("RCCM"), and a type with no dictionary twin (the Attestation) has none. */
  const typeCode = async () =>
    new Map((await c.query("SELECT document_type_id, code::text AS code FROM party_document_type")).rows.map((t) => [t.document_type_id, t.code]));
  const openRequests = async () => {
    const codes = await typeCode();
    return (await svc.requests(c, { clientId }))
      .filter((r) => r.status === "OPEN")
      .map((r) => ({ ...r, files_as: codes.get(r.party_document_type_id) || null }));
  };
  const openCodes = async () => (await openRequests()).map((r) => r.files_as);

  test("asks for the activation types — the Attestation included — and the rule types, never bank details", async () => {
    const codes = await openCodes();
    // Activation (party_document_type.required_for_activation): the RCCM and,
    // for a client in Cameroon, the Attestation de conformité fiscale.
    expect(codes).toEqual(expect.arrayContaining(["BUSINESS_LICENSE", "FISCAL_COMPLIANCE"]));
    // The remaining GLOBAL client rules, filed under their 14260 twins.
    expect(codes).toEqual(expect.arrayContaining(["TAXPAYER_CARD", "IDENTIFICATION"]));
    // Never bank details: the rule is off and the pairing is filing-only.
    expect(codes).not.toContain("BANK_RIB");
    expect(codes).not.toContain("BANK_DETAILS");
    // One request per type: asking again adds nothing.
    expect((await openCodes()).length).toBe(codes.length);
  });

  test("an RCCM sent and accepted is VERIFIED on the 360, clears the gap, and is in the client's Library", async () => {
    const rccmType = await one("SELECT document_type_id, name FROM party_document_type WHERE code = 'BUSINESS_LICENSE'");
    const missing = `Missing ${rccmType.name}`;
    const gaps = async () => (await compliance.evaluateParty(c, { kind: "client", partyId: clientId })).flags.map((f) => f.message);
    expect(await gaps()).toContain(missing);

    const request = (await openRequests()).find((r) => r.files_as === "BUSINESS_LICENSE");
    expect(request).toBeTruthy();

    // The client sends the scan from the portal …
    const sent = await svc.uploadForRequest(c, {
      clientId, requestId: request.client_request_id, file: pdf(), email: "elisha@goum.cm", name: "Elisha Godwin", slug: "citenant",
    });
    expect(sent.status).toBe("SUBMITTED");

    // … and staff accept it with what the type asks for (expiry, authority).
    await svc.reviewRequest(c, {
      requestId: request.client_request_id,
      decision: "ACCEPT",
      document: { issued_on: "2026-01-15", expires_on: "2031-01-15", issuing_authority: "Greffe du Tribunal de Commerce de Douala" },
      actor: { user_id: null },
    });

    // Client 360 › Documents: one VERIFIED row of that type, with the fields.
    const doc = await one(
      `SELECT document_id, verification_status, expires_on::text AS expires_on, issuing_authority
         FROM client_document WHERE client_id = $1 AND document_type_id = $2
        ORDER BY created_at DESC LIMIT 1`,
      [clientId, rccmType.document_type_id],
    );
    expect(doc).toMatchObject({
      verification_status: "VERIFIED",
      expires_on: "2031-01-15",
      issuing_authority: "Greffe du Tribunal de Commerce de Douala",
    });
    const row = await one("SELECT status, client_document_id FROM client_request WHERE client_request_id = $1", [request.client_request_id]);
    expect(row).toEqual({ status: "ACCEPTED", client_document_id: doc.document_id });

    // The gap is gone.
    expect(await gaps()).not.toContain(missing);

    // And the client sees what they sent in the portal's Library — under the
    // portal's own name for it (the dictionary's RCCM), which is what the
    // client asked for and uploaded against.
    const library = await portalRepo.clientDocuments(c, clientId);
    expect(library.find((l) => l.doc_id === sent.answer_doc_id)).toMatchObject({
      doc_type_code: "RCCM",
      original_name: "rccm.pdf",
      status: "VERIFIED",
    });

    // Nothing is asked twice: the RCCM is on file, so no new request opens.
    expect(await openCodes()).not.toContain("BUSINESS_LICENSE");
  });

  // The registry has no "BL_AWB", the one code an import file asks for: the client read the
  // code itself on the portal, and "a question" in the email.
  test("an import file asks for the Bill of Lading, an air one for the Air Waybill, on the portal and in the email", async () => {
    const { requests: mailed } = require("../../src/modules/portal/portal_notify.repo");
    const { requestById } = require("../../src/modules/portal/portal_client.repo");
    const files = [];
    try {
      for (const [key, code] of [["SEA_FREIGHT_IMPORT", "BL"], ["AIR_FREIGHT_IMPORT", "MAWB"]]) {
        const service = await one("SELECT service_type_id FROM service_type WHERE key = $1", [key]);
        const file = await one(
          "INSERT INTO dossier (ref, client_id, service_type_id, status) VALUES ($1, $2, $3, 'OPEN') RETURNING dossier_id",
          [`BLN-${key}-${Date.now()}`, clientId, service.service_type_id],
        );
        files.push({ id: file.dossier_id, named: await one("SELECT name_en, name_fr FROM dictionary_ref WHERE kind = 'DOCUMENT_TYPE' AND code = $1", [code]) });
      }
      const asked = (await svc.requests(c, { clientId })).filter((r) => r.doc_type_code === "BL_AWB");
      for (const f of files) {
        const r = asked.find((x) => x.dossier_id === f.id);
        expect([r.doc_type_en, r.doc_type_fr]).toEqual([f.named.name_en, f.named.name_fr]);
        const [m] = await mailed(c, { clientId, ids: [r.client_request_id] });
        expect([m.doc_type_en, m.doc_type_fr]).toEqual([f.named.name_en, f.named.name_fr]);
        expect((await requestById(c, r.client_request_id)).doc_type_en).toBe(f.named.name_en);
      }
    } finally {
      await c.query("DELETE FROM client_request WHERE dossier_id = ANY($1::uuid[])", [files.map((f) => f.id)]);
      await c.query("DELETE FROM dossier WHERE dossier_id = ANY($1::uuid[])", [files.map((f) => f.id)]);
    }
  });

  // Owner, 27/12/2026: the company declares to customs itself, so it never asks its client for the declaration.
  test("the declarations the company makes itself are never asked of the client, unless a person asks", async () => {
    const OURS = ["CUSTOMS_DECLARATION", "EXPORT_DECLARATION"];
    const files = {};
    const byHand = async (dossierId, code, source) =>
      (await one(
        "INSERT INTO client_request (client_id, dossier_id, source, kind, doc_type_code, status) VALUES ($1, $2, $3, 'DOCUMENT', $4, 'OPEN') RETURNING client_request_id",
        [clientId, dossierId, source, code],
      )).client_request_id;
    const statusOf = async (id) => (await one("SELECT status FROM client_request WHERE client_request_id = $1", [id])).status;
    try {
      for (const key of ["SEA_FREIGHT_IMPORT", "SEA_FREIGHT_EXPORT"]) {
        const service = await one("SELECT service_type_id FROM service_type WHERE key = $1", [key]);
        files[key] = (await one(
          "INSERT INTO dossier (ref, client_id, service_type_id, status) VALUES ($1, $2, $3, 'OPEN') RETURNING dossier_id",
          [`DEC-${key}-${Date.now()}`, clientId, service.service_type_id],
        )).dossier_id;
      }
      // The rule is still there, for the team's own checklist: it is the asking that stops.
      const { rows: rules } = await c.query(
        "SELECT DISTINCT doc_type_code FROM document_requirement WHERE applies_to = 'DOSSIER' AND is_active AND is_mandatory AND doc_type_code = ANY($1::text[]) ORDER BY 1", [OURS],
      );
      expect(rules.map((r) => r.doc_type_code)).toEqual(OURS);

      // Asked by the rule before this was decided, and asked by one of the team.
      const old = await byHand(files.SEA_FREIGHT_IMPORT, "CUSTOMS_DECLARATION", "RULE");
      const asked = await byHand(files.SEA_FREIGHT_EXPORT, "EXPORT_DECLARATION", "STAFF");

      const requests = await svc.requests(c, { clientId });
      const openOn = (key) => requests.filter((r) => r.dossier_id === files[key] && r.status === "OPEN");
      expect(openOn("SEA_FREIGHT_IMPORT").map((r) => r.doc_type_code)).toContain("BL_AWB");
      expect(openOn("SEA_FREIGHT_IMPORT").filter((r) => OURS.includes(r.doc_type_code))).toEqual([]);
      expect(openOn("SEA_FREIGHT_EXPORT").filter((r) => OURS.includes(r.doc_type_code)).map((r) => r.client_request_id)).toEqual([asked]);
      expect(await statusOf(old)).toBe("CANCELLED");
      expect(await statusOf(asked)).toBe("OPEN");

      // And the next read does not ask again.
      await svc.requests(c, { clientId });
      const { rows: now } = await c.query(
        "SELECT client_request_id FROM client_request WHERE dossier_id = ANY($1::uuid[]) AND doc_type_code = ANY($2::text[]) AND status = 'OPEN'", [Object.values(files), OURS],
      );
      expect(now.map((r) => r.client_request_id)).toEqual([asked]);
    } finally {
      await c.query("DELETE FROM client_request WHERE dossier_id = ANY($1::uuid[])", [Object.values(files)]);
      await c.query("DELETE FROM dossier WHERE dossier_id = ANY($1::uuid[])", [Object.values(files)]);
    }
  });
});
