"use strict";
const service = require("./notification.service");
// The same cut the bell gets: nothing about a module the caller cannot open.
const { gateForActor } = require("./notification.access");
const { callerId } = require("../../services/ai/caller-scope");
const { asks, day, word, flag, oneOf } = require("../../services/ai/read-facts");

const ofMine = asks({
  unread: flag("Only the ones not read yet").optional(),
  priority: oneOf(["HIGH", "NORMAL"], "Only the ones of this importance").optional(),
  category: word("Only the ones of this category").optional(),
  channel: word("Only the ones sent this way").optional(),
  q: word("Words of the notification").optional(),
  from: day("The first day").optional(),
  to: day("The last day").optional(),
});
module.exports = {
  entity: "notification", module_key: "MOD-70", screens: [],
  reads: [
    { key: "my_notifications", service: async (c, p, caller) => service.mine(c, { user_id: callerId(caller) }, p, await gateForActor(c, caller)), schema: ofMine, permission: { module: "MOD-70", action: "view" }, describe: "The caller's own notifications, newest first (filter unread, channel, category, priority HIGH/NORMAL, q text, from/to YYYY-MM-DD; limit/offset page)." },
    { key: "my_unread_count", service: async (c, p, caller) => service.unreadCount(c, { user_id: callerId(caller) }, await gateForActor(c, caller)), permission: { module: "MOD-70", action: "view" }, describe: "Count of the caller's unread notifications." },
  ],
  writes: [],
};
