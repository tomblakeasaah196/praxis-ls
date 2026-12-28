"use strict";
/**
 * Outflows (Transact restructure §6, TRX-50 to TRX-56): the families money that
 * left the company is reported under, what each is called in English and
 * French, and what Finance may send to reclassify one line or to filter the
 * report.
 *
 * Shared because the Outflows screen offers exactly the sub-families the API
 * accepts for a family: a list that drifted would let Finance pick a pair the
 * server refuses, or never offer one it accepts.
 *
 * The four families are the cash-flow statement's split (D12), with the
 * statement's "operating" cut in two (Operating, Administrative) so office
 * running costs do not hide among the files' spending.
 */
const { z } = require("zod");

const FAMILIES = ["OPERATING", "ADMINISTRATIVE", "INVESTING", "FINANCING"];

/** Each family's sub-families, in the order the report shows them. */
const SUB_FAMILIES = {
  // Recoverable: a débours, billed back to the client at cost, the supplier's
  // VAT passed through. Own cost: what the file costs us.
  OPERATING: ["RECOVERABLE", "OWN_COST", "CLIENT_REFUND"],
  ADMINISTRATIVE: ["SALARIES", "RENT_UTILITIES", "TAXES", "BANK_CHARGES", "WRITTEN_OFF", "OTHER"],
  INVESTING: ["EQUIPMENT", "VEHICLES", "BUILDINGS", "OTHER"],
  FINANCING: ["PRINCIPAL", "INTEREST", "DIVIDENDS"],
};

const FAMILY_LABEL = {
  OPERATING: { en: "Operating", fr: "Exploitation" },
  ADMINISTRATIVE: { en: "Administrative", fr: "Administration" },
  INVESTING: { en: "Investing", fr: "Investissement" },
  FINANCING: { en: "Financing", fr: "Financement" },
};

const SUB_FAMILY_LABEL = {
  RECOVERABLE: { en: "Recoverable", fr: "Refacturable" },
  OWN_COST: { en: "Own cost", fr: "Coût propre" },
  CLIENT_REFUND: { en: "Client refunds", fr: "Remboursements clients" },
  SALARIES: { en: "Salaries", fr: "Salaires" },
  RENT_UTILITIES: { en: "Rent and utilities", fr: "Loyers et charges" },
  TAXES: { en: "Taxes and duties", fr: "Impôts et taxes" },
  BANK_CHARGES: { en: "Bank charges", fr: "Frais bancaires" },
  WRITTEN_OFF: { en: "Written off", fr: "Passé en perte" },
  OTHER: { en: "Other", fr: "Autres" },
  EQUIPMENT: { en: "Equipment", fr: "Matériel" },
  VEHICLES: { en: "Vehicles", fr: "Véhicules" },
  BUILDINGS: { en: "Buildings", fr: "Bâtiments" },
  PRINCIPAL: { en: "Principal", fr: "Capital" },
  INTEREST: { en: "Interest and Fees", fr: "Intérêts et frais" },
  DIVIDENDS: { en: "Dividends", fr: "Dividendes" },
};

const isSubFamilyOf = (family, subFamily) =>
  !!SUB_FAMILIES[family] && SUB_FAMILIES[family].includes(subFamily);

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date.");

/**
 * POST /outflows/lines/:lineKey/reclassify. A family and a sub-family of it,
 * with the reason Finance gives; `family: null` puts the line back where its
 * source puts it, and still needs a reason, because the audit log keeps both.
 */
const reclassify = z
  .object({
    family: z.enum(FAMILIES, { error: "Pick a family." }).nullable(),
    sub_family: z.string().trim().optional().nullable(),
    reason: z.string().trim().min(1, "Say why this line belongs elsewhere.").max(500, "At most 500 characters."),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.family && !isSubFamilyOf(v.family, v.sub_family)) {
      ctx.addIssue({ code: "custom", path: ["sub_family"], message: "Pick a sub-family of this family." });
    }
  });

/** GET /outflows and /outflows/summary: the period, the company, the slice. */
const listQuery = z
  .object({
    from: day.optional(),
    to: day.optional(),
    entity_id: z.string().guid().optional(),
    family: z.enum(FAMILIES).optional(),
    sub_family: z.string().trim().optional(),
    q: z.string().trim().max(120).optional(),
    limit: z.coerce.number().int().min(1).max(500).optional(),
    offset: z.coerce.number().int().min(0).optional(),
  })
  .strict();

/** The AI's read: the same filter. */
const aiList = listQuery;

module.exports = {
  FAMILIES, SUB_FAMILIES, FAMILY_LABEL, SUB_FAMILY_LABEL, isSubFamilyOf,
  reclassify, listQuery, aiList,
};
