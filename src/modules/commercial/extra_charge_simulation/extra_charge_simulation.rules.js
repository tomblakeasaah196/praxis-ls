/**
 * What a sea import costs when its containers stay too long, box by box (MOD-28).
 * Pure: no database, no clock, no price. The rate cards (`extra_charge_tariff`,
 * shape in packages/shared schemas/extra-charge.js) and today's date come in.
 *
 * ── HOW EACH CHARGE COUNTS ─────────────────────────────────────────────────
 *
 *   DEMURRAGE  the line, while the box is in the port. The day it is unloaded is
 *              day 1, and the day it leaves counts. After the free days come
 *              `first_days` at the first price, then the second price.
 *   STORAGE    the port. Counted from the day AFTER the box is unloaded, without
 *              Sundays and public holidays where the port says so. The steps are
 *              days of that same count. One line, split between who shares it.
 *   YARD       the port, once, when the box is there more than `after_days` days.
 *   PLUGGING   the port, each day a reefer is there.
 *   DETENTION  the line, from the day AFTER the box leaves until the empty is
 *              back. The day it leaves is already a day in the port.
 *
 * The storage count is the one a real terminal bill of October 2023 used: a box
 * charged from 23/09 to 30/10 was billed 32 days, which is that period without
 * its Sundays, at the free 11 days and the steps of the port's card.
 *
 * ── WHICH DATES ────────────────────────────────────────────────────────────
 *
 * A box that has left keeps its own dates. A box still in the port is counted to
 * the day being tried. A box out of the port and not back is counted to today.
 * A date still to come is a plan: `asOf` leaves it out of what is due today.
 */
"use strict";

const { extraCharge, currencies } = require("@praxis/shared");

const { CHARGES, LINE_CHARGES } = extraCharge;
const MS_DAY = 86400000;
/** A box nobody closed must not make the count run for ever. */
const MAX_DAYS = 3650;

/* ── Days ─────────────────────────────────────────────────────────────────── */

const toMs = (iso) => Date.parse(`${iso}T00:00:00Z`);
const toIso = (ms) => new Date(ms).toISOString().slice(0, 10);
const addDays = (iso, n) => toIso(toMs(iso) + n * MS_DAY);
/** Whole days from one date to another; negative when the second is earlier. */
const daysBetween = (from, to) => Math.round((toMs(to) - toMs(from)) / MS_DAY);
const later = (a, b) => (a >= b ? a : b);

/**
 * The public holidays of a company as a test on a date. `rows` are those of
 * `public_holiday`: a recurring one is the same day every year.
 */
function holidayTest(rows) {
  const yearly = new Set();
  const once = new Set();
  for (const h of rows || []) {
    const iso = String(h.holiday_on).slice(0, 10);
    if (h.is_recurring) yearly.add(iso.slice(5));
    else once.add(iso);
  }
  return (iso) => once.has(iso) || yearly.has(iso.slice(5));
}

/** Does the port count this day? Sundays and public holidays only when it does not. */
function portCounts(iso, storage, isHoliday) {
  if (!storage.working_days) return true;
  return new Date(toMs(iso)).getUTCDay() !== 0 && !isHoliday(iso);
}

/** Days the port counts from the day after `arrived` to `until`, both included. */
function storageDays(arrived, until, storage, isHoliday) {
  const span = Math.min(daysBetween(arrived, until), MAX_DAYS);
  if (span <= 0) return 0;
  if (!storage.working_days) return span;
  let n = 0;
  for (let i = 1; i <= span; i += 1) if (portCounts(addDays(arrived, i), storage, isHoliday)) n += 1;
  return n;
}

/** The date on which the port's count reaches `n`. */
function storageDate(arrived, n, storage, isHoliday) {
  let left = n;
  let d = arrived;
  for (let i = 0; left > 0 && i < MAX_DAYS; i += 1) {
    d = addDays(d, 1);
    if (portCounts(d, storage, isHoliday)) left -= 1;
  }
  return d;
}

/**
 * The boxes as they stand on a day: one that has not arrived is not there yet, and
 * a day to leave or to be back that has not come has not happened.
 */
function asOf(boxes, day) {
  const happened = (d) => (d && d <= day ? d : null);
  return boxes.filter((b) => b.arrived_on <= day)
    .map((b) => ({ ...b, left_on: happened(b.left_on), returned_on: happened(b.returned_on) }));
}

/* ── Money ────────────────────────────────────────────────────────────────── */

function rounder(currency) {
  const f = 10 ** currencies.decimalsFor(currency);
  return (n) => Math.round((n + Number.EPSILON) * f) / f;
}

const portSize = (size) => (size === "20" ? "20" : "40");

/** A step of a bill, when it has days: so many days at this price. */
const step = (days, price, qty, round) => ({ days, price, amount: round(days * price * qty) });
const sum = (list, pick) => list.reduce((a, x) => a + pick(x), 0);

/* ── The free time ────────────────────────────────────────────────────────── */

/** The row of a line's card for a destination; the first row when it has none. */
function freeRow(lineBody, zone) {
  return lineBody.free.find((f) => f.zone === zone) || lineBody.free[0];
}

/** What the card gives for this destination and kind of box, before any agreement. */
function standardFreeDays(lineBody, zone, kind) {
  const row = freeRow(lineBody, zone);
  return { port: row.port[kind], empty: row.empty[kind] };
}

/* ── One box ──────────────────────────────────────────────────────────────── */

/**
 * Every charge of one box (or of `qty` identical ones) up to a day.
 *
 * `today` only matters to a box that has left and is not back yet.
 */
function chargeBox(box, { line, port, zone, leaveOn, returnDays, freePort, freeEmpty, today, isHoliday, round }) {
  const { kind, size, qty, arrived_on: arrived } = box;
  const std = standardFreeDays(line, zone, kind);
  const free = { port: freePort ?? std.port, empty: freeEmpty ?? std.empty };
  const until = box.left_on || later(leaveOn, arrived);
  const price = line.prices[kind][size];
  const ps = portSize(size);

  // Demurrage: the unloading day is day 1 and the last day counts.
  const firstDays = freeRow(line, zone).first_days ?? line.first_days;
  const inPort = daysBetween(arrived, until) + 1;
  const late = Math.max(0, inPort - free.port);
  const atFirst = Math.min(late, firstDays);
  const demurrage = {
    starts_on: addDays(arrived, free.port),
    days: late,
    steps: [step(atFirst, price.first, qty, round), step(late - atFirst, price.then, qty, round)],
    next: inPort + 1 > free.port ? (late + 1 <= firstDays ? price.first : price.then) : 0,
  };

  // Storage: the port's own count, and its steps are days of that count.
  const { storage } = port;
  const stayed = storageDays(arrived, until, storage, isHoliday);
  const side = storage.transit_zones.includes(zone) ? "transit" : "local";
  const bandFor = (n) => (n <= storage.free_days ? null : storage.bands.find((b) => b.to === null || n <= b.to) || null);
  let from = storage.free_days;
  const stepsOfStorage = storage.bands.map((b) => {
    const top = b.to === null ? stayed : Math.min(stayed, b.to);
    const n = Math.max(0, top - from);
    from = Math.max(from, top);
    return step(n, b[side][ps], qty, round);
  });
  const nextBand = bandFor(stayed + 1);
  const storageCharge = {
    starts_on: storageDate(arrived, storage.free_days + 1, storage, isHoliday),
    days: Math.max(0, stayed - storage.free_days),
    steps: stepsOfStorage,
    next: nextBand ? nextBand[side][ps] : 0,
  };

  // Yard occupancy: once, as soon as the box is there longer than allowed.
  const since = daysBetween(arrived, until);
  const yard = {
    starts_on: addDays(arrived, port.yard.after_days + 1),
    days: null,
    steps: since > port.yard.after_days ? [{ days: null, price: port.yard.amount[ps], amount: round(port.yard.amount[ps] * qty) }] : [],
    next: 0,
  };

  // Plugging: a reefer, every day it is there.
  const plugged = kind === "REEFER" ? Math.max(0, since) : 0;
  const plugging = {
    starts_on: kind === "REEFER" ? addDays(arrived, 1) : null,
    days: plugged,
    steps: [step(plugged, port.plugging.per_day[ps], qty, round)],
    next: kind === "REEFER" ? port.plugging.per_day[ps] : 0,
  };

  // Detention: from the day after it leaves. A box that is out and not back is
  // counted to today, or to the day it is expected if that is later.
  const expected = returnDays === null || returnDays === undefined ? null : addDays(until, returnDays);
  let back = box.returned_on || expected || until;
  if (!box.returned_on && box.left_on) back = later(back, today);
  const out = Math.max(0, daysBetween(until, back));
  const kept = Math.max(0, out - free.empty);
  const detention = {
    starts_on: box.left_on || expected ? addDays(until, free.empty + 1) : null,
    days: kept,
    steps: [step(kept, price.empty, qty, round)],
    next: 0,
  };

  const parts = { DEMURRAGE: demurrage, STORAGE: storageCharge, YARD: yard, PLUGGING: plugging, DETENTION: detention };
  const charges = {};
  for (const code of CHARGES) {
    const p = parts[code];
    const steps = p.steps.filter((s) => s.amount > 0 || s.days > 0);
    charges[code] = { amount: round(sum(steps, (s) => s.amount)), days: p.days, starts_on: p.starts_on, steps };
  }

  // Free until the day before the first of them starts. Plugging is not in it: a
  // reefer pays it from the first day, whatever the free time.
  const freeUntil = addDays([demurrage, storageCharge, yard].map((c) => c.starts_on).sort()[0], -1);

  // What one more day adds. Nothing for a box that has gone, except its detention.
  const inside = !box.left_on;
  const outside = Boolean(box.left_on) && !box.returned_on;
  const perDay = inside
    ? (demurrage.next + storageCharge.next + plugging.next) * qty
    : outside && out + 1 > free.empty
      ? price.empty * qty
      : 0;

  return {
    key: box.key,
    label: box.label || null,
    type_label: box.type_label || null,
    kind,
    size,
    qty,
    arrived_on: arrived,
    left_on: box.left_on || null,
    returned_on: box.returned_on || null,
    until,
    free_until: freeUntil,
    free_days: free,
    standard_free_days: std,
    charges,
    per_day: round(perDay),
    total: round(sum(CHARGES, (c) => charges[c].amount)),
  };
}

/* ── The whole file ───────────────────────────────────────────────────────── */

/**
 * @param {object}   q
 * @param {object[]} q.boxes      [{ key, label, type_label, kind, size, qty, arrived_on, left_on, returned_on }]
 * @param {object}   q.line       a line's card, `lineBody`
 * @param {object}   q.port       a port's card, `portBody`
 * @param {string}   q.zone       where the boxes are going
 * @param {string}   q.leaveOn    the day being tried for the boxes still in the port
 * @param {number?}  q.returnDays days to bring the empty back; null when unknown
 * @param {number?}  q.freePort   free days agreed for this file, instead of the card's
 * @param {number?}  q.freeEmpty  the same, to bring back the empty
 * @param {string}   q.today
 * @param {number}   q.vatRate    a fraction (0.1925)
 * @param {number?}  q.discountPercent  estimated on what the shipping line bills
 * @param {Function} q.isHoliday  from `holidayTest`
 */
function computeExtraCharges(q) {
  const currency = q.port.currency;
  const round = rounder(currency);
  const ctx = { ...q, round, isHoliday: q.isHoliday || (() => false) };
  const boxes = q.boxes.map((b) => chargeBox(b, ctx));

  const charges = CHARGES.map((code) => {
    const mine = boxes.map((b) => b.charges[code]);
    const amount = round(sum(mine, (c) => c.amount));
    const starts = mine.map((c) => c.starts_on).filter(Boolean).sort();
    const days = mine.map((c) => c.days).filter((d) => d !== null);
    const row = { code, amount, days: days.length ? Math.max(...days) : null, starts_on: starts[0] || null };
    // The fewest days a container pays, when they do not all pay the same.
    const least = Math.min(...mine.filter((c) => c.amount > 0 && c.days !== null).map((c) => c.days));
    if (least < row.days) Object.assign(row, { least_days: least });
    if (code === "STORAGE") row.shares = splitShares(amount, q.port.storage.shares, round);
    return row;
  });

  const total = round(sum(charges, (c) => c.amount));
  const vat = round(total * q.vatRate);
  const byLine = round(sum(charges.filter((c) => LINE_CHARGES.includes(c.code)), (c) => c.amount));

  const waiting = boxes.filter((b) => !b.left_on || b.left_on > q.today);
  return {
    currency,
    zone: q.zone,
    leave_on: q.leaveOn,
    charges,
    boxes,
    total,
    vat_rate: q.vatRate,
    vat,
    total_with_vat: round(total + vat),
    // The first box still in the port to run out of free days, or of all of them
    // when every box has gone.
    free_until: (waiting.length ? waiting : boxes).map((b) => b.free_until).sort()[0] || null,
    per_day: round(sum(boxes, (b) => b.per_day)),
    boxes_in_port: sum(waiting, (b) => b.qty),
    box_count: sum(boxes, (b) => b.qty),
    discount: discountOf({ percent: q.discountPercent, on: byLine, total, vatRate: q.vatRate, currency }),
  };
}

/**
 * An estimated discount on what the shipping line bills (`on`), and what is left
 * to pay with it: before VAT, its VAT, and with it. Null when there is none.
 */
function discountOf({ percent, on, total, vatRate, currency }) {
  const rate = Number(percent) || 0;
  if (!rate) return null;
  const round = rounder(currency);
  const amount = round((on * rate) / 100);
  const left = round(total - amount);
  const vat = round(left * vatRate);
  return { percent: rate, on, amount, total: left, vat, total_with_vat: round(left + vat) };
}

/** The parts of the storage. The last one takes the rounding, so they add up. */
function splitShares(amount, shares, round) {
  let left = amount;
  return shares.map((s, i) => {
    const part = i === shares.length - 1 ? round(left) : round((amount * s.percent) / 100);
    left -= part;
    return { name: s.name, amount: part };
  });
}

/* ── Finding the kind, the size and the destination ───────────────────────── */

const SPECIAL = new Set(["FLATRACK", "OPENTOP", "ISOTANK"]);

/**
 * A container type of the company's own list, as a price sees it.
 *
 * `sure` is false when the type does not say its size (a plain "Reefer"): it is
 * priced as a 40', the dearer one, and the figure is an estimate.
 */
function boxKind(type) {
  const extra = (type && type.extra) || {};
  const family = String(extra.family || (type && type.code) || "").toUpperCase();
  const kind = family === "REEFER" ? "REEFER" : SPECIAL.has(family) ? "SPECIAL" : "DRY";
  const size = (/^(20|40|45)/.exec(String(extra.size || "")) || [])[1] || null;
  return { kind, size: size || "40", sure: Boolean(size) };
}

/** Sea imports, and the road transit that starts at a port. Not exports, not rail. */
const appliesTo = (service) =>
  Boolean(service && service.captures_containers) &&
  ((service.transport_mode === "SEA" && service.territory !== "INTERNATIONAL_EXPORT") ||
    (service.transport_mode === "ROAD" && service.territory === "TRANSIT_HINTERLAND"));

/** Letters and figures alone, without accents: "N’Djaména" and "n'djamena" are one name. */
const fold = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** The zones a text names. A name inside a longer one is not another name:
 *  "Garoua Boulai" is not in Garoua. */
function namedIn(zones, words) {
  const text = ` ${words.map(fold).join(" ")} `;
  const found = zones.flatMap((zone) => (zone.match_words || []).map((w) => ({ zone, word: fold(w) }))).filter((m) => m.word && text.includes(` ${m.word} `));
  const names = found.filter((m) => !found.some((o) => o.word !== m.word && ` ${o.word} `.includes(` ${m.word} `)));
  return [...new Set(names.map((m) => m.zone))];
}

/**
 * The zone a destination belongs to. The country settles it for a transit; then
 * the region the library gives the place; then a place name inside the words. Two
 * places in one text ("Bangui via Douala") is the one abroad, and not sure.
 *
 * @returns {{ zone: string|null, sure: boolean }} not sure when the words name
 *          more than one zone, or none and the default was taken.
 */
function zoneFor(zones, { country = null, region = null, words = [] } = {}) {
  if (!zones.length) return { zone: null, sure: true };
  const cc = String(country || "").toUpperCase();
  const byCountry = cc && zones.find((z) => (z.match_countries || []).includes(cc));
  if (byCountry) return { zone: byCountry.zone_code, sure: true };
  const byRegion = region && zones.find((z) => (z.match_regions || []).some((r) => fold(r) === fold(region)));
  if (byRegion) return { zone: byRegion.zone_code, sure: true };
  const named = namedIn(zones, words);
  if (named.length) {
    const abroad = named.find((z) => (z.match_countries || []).length);
    return { zone: (abroad || named[0]).zone_code, sure: named.length === 1 };
  }
  return { zone: (zones.find((z) => z.is_default) || zones[0]).zone_code, sure: false };
}

module.exports = {
  addDays,
  daysBetween,
  holidayTest,
  storageDays,
  asOf,
  appliesTo,
  standardFreeDays,
  computeExtraCharges,
  discountOf,
  boxKind,
  zoneFor,
};
