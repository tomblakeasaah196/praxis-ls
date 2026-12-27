/**
 * The costing sheet: the printed budget for one operations file, on the
 * approved design (sheet.js; owner, 22/12/2026).
 *
 * ── WHAT THIS PAGE PROMISES (owner decisions, 28 Sep 2026) ─────────────────
 *
 * 1. ONE LANGUAGE, NEVER TWO. English by default (template.service
 *    DOC_DEFAULT_LANGUAGE), French when the operator picks it. Every word on
 *    the page follows that one choice: the labels, the status, the shipment
 *    facts (both languages are loaded, see loadRecord) and the line
 *    descriptions, which print the Financial Dictionary's name in the sheet's
 *    language rather than whichever copy the line was saved with. The first
 *    French render showed English descriptions and English shipment labels
 *    under French headings; that is the failure this rules out.
 *
 * 2. UP TO 17 LINES ON ONE PAGE: header, client, shipment, lines, totals, the
 *    pass-through remark and the approval boxes. The sheet works out its own
 *    type size, so more lines than that stay on one page while they can be
 *    read; past it the table goes on under its headings on a second page.
 *    Measured, not estimated: `scripts/dev/measure-costing.js` prints every
 *    count and fails when one takes more pages than promised.
 *
 * 3. ONE BOX PER APPROVER (CST-08, review of 22/12/2026), read from the approval
 *    chain (costing.rules `approvalBoxes`): one step prints one box, three
 *    print three. The last box carries the seal and its QR; an earlier one the
 *    name, title and moment of that decision. Whoever prepared the sheet is
 *    named at the top, beside its date: preparing is not approving. A box is
 *    headed in a costing's own words (E2E-59): checked by, approved by.
 *
 * 4. ONE REMARK LINE ABOUT PASS-THROUGHS. Not a sentence per débours line: one
 *    line about disbursements, then the pricer's own note if any. No "(PT)":
 *    the owner asked for words (end-to-end test 17/12/2026, E2E-07). Nor is
 *    "(supplier)" printed beside the figure (CST-07): that line, and the one
 *    under the VAT total, say whose VAT it is.
 */
"use strict";

const k = require("./kit");
const s = require("./sheet");
const incoterms = require("@praxis/shared/data/incoterms");
const { clientLabel } = require("@praxis/shared").dictionarySibling;
const { addressOnPaper } = require("./client-address");
const { inWords, unitOf } = require("./priced-document");
const { CLIENT, CLIENT_ADDRESS, CARRIER, BL } = require("./sample-records");
const { addUp } = require("./vat-amounts");
const { rowsReaching } = require("./printed-amounts");

const { L, has, plain } = s;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}(?:T.*)?$/;
/** The facts that are quantities: an English one has commas where the amounts of a paper have spaces. */
const QUANTITIES = ["CARGO_WEIGHT", "CARGO_VOLUME", "CARGO_PACKAGES"];
const grouped = (v, lang) => (lang === "en" ? String(v).replace(/(\d),(?=\d{3}(?!\d))/g, "$1\u00a0") : v);

/** The line's description in the sheet's language (see header, point 1). */
function lineName(l, lang) {
  const i = l.label_i18n;
  const saved = l.label || "";
  // A description somebody typed over the Dictionary name is theirs, and
  // prints as typed; only a line still carrying a Dictionary name is swapped
  // for the name in the sheet's language.
  // The word for how we book it may have joined that name since (15935): it is
  // still that name, and the sheet keeps to what it was written with.
  const same = (v) => v && clientLabel(v).toLowerCase() === clientLabel(saved).toLowerCase();
  const listed = i && (!saved || same(i.en) || same(i.fr)) && ((lang === "fr" ? i.fr || i.en : i.en || i.fr) || saved);
  const name = !listed ? saved : saved && clientLabel(saved) === saved ? clientLabel(listed) : listed;
  return [k.withBox(name, l.container, lang), l.item_code || ""];
}

/**
 * Where the goods are delivered, when the file says so: on one service it is a
 * second place under Destination, on another a field of its own. `display` is
 * the place in words; the stored value can be an id.
 */
function deliveryPlace(sh) {
  const fields = (sh.groups || []).flatMap((g) => g.fields || []);
  const parts = Object.values(sh.facets || {}).flatMap((f) => f.parts || []);
  const field = fields.find((f) => f.key === "place_delivery");
  const part = parts.find((p) => p.key === "place_delivery");
  return (field && field.display) || (part && part.value) || null;
}

/**
 * The shipment facts, ONCE each. The file's own columns (carrier, B/L, ports,
 * ETA, incoterm) and the service type's facets describe overlapping things,
 * and the first render printed both: Carrier and Transporteur, B/L and
 * Transport reference, ETA and Arrival (the second one in ISO). Each fact is
 * keyed by what it IS; the file's column wins, the facet fills the gaps.
 */
function shipmentFacts(data, lang) {
  const sh = data.shipment || {};
  const facets = (lang === "fr" && sh.facets_fr) || sh.facets || {};
  const order = sh.facet_order || Object.keys(facets);
  const val = (v) => (has(v) ? (ISO_DAY.test(String(v)) ? k.dateFmt(String(v).slice(0, 10)) : String(v)) : null);
  const facet = (role) => (facets[role] && has(facets[role].value) ? facets[role] : null);
  const facetLabel = (role, fallback) => (facet(role) && facet(role).label) || fallback;
  // The two ends in the service's own words: "Origin airport" on an air file,
  // "Port of loading" on a sea one. An air sheet used to name two ports.
  const end = (role, column, fallback) => {
    const part = facet(role) && (facet(role).parts || [])[0];
    const place = column || (facet(role) && facet(role).value);
    return [role, part && part.label && (!column || part.value === column) ? part.label : facetLabel(role, fallback), place];
  };
  const origin = end("ORIGIN", data.pol, L("Origine", "Origin"));
  const destination = end("DESTINATION", data.pod, L("Destination", "Destination"));
  const delivery = deliveryPlace(sh);

  // [role, label, value] — the file's column first, the facet as fallback.
  const known = [
    ["SERVICE", L("Prestation", "Service"), data.service ? k.t(data.service, lang) : null],
    ["CARRIER", L("Transporteur", "Carrier"), data.carrier || (facet("CARRIER") && facet("CARRIER").value)],
    ["TRANSPORT_REF", L("Connaissement / LTA", "B/L · AWB"), data.bl_mawb || (facet("TRANSPORT_REF") && facet("TRANSPORT_REF").value)],
    ["CONVEYANCE", facetLabel("CONVEYANCE", L("Moyen de transport", "Vessel / voyage")), facet("CONVEYANCE") && facet("CONVEYANCE").value],
    origin,
    destination,
    ["PLACE_DELIVERY", L("Livraison", "Delivered to"), delivery === origin[2] || delivery === destination[2] ? null : delivery],
    ["ARRIVAL_DATE", L("ETA", "ETA"), data.eta || (facet("ARRIVAL_DATE") && facet("ARRIVAL_DATE").value)],
    ["INCOTERM", L("Incoterm", "Incoterm"), (has(data.incoterm) && incoterms.label(data.incoterm, lang)) || (facet("INCOTERM") && facet("INCOTERM").value)],
  ];
  const taken = new Set(known.map((c) => c[0]));
  const rest = order
    .filter((role) => !taken.has(role) && facet(role))
    .map((role) => [role, facets[role].label || role, QUANTITIES.includes(role) ? grouped(facets[role].value, lang) : facets[role].value]);

  return known.concat(rest)
    .map(([, label, v]) => [label, val(v)])
    .filter((c) => c[1]);
}

/** The seal of whoever submitted the sheet: it names who prepared it. */
const PREPARED = "ACKNOWLEDGED";

/** Who the budget is for, the file, and where the sheet stands. Every fact is optional. */
function header(data, lang, seals) {
  const b = data.client_block || {};
  const party = data.party || {};
  const ids = [b.code && `Code ${b.code}`, b.niu && `NIU ${b.niu}`, b.rccm && `RCCM ${b.rccm}`].filter(Boolean);
  const about = [
    addressOnPaper(b, lang),
    // A record without the block (an older one, the Studio sample) still prints the identifiers it has.
    (ids.length ? ids : party.lines || []).join(" · "),
    [b.phone, b.email].filter(has).join(" · "),
  ].filter(has).join("\n");
  const submitted = seals.find((x) => x.reasonCode === PREPARED);
  return s.facts([
    [L("Client", "Client"), b.name || (party.name && party.name !== "—" ? party.name : "") || data.client, { span: 2, sub: about }],
    data.dossier_ref
      ? [L("Dossier", "File"), data.dossier_ref, { mono: true }]
      : [L("Demande", "Request"), data.request_ref, { mono: true }],
    [L("Date", "Date"), k.dateFmt(data.date)],
    [L("À l'attention de", "Attention"), b.attn, { span: 2 }],
    [L("Préparé par", "Prepared By"), (submitted && submitted.signerName) || data.prepared_by],
    [L("Statut", "Status"), data.status_words ? plain(data.status_words, lang) : data.status],
  ]);
}

/* What a box is headed with, in a costing's own words (E2E-59): a costing is
 * checked and approved, never "acknowledged" or "dispatched". */
const STEP = { VALIDATE: L("Vérifié par", "Checked By"), APPROVE: L("Approuvé par", "Approved By") };
/** The approval's own seal. */
const APPROVAL = "APPROVED_DISPATCH";
/** The seal a validator gave before that step was retired (E2E-02). It stays on
 *  the sheets that carry it: somebody signed them. */
const VALIDATED = "REVIEWED_ACCEPTED";
/** What a box keeps for a signature by hand, or for the name of whoever decided it. */
const BOX_MM = 28;

/**
 * The approval boxes, in the order they are decided. The approval's seal stands
 * in the last one. A seal with no reason code (an older row) is read as the
 * approval, never as one box more.
 */
function approvalBoxes(data, seals, lang) {
  const say = (v) => (v && typeof v === "object" ? plain(v, lang) : v || null);
  const steps = Array.isArray(data.approvals) && data.approvals.length ? data.approvals : [{ kind: "APPROVE" }];
  const approval = seals.filter((x) => x.reasonCode !== PREPARED && x.reasonCode !== VALIDATED).pop() || null;
  const sealed = (title, seal) => ({
    // A signature given for another reason keeps its own words.
    title: ![APPROVAL, VALIDATED].includes(seal.reasonCode) && seal.reason ? seal.reason : title,
    seals: [{ ...seal, reason: null }],
  });
  const boxes = steps.map((b, i) => {
    const last = i === steps.length - 1;
    const title = last ? STEP.APPROVE : STEP[b.kind] || STEP.APPROVE;
    if (last && approval) return sealed(title, approval);
    if (b.name) return { title, decided: { name: b.name, role: say(b.title || b.role), at: say(b.at) }, reserve: BOX_MM };
    // Not decided yet: a line to sign on, and whose it is.
    return { title, name: say(b.role) || (b.by_line_manager ? plain(L("Responsable hiérarchique", "Line manager"), lang) : null), reserve: BOX_MM };
  });
  const validated = seals.find((x) => x.reasonCode === VALIDATED);
  return validated ? [sealed(STEP.VALIDATE, validated), ...boxes] : boxes;
}

/** A charge nobody has priced. Only a draft holds one: no costing goes for approval with it. */
const NO_PRICE = L("Pas encore de prix", "No price yet");
/** The total of a sheet still being priced is short of what is not on it yet. */
function unpriced(n, lang) {
  if (!n) return null;
  return { html: `<b>${plain(n === 1
    ? L("1 ligne n'a pas encore de prix : le total ne la compte pas.", "1 line has no price yet: the total does not count it.")
    : L(`${n} lignes n'ont pas encore de prix : le total ne les compte pas.`, `${n} lines have no price yet: the total does not count them.`), lang)}</b>` };
}

/** What changed since the last approval, in one line: the approver signs the second time on the strength of it. */
function amended(a, figure, lang) {
  if (!a || !a.has_changes) return null;
  const now = (l) => (l.price_missing ? plain(NO_PRICE, lang) : figure(l.amount));
  return [
    ...(a.changed || []).map((l) => `${l.label} ${figure(l.was_amount)} → ${now(l)}`),
    ...(a.added || []).map((l) => `+ ${l.label} ${now(l)}`),
    ...(a.removed || []).map((l) => `− ${l.label}`),
  ].join(" · ");
}

/**
 * @param {object} data   template.service loadRecord('COSTING') projection
 * @param {object} cfg    resolved config (single language)
 * @param {object} entity issuing entity
 * @param {object} verify the page's own verification block, printed until the approval's seal stands in its box
 */
function build(data, cfg, entity, verify) {
  const lang = cfg.language === "fr" ? "fr" : "en";
  const ccy = data.currency || cfg.base_currency || "XAF";
  const t = data.totals || {};
  const lines = data.lines || [];
  const seals = (Array.isArray(data.seals) ? data.seals : []).filter(Boolean);
  const boxes = approvalBoxes(data, seals, lang);
  const figure = (v) => k.figure(v, ccy, cfg);
  const inUnit = (label) => s.inCurrency(label, unitOf(ccy, cfg));

  // Both columns add up to the figure under them (vat-amounts.js), and those
  // two to the total, even on a costing priced in cents. VAT is an amount on
  // every line, 0 where there is none: our own fees at their rate, a
  // disbursement at the VAT its supplier charged.
  const decimals = k.decimalsOf(ccy, cfg);
  const amountOf = (l) => (has(l.amount) ? Number(l.amount) : Number(l.qty || 1) * Number(l.unit || 0));
  const [ht, vat] = addUp([t.total_ht, t.vat_total], t.total_ttc, decimals);
  const printed = rowsReaching(lines, ht, decimals);
  const vats = addUp(lines.map((l) => (l.is_disbursement ? Number(l.upstream_vat) || 0 : (amountOf(l) * (Number(l.tax) || 0)) / 100)), vat, decimals);
  const passedOn = (values) => lines.reduce((sum, l, i) => (l.is_disbursement ? sum + values[i] : sum), 0);
  /** "of which …, 420 000", under the figure it is a part of. */
  const part = (known, label, values) => (Number(known) > 0 ? `${plain(label, lang)}${lang === "fr" ? " : " : ": "}${s.fig(figure(passedOn(values)))}` : null);

  const facts = shipmentFacts(data, lang);
  const rate = has(data.exchange_rate) && Number(data.exchange_rate) !== 1 && ccy !== "XAF"
    ? `1 ${ccy} = ${s.typedFigure(data.exchange_rate, 8, cfg)} XAF` : null;
  const number = data.draft ? plain(L("Brouillon", "Draft"), lang) : data.number || "";

  return s.print({
    title: L("Chiffrage", "Costing"),
    number,
    blocks: [
      header(data, lang, seals),
      // Five across once there are enough facts to fill them: a sea file carries fifteen.
      s.facts(facts, { label: L("Expédition", "Shipment"), cols: facts.length > 8 ? 5 : 4 }),
      s.table([
        { key: "label", label: L("Désignation", "Description") },
        { key: "qty", label: L("Qté", "Qty"), num: true },
        { key: "unit", label: inUnit(L("Prix unitaire", "Unit Price")), num: true },
        { key: "vat", label: inUnit(L("TVA", "VAT")), num: true },
        { key: "amount", label: inUnit(L("Montant HT", "Amount")), num: true },
      ], printed.map((l, i) => {
        const [label, code] = lineName(l, lang);
        const row = { label, tag: code, qty: has(l.qty) ? s.typedFigure(l.qty, 4, cfg) : "" };
        if (l.price_missing) return { ...row, unit: { words: plain(NO_PRICE, lang) } };
        return { ...row, unit: has(l.unit) ? s.unitFigure(l.unit, cfg) : "", vat: figure(vats[i]), amount: figure(l.amount) };
      })),
      s.summary([
        [L("Sous-total HT", "Subtotal, Before VAT"), figure(ht), part(t.disbursement_total, L("dont débours, au coût", "of which disbursements, at cost"), printed.map((l) => l.amount))],
        [L("TVA", "VAT"), figure(vat), part(t.upstream_vat_total, L("dont TVA fournisseur sur débours", "of which supplier VAT on disbursements"), vats)],
      ], {
        label: inUnit(L("Total estimé TTC", "Total Estimate, VAT Included")), value: figure(t.total_ttc),
        words: inWords(data.amount_in_words, data, ccy, cfg, "Arrêté le présent chiffrage à la somme de"), note: rate,
      }),
      // ONE line about pass-throughs, whatever their number, then the pricer's own note.
      s.text(L("Remarques", "Remarks"), [
        unpriced(lines.filter((l) => l.price_missing).length, lang),
        lines.some((l) => l.is_disbursement) ? {
          text: plain(L(
            "Débours refacturés au coût ; la TVA indiquée sur eux est celle du fournisseur, payée pour le compte du client.",
            "Disbursements are re-billed at cost; the VAT shown on them is the supplier's, paid on the client's behalf.",
          ), lang),
        } : null,
        { typed: data.remarks },
      ]),
      s.text(L("Modifié depuis l'approbation", "Changed Since Approval"), [{ text: amended(data.amendment, (v) => s.fig(figure(v)), lang) }]),
      s.sign(boxes),
    ],
    // One QR a page: the approval's seal, else the sheet's own.
    foot: { verify, signed: boxes.some((b) => b.seals) },
  }, cfg, entity);
}

/** 2 x 500,000 and what is paid for the client: 1,420,000 before VAT, of which 420,000 passed on; VAT 192,500 + 19,250. */
const sampleData = {
  number: "CST-2026-0012", date: "2026-07-27", dossier_ref: "SBX-2026-0001",
  status: "SUBMITTED_FOR_APPROVAL",
  status_words: { fr: "À approuver", en: "To approve" },
  client: CLIENT.name,
  party: CLIENT,
  client_block: {
    code: "CL-0004", niu: "P0123456789A", rccm: "RC/DLA/2020/B/1234", ...CLIENT_ADDRESS,
    phone: "+237 200 000 001", email: "logistics@example.com", attn: "Awa Mbarga · Logistics Manager",
  },
  service: { fr: "Fret maritime import", en: "Sea freight import" },
  carrier: CARRIER, incoterm: "CIF", bl_mawb: BL,
  pol: "Antwerp", pod: "Douala", eta: "2026-08-14",
  shipment: null,
  lines: [
    { label: "Sea freight", label_i18n: { en: "Sea freight", fr: "Fret maritime" }, item_code: "#E014", qty: 2, unit: 500000, tax: 19.25, is_disbursement: false, amount: 1000000 },
    { label: "Demurrage", label_i18n: { en: "Demurrage", fr: "Surestaries" }, item_code: "#D077", container_type: "45'HC", container: { en: "45' HC", fr: "45' HC" }, qty: 1, unit: 100000, tax: null, is_disbursement: true, upstream_vat: 19250, amount: 100000 },
    { label: "Customs duties & taxes", label_i18n: { en: "Customs duties & taxes", fr: "Droits et taxes de douane" }, item_code: "#D031", qty: 1, unit: 320000, tax: null, is_disbursement: true, upstream_vat: null, amount: 320000 },
  ],
  totals: { total_ht: 1420000, vat_total: 211750, total_ttc: 1631750, disbursement_total: 420000, upstream_vat_total: 19250 },
  amount_in_words: 1631750,
  exchange_rate: 1,
  seals: [],
  prepared_by: "Jean Mballa",
  approvals: [{ kind: "APPROVE", by_line_manager: false, role: "Operations Manager", name: null, title: null, at: null }],
  currency: "XAF",
  remarks: "Carrier rate confirmed on 25/07, valid for 14 days.",
};

module.exports = { build, lineName, shipmentFacts, sampleData };
