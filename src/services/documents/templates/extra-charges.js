/**
 * The estimate of a sea import's extra charges, on the approved design
 * (priced-document.js), as the client reads it: what waiting costs, until when
 * the free time runs, and what each extra day adds.
 *
 * It is an estimate and says so once: the shipping line and the port bill the
 * exact amounts. The discount saved with it prints under the charges, then the
 * total with it, VAT counted after it, and that the shipping line has still to
 * agree (owner, 31/12/2026). Without one the page says nothing of it. Nobody
 * signs it.
 *
 * Two documents share it: a file's (`EXTRA_CHARGES`, read with the operations
 * file) and a saved simulation's (`EXTRA_CHARGE_SIMULATION`, read in Sales &
 * CRM). Their facts come from extra_charge_simulation.document.js.
 */
"use strict";
const k = require("./kit");
const s = require("./sheet");
const p = require("./priced-document");
const { withVat, rateText } = require("./vat-amounts");

const { L } = s;
const CHARGES = {
  DEMURRAGE: L("Surestaries", "Demurrage"),
  STORAGE: L("Magasinage au port", "Port storage"),
  YARD: L("Encombrement", "Yard occupancy"),
  PLUGGING: L("Branchement de conteneur frigorifique", "Reefer plugging"),
  DETENTION: L("Détention du conteneur", "Container detention"),
};
/** What the shipping line bills, and so all it can give a discount on. */
const DISCOUNTED = { DEMURRAGE: L("les surestaries", "demurrage"), DETENTION: L("la détention", "detention") };
const TITLE = { en: "Extra charges estimate", fr: "Estimation des charges additionnelles" };

/* ── Containers that do not share the same dates ──────────────────────────── */

const add = (list, pick) => list.reduce((n, x) => n + pick(x), 0);

/** Containers put together by what `keyOf` says of them, in the order of that key. */
function together(boxes, keyOf) {
  const groups = new Map();
  for (const b of boxes) {
    const key = keyOf(b);
    groups.set(key, [...(groups.get(key) || []), b]);
  }
  return [...groups].sort(([x], [y]) => (x < y ? -1 : 1)).map(([key, list]) => ({ key, boxes: list }));
}

/** "2 × 40' HC, 1 × 20' Dry". */
const kinds = (boxes, cfg) => together(boxes, (b) => p.pick(b, cfg)).map((g) => `${add(g.boxes, (b) => b.qty)} × ${g.key}`).join(", ");

/** What some of the containers are called: their kinds, or their numbers when others of the same kind are left out. */
function nameOf(some, all, cfg) {
  const others = all.some((b) => !some.includes(b) && some.some((x) => x.en === b.en));
  return others && some.length <= 3 && some.every((b) => b.no) ? some.map((b) => b.no).join(", ") : kinds(some, cfg);
}

/**
 * A date of the containers: alone when they share it, each with its containers
 * when there are two or three, else the one that matters under its own label.
 */
function dateCell(boxes, field, cfg, { label, one, pick }) {
  const groups = together(boxes, (b) => b[field]);
  if (groups.length > 3) return [one, k.dateFmt(pick(groups).key), { span: 2 }];
  return [label, groups.map((g) => (groups.length > 1 ? `${k.dateFmt(g.key)} (${nameOf(g.boxes, boxes, cfg)})` : k.dateFmt(g.key))).join(", "), { span: groups.length > 1 ? 2 : 1 }];
}

/**
 * What one day of a charge costs for the containers of a line, or the charge
 * itself when it is billed once. Null when no one price says it: the price goes
 * up after some days, or the containers do not wait as long as each other.
 */
function unitOf(boxes, code) {
  const own = boxes.map((b) => ({ qty: b.qty, days: b.charges[code].days, steps: b.charges[code].steps || [] }));
  if (own.some((c) => c.steps.length !== 1 || c.days !== own[0].days || c.steps[0].days !== c.days)) return null;
  return add(own, (c) => c.steps[0].price * c.qty);
}

/** The lines one page holds with everything else on it. */
const MOST_LINES = 24;
/** Lines apart for each date, then for each kind of container, then one for each charge. */
const APART = [(b, c) => `${c.starts_on} ${String(c.days ?? 0).padStart(4, "0")}`, (b) => b.en, () => ""];

/**
 * The page's lines. What costs nothing is not listed; while nothing is due yet,
 * the page says from when each charge would start instead.
 */
function linesOf(boxes, cfg, most = MOST_LINES) {
  const isDue = boxes.some((b) => Object.values(b.charges).some((c) => c.amount > 0));
  const split = (keyOf) => Object.keys(CHARGES).flatMap((code) => {
    const mine = boxes.filter((b) => b.charges[code] && (isDue ? b.charges[code].amount > 0 : b.charges[code].starts_on));
    return together(mine, (b) => keyOf(b, b.charges[code])).map((g) => {
      const own = g.boxes.map((b) => b.charges[code]);
      const days = own.map((c) => c.days).filter((n) => n !== null && n !== undefined);
      return {
        code, amount: add(own, (c) => c.amount), unit: unitOf(g.boxes, code), starts_on: own.map((c) => c.starts_on).sort()[0],
        // Yard occupancy is billed once, not by the day.
        days: days.length ? [Math.min(...days), Math.max(...days)] : null,
        // Every container on one line needs no name.
        of: g.boxes.length === boxes.length ? null : nameOf(g.boxes, boxes, cfg),
      };
    });
  });
  const tries = APART.map(split);
  const at = Math.max(0, tries.findIndex((lines) => lines.length <= most));
  return { lines: tries[at], joined: at > 0 };
}

/* ── The page ─────────────────────────────────────────────────────────────── */

function body(d, cfg) {
  const ccy = p.currencyOf(d, cfg);
  const inUnit = (label) => s.inCurrency(label, p.unitOf(ccy, cfg));
  const money = (n) => k.figure(n, ccy, cfg);
  const say = (fr, en) => p.pick(L(fr, en), cfg);
  const vat = Number((d.vat_rate * 100).toFixed(2));
  const off = d.discount || null;
  const { lines: listed, joined } = linesOf(d.boxes, cfg, off ? MOST_LINES - 2 : MOST_LINES);
  // Each line's VAT is an amount, and the rate is said once (vat-amounts.js).
  // The lines are at the full price: the discount is a line of its own under them.
  const lines = withVat(listed.map((c) => ({ ...c, tax_rate: vat })), { total: d.totals.vat_total + (off ? off.vat : 0), decimals: k.decimalsOf(ccy, cfg) });
  const days = (c) => {
    if (!c.days) return c.amount > 0 ? { words: say("Une fois", "Once") } : "0";
    const [least, most] = c.days;
    return least === most ? String(least) : { words: say(`${least} à ${most}`, `${least} to ${most}`) };
  };
  // Beside other charges, ten per cent off is not ten per cent of the total: it says of what.
  const codes = [...new Set(listed.map((c) => c.code))];
  const on = codes.filter((code) => DISCOUNTED[code]);
  const discountLine = off && {
    charge: say(`Remise estimée (${rateText(off.percent, "fr")})`, `Estimated discount (${rateText(off.percent, "en")})`),
    note: on.length < codes.length ? `${say("Sur", "On")} ${on.map((code) => p.pick(DISCOUNTED[code], cfg)).join(say(" et ", " and "))}` : null,
    amount: p.less(off.amount, ccy, cfg), vat: p.less(off.vat, ccy, cfg), ttc: p.less(off.amount + off.vat, ccy, cfg),
  };
  return [
    s.facts([
      [L("Client", "Client"), d.client, { span: 2 }],
      [L("Compagnie maritime", "Shipping Line"), d.shipping_line],
      [L("Port", "Port"), d.port],
      [L("Conteneurs", "Containers"), kinds(d.boxes, cfg), { span: 2 }],
      [L("Date de l'estimation", "Estimated On"), k.dateFmt(d.date)],
      dateCell(d.boxes, "leaves_on", cfg, {
        label: d.boxes.every((b) => b.left) ? L("Sorti du port le", "Left the Port On") : L("Sortie du port", "Leaves the Port On"),
        one: L("Dernière sortie du port", "Last One Leaves the Port On"), pick: (groups) => groups[groups.length - 1],
      }),
      // The two answers a client looks for, before the detail. "Free time", not
      // "nothing is billed": a reefer pays its plugging from the first day.
      dateCell(d.boxes, "free_until", cfg, {
        label: L("Franchise jusqu'au", "Free Time Until"),
        one: L("Première fin de franchise", "First Free Time Ends On"), pick: (groups) => groups[0],
      }),
      [inUnit(L("Chaque jour de plus ajoute, HT", "Each Extra Day Adds, Before VAT")), d.per_day > 0 ? money(d.per_day) : null, { span: 2 }],
    ]),
    s.table([
      { key: "charge", label: L("Désignation", "Description") },
      { key: "from", label: L("À partir du", "From"), num: true },
      { key: "days", label: L("Jours", "Days"), num: true },
      { key: "unit", label: inUnit(L("Prix unitaire", "Unit Price")), num: true },
      { key: "amount", label: inUnit(p.COLUMNS.ht), num: true },
      { key: "vat", label: inUnit(p.COLUMNS.vat), num: true },
      { key: "ttc", label: inUnit(p.COLUMNS.ttc), num: true },
    ], [...lines.map((c) => ({
      charge: [p.pick(CHARGES[c.code], cfg), c.of].filter(Boolean).join(", "),
      from: k.dateFmt(c.starts_on) || "",
      days: days(c),
      unit: c.unit !== null ? s.unitFigure(c.unit, cfg, ccy) : c.amount > 0 ? { words: say("Variable", "Varies") } : "",
      amount: money(c.amount),
      vat: money(c.vat),
      ttc: money(c.amount + c.vat),
    })), discountLine]),
    s.summary([
      [L("Total HT", "Total Before VAT"), money(d.total - (off ? off.amount : 0))],
      [L(`TVA ${rateText(vat, "fr")}`, `VAT ${rateText(vat, "en")}`), money(d.totals.vat_total)],
    ], { label: inUnit(L("Total TTC", "Total with VAT")), value: money(d.totals.total_ttc), words: p.inWords(d.totals.total_ttc, d, ccy, cfg),
      note: off ? say("Sous réserve de l'accord de la compagnie maritime", "Subject to the agreement of the shipping line") : null }),
    s.text(L("À savoir", "Please Note"), [
      { text: say(
        "Ceci est une estimation, calculée sur les dates ci-dessus. La compagnie maritime et le port facturent les montants exacts.",
        "This is an estimate, counted on the dates above. The shipping line and the port bill the exact amounts.",
      ) },
      joined && { text: say(
        "Les conteneurs n'ont pas tous les mêmes dates : chaque ligne indique la première, avec le plus petit et le plus grand nombre de jours.",
        "The containers do not all share the same dates: each line gives the first one, with the fewest and the most days.",
      ) },
    ].filter(Boolean)),
  ];
}
// A saved simulation has no number, and that does not make it a draft.
const build = p.paper(TITLE, body, { number: (d) => d.number || "" });

const sampleData = {
  number: "SBX-2026-0001", dossier_ref: "SBX-2026-0001", date: "2026-07-27", client: "Client Exemple SA", currency: "XAF",
  shipping_line: "Maersk", port: "Douala", leave_on: "2026-08-08", free_until: "2026-07-30", per_day: 40145,
  boxes: [{
    qty: 1, en: "40' High Cube", fr: "40' High Cube", no: null, leaves_on: "2026-08-08", left: false, free_until: "2026-07-30",
    charges: {
      DEMURRAGE: { amount: 215430, days: 9, starts_on: "2026-07-31", steps: [{ days: 7, price: 19305, amount: 135135 }, { days: 2, price: 40147.5, amount: 80295 }] },
      STORAGE: { amount: 9600, days: 4, starts_on: "2026-08-05", steps: [{ days: 4, price: 2400, amount: 9600 }] },
      YARD: { amount: 200000, days: null, starts_on: "2026-08-07", steps: [{ days: null, price: 200000, amount: 200000 }] },
      PLUGGING: { amount: 0, days: 0, starts_on: null },
      DETENTION: { amount: 0, days: 0, starts_on: null },
    },
  }],
  total: 425030, vat_rate: 0.1925, totals: { vat_total: 81818, total_ttc: 506848 },
};

/** The covering note, to the client. One language, and what waiting costs in the first sentence. */
const email = {
  paper: TITLE,
  body: {
    fr: "Madame, Monsieur,\n\nVeuillez trouver ci-joint notre estimation des charges additionnelles[[ du dossier {dossier_ref}]][[, si les conteneurs sortent du port le {leave_on}]][[, si les derniers conteneurs sortent du port le {last_leave_on}]][[ : {total} TTC]][[, après une remise estimée de {discount_rate}, sous réserve de l'accord de la compagnie maritime]].\n\n"
      + "[[La franchise court jusqu'au {free_until}. ]][[La franchise ne se termine pas le même jour pour tous les conteneurs\u00a0: la première se termine le {first_free_until}. ]]Plus tôt les conteneurs sortent et les vides reviennent, moins ces charges sont élevées. La compagnie maritime et le port facturent les montants exacts.\n\nCordialement,\n{entity_name}",
    en: "Dear Sir or Madam,\n\nPlease find attached our estimate of the extra charges[[ on file {dossier_ref}]][[, if the containers leave the port on {leave_on}]][[, if the last containers leave the port on {last_leave_on}]][[: {total} with VAT]][[, after an estimated discount of {discount_rate}, subject to the agreement of the shipping line]].\n\n"
      + "[[Free time runs until {free_until}. ]][[Free time does not end on the same day for every container: the first ends on {first_free_until}. ]]The earlier the containers leave and the empties come back, the lower these charges are. The shipping line and the port bill the exact amounts.\n\nKind regards,\n{entity_name}",
  },
};

const FIELDS = ["charges", "gate-out date", "each extra day"];
module.exports = {
  EXTRA_CHARGES: { docType: "EXTRA_CHARGES", title: TITLE, module: "commercial/extra_charge_simulation", fields: FIELDS, build, sampleData, email },
  EXTRA_CHARGE_SIMULATION: {
    docType: "EXTRA_CHARGE_SIMULATION", title: { fr: "Simulation de charges additionnelles", en: "Extra-charge simulation" },
    module: "commercial/extra_charge_simulation", fields: FIELDS, build, sampleData: { ...sampleData, number: null, dossier_ref: null }, email,
  },
};
