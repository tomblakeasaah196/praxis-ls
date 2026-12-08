"use strict";
const service = require("./notification.service");
// The same cut the bell gets: nothing about a module the caller cannot open.
const { gateForActor } = require("./notification.access");
module.exports = {
  entity: "notification", module_key: "MOD-70", screens: [],
  reads: [
    { key: "my_notifications", service: async (c, p, caller) => service.mine(c, { user_id: p.user_id }, p, await gateForActor(c, caller)), permission: { module: "MOD-70", action: "view" }, describe: "The caller's own notifications, newest first (filter unread, channel, category, priority HIGH/NORMAL, q text, from/to YYYY-MM-DD; limit/offset page)." },
    { key: "my_unread_count", service: async (c, p, caller) => service.unreadCount(c, { user_id: p.user_id }, await gateForActor(c, caller)), permission: { module: "MOD-70", action: "view" }, describe: "Count of the caller's unread notifications." },
  ],
  writes: [],
};
