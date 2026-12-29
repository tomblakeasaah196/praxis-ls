"use strict";
/**
 * A text deleted for good takes with it where each person stopped in it and what
 * they highlighted: nobody can open it again, and its words must not stay behind.
 * On its own, so the Library's Trash can ask for it without the rest of Learning.
 */
async function forgetReading(c, shelf, itemIds) {
  await c.query("DELETE FROM reading_place WHERE shelf = $1 AND item_id = ANY($2::uuid[])", [shelf, itemIds]);
  await c.query("DELETE FROM reading_highlight WHERE shelf = $1 AND item_id = ANY($2::uuid[])", [shelf, itemIds]);
}

module.exports = { forgetReading };
