/**
 * Extra charges on a sea import (MOD-28): what a container costs when it stays
 * too long at the port or comes back too late. An estimate, with no accounting.
 *
 * ── ONE CALCULATION, TWO WAYS IN ───────────────────────────────────────────
 *
 *   estimate      typed figures, for a request that has no file yet
 *   estimateFile  an operations file: its line, its port, its containers with
 *                 their own dates, where they are going and the Free Time agreed
 *
 * Both end in `work`, so a file and a simulation of the same facts cannot
 * disagree. The counting itself is extra_charge_simulation.rules.js.
 *
 * ── WHICH CARD ─────────────────────────────────────────────────────────────
 *
 * The shipping line's own card for the country of the port, and the port's own
 * card, as they stood the day the containers arrived. One that is missing is
 * replaced by the country's fallback card. Whatever is not certain is named in
 * `estimate`, by code: the screen says Estimate, and why only when asked.
 */
"use strict";

const { extraCharge } = require("@praxis/shared");
const repo = require("./extra_charge_simulation.repo");
const events = require("./extra_charge_simulation.events");
const rules = require("./extra_charge_simulation.rules");
const { getRule } = require("../../../shared/config/settings");
const { audit, resolveActorId } = require("../../../shared/events/emit");
const { atomically } = require("../../../shared/db/tx");
const { sameList } = require("../../../shared/db/query-helpers");
const { AppError } = require("../../../utils/errors");
const currencySvc = require("../../master/currency/currency.service");
const { todayOf } = require("../../dashboard/workspace/workspace.time");
const operations = require("../../operations/operations_file/operations_file.service");
const { isTerminal, assertOpenFile } = require("../../operations/operations_file/operations_file.rules");

const ref = (id) => "extra_charge_simulation:" + id;
const iso = (d) => (d ? String(d).slice(0, 10) : null);
const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k]]));

/** Why a figure is an estimate. The charges each reason touches. */
const DOUBTS = {
  LINE_RATES: ["DEMURRAGE", "DETENTION"],
  PORT_RATES: ["STORAGE", "YARD", "PLUGGING"],
  ARRIVAL_DATE: ["DEMURRAGE", "STORAGE", "YARD", "PLUGGING"],
  EXIT_DATE: ["DEMURRAGE", "STORAGE", "YARD", "PLUGGING", "DETENTION"],
  STAGE_EXIT_DATE: ["DEMURRAGE", "STORAGE", "YARD", "PLUGGING", "DETENTION"],
  DESTINATION: ["DEMURRAGE", "STORAGE", "DETENTION"],
  NO_DESTINATION: ["DEMURRAGE", "STORAGE", "DETENTION"],
  CONTAINER_SIZE: [...extraCharge.CHARGES],
};

/** The company's VAT rate, as a fraction. Settings hold a percentage. */
const vatFraction = async (client) =>
  Number(await getRule(client, "finance", "vat", "rate_percent", 19.25)) / 100;

/* ── Cards ────────────────────────────────────────────────────────────────── */

/** What a screen says about a card: whose, since when, from where, and is it certain. */
const cardFacts = (card, own) => ({
  own,
  is_estimate: !own || card.is_estimate,
  effective_from: iso(card.effective_from),
  source_name: card.source_name || null,
  source_url: card.source_url || null,
});

/**
 * The line's card for the port's country. Without a line, or with one that has no
 * card, the country's fallback.
 */
async function lineCard(client, { line, country, on, today }) {
  const own = line ? await repo.lineCardOn(client, { id: line.rate_provider_id, country, on, today }) : null;
  const card = own || (await repo.fallbackOn(client, { scope: "LINE", country, on, today }));
  if (!card) {
    throw new AppError("NO_LINE_RATES", "There are no shipping line rates for this country yet. Ask Praxis support to add the first ones.", 422);
  }
  return { body: card.body, facts: { rate_provider_id: line ? line.rate_provider_id : null, name: line ? line.name : null, ...cardFacts(card, Boolean(own)) } };
}

async function portCard(client, { port, on, today }) {
  const own = await repo.portCardOn(client, { id: port.geo_place_id, on, today });
  const card = own || (await repo.fallbackOn(client, { scope: "PORT", country: port.country, on, today }));
  if (!card) {
    throw new AppError("NO_PORT_RATES", "There are no port rates for this country yet. Ask Praxis support to add the first ones.", 422);
  }
  return { body: card.body, facts: { port_place_id: port.geo_place_id, name: port.name, country: port.country, ...cardFacts(card, Boolean(own)) } };
}

/** A line's prices in the port's currency, so that one total can be given. */
async function inCurrency(client, body, currency) {
  if (body.currency === currency) return body;
  const fx = await currencySvc.rateMap(client, { extra: [body.currency, currency] });
  if (!fx[body.currency] || !fx[currency]) {
    throw new AppError("NO_RATE", `There is no exchange rate between ${body.currency} and ${currency}. Add it in Master Data, Currencies.`, 422);
  }
  // The map says how many units of each currency one unit of the base is worth.
  const by = fx[currency] / fx[body.currency];
  const prices = {};
  for (const [kind, sizes] of Object.entries(body.prices)) {
    prices[kind] = {};
    for (const [size, p] of Object.entries(sizes)) prices[kind][size] = { first: p.first * by, then: p.then * by, empty: p.empty * by };
  }
  return { ...body, currency, prices };
}

/* ── The estimate ─────────────────────────────────────────────────────────── */

/**
 * @param {object}   q
 * @param {object?}  q.line      rate_provider row, or null
 * @param {object}   q.port      geo_place row
 * @param {object[]} q.boxes     what rules.computeExtraCharges takes
 * @param {object}   q.going     { zone } chosen, or { country, region, words } to guess from
 * @param {string[]} q.doubts    reasons already known by the caller
 */
async function work(client, { line, port, boxes, going, freePort = null, freeEmpty = null, tries = {}, doubts = [] }) {
  const on = boxes.map((b) => b.arrived_on).sort()[0];
  const zoneRows = await repo.zones(client, port.country);
  const holidayRows = await repo.holidays(client);
  const vatRate = await vatFraction(client);
  const day = await todayOf(client);
  const lineC = await lineCard(client, { line, country: port.country, on, today: day });
  const portC = await portCard(client, { port, on, today: day });
  const chosen = going.zone && zoneRows.some((z) => z.zone_code === going.zone);
  const guess = chosen ? { zone: going.zone, sure: true } : rules.zoneFor(zoneRows, going);
  const zone = guess.zone || lineC.body.free[0].zone;

  const why = new Set(doubts);
  if (lineC.facts.is_estimate) why.add("LINE_RATES");
  if (portC.facts.is_estimate) why.add("PORT_RATES");
  // Nothing written is not the same as words nobody recognises: each has its own remedy.
  const named = [going.zone, going.country, going.region, ...(going.words || [])].some(Boolean);
  if (!guess.sure) why.add(named ? "DESTINATION" : "NO_DESTINATION");

  const base = {
    line: await inCurrency(client, lineC.body, portC.body.currency),
    port: portC.body,
    zone,
    returnDays: tries.return_days ?? null,
    freePort,
    freeEmpty,
    today: day,
    vatRate,
    discountPercent: tries.discount_percent ?? null,
    isHoliday: rules.holidayTest(holidayRows),
  };
  const now = rules.computeExtraCharges({ ...base, boxes: rules.asOf(boxes, day), leaveOn: day, returnDays: null, discountPercent: null });
  const tried = rules.computeExtraCharges({ ...base, boxes, leaveOn: tries.leave_on || day });

  const estimated = new Set([...why].flatMap((r) => DOUBTS[r]));
  const kinds = [...new Set(boxes.map((b) => b.kind))];
  return {
    ...tried,
    charges: tried.charges.map((c) => ({ ...c, is_estimate: estimated.has(c.code) })),
    is_estimate: why.size > 0,
    estimate: [...why],
    today: { on: day, ...pick(now, ["total", "vat", "total_with_vat", "per_day"]) },
    line: lineC.facts,
    port: portC.facts,
    zones: zoneRows.map((z) => pick(z, ["zone_code", "name", "name_fr"])),
    free_time: {
      agreed_port: freePort,
      agreed_empty: freeEmpty,
      standard: kinds.map((kind) => ({ kind, ...rules.standardFreeDays(lineC.body, zone, kind) })),
    },
    rates_used: { line: lineC.body, port: portC.body },
  };
}

/** Typed figures: the simulator in Sales & CRM. */
async function estimate(client, body) {
  const port = await repo.port(client, body.port_place_id);
  if (!port) throw new AppError("UNKNOWN_PORT", "This port is no longer in the list. Choose another one.", 422);
  const line = body.rate_provider_id ? await repo.shippingLine(client, body.rate_provider_id) : null;
  if (body.rate_provider_id && !line) {
    throw new AppError("UNKNOWN_SHIPPING_LINE", "This shipping line is no longer in the list. Choose another one.", 422);
  }
  const types = new Map((await repo.containerTypes(client, body.containers.map((c) => c.container_type_ref_id))).map((t) => [t.ref_id, t]));
  const doubts = new Set();
  const boxes = body.containers.map((c, i) => {
    const type = types.get(c.container_type_ref_id);
    if (!type) throw new AppError("UNKNOWN_CONTAINER_TYPE", "One of these container types is no longer offered. Choose another one.", 422);
    const k = rules.boxKind(type);
    if (!k.sure) doubts.add("CONTAINER_SIZE");
    return {
      key: String(i), label: null, type_label: { en: type.name_en, fr: type.name_fr },
      kind: k.kind, size: k.size, qty: c.qty, arrived_on: body.arrived_on, left_on: null, returned_on: null,
    };
  });
  return work(client, {
    line, port, boxes, going: { zone: body.zone || null },
    freePort: body.free_port_days ?? null, freeEmpty: body.free_empty_days ?? null, tries: body, doubts: [...doubts],
  });
}

/** The Free Time agreed for a file, as its form keeps it. Empty means the line's own. */
const FREE_TIME_FIELDS = { port: "free_time_port_days", empty: "free_time_empty_days" };
function agreedDays(details, key) {
  const v = details && details[key];
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

/**
 * The boxes of a file as the calculation takes them. A box with its number and
 * dates is one row; what a line has beside those is one row with a quantity.
 *
 * `stageLeftOn` is one day for the whole file, typed on the empty container's stage.
 * It speaks only while no container says anything itself: where one of them does, the
 * others are still in the port, and counting them out would hide what they cost.
 */
function fileBoxes(lines, arrival, stageLeftOn = null) {
  const boxes = [];
  let undated = 0;
  const doubts = new Set();
  const theySay = lines.some((l) => (l.taken_out || []).length || (l.units || []).some((u) => u.out_of_port_on || u.returned_on));
  for (const l of lines) {
    const k = rules.boxKind(l);
    if (!k.sure) doubts.add("CONTAINER_SIZE");
    const common = { kind: k.kind, size: k.size, type_label: { en: l.name_en, fr: l.name_fr } };
    const units = l.units || [];
    const add = (u, qty, key = u.id || l.dossier_container_line_id) => {
      const arrived = iso(u.discharged_on) || arrival;
      if (!arrived) {
        undated += qty;
        return;
      }
      if (!u.discharged_on) doubts.add("ARRIVAL_DATE");
      // Back at the depot, so out of the port, even where nobody wrote the day.
      const back = iso(u.returned_on);
      if (back && !u.out_of_port_on) doubts.add("EXIT_DATE");
      const together = !theySay && stageLeftOn && stageLeftOn >= arrived ? stageLeftOn : null;
      if (together) doubts.add("STAGE_EXIT_DATE");
      boxes.push({
        ...common, key, label: u.container_no || null, qty,
        arrived_on: arrived, left_on: iso(u.out_of_port_on) || back || together, returned_on: back,
      });
    };
    units.forEach((u) => add(u, 1));
    let rest = Number(l.qty) - units.length;
    // Those a delivery note took out without their numbers.
    for (const g of l.taken_out || []) {
      const qty = Math.min(rest, Number(g.qty));
      if (qty > 0) add({ out_of_port_on: g.left_port_on }, qty, `${l.dossier_container_line_id}:${iso(g.left_port_on)}`);
      rest -= Math.max(0, qty);
    }
    if (rest > 0) add({}, rest);
  }
  return { boxes, undated, doubts: [...doubts] };
}

/** What a file still has to say before anything can be worked out, by code. */
function missingFrom(file, lines, undated) {
  const missing = [];
  if (!lines.length) missing.push("CONTAINERS");
  if (!file.pod_place_id || !file.port_country) missing.push("PORT");
  // One box without a date would be left out of the total, so none is counted.
  if (undated) missing.push("ARRIVAL_DATE");
  return missing;
}

/** What the file keeps: each null is the file's own words, or the shipping line's days. */
async function planOf(client, file) {
  const kept = (await repo.filePlan(client, file.dossier_id)) || {};
  return {
    zone: kept.zone_code || null,
    leave_on: iso(kept.leave_on),
    return_days: kept.return_days ?? null,
    discount_percent: Number(kept.discount_percent) || null,
    free_port_days: agreedDays(file.details_json, FREE_TIME_FIELDS.port),
    free_empty_days: agreedDays(file.details_json, FREE_TIME_FIELDS.empty),
  };
}

/** `tried` where it was sent, null included, and what the file keeps where it was not. */
const over = (kept, tried) =>
  Object.fromEntries(Object.entries(kept).map(([k, v]) => [k, tried[k] === undefined ? v : tried[k]]));

async function factsOf(client, dossierId) {
  const file = await repo.fileFacts(client, dossierId);
  if (!file) throw new AppError("NOT_FOUND", "Operations file not found", 404);
  if (!rules.appliesTo(file)) {
    throw new AppError("NOT_A_SEA_IMPORT", "Extra charges are counted for sea imports and road transit only.", 422);
  }
  return file;
}

/**
 * The extra charges of an operations file. `tries` changes nothing on the file.
 *
 * A file that cannot be worked out yet is an answer, not an error: `missing`
 * names what it still needs, and the screen says where to enter it.
 */
async function estimateFile(client, dossierId, tries = {}) {
  const file = await factsOf(client, dossierId);
  const plan = await planOf(client, file);
  const lines = await repo.fileContainers(client, dossierId);
  const day = await todayOf(client);
  const stageLeftOn = iso(file.stage_left_on);
  const { boxes, undated, doubts } = fileBoxes(lines, iso(file.ata) || iso(file.eta), stageLeftOn <= day ? stageLeftOn : null);
  const line = file.provider_kind === "SHIPPING_LINE" ? { rate_provider_id: file.rate_provider_id, name: file.shipping_line } : null;
  const facts = {
    dossier_id: file.dossier_id, ref: file.ref, rate_provider_id: line && line.rate_provider_id, shipping_line: line && line.name,
    port_place_id: file.pod_place_id, port_name: file.port_name, port_country: file.port_country, place_delivery: file.place_delivery,
    arrived_on: iso(file.ata) || iso(file.eta), free_port_days: plan.free_port_days, free_empty_days: plan.free_empty_days,
    containers: lines.map((l) => ({ container_type_ref_id: l.container_type_ref_id, qty: Number(l.qty) })),
  };
  const known = { file: facts, plan, editable: !isTerminal(file.status) };
  const missing = missingFrom(file, lines, undated);
  if (missing.length) return { ...known, missing, gate_out_passed: false, result: null };
  const asked = over(plan, tries);
  // A gate-out that has gone by says nothing about what is still there.
  const passed = Boolean(asked.leave_on) && asked.leave_on < day;
  const worked = await work(client, {
    line,
    port: { geo_place_id: file.pod_place_id, name: file.port_name, country: file.port_country },
    boxes,
    going: { zone: asked.zone, country: file.delivery_country, region: file.delivery_region, words: [file.place_delivery].filter(Boolean) },
    freePort: asked.free_port_days,
    freeEmpty: asked.free_empty_days,
    tries: { leave_on: passed ? null : asked.leave_on, return_days: asked.return_days, discount_percent: asked.discount_percent },
    doubts,
  });
  // The rates themselves are not part of a file: they ask for the simulator's own access.
  const result = { ...worked };
  delete result.rates_used;
  return { ...known, missing: [], gate_out_passed: passed && result.boxes_in_port > 0, result };
}

/**
 * Keep the estimated gate-out, the destination, the days the empty needs, the
 * estimated discount and the Free Time agreed. Only what is sent changes. The
 * Free Time goes through the file's own form, which is where it is read and
 * checked everywhere else.
 */
async function saveOnFile(client, dossierId, body, actor = {}) {
  await atomically(client, async () => {
    await repo.lockFile(client, dossierId);
    const file = await factsOf(client, dossierId);
    assertOpenFile(file.status);
    const before = await planOf(client, file);
    const after = over(before, body);
    if (after.zone && after.zone !== before.zone) {
      const zones = await repo.zones(client, file.port_country);
      if (!zones.some((z) => z.zone_code === after.zone)) {
        throw new AppError("UNKNOWN_DESTINATION", "This destination is no longer in the list. Choose another one.", 422);
      }
    }
    const changed = (k) => after[k] !== before[k];
    const agreed = {};
    if (changed("free_port_days")) agreed[FREE_TIME_FIELDS.port] = after.free_port_days;
    if (changed("free_empty_days")) agreed[FREE_TIME_FIELDS.empty] = after.free_empty_days;
    const keys = Object.keys(agreed);
    if (keys.length) {
      if ((await repo.fieldsOnForm(client, dossierId, keys)).length < keys.length) {
        throw new AppError("NO_FREE_TIME_FIELD", "The form of this service has no Free Time fields. Add them on its Service Types page, in the Details tab.", 422);
      }
      await operations.update(client, { id: dossierId, patch: { details: agreed }, actor });
    }
    const ours = ["zone", "leave_on", "return_days", "discount_percent"];
    if (ours.some(changed)) {
      await repo.saveFilePlan(client, dossierId, {
        zone_code: after.zone, leave_on: after.leave_on, return_days: after.return_days, discount_percent: after.discount_percent,
        updated_by: await resolveActorId(client, actor.user_id),
      });
      await audit(client, {
        actorUserId: actor.user_id || null, action: events.FILE_SAVED, moduleKey: "MOD-29",
        entityRef: "dossier:" + dossierId, before: pick(before, ours), after: pick(after, ours),
      });
    }
  });
  return estimateFile(client, dossierId);
}

/* ── Saved simulations ────────────────────────────────────────────────────── */

/**
 * What is stored: the question and the answer, whole, with the cards it was
 * worked out from. A rate changed tomorrow does not change what was said today.
 */
function rowFor(body, result) {
  return {
    dossier_id: body.dossier_id || null,
    shipping_line: result.line.name,
    containers: body.containers,
    ata: body.arrived_on,
    gate_out: result.leave_on,
    out_of_port_on: result.leave_on,
    free_days: body.free_port_days ?? result.free_time.standard[0].port,
    computed_charges: { version: 2, asked: body, result: { ...result, rates_used: undefined } },
    rates_snapshot: result.rates_used,
    total_ht: result.total,
    vat_total: result.vat,
    total_amount: result.total_with_vat,
    currency: result.currency,
  };
}

/** Saved by this calculation, and not by the one before it (15870). */
const isWhole = (row) => Boolean(row.computed_charges && row.computed_charges.version === 2);

/** A saved row as every caller gets it. One saved before version 2 gives its totals. */
function read(row) {
  if (!row) return null;
  const { computed_charges: stored, rates_snapshot: used, ...rest } = row;
  if (!isWhole(row)) return { ...rest, asked: null, result: null };
  const { asked, result } = stored;
  // One saved before 01/2027 kept its discount without what is left to pay with it.
  const off = result.discount;
  const discount = off ? rules.discountOf({ percent: off.percent, on: off.on, total: result.total, vatRate: result.vat_rate, currency: result.currency }) : null;
  return { ...rest, asked, result: { ...result, discount, rates_used: used } };
}

async function create(client, body, actor = {}) {
  const result = await estimate(client, body);
  const createdBy = await resolveActorId(client, actor.user_id);
  return atomically(client, async () => {
    const sim = await repo.insertSim(client, { ...rowFor(body, result), created_by: createdBy });
    await audit(client, {
      actorUserId: actor.user_id || null,
      action: events.CREATED,
      moduleKey: events.MODULE,
      entityRef: ref(sim.extra_charge_simulation_id),
      after: { total: result.total, currency: result.currency, containers: result.box_count, leave_on: result.leave_on },
    });
    return read(await repo.getSim(client, sim.extra_charge_simulation_id));
  });
}

/** The question asked again: the row and its answer are replaced together. */
async function update(client, id, body, actor = {}) {
  const existing = await repo.getSim(client, id);
  if (!existing) throw new AppError("NOT_FOUND", "Simulation not found", 404);
  // Its containers, its dates and its rates are of another shape: writing over them
  // would lose what it said.
  if (!isWhole(existing)) throw new AppError("OLD_SIMULATION", "This one was saved before the present calculation. Save your changes as a new simulation.", 409);
  const result = await estimate(client, body);
  return atomically(client, async () => {
    const sim = await repo.updateSim(client, id, rowFor(body, result));
    await audit(client, {
      actorUserId: actor.user_id || null,
      action: events.UPDATED,
      moduleKey: events.MODULE,
      entityRef: ref(id),
      before: { total: Number(existing.total_ht), currency: existing.currency },
      after: { total: result.total, currency: result.currency, leave_on: result.leave_on },
    });
    return read(sim);
  });
}

const get = async (client, id) => read(await repo.getSim(client, id));
async function list(client, q) {
  const saved = await repo.listSims(client, q);
  return sameList(saved, saved.map(read));
}

/* ── The rates window ─────────────────────────────────────────────────────── */

/**
 * Every shipping line and port, each with the card it is priced from today.
 *
 * `status` is what the window colours: OWN (its own figures, confirmed) or
 * ESTIMATE (borrowed, or its own but not confirmed).
 */
async function rates(client) {
  const day = await todayOf(client);
  const cards = await repo.cardsOn(client, day);
  const coming = await repo.cardsAfter(client, day);
  const zoneRows = await repo.zones(client);
  const lines = await repo.shippingLines(client);
  const ports = await repo.portsInUse(client);
  const countries = [...new Set([...ports.map((p) => p.country), ...cards.map((c) => c.country)].filter(Boolean))].sort();
  const row = (isIts, fallback, base) => {
    const own = cards.find(isIts);
    const next = coming.find(isIts);
    const card = own || fallback;
    return {
      ...base,
      next: next ? { ...pick(cardFacts(next, true), ["effective_from", "source_name", "source_url"]), body: next.body } : null,
      status: own && !own.is_estimate ? "OWN" : "ESTIMATE",
      ...(card ? cardFacts(card, Boolean(own)) : { own: false, is_estimate: true }),
      borrowed_from: own || !card ? null : nameOf(card),
      saved_at: own ? own.created_at : null,
      saved_by: own ? own.saved_by || null : null,
      body: card ? card.body : null,
    };
  };
  const names = new Map([...lines.map((l) => [l.rate_provider_id, l.name]), ...ports.map((p) => [p.geo_place_id, p.name])]);
  const nameOf = (c) => names.get(c.rate_provider_id || c.port_place_id) || null;
  const fallback = (scope, country) => cards.find((c) => c.scope === scope && c.country === country && c.is_fallback) || null;

  return {
    zones: zoneRows.map((z) => pick(z, ["port_country", "zone_code", "name", "name_fr"])),
    lines: countries.flatMap((country) => lines.map((l) => row(
      (c) => c.scope === "LINE" && c.country === country && c.rate_provider_id === l.rate_provider_id,
      fallback("LINE", country),
      { rate_provider_id: l.rate_provider_id, name: l.name, country },
    ))),
    ports: ports.map((p) => row(
      (c) => c.scope === "PORT" && c.port_place_id === p.geo_place_id,
      fallback("PORT", p.country),
      { port_place_id: p.geo_place_id, name: p.name, country: p.country },
    )),
  };
}

/** A new version of a card. The one before stays, for the files of its time. */
async function saveCard(client, { row, before, entityRef, actor }) {
  await atomically(client, async () => {
    await repo.insertCard(client, { ...row, is_fallback: Boolean(before && before.is_fallback), created_by: await resolveActorId(client, actor.user_id) });
    await audit(client, {
      actorUserId: actor.user_id || null,
      action: events.RATES_SAVED,
      moduleKey: events.MODULE,
      entityRef,
      before: before ? { effective_from: iso(before.effective_from), is_estimate: before.is_estimate, rates: before.body } : null,
      after: { effective_from: row.effective_from, is_estimate: row.is_estimate, rates: row.body },
    });
  });
  return rates(client);
}

const originOf = (d) => ({
  effective_from: d.effective_from,
  is_estimate: d.is_estimate === true,
  source_name: d.source_name || null,
  source_url: d.source_url || null,
});

async function saveLineRates(client, data, actor = {}) {
  const line = await repo.shippingLine(client, data.rate_provider_id);
  if (!line || line.kind !== "SHIPPING_LINE") throw new AppError("UNKNOWN_SHIPPING_LINE", "This shipping line is no longer in the list. Choose another one.", 422);
  const today = await todayOf(client);
  const before = await repo.lineCardOn(client, { id: line.rate_provider_id, country: data.country, on: today, today });
  return saveCard(client, {
    row: { scope: "LINE", country: data.country, rate_provider_id: line.rate_provider_id, body: data.body, ...originOf(data) },
    before, entityRef: "rate_provider:" + line.rate_provider_id, actor,
  });
}

async function savePortRates(client, data, actor = {}) {
  const port = await repo.port(client, data.port_place_id);
  if (!port || port.kind !== "SEAPORT" || !port.country) throw new AppError("UNKNOWN_PORT", "Choose a sea port from the list.", 422);
  const today = await todayOf(client);
  const before = await repo.portCardOn(client, { id: port.geo_place_id, on: today, today });
  return saveCard(client, {
    row: { scope: "PORT", country: port.country, port_place_id: port.geo_place_id, body: data.body, ...originOf(data) },
    before, entityRef: "geo_place:" + port.geo_place_id, actor,
  });
}

module.exports = {
  estimate, estimateFile, saveOnFile, create, update, get, list, rates, saveLineRates, savePortRates, fileBoxes, FREE_TIME_FIELDS,
};
