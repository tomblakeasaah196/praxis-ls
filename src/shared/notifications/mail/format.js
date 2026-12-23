/**
 * How a figure, a day or a clock time reads in an alert email, in the reader's
 * language: "4,284,973 XAF" and "22 December at 22:08", "4 284 973 XAF" and
 * "22 décembre à 22 h 08".
 *
 * An alert goes to several people at once and each reads it in their own
 * language, so nothing here is formatted until the mail is composed: the facts
 * travel as plain values (numbers, ISO days, ISO instants) and `kit(lang, tz)`
 * turns them into words at the last step.
 *
 * Every function answers "" for a value it does not have. An empty fact is a
 * row left out of the mail, never a label with nothing beside it.
 */
"use strict";

const { moneyText, langOf } = require("../../text/figures");

const MONTHS = {
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
  fr: ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"],
};
const SHORT_MONTHS = {
  en: ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"],
  fr: ["JANV.", "FÉVR.", "MARS", "AVR.", "MAI", "JUIN", "JUIL.", "AOÛT", "SEPT.", "OCT.", "NOV.", "DÉC."],
};
const WEEKDAYS = {
  en: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
  fr: ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"],
};

const NBSP = "\u00a0";
const has = (v) => v !== null && v !== undefined && String(v).trim() !== "";
const text = (v) => (has(v) ? String(v).replace(/\s+/g, " ").trim() : "");
const capital = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

const BARE_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * The calendar day and clock time a value names, on the workplace's clock. A
 * bare day (`2026-12-22`) is that day wherever it is read; an instant is moved
 * to the workplace's zone first, or a 23:30 mail would be dated the day before.
 */
function partsOf(value, tz) {
  if (!has(value) && !(value instanceof Date)) return null;
  const bare = typeof value === "string" ? BARE_DAY.exec(value.trim()) : null;
  if (bare) {
    const [y, m, d] = [Number(bare[1]), Number(bare[2]), Number(bare[3])];
    if (m < 1 || m > 12 || d < 1 || d > 31) return null;
    return { y, m, d, weekday: new Date(Date.UTC(y, m - 1, d)).getUTCDay(), hh: null, mm: null };
  }
  const at = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(at.getTime())) return null;
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: tz, hour12: false, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).formatToParts(at).map((x) => [x.type, x.value]));
  const [y, m, d] = [Number(p.year), Number(p.month), Number(p.day)];
  return { y, m, d, weekday: new Date(Date.UTC(y, m - 1, d)).getUTCDay(), hh: String(Number(p.hour) % 24).padStart(2, "0"), mm: p.minute };
}

/**
 * The words of one language on one clock.
 * @param {"en"|"fr"} lang
 * @param {string} [tz]   the workplace's zone (workspace.time timezoneOf)
 * @param {Date} [now]    what "today" is; a day in another year names its year
 */
function kit(lang, tz = "Africa/Douala", now = new Date()) {
  const L = langOf(lang);
  const fr = L === "fr";
  const thisYear = (partsOf(now, tz) || {}).y;
  const dayWords = (p, { year = "auto", weekday = false } = {}) => {
    const words = `${fr && p.d === 1 ? "1er" : p.d} ${MONTHS[L][p.m - 1]}${year === "always" || p.y !== thisYear ? ` ${p.y}` : ""}`;
    return weekday ? `${WEEKDAYS[L][p.weekday]} ${words}` : words;
  };
  const clockWords = (p) => (p.hh === null ? "" : fr ? `${Number(p.hh)}${NBSP}h${NBSP}${p.mm}` : `${p.hh}:${p.mm}`);

  const day = (v, o) => { const p = partsOf(v, tz); return p ? dayWords(p, o) : ""; };
  const clock = (v) => { const p = partsOf(v, tz); return p ? clockWords(p) : ""; };
  /** "22 December at 22:08"; a bare day is only its day. */
  const moment = (v, o) => {
    const p = partsOf(v, tz);
    if (!p) return "";
    const hour = clockWords(p);
    return `${dayWords(p, o)}${hour ? `${fr ? " à" : " at"} ${hour}` : ""}`;
  };
  const number = (v, digits = 2) => {
    if (!has(v) || !Number.isFinite(Number(v))) return "";
    return new Intl.NumberFormat(fr ? "fr-FR" : "en-GB", { maximumFractionDigits: digits }).format(Number(v)).replace(/\u202f/g, NBSP);
  };
  /** A span of days: "4 to 8 January", "from 28 December to 3 January". */
  const span = (from, to) => {
    const a = partsOf(from, tz);
    const b = partsOf(to, tz);
    if (!a || !b) return a ? dayWords(a) : b ? dayWords(b) : "";
    if (a.y === b.y && a.m === b.m && a.d === b.d) return dayWords(a);
    if (a.y === b.y && a.m === b.m) return fr ? `du ${a.d === 1 ? "1er" : a.d} au ${dayWords(b)}` : `${a.d} to ${dayWords(b)}`;
    return fr ? `du ${dayWords(a)} au ${dayWords(b)}` : `${dayWords(a)} to ${dayWords(b)}`;
  };
  return {
    lang: L,
    /** One of two words: `say(["From", "De"])`. */
    say: (pair) => (Array.isArray(pair) ? pair[fr ? 1 : 0] : pair) || "",
    day,
    clock,
    moment,
    /** A day tile, a title and the hours: what an appointment is drawn from. */
    tile: (start, end, { allDay = false } = {}) => {
      const p = partsOf(start, tz);
      if (!p) return null;
      const from = allDay ? "" : clockWords(p);
      const last = partsOf(end, tz);
      const sameDay = last && last.y === p.y && last.m === p.m && last.d === p.d;
      const to = !allDay && sameDay ? clockWords(last) : "";
      const hours = from && to && to !== from ? (fr ? `de ${from} à ${to}` : `${from} to ${to}`) : from ? (fr ? `à ${from}` : `at ${from}`) : "";
      const until = last && !sameDay ? (fr ? `jusqu'au ${dayWords(last)}` : `until ${dayWords(last)}`) : "";
      return {
        day: String(p.d), month: SHORT_MONTHS[L][p.m - 1],
        // Several whole days are one span; hours need their own day named.
        title: capital(until && !hours ? span(start, end) : [dayWords(p, { weekday: true }), hours, until].filter(Boolean).join(", ")),
      };
    },
    span,
    money: (amount, currency) => (Number(amount) > 0 ? moneyText(amount, currency || "XAF", L) : ""),
    number,
    /** "3 days", "1 jour". */
    count: (n, [one, many], [un, plusieurs]) => {
      const v = Number(n);
      if (!has(n) || !Number.isFinite(v)) return "";
      return `${number(v)} ${fr ? (Math.abs(v) < 2 ? un : plusieurs) : v === 1 ? one : many}`;
    },
    /** French puts a no-break space before a high mark, or it starts a line. */
    set: (s) => (fr ? String(s).replace(/ ([?!:;»])/g, `${NBSP}$1`).replace(/« /g, `«${NBSP}`) : String(s)),
  };
}

module.exports = { kit, text, has, capital, partsOf, langOf };
