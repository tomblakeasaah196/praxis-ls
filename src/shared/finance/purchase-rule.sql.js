/**
 * THE PURCHASE RULE OF A CHARGE: the account its cost goes to and the VAT it is
 * bought at (`posting_rule`, context `purchase`).
 *
 * A charge we resell is two lines of one service (15815, 14342): "Ocean
 * Freight", which bills the client, and "Ocean Freight (Own Cost)", which books
 * what the carrier charges us. A costing names the first, so a payment or a
 * settlement made from that costing asked it for an account it does not have,
 * and was refused. The service answers with the rule of its own-cost line.
 *
 * Its own rule always comes first, and a charge with neither still has none.
 */
"use strict";

/**
 * A LATERAL giving `<alias>.debit_account` and `<alias>.tax_code_id` for the
 * charge `itemId` names. NULL when no rule says.
 *
 * @param {string} itemId  the SQL expression holding the charge's id, ours, never a caller's text
 */
const purchaseRuleJoin = (itemId, alias = "bought") => `LEFT JOIN LATERAL (
         SELECT pr.debit_account, pr.tax_code_id
           FROM dictionary_item asked
           JOIN dictionary_item booked
             ON booked.dictionary_item_id = asked.dictionary_item_id
             OR (asked.direction = 'REVENUE' AND booked.direction = 'EXPENSE' AND booked.sibling_group = asked.sibling_group)
           JOIN posting_rule pr ON pr.dictionary_item_id = booked.dictionary_item_id AND pr.applies_context = 'purchase'
          WHERE asked.dictionary_item_id = ${itemId}
          ORDER BY (booked.dictionary_item_id = asked.dictionary_item_id) DESC, pr.created_at
          LIMIT 1
       ) ${alias} ON true`;

module.exports = { purchaseRuleJoin };
