"use strict";

/**
 * The payslip's seals and its email (14820).
 *
 *   Validate and Post seals EVERY payslip in the validator's own name, with the
 *       company seal, best-effort: one payslip that cannot be sealed neither
 *       stops the others nor undoes the validation.
 *   The employee acknowledges their OWN payslip, once, after it is issued, and
 *       their seal never needs the company seal a payslip requires.
 *   The email carries no amount, and leaves from the company's own address.
 */

jest.mock("../../src/config/logger", () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn(), debug: jest.fn() } }));

const mockSignInternal = jest.fn();
const mockSettle = jest.fn();
const mockLoadRecord = jest.fn();
const mockGenerate = jest.fn();
jest.mock("../../src/modules/vault/document_signature/document_signature.service", () => ({ signInternal: (...a) => mockSignInternal(...a) }));
jest.mock("../../src/modules/vault/document_signature/signing-proof.service", () => ({ settle: (...a) => mockSettle(...a) }));
jest.mock("../../src/modules/documents/template/template.service", () => ({
  loadRecord: (...a) => mockLoadRecord(...a),
  generate: (...a) => mockGenerate(...a),
}));

const seal = require("../../src/modules/hr/payroll/payslip.seal");
const mail = require("../../src/modules/hr/payroll/payslip.mail");

/** A client that answers by the first words of the SQL, and records every query. */
function fakeClient(answers = {}) {
  const queries = [];
  return {
    queries,
    query: jest.fn(async (sql, params) => {
      queries.push({ sql: String(sql), params });
      for (const [start, rows] of Object.entries(answers)) {
        if (String(sql).replace(/\s+/g, " ").trim().startsWith(start)) {
          return { rows: typeof rows === "function" ? rows(params) : rows };
        }
      }
      return { rows: [] };
    }),
  };
}

const ITEMS = [{ payroll_run_item_id: "i-1" }, { payroll_run_item_id: "i-2" }, { payroll_run_item_id: "i-3" }];
const MARKS = {
  user_id: "u-1",
  signature: { image: "data:image/png;base64,SIG" },
  name_stamp: null,
  seals: [{ entity_id: "e-1", image: "data:image/png;base64,SEAL" }],
};

beforeEach(() => {
  mockSignInternal.mockReset().mockResolvedValue({ signature_id: "s" });
  mockSettle.mockReset().mockResolvedValue({ assurance: "AES_PASSKEY", opensWindow: { userId: "u-1" } });
  mockLoadRecord.mockReset().mockImplementation(async (_c, _t, id) => ({ entity_id: "e-1", data: { number: `BP-${id}`, reader_language: null } }));
  mockGenerate.mockReset();
});

describe("Validate and Post seals every payslip in the run", () => {
  test("in the validator's own name, with their signature and the company seal, reason ISSUED", async () => {
    const c = fakeClient({ "SELECT payroll_run_item_id FROM payroll_run_item": ITEMS });
    const settled = { assurance: "AES_PASSKEY", opensWindow: { userId: "u-1" } };
    const out = await seal.sealRun(c, { runId: "r-1", actor: { user_id: "u-1" }, marks: MARKS, settled });
    expect(out).toEqual({ sealed: 3, failed: 0, reason: null });
    expect(mockSignInternal).toHaveBeenCalledTimes(3);
    for (const [, opts] of mockSignInternal.mock.calls) {
      expect(opts).toMatchObject({
        docType: "PAYSLIP", signReason: "ISSUED", actor: { user_id: "u-1" }, marks: MARKS,
        applyMySignature: true, addCompanySeal: true, silent: false,
      });
    }
    expect(mockSignInternal.mock.calls.map(([, o]) => o.entityRef)).toEqual(["payslip:i-1", "payslip:i-2", "payslip:i-3"]);
  });

  test("one confirmation stands for the run: only the first seal opens the signing window", async () => {
    const c = fakeClient({ "SELECT payroll_run_item_id FROM payroll_run_item": ITEMS });
    const settled = { assurance: "AES_PASSWORD", opensWindow: { userId: "u-1" } };
    await seal.sealRun(c, { runId: "r-1", actor: { user_id: "u-1" }, marks: MARKS, settled });
    const proofs = mockSignInternal.mock.calls.map(([, o]) => o.settled);
    expect(proofs[0]).toBe(settled);
    expect(proofs[1]).toEqual({ assurance: "AES_PASSWORD", opensWindow: null });
    expect(proofs[2]).toEqual({ assurance: "AES_PASSWORD", opensWindow: null });
  });

  test("a payslip that cannot be sealed does not stop the others, and is rolled back to its own savepoint", async () => {
    const c = fakeClient({ "SELECT payroll_run_item_id FROM payroll_run_item": ITEMS });
    mockSignInternal
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(Object.assign(new Error("no seal"), { code: "COMPANY_SEAL_REQUIRED" }))
      .mockResolvedValueOnce({});
    const out = await seal.sealRun(c, { runId: "r-1", actor: { user_id: "u-1" }, marks: MARKS, settled: null });
    expect(out).toEqual({ sealed: 2, failed: 1, reason: "COMPANY_SEAL_REQUIRED" });
    const sql = c.queries.map((q) => q.sql);
    expect(sql.filter((s) => s === "ROLLBACK TO SAVEPOINT payslip_seal")).toHaveLength(1);
    expect(sql.filter((s) => s === "RELEASE SAVEPOINT payslip_seal")).toHaveLength(2);
  });

  test("validated with no marks (the AI), the seals are the session's, with no images", async () => {
    const c = fakeClient({ "SELECT payroll_run_item_id FROM payroll_run_item": ITEMS.slice(0, 1) });
    await seal.sealRun(c, { runId: "r-1", actor: { user_id: "u-1" }, marks: null, settled: null });
    expect(mockSignInternal.mock.calls[0][1]).toMatchObject({ applyMySignature: false, addCompanySeal: false, silent: true, marks: null });
  });

  test("the confirmation is settled against the run's first payslip, and none is settled without one", async () => {
    const c = fakeClient({ "SELECT payroll_run_item_id FROM payroll_run_item": ITEMS.slice(0, 1) });
    await seal.settleForRun(c, { runId: "r-1", actor: { user_id: "u-1" }, proof: { otp_code: "123456" } });
    expect(mockSettle).toHaveBeenCalledWith(c, expect.objectContaining({ docType: "PAYSLIP", entityRef: "payslip:i-1" }));
    mockSettle.mockClear();
    await expect(seal.settleForRun(c, { runId: "r-1", actor: { user_id: "u-1" }, proof: null })).resolves.toBeNull();
    expect(mockSettle).not.toHaveBeenCalled();
  });
});

describe("the employee confirms receipt", () => {
  const owned = (status = "DISBURSED", acknowledged = false) => fakeClient({
    "SELECT pri.payroll_run_item_id, pr.status": (p) => (p[1] === "emp-1" ? [{ payroll_run_item_id: p[0], status }] : []),
    "SELECT 1 FROM document_signature": acknowledged ? [{ "?column?": 1 }] : [],
  });
  const actor = { user_id: "u-9", employee_id: "emp-1" };
  const theirs = { user_id: "u-9", signature: { image: "data:image/png;base64,MINE" }, seals: [] };

  test("with their own signature, reason ACKNOWLEDGED, as the receiving party", async () => {
    await seal.acknowledge(owned(), { runItemId: "i-1", actor, marks: theirs, proof: { password: {} } });
    expect(mockSignInternal).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      entityRef: "payslip:i-1", docType: "PAYSLIP", signReason: "ACKNOWLEDGED",
      applyMySignature: true, receipt: true, marks: theirs,
    }));
    expect(mockSettle).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ entityRef: "payslip:i-1" }));
  });

  test("never somebody else's payslip", async () => {
    await expect(seal.acknowledge(owned(), { runItemId: "i-1", actor: { ...actor, employee_id: "emp-2" }, marks: theirs, proof: {} }))
      .rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
    expect(mockSignInternal).not.toHaveBeenCalled();
  });

  test("not before the payslip is issued, and only once", async () => {
    await expect(seal.acknowledge(owned("APPROVED"), { runItemId: "i-1", actor, marks: theirs, proof: {} }))
      .rejects.toMatchObject({ code: "PAYSLIP_NOT_ISSUED" });
    await expect(seal.acknowledge(owned("DISBURSED", true), { runItemId: "i-1", actor, marks: theirs, proof: {} }))
      .rejects.toMatchObject({ code: "ALREADY_ACKNOWLEDGED", status: 409 });
    expect(mockSignInternal).not.toHaveBeenCalled();
  });
});

describe("the payslip email", () => {
  test("carries no amount, in either language, and one link to confirm receipt", () => {
    for (const lang of ["fr", "en"]) {
      const { subject, html, text } = mail.compose({
        lang, name: "Jean Mballa", period: "2026-07", employer: "SMART LOGISTICS", link: "https://x.test/ack?i=1",
      });
      // What a person reads: the sheet without its stylesheet, and the plain copy.
      const read = html.replace(/<style>[\s\S]*?<\/style>/g, "").replace(/<[^>]*>/g, " ");
      const words = `${subject} ${read} ${text.replace("https://x.test/ack?i=1", "")}`.replace(/2026/g, "");
      expect(words).not.toMatch(/\d/);
      expect(html.match(/<a /g)).toHaveLength(1);
      expect(html).toContain('href="https://x.test/ack?i=1"');
    }
    expect(mail.compose({ lang: "fr", name: "Jean", period: "2026-07" }).subject).toBe("Bulletin de paie // juillet 2026 // Merci de confirmer la réception");
    expect(mail.compose({ lang: "en", name: "Jean", period: "2026-07" }).subject).toBe("Payslip // July 2026 // Please confirm receipt");
    // French elides before a vowel: "d'avril", never "de avril".
    for (const [period, month] of [["2026-04", "d'avril"], ["2026-08", "d'août"], ["2026-10", "d'octobre"]]) {
      expect(mail.compose({ lang: "fr", name: "Jean", period }).text).toContain(`bulletin de paie ${month} 2026`);
    }
  });

  test("the link opens My HR's Pay tab on that payslip", () => {
    expect(mail.acknowledgeLink("https://acme.praxis.test/", "i-1")).toBe("https://acme.praxis.test/workspace/my-hr?tab=pay&acknowledge=i-1");
  });

  const row = (over = {}) => ({
    payroll_run_item_id: "i-1", entity_id: "e-1", period_code: "2026-07", full_name: "Jean Mballa",
    email: "jean@x.test", legal_name: "SMART", default_language: "fr", ...over,
  });
  const deps = (email) => ({
    templateSvc: { generate: async () => ({ doc_id: "d-1" }), loadRecord: async () => ({ data: { reader_language: "en" } }) },
    vault: { fetchBytes: async () => ({ buffer: Buffer.from("%PDF") }) },
    email: { send: email },
  });

  test("leaves from the company's own address with the sealed PDF, in the contract language, and is stamped", async () => {
    const send = jest.fn(async () => ({ messageId: "m" }));
    const c = fakeClient({ "SELECT pri.payroll_run_item_id, pr.entity_id": [row()] });
    const out = await mail.deliverRun(c, { runId: "r-1", origin: "https://acme.test" }, deps(send));
    expect(out).toEqual({ sent: 1, no_email: 0, failed: 0 });
    expect(send).toHaveBeenCalledWith(c, expect.objectContaining({
      to: "jean@x.test", sendPoint: "payslip.sent", entityId: "e-1", entityRef: "payslip:i-1", language: "en",
      subject: "Payslip // July 2026 // Please confirm receipt",
      attachments: [expect.objectContaining({ contentType: "application/pdf" })],
    }));
    expect(c.queries.some((q) => /SET payslip_emailed_at = now\(\)/.test(q.sql))).toBe(true);
  });

  test("records an employee with no email instead of failing the run", async () => {
    const send = jest.fn();
    const c = fakeClient({ "SELECT pri.payroll_run_item_id, pr.entity_id": [row({ email: null })] });
    const out = await mail.deliverRun(c, { runId: "r-1" }, deps(send));
    expect(out).toEqual({ sent: 0, no_email: 1, failed: 0 });
    expect(send).not.toHaveBeenCalled();
    expect(c.queries.find((q) => /payslip_email_error = \$2/.test(q.sql)).params).toEqual(["i-1", "NO_EMAIL"]);
  });

  test("a suppressed send is not recorded as sent", async () => {
    const c = fakeClient({ "SELECT pri.payroll_run_item_id, pr.entity_id": [row()] });
    const out = await mail.deliverRun(c, { runId: "r-1" }, deps(async () => ({ suppressed: true })));
    expect(out.sent).toBe(0);
    expect(c.queries.some((q) => /SET payslip_emailed_at/.test(q.sql))).toBe(false);
  });

  test("only payslips not yet sent, of a run marked Paid, are read", async () => {
    const c = fakeClient({});
    await mail.deliverRun(c, { runId: "r-1" }, deps(jest.fn()));
    expect(c.queries[0].sql).toMatch(/payslip_emailed_at IS NULL AND pr.status = 'DISBURSED'/);
  });
});
