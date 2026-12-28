/**
 * The accounts a company books its loans on, chosen on the Financing screen
 * (BIL-11). They live in ('finance','accounts') with the others, and nothing
 * is fixed in code: what is not chosen is the plan's usual account.
 *
 * Two sorts. A HEADING adds up its lenders: each lender opens an account of
 * its own under it the first time it lends, so a change serves the next ones
 * and moves nothing already booked. A COST account takes the entries itself.
 */
"use strict";

const { financing } = require("@praxis/shared");
const { financeAccounts } = require("../../../shared/config/finance-accounts");
const { getSetting } = require("../../../shared/config/settings");
const { atomically } = require("../../../shared/db/tx");
const repo = require("./debt.repo");
const settings = require("../../security/setting/setting.service");
const { AppError } = require("../../../utils/errors");

const { ACCOUNT_ROLES } = financing;

const accountsNamed = async (client, codes) => new Map((await repo.accountsNamed(client, codes)).map((r) => [r.code, r]));

/** What stops an account from serving a role, or null. */
function problemOf(row, role) {
  const { sort, starts } = ACCOUNT_ROLES[role];
  if (!row) return "This account is not in the chart of accounts.";
  if (row.is_active === false) return "This account is closed.";
  if (!starts.some((p) => row.code.startsWith(p))) return `Choose an account whose code starts with ${starts.join(", ")}.`;
  if (sort === "COST" && !row.is_postable) return "This account only adds up others, so it takes no entry.";
  return null;
}

/** Each account loans are booked on: its code, its name, and what is wrong with it. */
async function list(client) {
  const chosen = await financeAccounts(client);
  const roles = Object.keys(ACCOUNT_ROLES);
  const named = await accountsNamed(client, roles.map((r) => String(chosen[r])));
  return roles.map((role) => {
    const row = named.get(String(chosen[role])) || null;
    return { role, sort: ACCOUNT_ROLES[role].sort, code: String(chosen[role]), label_fr: row ? row.label_fr : null, label_en: row ? row.label_en : null, problem: problemOf(row, role) };
  });
}

/** Choose some of them. Every one is checked before any is kept. */
async function choose(client, { data, actor = {} }) {
  return atomically(client, async () => {
    const named = await accountsNamed(client, Object.values(data));
    const wrong = {};
    for (const [role, code] of Object.entries(data)) {
      const said = problemOf(named.get(code) || null, role);
      if (said) wrong[role] = [said];
    }
    const [first] = Object.values(wrong);
    if (first) throw new AppError("VALIDATION_ERROR", first[0], 422, wrong);
    const now = (await getSetting(client, "finance", "accounts", null)) || {};
    await settings.put(client, { section: "finance", key: "accounts", value: { ...now, ...data }, actor });
    return list(client);
  });
}

module.exports = { list, choose, problemOf };
