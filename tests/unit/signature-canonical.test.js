"use strict";

/**
 * GOLDEN DIGEST TEST — doc/SIGNATURE_ENGINEERING_GUIDE.md §3.6.
 *
 * ══════════════════════════════════════════════════════════════════════════
 * IF THIS TEST FAILS, DO NOT UPDATE THE EXPECTED DIGEST.
 *
 * A changed digest means a canonical payload builder changed shape. Every
 * signature ever issued against that doc type has just stopped verifying: the
 * recomputed hash no longer matches any stored one, so every signed document in
 * every tenant now reads as AMENDED — a silent, total, un-noticed failure that
 * would surface months later as "why does the portal say our invoices were
 * tampered with".
 *
 * WHAT TO DO INSTEAD: bump `v` in the builder, add a NEW branch for the new
 * version, keep the old branch reachable, and add a fixture + digest for the new
 * version alongside the existing one. canonical.hash() dispatches on the version
 * stored on the signature row, so old rows keep verifying against old logic.
 * ══════════════════════════════════════════════════════════════════════════
 */

const canonical = require("../../src/services/signatures/canonical");
const fixtures = require("../fixtures/signature-canonical.fixtures");
const { signableDocTypes } = require("../../src/modules/vault/document_vault/document_vault.types");

/** The AppError code a call throws, or null if it did not throw. Asserting on
 *  the code rather than the message keeps these tests from breaking when the
 *  human-facing wording is improved. */
function codeOf(fn) {
  try {
    fn();
    return null;
  } catch (err) {
    return err.code || err.message;
  }
}

const GOLDEN = {
  FINAL_INVOICE: "b84eb88ad6321b2f8e6cbed5d623a9ca9e56d4e0fba6bf4d55520f20b4ff4c80",
  PROFORMA_ADVANCE: "b3dcbd312d3fae46786af8df8490a307d91231b70863864213e29b53b1f5f23a",
  QUOTATION: "de85bb78954737be67de158f5c62b3cfa4037f2fd937e10bbb3c46b000b39d26",
  PROPOSAL: "9e6d51eb2519cc4888d74d66e5291a93cb9cf91d7e310d0da6003557b690adaa",
  PURCHASE_ORDER: "8db9884465222b57f12edce2f7478a8fb54e5c77ed7d52485ec5e9e411a81e0d",
  PURCHASE_REQUEST: "014725e2e9c96331f602f42c126424bbdd4426a2bbf6d44fff52e3cffff569bd",
  DELIVERY_NOTE: "019a44b5e71f5b6327daf03b71c2a2b7d24828e7341d79383b54623bac104ad5",
  TRANSIT_ORDER: "6b95a5a8bb8a2860e881f0c40e9d054fe68382cc3a459e64bc6663a5583cb821",
  EMPLOYMENT_CONTRACT: "36af8a718a8e31fbbd73d076e537d9f7cc1a8abf4e784b962c5d1329435c7b3b",
  COSTING: "e95d4f53d1b05af3c9673f0b839ec3416771c5f8843466f660fbd16eca66c6f9",
  CASH_REQUEST: "dd8a5816b357243b43425a8ac9293a144febaacf20d40aa5a99e89a8609934cf",
  CASH_PAYMENT_RECEIPT: "908d7dc3daa5bf663d8151aae6b28152166aa8ee7a949a6c0cff369d7172bef8",
  PAYSLIP: "7c72bd0a9944a474086e0761405dd5b61caa04ea78d1e68d474869f2656a829c",
  SALARY_ADVANCE_AGREEMENT: "41cd48a5822b178c32ed9dea08fc656594b407bea0c8d5b9c0a0d46fdd431e8d",
  ACCOUNT_OPENING: "682b5ee90e8acd0a49f97ea506ea57b9053f558d8a698411b611f866d30ef6e5",
  BANK_RECONCILIATION: "a8aa866960c2021a5fb89be435b6fd3384a207c364182a0d2245fee054b8e873",
  CASH_COUNT_SHEET: "8b5dfaa6ff5b9bddf6280124e60d8672d5524da99f9313b210e848317d41f9f8",
  RECONCILIATION_STATEMENT: "612bfa3a509d9bbe3c183784bc04c7d59f7a297c3ef73e4723ed165938fadf54",
  BANK_AUTHORISATION: "bbf11b69d9c1eba74bb6b09a4022b3a03aa1d13b4e6edb17b87df017aa5f464c",
  DUNNING_LETTER: "3e21ad86f0d21ee5fa7938e84715c4c7e4e03ff64a6a72bd2880b19f450d4b3d",
  DEPOSIT_INVOICE: "d2887b1355a84e66e3817012fb42ab39bdff0a140ab2ef4ab74a2ea31befd5cc",
  REGIE_ADVANCE: "eb5fc693e0b9122e801197c9b5b6cc553365b45e30b16079218676a70146f069",
  SOP_DOCUMENT: "73f9f763244f920155bb87953f1ba5d4dfdffbfd26ed087f7cd933acb641ee83",
  CREDIT_NOTE: "bd34daac746506cfd9ee9dc6df824bf7046e1f2cd7494de88cd08e807b1c624e",
  PAYMENT_RECEIPT: "8648a034a4746422bbc3e2ea3f9a3af1c5ff0d4e956b1e75c938fdf7e4d3cb0c",
  GOODS_RECEIVED: "8236d4b04cde48f064b600614993901bca1fb37b585fe88ffcb2c3e779f42f4a",
  GRN: "f1df2b4b4af11e8eab6654ec6b42287ee5d5c95b43895883ae67c7f04fa77a11",
  CYCLE_COUNT_SHEET: "b2e6def1486a1095ec92f89261472afab6ba849eef3952ecb4bbc0e6e3e4edef",
  TRIP_SHEET: "465db8b4216b9a0d05430f9ec2587c5a84b5ee0e68f0705c79a2714841b4437d",
  WORK_ORDER: "c5ec0c6debf21644f8637f28ea59c417b192817e6e2f21c0a30f3aa4810e4838",
};

describe("canonical payload — golden digests", () => {
  for (const [docType, expected] of Object.entries(GOLDEN)) {
    test(`${docType} hashes to its pinned digest`, () => {
      expect(canonical.hash(docType, fixtures[docType])).toBe(expected);
    });
  }

  test("every signable doc type has a builder, a fixture and a digest", () => {
    // The three lists are maintained in three files and WILL drift apart. This
    // is the assertion that makes the drift a failed build rather than a doc
    // type that silently cannot be signed.
    const ceiling = signableDocTypes().sort();
    expect(canonical.SIGNABLE.slice().sort()).toEqual(ceiling);
    expect(Object.keys(fixtures).sort()).toEqual(ceiling);
    expect(Object.keys(GOLDEN).sort()).toEqual(ceiling);
  });
});

describe("canonical payload — the hashed contract", () => {
  test("key order is stable across rebuilds", () => {
    const a = JSON.stringify(canonical.canonical("FINAL_INVOICE", fixtures.FINAL_INVOICE));
    const b = JSON.stringify(canonical.canonical("FINAL_INVOICE", { ...fixtures.FINAL_INVOICE }));
    expect(a).toBe(b);
  });

  test("money rounds to 2dp and quantities to 3dp inside the builder", () => {
    // A float that renders as 1200.00 and one that is 1200.004 must hash the
    // same, or a signature goes stale on an artefact nobody can see on the page.
    const base = { ...fixtures.FINAL_INVOICE };
    const nudged = {
      ...base,
      totals: { ...base.totals, total_ttc: base.totals.total_ttc + 0.0004 },
      lines: base.lines.map((l) => ({ ...l, qty: l.qty + 0.00004 })),
    };
    expect(canonical.hash("FINAL_INVOICE", nudged)).toBe(GOLDEN.FINAL_INVOICE);
  });

  test("a change a human would notice DOES change the digest", () => {
    const tampered = {
      ...fixtures.FINAL_INVOICE,
      totals: { ...fixtures.FINAL_INVOICE.totals, total_ttc: fixtures.FINAL_INVOICE.totals.total_ttc + 1 },
    };
    expect(canonical.hash("FINAL_INVOICE", tampered)).not.toBe(GOLDEN.FINAL_INVOICE);
  });

  test("delivery-note reserves are part of the attestation", () => {
    // A delivery signed "2 pallets damaged" and one signed clean are different
    // attestations. Editing the reserves afterwards must invalidate the signature.
    const clean = { ...fixtures.DELIVERY_NOTE, reserves: "" };
    expect(canonical.hash("DELIVERY_NOTE", clean)).not.toBe(GOLDEN.DELIVERY_NOTE);
  });

  test("employment contract carries clause HEADINGS, never bodies", () => {
    const payload = canonical.canonical("EMPLOYMENT_CONTRACT", fixtures.EMPLOYMENT_CONTRACT);
    expect(payload.clauses).toEqual(["Confidentialité", "Non-concurrence", "Clause de mobilité"]);
    expect(JSON.stringify(payload)).not.toMatch(/body|texte integral/i);
  });

  describe("employment contract, version 2 (14830)", () => {
    /* The engine's document shape. Pinned like every other digest: a change
     * here is a new version, never a new expected value. */
    const V2 = {
      number: "SLAS-CTR-2026-0007",
      kind: "EMPLOYMENT",
      language: "fr",
      title: "Contrat de travail à durée indéterminée",
      currency: "XAF",
      parties: { company_name: "SMART LOGISTICS AND SERVICES LTD", employee_name: "Ada MBARGA" },
      terms: { job_title: "Commerciale", effective_on: "2025-06-16", end_on: null, gross_salary: 250000, probation: "90 jours", notice_days: 30 },
      articles: [{ plain_title: "Engagement" }, { plain_title: "Période d'essai" }, { plain_title: "Rémunération" }],
      text_sha256: "a".repeat(64),
    };
    const V2_DIGEST = "b063df091dfccbde04305bf1d1c6bb196244c611565995f506294c4ad9dcd25e";

    test("hashes to its pinned digest", () => {
      expect(canonical.hash("EMPLOYMENT_CONTRACT", V2, 2)).toBe(V2_DIGEST);
    });

    test("is still read for every contract signed under it", () => {
      expect(canonical.build("EMPLOYMENT_CONTRACT", V2, 2)).toMatchObject({ version: 2, hash: V2_DIGEST });
    });

    test("leaves version 1 reachable for every contract signed before it", () => {
      expect(canonical.hash("EMPLOYMENT_CONTRACT", fixtures.EMPLOYMENT_CONTRACT, 1)).toBe(GOLDEN.EMPLOYMENT_CONTRACT);
    });

    test("a reworded clause is an amendment, though the payload shows only headings", () => {
      expect(canonical.hash("EMPLOYMENT_CONTRACT", { ...V2, text_sha256: "b".repeat(64) }, 2)).not.toBe(V2_DIGEST);
      const payload = canonical.canonical("EMPLOYMENT_CONTRACT", V2, 2);
      expect(payload.clauses).toEqual(["Engagement", "Période d'essai", "Rémunération"]);
      expect(JSON.stringify(payload)).not.toMatch(/body/i);
    });

    test("the contract's status is not part of what was signed", () => {
      expect(canonical.hash("EMPLOYMENT_CONTRACT", { ...V2, status: "SIGNED", signed_on: "2026-12-03" }, 2)).toBe(V2_DIGEST);
    });
  });

  describe("money received in advance, version 2 (26/12/2026)", () => {
    /* It prints as the receipt it is, with the number it took. Pinned like every
     * other digest: a change here is a new version, never a new expected value. */
    const V2 = {
      number: "AVN-2026-0007", date: "2026-07-27", file_ref: "SBX-2026-0001", currency: null,
      party: { name: "Client Exemple SARL", lines: ["NIU: P0123456789A", "RCCM: RC/DLA/2020/B/1234"] }, amount: 500000.004,
    };
    const V2_DIGEST = "1f6d45d9524e85d5754200e3d30b13a3bf3da0ffc34c7ae90e1c8365e329e388";

    test("hashes to its pinned digest", () => {
      expect(canonical.hash("PROFORMA_ADVANCE", V2, 2)).toBe(V2_DIGEST);
    });

    test("another amount is an amendment; what was applied to invoices since is not", () => {
      expect(canonical.hash("PROFORMA_ADVANCE", { ...V2, amount: 500001 }, 2)).not.toBe(V2_DIGEST);
      expect(canonical.hash("PROFORMA_ADVANCE", { ...V2, applied: 200000 }, 2)).toBe(V2_DIGEST);
    });

    test("one signed before it reads what it covered then, beside what the paper says now", () => {
      const { number, party, lines, ...rest } = fixtures.PROFORMA_ADVANCE;
      const now = { ...rest, ...V2, date: rest.date, currency: rest.currency, signed_before: { number, party, lines } };
      expect(canonical.hash("PROFORMA_ADVANCE", now, 1)).toBe(GOLDEN.PROFORMA_ADVANCE);
    });
  });

  test("an advance agreement's schedule is part of the attestation, its status is not", () => {
    // Restating the instalment afterwards must invalidate the employee's
    // signature; HR approving the request must not.
    const f = fixtures.SALARY_ADVANCE_AGREEMENT;
    expect(canonical.hash("SALARY_ADVANCE_AGREEMENT", { ...f, instalment_amount: 50000 })).not.toBe(GOLDEN.SALARY_ADVANCE_AGREEMENT);
    expect(canonical.hash("SALARY_ADVANCE_AGREEMENT", { ...f, status: "APPROVED" })).toBe(GOLDEN.SALARY_ADVANCE_AGREEMENT);
  });

  test("an unregistered doc type throws rather than hashing nothing", () => {
    expect(() => canonical.hash("SALARY_CERTIFICATE", {})).toThrow(/NO_CANONICAL_PAYLOAD|canonical signature payload/);
  });

  test("a payslip's seal survives being marked Paid and next month's leave", () => {
    // Sealed at VALIDATED, printed again at DISBURSED with the payment date:
    // that reprint must not read as AMENDED. Nor must a later promotion.
    const later = JSON.parse(JSON.stringify(fixtures.PAYSLIP));
    later.payment.date = "2026-08-31";
    later.leave.balance = 14.5;
    later.employee.job_title = "Chef d'exploitation";
    expect(canonical.hash("PAYSLIP", later)).toBe(GOLDEN.PAYSLIP);
  });

  test("a payslip whose net was altered no longer matches its seal", () => {
    const forged = JSON.parse(JSON.stringify(fixtures.PAYSLIP));
    forged.slip.net_pay = 575512;
    expect(canonical.hash("PAYSLIP", forged)).not.toBe(GOLDEN.PAYSLIP);
  });

  /**
   * REGRESSION — CodeQL js/unvalidated-dynamic-method-call, High.
   *
   * `docType` arrives from a request body, and BUILDERS was a plain object
   * literal. BUILDERS["constructor"] resolved to `Object` — truthy AND callable
   * — so the `if (!builder) throw` guard passed and hash("constructor", {})
   * returned a real-looking sha256 for a document type that does not exist.
   * Verified broken before the fix.
   */
  test.each([
    "constructor", "toString", "valueOf", "hasOwnProperty", "__proto__",
    "isPrototypeOf", "propertyIsEnumerable", "toLocaleString",
  ])("Object.prototype member %s is not a doc type", (probe) => {
    expect(canonical.isSignable(probe)).toBe(false);
    expect(codeOf(() => canonical.canonical(probe, {}))).toBe("NO_CANONICAL_PAYLOAD");
    expect(codeOf(() => canonical.hash(probe, {}))).toBe("NO_CANONICAL_PAYLOAD");
  });

  test("a non-string doc type throws rather than coercing", () => {
    for (const bad of [null, undefined, 42, {}, [], true]) {
      expect(codeOf(() => canonical.hash(bad, {}))).toBe("NO_CANONICAL_PAYLOAD");
    }
  });

  test("an unimplemented payload version throws rather than silently using v1", () => {
    expect(() => canonical.hash("FINAL_INVOICE", fixtures.FINAL_INVOICE, 3)).toThrow(/version/i);
    expect(() => canonical.hash("SALARY_ADVANCE_AGREEMENT", fixtures.SALARY_ADVANCE_AGREEMENT, 2)).toThrow(/version/i);
  });
});

describe("the whole page (26/12/2026, SIG-02)", () => {
  /* The version a NEW signature is made under, and its pinned digest. Pinned
   * like every other: a change here is a new version, never a new expected value. */
  const WHOLE = {
    FINAL_INVOICE: [2, "c06df8b33aba544fecc23f53d4bd1f3b26bfebb232626eab5d95ce0fccc98fa1"],
    PROFORMA_ADVANCE: [3, "4843b697f0762a358a695fd18436b0b33afa38662384da74a477cbf29b1bdde5"],
    QUOTATION: [2, "06d37a7a29f57b967701f6a0bec697c8763762662d5a1afe86966d1f381e7b1f"],
    PURCHASE_ORDER: [2, "d9d3d8ecccfdb5c4de4da0c494171ab522c5a2a7bb943d8261b688e2d2fe370a"],
    PURCHASE_REQUEST: [2, "0f0a3b898e23b6d65d6c7e3ebd2d7b54025142881dd9f8422e091813c4552509"],
    DELIVERY_NOTE: [2, "19c9ca56abf639af3bc2374df0cad9c18be5fda17580a309ecb790e2ab45b97f"],
    TRANSIT_ORDER: [2, "174e788077d86d3d347c7eff32cb3748d2cb1d1056a5b220638daf8f913459fa"],
    COSTING: [2, "907b1d7c3f356dccf6cf9e983e272a3ebb72eb36dbe8e88799ab9d8af4e6fba2"],
    CASH_REQUEST: [2, "4a3d7156be381151e89c6a52dc85e19ac0a434d9eefd8ec47af2bd96ab7beec5"],
    CASH_PAYMENT_RECEIPT: [2, "20b8446a1f9ae8beea836165a6c790989cf06b80ace33bd35f328668595e9070"],
    EMPLOYMENT_CONTRACT: [3, "6eb3f053821570ae32d58a008d1f31b3c6d4ba38c29cd72ba5b44b99ef82f8ce"],
    PAYSLIP: [2, "7df029f4b7ea6dd47ebc5742605edd1e98ee66f3b6661b848e3c28852331fcc3"],
    ACCOUNT_OPENING: [2, "292e7cd0e9e9f9f479cbcb89fbc9061fceb1fddd2a8bda15d7f12d619637f772"],
    BANK_RECONCILIATION: [2, "c78827d6646afccef5beaed436cd20fad39c1f1240a8be094445566f48d5a117"],
    CASH_COUNT_SHEET: [2, "0cf739d313ab660d9f2d74559372720c9408a7bf0ea4db45349cc3bdbe6179ee"],
    RECONCILIATION_STATEMENT: [2, "ae50cd1b7d7b349fde0876a1d7bc341891187f10c02b74d5a290cc73be80086a"],
    BANK_AUTHORISATION: [2, "162ff27a9971f5960e871c8f8a84189e84b5582563d40f8e7870f38359c6a8c6"],
    DUNNING_LETTER: [2, "f0301f2171bb0fd8702c087c44c6fd905bbb15341d0724740d7aa1ea38851778"],
    DEPOSIT_INVOICE: [2, "23c6f40b494aafd383bcbd7b718affd554465c25035ef5ab059f9d63bac5ab53"],
    REGIE_ADVANCE: [2, "d9deca409f95b5794b9c2755231489efa6b006b09910056c4995cffda00df519"],
    SOP_DOCUMENT: [2, "3e0b1979e75fb97c3b32bd60e57a2bde2b0c916c5ec8d8508548575c5f823bab"],
    CREDIT_NOTE: [2, "47f51975cd1b0e36d677bb7f0fca44416991ad4f8059decef906e5bbd8301077"],
    PAYMENT_RECEIPT: [2, "83ccc8c9f6fe3c5a366051566ecd00e67d3c63ac6f2d563723570e3e6d60be48"],
    GOODS_RECEIVED: [2, "04c4e5a60e373337339450935707b045cb03d016131bc8fb861e70313daaa04a"],
    GRN: [2, "7e38e9c6c8fea2e015d3bdd2299e5d8f7bcddebbaf99a83e984ba09353f2f079"],
    CYCLE_COUNT_SHEET: [2, "940352f66fd2f3d3c5096bc3893b795fb89611593b40c453469f232d040feee4"],
    TRIP_SHEET: [2, "d6d8d553fc095e288924362bdc6f8f245e0a29a54d9375bf1ae7b7b104c2527c"],
    WORK_ORDER: [2, "38d60f5d5df1e972536f534815325b88a815dd38c8c4b92a08fdc121a09d9b95"],
  };
  const doc = (type) => ({ ...fixtures[type], party_ref: "11111111-1111-4111-8111-111111111111", remarks: "Handle with care", status_words: { en: "Issued" } });

  test.each(Object.entries(WHOLE))("%s hashes to its pinned digest", (type, [version, hash]) => {
    expect(canonical.build(type, doc(type))).toMatchObject({ version, hash });
    expect(canonical.hash(type, doc(type), version)).toBe(hash);
  });

  test("every type that has a page of its own is in it, and the two others keep their first version", () => {
    expect(canonical.SIGNABLE.filter((t) => !WHOLE[t]).sort()).toEqual(["PROPOSAL", "SALARY_ADVANCE_AGREEMENT"]);
    expect(canonical.build("SALARY_ADVANCE_AGREEMENT", fixtures.SALARY_ADVANCE_AGREEMENT).version).toBe(1);
  });
});

describe("canonical payload — diff", () => {
  test("names the fields that changed, ignoring v and type", () => {
    const before = canonical.canonical("FINAL_INVOICE", fixtures.FINAL_INVOICE);
    const after = canonical.canonical("FINAL_INVOICE", {
      ...fixtures.FINAL_INVOICE,
      totals: { ...fixtures.FINAL_INVOICE.totals, total_ttc: 999 },
    });
    const d = canonical.diff(before, after);
    expect(d.map((x) => x.field)).toEqual(["totals"]);
  });

  test("identical payloads diff to nothing", () => {
    const p = canonical.canonical("QUOTATION", fixtures.QUOTATION);
    expect(canonical.diff(p, p)).toEqual([]);
  });
});
