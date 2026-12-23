"use strict";

/**
 * The payslip (bulletin de paie) as a document (14790).
 *
 * The owner's words on the payslip it replaces: "It does not fit on the page.
 * No margins. No structure. No company info. We know what a payslip should
 * look like." Each describe below pins one of those, plus the two owner
 * decisions of 2 Dec 2026 that a refactor would most easily undo: the payslip
 * prints in the employee's contract language, and the legal warnings the run
 * page shows the employer are never printed on the employee's copy.
 *
 * Like the delivery note's test, this reads the template's OUTPUT. The page
 * count itself needs headless Chrome, which CI does not have; the arithmetic
 * that decides the fit does not, and it is what a refactor breaks. The
 * constants in HEIGHT_MM were measured off a Chromium render at the A4 print
 * width, nine cases from a bare slip to 40 rows with a logo and a QR, each
 * confirmed to print on exactly one sheet.
 */

const registry = require("../../src/services/documents/templates/registry");
const kit = require("../../src/services/documents/templates/kit");
const { computePayslip } = require("../../src/modules/hr/payroll/payroll.rules");
const { maskAccount, periodEnd, screenFields, leaveAsOf } = require("../../src/modules/hr/payroll/payslip.document");
const { resolveDocLanguage } = require("../../src/modules/documents/template/template.service");

const TPL = registry.get("PAYSLIP");

const ENTITY = {
  legal_name: "SMART LOGISTICS AND SERVICES LTD",
  address_lines: ["1030, Avenue Douala Manga Bell, Bali", "PO Box 5120, Douala, Cameroun"],
  identifiers: [
    { kind: "NIU", number: "M042116033580Q" },
    { kind: "RCCM", number: "RC/DLA/2021/B/2060" },
  ],
  email: "hr@smartls.cm",
  phone: "+237 233 420 281",
};
const VERIFY = { url: "https://smartls.cm/v/A4B7K92MXQ1P", code: "A4B7K92MXQ1P", qrSvg: '<svg id="verify-qr"></svg>' };
const PNG = "data:image/png;base64,iVBORw0KGgo=";
/** A seal as seal-view builds it: the validator's, with a company seal and a name stamp. */
const SEAL = (over = {}) => ({
  reasonCode: "ISSUED", reason: "Émis", signerName: "Aïssatou Njoya", signerRole: "DRH",
  signedAt: "03/12/2026 10:42 UTC", contentHash: "7c72bd0a9944a474086e", code: "A4B7K92MXQ1P",
  qrSvg: '<svg id="seal-qr"></svg>', forParty: "SMART", markImageB64: PNG,
  companySealB64: PNG, nameStampB64: PNG, ...over,
});

const render = (data, lang = "fr", over = {}, verify = null) =>
  TPL.build(data, kit.mergeCfg({}, { language: lang, ...over }), ENTITY, verify);
/** What a reader sees: the body, without the stylesheets and their comments. */
const visible = (html) => String(html).replace(/<head>[\s\S]*?<\/head>/, "").replace(/<style>[\s\S]*?<\/style>/g, "");
const scaleOf = (html) => Number(String(html).match(/--k:([\d.]+)/)[1]);
const clone = (x) => JSON.parse(JSON.stringify(x));

/** A payslip with `n` allowances and `m` deductions, through the real engine. */
function sized(n, m = 0) {
  const d = clone(TPL.sampleData);
  const earnings = Array.from({ length: n }, (_, i) => ({ label: `Prime ${i + 1}`, amount: 10000 }));
  const kinds = ["ACOMPTE", "GARNISHMENT", "ADVANCE", "LOAN", "DAMAGE", "OTHER"];
  const post = Array.from({ length: m }, (_, i) => ({ label: "x", kind: kinds[i % kinds.length], amount: 5000, reason: "Raison" }));
  d.slip = computePayslip({ base_salary: 900000 }, { base: 900000, base_salary: 900000, earnings, post_tax_deductions: post });
  d.slip.ytd = TPL.sampleData.slip.ytd;
  return d;
}

describe("what a payslip must state (Arrêté 16/MTPS/1968, CGI art. 81)", () => {
  const html = render(TPL.sampleData, "fr");

  it("names the employer by the numbers the CNPS and the tax office read it by", () => {
    for (const s of ["M042116033580Q", "RC/DLA/2021/B/2060", "312-0045678-K", "Convention collective des auxiliaires de transport"]) {
      expect(html).toContain(s);
    }
  });

  it("names the employee, their category and their seniority", () => {
    for (const s of ["Jean Mballa", "EMP-014", "1 85 07 1234567 8", "P098765432109Z", "7B", "03/02/2022 (4 ans 5 mois)"]) {
      expect(html).toContain(s);
    }
  });

  it("states the period, its dates and the days paid, day first", () => {
    expect(html).toContain("Juillet 2026");
    expect(html).toContain("01/07/2026 au 31/07/2026");
    expect(html).toContain("31 / 31");
  });

  it("prints every statutory line with its code, the employer's side beside the employee's", () => {
    for (const code of ["100", "410", "420", "430", "510", "520", "530", "531", "540", "550", "560"]) {
      expect(html).toMatch(new RegExp(`<td class="c">${code}</td>`));
    }
  });

  it("prints the two halves of the CFC on the two bases they are levied on", () => {
    const s = TPL.sampleData.slip;
    expect(s.cfc_base).not.toBe(s.employer_base); // the sample has a non-taxable allowance
    const row = (code) => html.match(new RegExp(`<td class="c">${code}</td>[\\s\\S]*?</tr>`))[0];
    expect(row("530")).toContain(kit.figure(s.cfc_base));
    expect(row("531")).toContain(kit.figure(s.employer_base));
  });

  it("prints the figures the run computed, never its own", () => {
    const s = TPL.sampleData.slip;
    expect(html).toContain(kit.figure(s.gross));
    expect(html).toContain(kit.figure(s.net_pay));
    expect(html).toContain(kit.figure(s.employer_cost));
    expect(html).toContain(kit.figure(s.employee.irpp));
  });

  it("states the net in words, in the payslip's language", () => {
    expect(html).toContain(`${kit.words(TPL.sampleData.slip.net_pay, "fr", 0)} FRANCS CFA`);
    expect(render(TPL.sampleData, "en")).toContain(`${kit.words(TPL.sampleData.slip.net_pay, "en", 0)} CFA FRANCS`);
  });

  it("names each other deduction, says why, and what is still owed", () => {
    expect(html).toContain("Avance sur salaire");
    expect(html).toContain("Retenue pour dommage");
    expect(html).toContain("Écran de bureau endommagé le 12/06/2026");
    expect(html).toMatch(/Reste dû: 30\u00a0000/);
  });

  it("carries the year to date, the leave balance and how it was paid", () => {
    expect(html).toContain("Cumuls 2026");
    expect(html).toMatch(/3\u00a0456\u00a0000/);
    expect(html).toContain("solde <b>12 j</b>");
    expect(html).toContain("Virement bancaire le 05/08/2026");
    expect(html).toContain("···· 4821");
  });
});

describe("what it must not print", () => {
  it("never shows the employer's legal warnings on the employee's copy", () => {
    const d = clone(TPL.sampleData);
    d.slip.post_tax_deductions[1].legal_warning = "NO_INSTRUMENT";
    d.slip.warnings = [{ code: "NO_INSTRUMENT", message: "No signed assignment on file" }];
    const html = visible(render(d, "en"));
    expect(html).not.toContain("NO_INSTRUMENT");
    expect(html).not.toMatch(/assignment|instrument|court order/i);
  });

  it("leaves out the year to date of a slip computed before it existed, rather than printing zeros", () => {
    const d = clone(TPL.sampleData);
    delete d.slip.ytd;
    expect(render(d, "fr")).not.toContain("Cumuls");
  });

  it("drops a fact it does not have instead of printing a dash under its label", () => {
    const d = clone(TPL.sampleData);
    d.employer = {};
    d.employee.niu = null;
    const html = visible(render(d, "en"));
    expect(html).not.toContain("Collective agreement");
    expect(html).not.toContain("Tax id (NIU)");
    expect(html).not.toMatch(/[—–]/);
  });

  it("is in one language, never both", () => {
    const fr = visible(render(TPL.sampleData, "fr"));
    const en = visible(render(TPL.sampleData, "en"));
    expect(fr).toContain("Bulletin de paie");
    expect(fr).not.toMatch(/Payslip|>Gross pay<|>Net pay /);
    expect(en).toContain("Payslip");
    expect(en).not.toMatch(/Bulletin de paie|>Salaire brut<|>Net à payer /);
    expect(en).toMatch(/>Net pay /);
  });

  it("contains no em or en dash anywhere a reader sees", () => {
    const html = render(sized(6, 6), "fr", {}, VERIFY);
    expect(visible(html)).not.toMatch(/[—–]/);
  });

  it("does not let a saved colour break out of the sheet's style attribute", () => {
    const html = render(TPL.sampleData, "fr", { accent: 'red;"><script>alert(1)</script>', rule: "url(x)" });
    const attr = html.match(/<div class="sheet" style="([^"]*)">/)[1];
    expect(attr).toContain("--ps-accent:#F5821F");
    expect(attr).toContain("--ps-rule:#B7C4D6");
    expect(attr).not.toMatch(/script|url\(/);
  });
});

describe("one sheet, whatever it carries", () => {
  const budget = kit.fitBudgetMm(kit.mergeCfg({}, {}));

  it("prints a typical payslip at a readable size, with its signature box reserved", () => {
    // 0.893 before the box (14790); 0.775 with it (14820), measured in
    // Chromium on one sheet. The box is the cost of a page that never reflows.
    // 0.738 since the signature got its fixed 14mm and the job title its own
    // line (owner, 4 Dec 2026): the seal is 40mm, not 29 (kit.SEAL_MM).
    // 0.724 once the box's margin and padding were counted (signHead 11.0):
    // at 0.738 the unsigned sample measured 265.4mm and printed two sheets.
    expect(scaleOf(render(TPL.sampleData, "fr"))).toBeGreaterThanOrEqual(0.72);
  });

  it("sets a fuller payslip tighter, monotonically, rather than on two sheets", () => {
    const ks = [0, 8, 16, 24].map((n) => scaleOf(render(sized(n, 4), "fr", {}, VERIFY)));
    for (let i = 1; i < ks.length; i += 1) expect(ks[i]).toBeLessThan(ks[i - 1]);
    // 24 allowances and 4 deductions, with a QR: measured on one sheet at this k.
    expect(ks[3]).toBeGreaterThanOrEqual(kit.FIT_FLOOR);
  });

  it("reserves the signature box on every copy, so sealing does not reflow the sheet", () => {
    const unsigned = scaleOf(render(sized(8, 2), "fr"));
    const plain = { ...sized(8, 2), seals: [SEAL({ companySealB64: null, nameStampB64: null })] };
    expect(scaleOf(render(plain, "fr", {}, VERIFY))).toBe(unsigned);
  });

  it("budgets a company seal beside the signature at the seal's own height, never less", () => {
    // The 27mm round seal stands BESIDE the signature in the employer's box,
    // and the drawn seal (14mm signature, name, title, evidence) is the taller
    // of the two since Dec 2026: a stamped seal costs no extra height, and it
    // never gets a smaller budget than a plain one.
    const plain = scaleOf(render({ ...sized(8, 2), seals: [SEAL({ companySealB64: null, nameStampB64: null })] }, "fr"));
    const stamped = scaleOf(render({ ...sized(8, 2), seals: [SEAL()] }, "fr"));
    expect(stamped).toBe(plain);
    expect(TPL.FIXED_MM.stampedSeal).toBeGreaterThanOrEqual(TPL.FIXED_MM.seal);
  });

  it("solves against the real printable height", () => {
    expect(budget).toBe(264);
    expect(TPL.HEIGHT_MM.row).toBeGreaterThan(4);
  });
});

describe("the two signature boxes (14820)", () => {
  const ACK = SEAL({
    reasonCode: "ACKNOWLEDGED", reason: "Accusé de réception", signerName: "Jean Mballa",
    signerRole: "Chef de quai", code: "ZZZZ9999YYYY", companySealB64: null, nameStampB64: null,
  });

  it("names the company over its box and the employee over theirs", () => {
    const html = visible(render(TPL.sampleData, "fr"));
    expect(html).toContain(`Pour ${ENTITY.legal_name}`);
    expect(html).toContain("Reçu par le salarié");
    expect(visible(render(TPL.sampleData, "en"))).toContain("Received by the employee");
  });

  it("keeps the employee's box empty until they confirm receipt: no line, no placeholder", () => {
    const html = visible(render({ ...TPL.sampleData, seals: [SEAL()] }, "fr"));
    const box = html.split("Reçu par le salarié")[1].split('<div class="sfoot">')[0];
    expect(box).not.toMatch(/_{3,}|Nom|Signature|seal/);
  });

  it("puts the employer's seal in the company box and the acknowledgement in the employee's", () => {
    const html = visible(render({ ...TPL.sampleData, seals: [SEAL(), ACK] }, "fr"));
    const [company, employee] = html.split("Reçu par le salarié");
    expect(company).toContain("Aïssatou NJOYA");
    expect(company).not.toContain("Jean MBALLA");
    // The name, then the job title on its own line.
    expect(employee).toMatch(/Jean MBALLA<\/div><div class="who-role">Chef de quai/);
    expect(employee).toContain("Accusé de réception");
  });

  it("prints one QR on the page: the employer's seal's, never the foot's or the employee's", () => {
    const html = visible(render({ ...TPL.sampleData, seals: [SEAL(), ACK] }, "fr", {}, VERIFY));
    expect(html).toContain("A4B7-K92M-XQ1P");
    expect(html).not.toContain("ZZZZ-9999-YYYY");
    expect(html.match(/class="vfy"/g)).toHaveLength(1);
  });

  it("prints the company seal and the name stamp exactly as uploaded, beside the signature", () => {
    const html = visible(render({ ...TPL.sampleData, seals: [SEAL()] }, "fr"));
    expect(html).toContain(`<img class="cseal" src="${PNG}"`);
    expect(html).toContain(`<img class="nstamp" src="${PNG}"`);
    expect(html).not.toMatch(/filter:|mix-blend/);
  });

  it("does not print the method or the document number under the signature", () => {
    const html = visible(render({ ...TPL.sampleData, seals: [SEAL()] }, "fr"));
    const box = html.split("ps-sign")[1];
    expect(box).not.toMatch(/passkey|mot de passe|BP-2026-07-014/i);
    expect(box).toContain("Empreinte du contenu 7c72bd0a9944a474");
  });
});

describe("the reader's language (owner decision, 2 Dec 2026)", () => {
  it("prints in the employee's contract language ahead of the entity's", () => {
    expect(resolveDocLanguage(null, null, "en", "PAYSLIP", null, "fr")).toBe("fr");
    expect(resolveDocLanguage(null, null, "fr", "PAYSLIP", null, "en")).toBe("en");
  });

  it("falls back to the entity default when there is no contract", () => {
    expect(resolveDocLanguage(null, null, "fr", "PAYSLIP", null, null)).toBe("fr");
  });

  it("still prints in the other language when the operator asks for it", () => {
    expect(resolveDocLanguage("en", null, "fr", "PAYSLIP", null, "fr")).toBe("en");
  });
});

describe("the loader's helpers", () => {
  it("masks an account to its last four characters", () => {
    expect(maskAccount({ bank_name: "Afriland", account_number: "10005 00001 12345678901 23" }, "BANK_TRANSFER")).toBe("Afriland ···· 0123");
    expect(maskAccount({ mobile_money_operator: "MTN", mobile_money_number: "677 12 34 56" }, "MOBILE_MONEY")).toBe("MTN ···· 3456");
    expect(maskAccount({}, "CASH")).toBeNull();
  });

  it("hands the in-app document page the same figures the PDF prints", () => {
    const f = screenFields(TPL.sampleData);
    const s = TPL.sampleData.slip;
    expect(f.gross).toBe(s.gross);
    expect(f.net).toBe(s.net_pay);
    // Every deduction the employee bears, statutory and other, adds up to the gap.
    expect(f.gross - f.total_deductions).toBe(s.net_pay);
    expect(f.earnings.reduce((n, e) => n + e.amount, 0)).toBe(s.gross);
    expect(f.party.name).toBe("Jean Mballa");
  });

  it("knows the last day of a month", () => {
    expect(periodEnd("2026-02")).toBe("2026-02-28");
    expect(periodEnd("2028-02")).toBe("2028-02-29");
    expect(periodEnd("2026-12")).toBe("2026-12-31");
  });
});

describe("a payslip nobody has validated", () => {
  it("says so across the page, in its own language (PAY-42)", () => {
    const d = { ...clone(TPL.sampleData), draft: true };
    expect(visible(render(d, "en"))).toMatch(/class="wm"><span>DRAFT</);
    expect(visible(render(d, "fr"))).toMatch(/class="wm"><span>BROUILLON</);
    expect(visible(render({ ...d, draft: false }))).not.toContain('class="wm"');
  });
  it("keeps the TEST mark when there is one", () => {
    expect(visible(render({ ...clone(TPL.sampleData), draft: true }, "en", { watermark: "TEST SANDBOX" }))).toContain("TEST SANDBOX");
  });
});

describe("a month already paid, put right on this one", () => {
  const withLate = (amount) => {
    const d = clone(TPL.sampleData);
    d.slip.late_time_off = [{ period: "2026-06", kind: "ATTENDANCE", days: Math.sign(amount) * 2, amount }];
    return d;
  };
  it("names the month and the days", () => {
    expect(visible(render(withLate(8000), "en"))).toContain("Absence and lateness, June 2026 (2 d)");
    expect(visible(render(withLate(8000), "fr"))).toContain("Absences et retards, juin 2026 (2 j)");
    expect(screenFields(withLate(8000)).earnings.find((l) => /June 2026/.test(l.label)).amount).toBe(-8000);
  });
  it("says when it is given back", () => {
    expect(visible(render(withLate(-8000), "en"))).toContain("given back");
  });
});

describe("the leave line stops at the month paid (PAY-43)", () => {
  // It read "Earned 18, taken 8, balance 7" on a November payslip.
  const accrual = (m) => ({ kind: "ACCRUAL", days: 1.5, period_month: m });
  const entries = [
    { kind: "CARRYOVER", days: 4, period_month: null, created_at: "2026-12-20" },
    ...Array.from({ length: 12 }, (_, i) => accrual(i + 1)),
    { kind: "TAKEN", days: -5, leave_request_id: "nov", created_at: "2026-11-01" },
    { kind: "TAKEN", days: -3, leave_request_id: "dec", created_at: "2026-11-20" },
  ];
  const requests = [
    { leave_request_id: "nov", starts_on: "2026-11-02", ends_on: "2026-11-06" },
    { leave_request_id: "dec", starts_on: "2026-12-07", ends_on: "2026-12-09" },
  ];
  it("leaves December out of November, and adds up", () => {
    const b = leaveAsOf(entries, requests, "2026-11-30");
    expect([b.carried, b.accrued, b.taken, b.balance]).toEqual([4, 16.5, 5, 15.5]);
  });
  it("counts only the days of a leave that runs past the month", () => {
    const b = leaveAsOf([accrual(11), { kind: "TAKEN", days: -4, leave_request_id: "x" }],
      [{ leave_request_id: "x", starts_on: "2026-11-27", ends_on: "2026-12-02" }], "2026-11-30");
    expect(b.taken).toBe(2);
  });
  it("prints figures that make the balance beside them", () => {
    const d = { ...clone(TPL.sampleData), leave: { carried: 4, opening: 2, accrued: 16.5, adjustments: 0, taken: 5, forfeited: 0, balance: 17.5 } };
    const text = visible(render(d, "en")).replace(/<[^>]+>/g, "").replace(/\s+/g, " ");
    expect(text).toContain("Brought forward 6 d, Earned 16.5 d, taken 5 d, left 17.5 d");
  });
});

describe("the net in words (E2E-72)", () => {
  const net = (amount, lang) => {
    const d = clone(TPL.sampleData);
    d.slip.net_pay = amount;
    return visible(render(d, lang)).replace(/&#39;|&#x27;/g, "'");
  };
  it("a whole million of francs takes its DE in French", () => {
    expect(net(1000000, "fr")).toContain("UN MILLION DE FRANCS CFA");
    expect(net(1250000, "fr")).toContain("UN MILLION DEUX CENT CINQUANTE MILLE FRANCS CFA");
    expect(net(1000000, "en")).toContain("ONE MILLION CFA FRANCS");
  });
});
