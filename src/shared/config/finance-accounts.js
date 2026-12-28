/**
 * Default GL accounts for the posting services, read from tenant settings.
 *
 * WHY THIS EXISTS — TWO LIVE DEFECTS, NOT A REFACTOR.
 *
 * Six services carried `treasuryCoa = "521"` as a JS default parameter, and one
 * carried `interestCoa = "671"`. NEITHER ACCOUNT IS POSTABLE:
 *
 *   521  Banques locales     is_postable = false  (9000:77) — a 3-digit grouping
 *                            whose postable leaves are 5211 / 5212
 *   671  Intérêts des emprunts is_postable = false (9001) — a leaf with NO
 *                            children, so the flag is simply wrong
 *
 * `journal_line.account_code` is `REFERENCES chart_of_accounts(code)` (0220:56)
 * AND the `assert_line_valid()` trigger (0640:150) raises
 * `'account % is not postable (KB §23.3)'`. So every posting that fell through
 * to one of those defaults failed — not silently, but at the moment money moved.
 *
 * The defaults were reachable because each caller's validator marks the override
 * OPTIONAL (`treasury_coa: z.string().optional()`), and an absent field arrives
 * as `undefined`, which is exactly what triggers a JS default parameter. So the
 * broken value applied whenever the client did not name an account explicitly —
 * i.e. the normal case.
 *
 * TWO DIFFERENT FIXES, BECAUSE THEY ARE TWO DIFFERENT BUGS:
 *
 *   521 → the flag is CORRECT (it really is a grouping with children). The
 *         DEFAULT is wrong and must become a postable leaf: 5211.
 *   671 → the flag is WRONG (a childless leaf that should be postable). Seed
 *         9095 corrects `is_postable` rather than redirecting callers to some
 *         other account, because 671 is where loan interest belongs.
 *
 * WHY SETTINGS RATHER THAN A NEW CONSTANT. A hardcoded '5211' is the same class
 * of mistake as the '521' it replaces — it assumes every tenant numbers its
 * chart the way the seed does. These read `('finance','accounts')` so a tenant
 * that renumbers, or runs two banks, can say so without a code change. The JS
 * values below are last-resort fallbacks for an un-seeded tenant, and every one
 * of them is verified postable against the 9000/9001 seeds.
 */
"use strict";

const { getSetting } = require("./settings");
const { AppError } = require("../../utils/errors");

/**
 * Fallbacks. Each is a POSTABLE leaf in the seeded chart — that is the property
 * that was violated, so it is the property to preserve when editing this map.
 *
 *   grep -n "('5211'," migrations/seeds/9000_seed_coa.sql   → is_postable = true
 */
const FALLBACK = {
  treasury: "5211", // Banque principale (NOT 521 — see the header)
  cash: "571", // Caisse siège
  disbursement: "4731", // Mandants (requires_analytic → needs a dossier_id)
  // No client and no supplier here: 4111, 4191 and 4011 are headings as soon as
  // one party has its account, and every entry names that party's own
  // (master/party-accounting.service, E2E-77). The three roles are still in the
  // settings row seed 9095 writes; nothing reads them.
  // Loans (BIL-11). The headings: each lender and borrower has its own account
  // under one (finance/debt/debt.accounts). Which kind of credit takes which is
  // @praxis/shared rules/loan.
  loan: "162", // Emprunts auprès des établissements de crédit
  loan_short: "561", // Crédits de trésorerie: a bank credit of a few months
  loan_discount: "565", // Escompte: a client's bill the bank paid early
  lease: "173", // Crédit-bail mobilier
  loan_director: "4621", // Associés, comptes courants
  loan_group: "466", // Groupe, comptes courants: borrowed or lent
  loan_other: "168", // Autres emprunts: a savings group, a person
  loan_given: "271", // Prêts et créances: what is owed to us
  // What a loan costs, and what one we granted brings in.
  loan_interest: "671", // Intérêts des emprunts (made postable by seed 9095)
  lease_interest: "672", // Intérêts dans loyers de location-acquisition
  discount_interest: "675", // Escomptes des effets de commerce
  loan_income: "771", // Intérêts de prêts et créances diverses
  fx_loss: "676", // Pertes de change
  // Treasury (15550, Transact restructure §7.2 and §7.3).
  fx_gain: "776", // Gains de change
  in_transit: "585", // Virements de fonds
  bank_charges: "631", // Frais bancaires
  cash_shortage: "658", // Charges diverses: a cash box counted short
  cash_surplus: "758", // Produits divers: a cash box counted over
  vat_input: "4452", // TVA récupérable sur achats: when a charge's own rule names no account (shared/finance/input-vat)
  // Tax kept back from a supplier. It is owed to the State, so it sits on one
  // account for all of them, never on one per supplier: 4474 would become a
  // heading at the first, and refuse every entry after it (E2E-77).
  tax_withheld: "4474",
};

/**
 * The tenant's account map, merged over the fallbacks.
 *
 * One SELECT. Callers that need several accounts should call this once and read
 * fields off the result rather than calling `accountFor` repeatedly.
 */
async function financeAccounts(client) {
  const configured = await getSetting(client, "finance", "accounts", null);
  return { ...FALLBACK, ...(configured || {}) };
}

/**
 * One account by role, honouring an explicit override.
 *
 * `override` wins when the caller named an account — that is the existing
 * behaviour of every `treasuryCoa` parameter and it must not change; only the
 * value used when nothing is named is being corrected. `null` and `undefined`
 * both mean "not specified", because controllers pass `b.treasury_coa` straight
 * through and an absent JSON field is `undefined`.
 */
async function accountFor(client, role, override = null) {
  if (override !== null && override !== undefined && override !== "") return override;
  const accounts = await financeAccounts(client);
  const code = accounts[role];
  if (!code) {
    throw new AppError("NO_ACCOUNT", `No finance account configured for role "${role}"`, 500);
  }
  return code;
}

module.exports = { financeAccounts, accountFor, FALLBACK };
