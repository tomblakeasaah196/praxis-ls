"use strict";
/**
 * The day of a test, counted as the app counts it: where the company works, not
 * in UTC. From midnight to one in the morning in Douala the two are a day apart,
 * and a suite that took the UTC day failed every night at that hour.
 *
 *   beforeEach(() => companyDay.read(c));
 *   companyDay.day(-3)          three days ago, as "YYYY-MM-DD"
 *   companyDay.clockAt("23:30") the same UTC day at that hour, until jest.useRealTimers()
 */
const { todayOf } = require("../../../src/modules/dashboard/workspace/workspace.time");

let today = null;

async function read(client) {
  today = await todayOf(client);
}

function day(n) {
  if (!today) throw new Error("companyDay.read(client) comes first: the day depends on where the company works.");
  return new Date(Date.parse(`${today}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
}

/** Only the date is made up: the database and its pool keep their real timers. */
function clockAt(utcTime) {
  jest.useFakeTimers({
    now: new Date(`${new Date().toISOString().slice(0, 10)}T${utcTime}:00Z`),
    doNotFake: ["nextTick", "setImmediate", "clearImmediate", "setTimeout", "clearTimeout", "setInterval", "clearInterval", "queueMicrotask", "performance", "hrtime"],
  });
}

module.exports = { read, day, clockAt };
