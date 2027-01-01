"use strict";

/**
 * SIG-01, 02, 03: a signed paper is locked, its file is made once, and a
 * correction is the next version. Against a real Postgres, on a delivery note.
 *
 * On LIVE a transit order signed by both sides was changed five minutes later,
 * and its check page still said "this is the exact file": every print wrote a
 * new file over the signed one and gave the signatures the new fingerprint. No
 * stubbed connection could have shown it, because it was the rows that agreed.
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant; self-skips
 * otherwise.
 */

const crypto = require("crypto");

// A test value: links are made and read here with it, and with nothing else.
process.env.SIGNATURE_TOKEN_PEPPER = process.env.SIGNATURE_TOKEN_PEPPER || "test-pepper-".repeat(4);

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

const notes = require("../../src/modules/operations/delivery_note/delivery_note.service");
const signed = require("../../src/modules/vault/document_signature/signed_paper.service");
const signatures = require("../../src/modules/vault/document_signature/document_signature.service");
const sigRepo = require("../../src/modules/vault/document_signature/document_signature.repo");
const portal = require("../../src/modules/vault/document_verification/document_verification.service");
const templates = require("../../src/modules/documents/template/template.service");
const canonical = require("../../src/services/signatures/canonical");
const tokens = require("../../src/services/signatures/tokens");
const pdf = require("../../src/services/pdf.service");
const storage = require("../../src/services/storage.service");

const tag = crypto.randomBytes(3).toString("hex").toUpperCase();
const TYPE = "DELIVERY_NOTE";

d("a signed paper (SIG-01, 02, 03)", () => {
  let pool;
  let c;
  let user;
  let dossier;
  const disk = new Map();
  let drawn;

  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const refOf = (id) => `delivery_note:${id}`;
  const codeOf = (p) => p.then(() => null, (e) => e.code);
  const files = async (id) => (await c.query("SELECT * FROM document_vault WHERE entity_ref = $1 ORDER BY created_at, doc_id", [refOf(id)])).rows;

  /** A note as the product makes one: drafted, approved, issued. */
  async function issued() {
    const { delivery_note_id: id } = await notes.create(c, {
      dossierId: dossier, consignee: "Baobab Trading", address: "Gate 4", lines: [{ label: "Crates", qty: 2 }], actor: user,
    });
    await c.query("UPDATE delivery_note SET approval_state = 'APPROVED' WHERE delivery_note_id = $1", [id]);
    await notes.issue(c, { id, actor: user });
    return id;
  }

  /** One side signs what the note says now. `over` makes one from before this rule. */
  async function sign(id, party, { version, ...over } = {}) {
    const doc = await signatures.loadDoc(c, { docType: TYPE, entityRef: refOf(id) });
    const { payload, hash, version: v } = canonical.build(TYPE, doc, version);
    // The client proves who they are with the code sent to their address.
    const otp = party === "EXTERNAL" && (await one(
      "INSERT INTO signature_otp (entity_ref, content_hash, sent_to, code_hash, expires_at, user_id) VALUES ($1, $2, $3, 'x', now(), $4) RETURNING otp_id",
      [refOf(id), hash, `client.${tag}@example.test`, user.user_id],
    )).otp_id;
    return sigRepo.insert(c, {
      entity_ref: refOf(id), doc_type: TYPE, payload_version: v, content_hash: hash, content_payload: JSON.stringify(payload),
      assurance_level: party === "INTERNAL" ? "AES_SESSION" : "AES_OTP", visual_mark: "STAMP", preset_code: "STAMP",
      party, identity_source: party === "INTERNAL" ? "SESSION" : "DECLARED",
      signer_name: party === "INTERNAL" ? "Our Signatory" : "Their Signatory", signer_email: `${party}.${tag}@example.test`.toLowerCase(),
      ...(party === "INTERNAL" ? { signer_user_id: user.user_id } : { otp_challenge_id: otp }), verify_code: tokens.mintVerifyCode(), ...over,
    });
  }
  const both = async (id, opts) => [await sign(id, "INTERNAL", opts), await sign(id, "EXTERNAL", opts)];
  const check = async (code) => portal.resolve(c, { code, lang: "en" });

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    c = await pool.connect();
    await c.query("SET search_path TO live, public");
    await c.query("BEGIN");
    drawn = jest.spyOn(pdf, "renderHtml").mockImplementation(async (html) => Buffer.from(`%PDF ${drawn.mock.calls.length} ${crypto.createHash("sha256").update(html).digest("hex")}`));
    // An ordinary print, one that is not signed, is drawn by the same stand-in.
    const { renderAndStore } = pdf;
    jest.spyOn(pdf, "renderAndStore").mockImplementation((client, opts) => renderAndStore(client, { ...opts, render: pdf.renderHtml }));
    jest.spyOn(storage, "put").mockImplementation(async (buffer, { key }) => {
      disk.set(key, buffer);
      return { key };
    });
    jest.spyOn(storage, "get").mockImplementation(async (key) => disk.get(key));
    user = await one(
      "INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, 'Our Signatory', 'x', 'ACTIVE') RETURNING user_id, email", [`ops.${tag}@example.test`],
    );
    const entity = (await one("SELECT entity_id FROM corporate_entity ORDER BY created_at LIMIT 1")).entity_id;
    const client = (await one("INSERT INTO client_master (name) VALUES ($1) RETURNING client_id", [`Baobab ${tag}`])).client_id;
    dossier = (await one("INSERT INTO dossier (dossier_id, entity_id, client_id, ref) VALUES (gen_random_uuid(), $1, $2, $3) RETURNING dossier_id", [entity, client, `F-${tag}`])).dossier_id;
  });

  // One test's refused statement must not fail the next one's.
  beforeEach(() => c.query("SAVEPOINT each"));
  afterEach(() => c.query("ROLLBACK TO SAVEPOINT each"));

  afterAll(async () => {
    if (!pool) return;
    await c.query("ROLLBACK").catch(() => {});
    c.release();
    await pool.end();
    jest.restoreAllMocks();
  });

  test("a draft is not signed: it still changes, and it carries no check code", async () => {
    const { delivery_note_id: id } = await notes.create(c, { dossierId: dossier, consignee: "X", address: "Gate 1", lines: [{ label: "Crates", qty: 1 }], actor: user });
    expect(await codeOf(signed.assertIssued(c, TYPE, id, {}))).toBe("PAPER_IS_DRAFT");
  });

  test("signed, no field of it changes: an issued note is opened first, and one the client signed is corrected", async () => {
    const id = await issued();
    expect(await codeOf(notes.update(c, { id, patch: { address: "Gate 5" }, actor: user }))).toBe("LOCKED");
    await both(id);
    expect(await codeOf(notes.update(c, { id, patch: { address: "Gate 6" }, actor: user }))).toBe("LOCKED");
    expect(await codeOf(notes.unlock(c, { id, reason: "Wrong gate", actor: user }))).toBe("PAPER_SIGNED");
    expect((await notes.get(c, id)).address).toBe("Gate 4");
  });

  test("out for signature, it is locked too, and unlocking it cancels the request", async () => {
    const id = await issued();
    const { request_id: request } = await one(
      `INSERT INTO signature_request (entity_ref, doc_type, payload_version, content_hash, allowed_presets, status, expires_at, created_by)
       VALUES ($1, $2, 2, 'h', ARRAY['STAMP'], 'SENT', now() + interval '7 days', $3) RETURNING request_id`, [refOf(id), TYPE, user.user_id],
    );
    expect(await codeOf(notes.update(c, { id, patch: { address: "Gate 6" }, actor: user }))).toBe("LOCKED");
    // The client has not signed: it is unlocked, not corrected as a new version.
    expect(await codeOf(notes.correct(c, { id, reason: "Wrong gate", actor: user }))).toBe("BAD_STATE");
    const after = await notes.unlock(c, { id, reason: "Wrong gate", actor: user });
    expect(after.status).toBe("DRAFT");
    // Nobody had signed: there is no version to replace.
    expect(after.paper).toMatchObject({ version: 1, locked: false, earlier: [] });
    expect((await one("SELECT status FROM signature_request WHERE request_id = $1", [request])).status).toBe("VOIDED");
  });

  test("with one side only, it waits; when both have signed, its file is made once and never written again", async () => {
    const id = await issued();
    await sign(id, "INTERNAL");
    expect(await signed.file(c, { docType: TYPE, recordId: id })).toMatchObject({ stands: "WAITING", file: null });
    await sign(id, "EXTERNAL");

    const first = await templates.generate(c, { docType: TYPE, recordId: id, actor: user });
    const [row] = await files(id);
    expect(row).toMatchObject({ doc_id: first.doc_id, status: "VERIFIED", content_hash: first.content_hash });
    expect(row.sealed_at).toBeTruthy();
    const { rows: sigs } = await c.query("SELECT artifact_hash, document_vault_id FROM document_signature WHERE entity_ref = $1", [refOf(id)]);
    expect(sigs).toEqual([1, 2].map(() => ({ artifact_hash: row.content_hash, document_vault_id: row.doc_id })));

    // Viewed, printed and sent: the same bytes, whatever is asked for.
    drawn.mockClear();
    const again = await templates.generate(c, { docType: TYPE, recordId: id, actor: user, language: "fr" });
    const shown = await templates.documentSheet(c, { docType: TYPE, recordId: id });
    expect(again.buffer.equals(first.buffer) && shown.pdf.equals(first.buffer)).toBe(true);
    expect(drawn).not.toHaveBeenCalled();
    expect(await files(id)).toEqual([row]);

    // Nor does an upload take its place in the Library.
    const { newVersionOf } = require("../../src/modules/vault/document_vault/document_vault.service");
    expect(await codeOf(newVersionOf(c, row.doc_id))).toBe("PAPER_SIGNED");

    // Not even a script writes over it.
    await c.query("SAVEPOINT try");
    await expect(c.query("UPDATE document_vault SET content_hash = 'other' WHERE doc_id = $1", [row.doc_id])).rejects.toThrow();
    await c.query("ROLLBACK TO SAVEPOINT try");
  });

  test("corrected once the client has signed: version 2 keeps the number, version 1 shows as replaced, and its file stays", async () => {
    const id = await issued();
    const [ours, theirs] = await both(id);
    const { file: v1 } = await signed.file(c, { docType: TYPE, recordId: id });
    const { doc_number: number } = await notes.get(c, id);
    expect((await check(theirs.verify_code)).status).toBe("VALID");

    // One move, as on the transit order: a correction that is refused leaves the signed note as it was.
    await c.query("SAVEPOINT refused");
    expect(await codeOf(notes.correct(c, { id, reason: "The gate was wrong", containers: [{}], actor: user }))).toBeTruthy();
    await c.query("ROLLBACK TO SAVEPOINT refused");
    expect(await notes.get(c, id)).toMatchObject({ status: "ISSUED", address: "Gate 4", paper: { version: 1, signed: true } });

    // The officer of its file hears that it is open again, and why (TRO-20).
    const { user_id: officer } = await one("INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, 'The Officer', 'x', 'ACTIVE') RETURNING user_id", [`officer.${tag}@example.test`]);
    await c.query("UPDATE dossier SET owner_ops_id = $2 WHERE dossier_id = $1", [dossier, officer]);
    const draft = await notes.correct(c, { id, reason: "The gate was wrong", patch: { address: "Gate 9" }, actor: user });
    expect((await c.query("SELECT user_id, body FROM notification WHERE entity_ref = $1 AND event_type_key = 'delivery_note.unlocked'", [refOf(id)])).rows)
      .toEqual([{ user_id: officer, body: expect.stringMatching(/to be changed\. Reason: The gate was wrong\.$/) }]);
    expect(draft).toMatchObject({ status: "DRAFT", ref: number, approval_state: null, address: "Gate 9", unlock_reason: "The gate was wrong" });
    // Saved from a page that was open before that: said, and not written over it.
    await expect(notes.correct(c, { id, reason: "The gate was wrong", patch: { address: "Gate 5" }, actor: user })).rejects.toMatchObject({ message: expect.stringMatching(/^Somebody else opened/) });
    expect(draft.paper).toMatchObject({ version: 2, locked: false });
    expect(draft.paper.earlier).toEqual([expect.objectContaining({ version_no: 1, reason: "The gate was wrong", doc_id: v1.doc_id })]);

    for (const s of [ours, theirs]) {
      const out = await check(s.verify_code);
      expect(out.status).toBe("REPLACED");
      expect(out.replaced.by_version).toBe(2);
      expect(out.verdicts.map((v) => [v.key, v.state])).toEqual([["artifact", "PASS"]]);
    }

    await c.query("UPDATE delivery_note SET approval_state = 'APPROVED' WHERE delivery_note_id = $1", [id]);
    await notes.issue(c, { id, actor: user });
    expect((await notes.get(c, id)).doc_number).toBe(number);
    await both(id);
    const { file: v2 } = await signed.file(c, { docType: TYPE, recordId: id });
    expect(v2.doc_id).not.toBe(v1.doc_id);
    const rows = await files(id);
    expect(rows).toHaveLength(2);
    const [first, second] = [v1, v2].map((v) => rows.find((r) => r.doc_id === v.doc_id));
    expect(first).toMatchObject({ content_hash: v1.content_hash, replaced_at: expect.any(Date), replaces_doc_id: null });
    // The Library lists version 2 alone, and version 1 among its versions.
    expect(second).toMatchObject({ replaced_at: null, replaces_doc_id: v1.doc_id });
  });

  test("papers signed before this rule: the script counts first, then files those that still say what was signed", async () => {
    const { fileAll } = require("../../scripts/ops/file-signed-papers");
    const old = { version: 1, artifact_hash: "the-print-of-that-day" };
    const kept = await issued();
    const [keptOurs] = await both(kept, old);
    const changed = await issued();
    await both(changed, old);
    await c.query("UPDATE delivery_note SET address = 'Somewhere else' WHERE delivery_note_id = $1", [changed]);
    const waiting = await issued();
    const waitingOurs = await sign(waiting, "INTERNAL", old);
    const aboutTheFile = async (sig) => (await check(sig.verify_code)).verdicts.find((v) => v.key === "artifact");
    // Everybody has signed: no file is promised. One side is missing: it will be filed when they sign.
    expect((await aboutTheFile(keptOurs)).message).toBe("This paper was signed before signed files were kept.");
    expect((await aboutTheFile(waitingOurs)).message).toBe("The signed file is archived once the last person has signed.");
    const run = async (opts) => (await fileAll(c, opts)).byType.get(TYPE);
    const others = await run({});

    // Printing one files nothing: only the script does.
    expect((await signed.file(c, { docType: TYPE, recordId: kept })).stands).toBe("OLD");
    expect(await signed.examine(c, { docType: TYPE, recordId: kept, old: true })).toMatchObject({ ready: true, keep: false });
    // Counting wrote nothing, so a second count says the same.
    expect(await run({})).toEqual(others);

    const first = await fileAll(c, { apply: true });
    expect(first.byType.get(TYPE)).toEqual(others);
    expect(first.changed).toContain(`${TYPE} ${changed}`);
    expect((await signed.examine(c, { docType: TYPE, recordId: kept })).stands).toBe("FILED");
    expect((await aboutTheFile(keptOurs)).state).toBe("PASS");
    expect((await files(changed)).some((f) => f.sealed_at)).toBe(false);
    expect((await files(waiting)).some((f) => f.sealed_at)).toBe(false);

    // Run again, there is nothing left to file.
    drawn.mockClear();
    expect(await run({ apply: true })).toMatchObject({ kept: 0, made: 0, filed: others.filed + others.kept + others.made });
    expect(drawn).not.toHaveBeenCalled();
  });

  test("a signature withdrawn leaves the signed file behind", async () => {
    const id = await issued();
    const [ours] = await both(id);
    const { file: with2 } = await signed.file(c, { docType: TYPE, recordId: id });
    await signatures.revoke(c, { id: ours.signature_id, reason: "Signed for another company", actor: user });
    expect(await signed.filed(c, { docType: TYPE, recordId: id })).toBeNull();
    expect((await files(id))[0]).toMatchObject({ doc_id: with2.doc_id, content_hash: with2.content_hash });
  });

  test("signed by hand: a corrected version keeps the scan, and nothing is ever written over it", async () => {
    const id = await issued();
    await sign(id, "INTERNAL");
    // What an upload leaves: the client's scan, under the paper's own reference.
    const scan = await one(
      `INSERT INTO document_vault (entity_ref, doc_type, storage_path, content_hash, status, original_name)
       VALUES ($1, 'POD', 'tenant_example/vault/doc_0a1b2c3d4e5f6071.pdf', 'scan', 'VERIFIED', 'signed.pdf') RETURNING *`, [refOf(id)],
    );
    await notes.confirmDelivery(c, { id, receivedByName: "Their Storekeeper", signatureVaultId: scan.doc_id, actor: user });

    const after = await notes.correct(c, { id, reason: "Wrong gate", actor: user });
    expect(after.paper).toMatchObject({ version: 2, locked: false, earlier: [{ version_no: 1, doc_id: scan.doc_id }] });

    // The next version is issued, signed online by both, and filed.
    await c.query("UPDATE delivery_note SET approval_state = 'APPROVED' WHERE delivery_note_id = $1", [id]);
    await notes.issue(c, { id, actor: user });
    await both(id);
    const { stands, file } = await signed.file(c, { docType: TYPE, recordId: id });
    expect(stands).toBe("FILED");
    expect(file.doc_id).not.toBe(scan.doc_id);
    // One of ours withdraws: the file is made again, still beside the scan.
    await signed.oneWithdrawn(c, refOf(id));
    await signed.file(c, { docType: TYPE, recordId: id });

    expect(await one("SELECT * FROM document_vault WHERE doc_id = $1", [scan.doc_id])).toEqual(scan);
  });

  test("purged with its file, it leaves neither version behind, and both signed files go", async () => {
    const plan = require("../../src/services/platform/purge/plan");
    const execute = require("../../src/services/platform/purge/execute");
    const { keptForGood, tablesHolding } = require("../helpers/purge-paper");
    const id = await issued();
    await both(id);
    await signed.file(c, { docType: TYPE, recordId: id });
    await notes.correct(c, { id, reason: "Wrong gate", actor: user });
    await c.query("UPDATE delivery_note SET approval_state = 'APPROVED' WHERE delivery_note_id = $1", [id]);
    await notes.issue(c, { id, actor: user });
    await both(id);
    await signed.file(c, { docType: TYPE, recordId: id });
    const sealed = (await files(id)).filter((f) => f.sealed_at);
    expect(sealed).toHaveLength(2);
    expect(await tablesHolding(c, id)).toContain("paper_version");

    const p = await plan.build(c, { type: "dossier", id: dossier });
    expect(p.blockers).toEqual([]);
    // What goes to the 30 day quarantine: the file of each version.
    expect(p.files.map((f) => f.storage_path)).toEqual(expect.arrayContaining(sealed.map((f) => f.storage_path)));
    await execute.run(c, p, {
      purge_id: crypto.randomUUID(), ref: `PG-${tag}`, reason: "integration test", approval: {},
      actor: { name: "Test Admin", email: "admin@example.test", ip: "127.0.0.1" },
    });
    const kept = await keptForGood(c);
    for (const gone of [id, ...sealed.map((f) => f.doc_id)]) {
      expect((await tablesHolding(c, gone)).filter((t) => !kept.has(t))).toEqual([]);
    }
  });

  describe("a link sent before the paper was corrected", () => {
    const links = require("../../src/modules/vault/signature_public/signature_public.service");
    /** One person outside is asked, by link, and opens the document. */
    async function asked(id) {
      const doc = await signatures.loadDoc(c, { docType: TYPE, entityRef: refOf(id) });
      const { payload, hash, version } = canonical.build(TYPE, doc);
      const { token, hmac } = tokens.mintSignToken();
      const requests = require("../../src/modules/vault/signature_request/signature_request.repo");
      const until = new Date(Date.now() + 7 * 864e5);
      const { request_id: request } = await requests.insertRequest(c, {
        entity_ref: refOf(id), doc_type: TYPE, payload_version: version, content_hash: hash, content_payload: JSON.stringify(payload),
        allowed_presets: ["STAMP"], status: "SENT", expires_at: until, created_by: user.user_id,
      });
      const { party_id: party } = await requests.insertParty(c, {
        request_id: request, sequence_no: 1, party_kind: "COUNTERPARTY", source: "ON_FILE", source_ref: "client", full_name: "Their Signatory",
        email: `external.${tag}@example.test`.toLowerCase(), language: "en", allowed_presets: ["STAMP"], status: "SENT",
        sign_token_hmac: hmac, sign_expires_at: until,
      });
      const open = async () => {
        const row = await one("SELECT * FROM signature_request WHERE request_id = $1", [request]);
        const { state, signed: mine, as_requested: told } = await links.resolve(c, { token, lang: "en" });
        // Neither the page nor its summary is ever the draft that came after.
        expect(JSON.stringify(told)).not.toContain("Not for them yet");
        expect(told).not.toBeNull();
        const doc_id = await links.documentFor(c, { request: row });
        const file = doc_id && await one("SELECT * FROM document_vault WHERE doc_id = $1", [doc_id]);
        return { state, mine, page: file && disk.get(file.storage_path).toString() };
      };
      return { request, party, open };
    }

    test("never opened on the new draft: it keeps the page it was sent", async () => {
      const id = await issued();
      const link = await asked(id);
      const before = await link.open();
      expect(before).toMatchObject({ state: "OPEN", page: expect.any(String) });
      await notes.unlock(c, { id, reason: "Wrong gate", actor: user });
      await notes.update(c, { id, patch: { address: "Not for them yet" }, actor: user });
      await templates.generate(c, { docType: TYPE, recordId: id, actor: user });
      expect(await link.open()).toEqual({ state: "CLOSED", mine: null, page: before.page });
    });

    test("signed by them, then corrected: it no longer says that it stands", async () => {
      const id = await issued();
      const link = await asked(id);
      const before = await link.open();
      await sign(id, "EXTERNAL", { signature_request_id: link.request });
      await c.query("UPDATE signature_party SET status = 'SIGNED' WHERE party_id = $1", [link.party]);
      expect((await link.open()).state).toBe("SIGNED");
      await notes.correct(c, { id, reason: "Wrong gate", actor: user });
      await notes.update(c, { id, patch: { address: "Not for them yet" }, actor: user });
      await templates.generate(c, { docType: TYPE, recordId: id, actor: user });
      expect(await link.open()).toEqual({ state: "AMENDED", mine: null, page: before.page });
    });
  });

  test("corrected twice at once: the second finds a draft, and there is one version 2", async () => {
    const id = await issued();
    await both(id);
    await notes.correct(c, { id, reason: "Wrong gate", actor: user });
    expect(await codeOf(notes.correct(c, { id, reason: "Wrong driver", actor: user }))).toBe("BAD_STATE");
    expect((await notes.get(c, id)).paper).toMatchObject({ version: 2, earlier: [{ version_no: 1, reason: "Wrong gate" }] });
  });

  test("a correction refused at approval stays version 2, a draft nobody can sign", async () => {
    const id = await issued();
    const [, theirs] = await both(id);
    await notes.correct(c, { id, reason: "Wrong gate", actor: user });
    await c.query("UPDATE delivery_note SET approval_state = 'REJECTED', approval_note = 'Still wrong' WHERE delivery_note_id = $1", [id]);
    expect((await notes.get(c, id)).paper).toMatchObject({ version: 2, locked: false });
    expect(await codeOf(signed.assertIssued(c, TYPE, id, {}))).toBe("PAPER_IS_DRAFT");
    // Version 1 does not come back.
    expect((await check(theirs.verify_code)).status).toBe("REPLACED");
    await notes.update(c, { id, patch: { address: "Gate 9" }, actor: user });
  });

  test("a signature that reached a draft all the same is not a dead end: the draft is corrected", async () => {
    const id = await issued();
    await notes.unlock(c, { id, reason: "Wrong gate", actor: user });
    await sign(id, "INTERNAL");
    expect(await codeOf(notes.update(c, { id, patch: { address: "Gate 9" }, actor: user }))).toBe("PAPER_SIGNED");
    expect((await notes.correct(c, { id, reason: "Signed by mistake", actor: user })).paper).toMatchObject({ signed: false, locked: false });
    await notes.update(c, { id, patch: { address: "Gate 9" }, actor: user });
  });

  /*
   * A copy printed to be signed by hand. A correction does not call back what is
   * on paper: its scan, matched by hand later, used to sign the new draft.
   */
  describe("a copy signed by hand", () => {
    const wet = require("../../src/modules/vault/signature_wet/signature_wet.service");
    const wetRepo = require("../../src/modules/vault/signature_wet/signature_wet.repo");
    async function printed(id) {
      const { hash, version, payload } = canonical.build(TYPE, await signatures.loadDoc(c, { docType: TYPE, entityRef: refOf(id) }));
      const job = await wetRepo.insertJob(c, {
        entity_ref: refOf(id), doc_type: TYPE, content_hash: hash, payload_version: version, content_payload: JSON.stringify(payload),
        print_code: crypto.randomBytes(9).toString("hex").toUpperCase(), status: "PRINTED",
      });
      // One transaction has one clock.
      await c.query("UPDATE signature_print_job SET created_at = now() - interval '1 hour' WHERE print_job_id = $1", [job.print_job_id]);
      return job.print_job_id;
    }
    async function scanned() {
      const { doc_id: doc } = await one("INSERT INTO document_vault (entity_ref, doc_type, storage_path, status) VALUES ($1, 'SCAN', $2, 'VERIFIED') RETURNING doc_id", [`scan:${crypto.randomUUID()}`, `scans/${tag}.pdf`]);
      return (await wetRepo.insertIngest(c, { source: "UPLOAD", document_vault_id: doc })).ingest_id;
    }

    test("is matched while its version stands", async () => {
      const id = await issued();
      const [printJobId, ingestId] = [await printed(id), await scanned()];
      await wet.bind(c, { ingestId, printJobId, actor: user });
      expect((await notes.get(c, id)).paper).toMatchObject({ signed: true, version: 1 });
    });

    test("is refused once the paper was corrected, and the draft stays free", async () => {
      const id = await issued();
      const [printJobId, ingestId] = [await printed(id), await scanned()];
      await both(id);
      await notes.correct(c, { id, reason: "Wrong gate", actor: user });
      expect(await codeOf(wet.bind(c, { ingestId, printJobId, actor: user }))).toBe("COPY_OUT_OF_DATE");
      expect((await notes.get(c, id)).paper).toMatchObject({ signed: false, version: 2 });
    });
  });

  test.each([
    ["COSTING", ["ACKNOWLEDGED"], 1],
    ["COSTING", ["ACKNOWLEDGED", "APPROVED_DISPATCH"], 2],
    ["CASH_REQUEST", ["REQUESTED"], 1],
    ["CASH_REQUEST", ["REQUESTED", "APPROVED_PAYMENT"], 2],
  ])("a %s that comes back with the seals %p is version %i", async (type, reasons, version) => {
    const entityRef = `${type.toLowerCase()}:${crypto.randomUUID()}`;
    const seals = [];
    for (const reason of reasons) {
      seals.push(await sigRepo.insert(c, {
        entity_ref: entityRef, doc_type: type, payload_version: 9, content_hash: "h", content_payload: "{}", assurance_level: "SES", visual_mark: "STAMP",
        preset_code: "STAMP", sign_reason: reason, party: "INTERNAL", identity_source: "SESSION", signer_user_id: user.user_id, signer_name: "Our Signatory", verify_code: tokens.mintVerifyCode(),
      }));
    }
    expect((await signed.end(c, { entityRef, reason: "Last year's rate", actor: user })).version).toBe(version);
    expect((await one("SELECT count(*)::int AS n FROM paper_version WHERE entity_ref = $1", [entityRef])).n).toBe(version - 1);
    // Replaced either way; the number is given only when there is one.
    expect(await check(seals[0].verify_code)).toMatchObject({ status: "REPLACED", replaced: { by_version: version > 1 ? version : null } });
  });
});
