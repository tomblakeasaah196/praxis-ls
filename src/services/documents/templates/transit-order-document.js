/**
 * ORDRE DE TRANSIT: the instrument the client signs to authorise us to declare
 * their cargo. Not an internal note: it names a declared value the declaration
 * is built on, states who carries the insurance risk and who calls the
 * surveyor, and it comes back signed and stamped.
 *
 * ── THE APPROVED DESIGN ────────────────────────────────────────────────────
 *
 * The quotation's and the payslip's look, built from the same parts (sheet.js;
 * owner, 22 Dec 2026: "the current payslip, approved by the MD, is the design
 * every document in the app follows"):
 *
 *   the letterhead, the name and the number
 *   who it is for, and the shipment: under the words its own file uses
 *   the cargo        what is authorised, line by line
 *   the totals       the packages, the weight, and the declared value in words
 *   the regime       the one asked for, under its two codes
 *   the choices      who insures, who calls the surveyor, what was handed over:
 *                    every box printed, the chosen ticked
 *   the instructions the client's own words
 *   two boxes to sign, ours and the client's, the same height before and after
 *
 * ── WHAT IT MUST ALWAYS DO ─────────────────────────────────────────────────
 *
 *  1. ONE PAGE for any real order: it is stamped by hand and filed as one
 *     sheet. Nothing is dropped or summarised to make it fit; an order with
 *     more cargo than a page can hold at a readable size takes another.
 *  2. ONE LANGUAGE. Every label is a { fr, en } pair and `cfg.language` picks.
 *  3. EVERY CHECKLIST ITEM, ticked or not. What was NOT handed over is part of
 *     what the client signs. The regime is not a checklist: fourteen boxes for
 *     one answer, so only the one asked for prints (owner, 29/12/2026).
 *  4. OUR SIDE'S SEAL STANDS IN OUR BOX, the client's in theirs, and the QR
 *     that verifies the page prints once: in the seal, else in the foot.
 *
 * ── THE SHIPMENT IN ITS OWN WORDS ──────────────────────────────────────────
 *
 * The file's own field names label the conveyance and its paper: a vessel and
 * a bill of lading by sea, a flight and an air waybill by air, a truck and a
 * waybill by road. An air order used to print its flight under "Vessel". The
 * facts themselves are frozen onto the order when it issues (0661), so a
 * reprint matches the copy that was signed.
 */
"use strict";

const k = require("./kit");
const s = require("./sheet");
const { customsRegime } = require("@praxis/shared");
const { CLIENT, BL } = require("./sample-records");

const { L, has } = s;
const TITLE = L("Ordre de transit", "Transit Order");
const DRAFT = L("Brouillon", "Draft");
const CANCELLED = L("ANNULÉ", "CANCELLED");

const pick = (label, cfg) => (cfg.language === "fr" ? label.fr : label.en);
/** What the tenant calls the currency: its symbol when it has one ("FCFA"), else the code. */
const unitOf = (ccy, cfg) => (cfg.currencies && cfg.currencies[ccy] && cfg.currencies[ccy].symbol) || ccy;

/** Who it is for, and the shipment. A fact the file does not hold is left out. */
function shipment(d, cfg) {
  const party = d.party || {};
  const box = (on, label) => `<span style="white-space:nowrap">${k.tick(on)}${k.esc(pick(label, cfg))}</span>`;
  const direction = String(d.direction || "").toUpperCase();
  const delivery = has(d.place_of_delivery) && d.place_of_delivery !== d.destination ? d.place_of_delivery : null;
  return s.facts([
    [L("Client", "Client"), party.name || d.client, { span: 2, sub: s.underName(d.client_lines || party.lines) }],
    [L("Date", "Date"), k.dateFmt(d.date)],
    [L("Sens", "Direction"), `${box(direction === "IMPORT", L("Import", "Import"))}&nbsp;&nbsp; ${box(direction === "EXPORT", L("Export", "Export"))}`, { html: true }],
    [L("Dossier", "File"), d.dossier_ref, { mono: true }],
    [d.conveyance_label || L("Moyen de transport", "Conveyance"), d.conveyance],
    [d.transport_ref_label || L("Titre de transport", "Transport Document"), d.transport_ref, { mono: true }],
    [L("Lieu de livraison", "Place of Delivery"), delivery],
    [L("Provenance", "Origin"), d.origin],
    [L("Destination", "Destination"), d.destination],
    [L("Date d'arrivée", "Arrival Date"), k.dateFmt(d.arrival_date)],
    [L("Date de départ", "Departure Date"), k.dateFmt(d.departure_date)],
  ]);
}

/**
 * The cargo, one line of the page for each. The clerk reads the HS codes down
 * their column. The declared currency is named in the heading, never on every line.
 */
function cargo(d, cfg, ccy) {
  const lines = (d.lines || []).filter(Boolean);
  const rows = lines.map((l) => ({
    label: l.label,
    hs: l.hs_code || "",
    marks: l.marks || "",
    packages: l.packages,
    weight: l.weight || "",
    value: has(l.value_amount) ? k.figure(l.value_amount, ccy, cfg) : "",
  }));
  return s.table([
    { key: "label", label: L("Désignation de la marchandise", "Cargo Description"), weight: 2.4 },
    ...(lines.some((l) => has(l.hs_code)) ? [{ key: "hs", label: L("Code SH", "HS Code"), code: true, ink: true }] : []),
    { key: "marks", label: L("Marques et numéros", "Marks and Numbers"), weight: 1.2 },
    { key: "packages", label: L("Colis", "Packages"), num: true },
    { key: "weight", label: L("Poids", "Weight"), num: true },
    { key: "value", label: s.inCurrency(L("Valeur", "Value"), unitOf(ccy, cfg)), num: true },
  ], rows);
}

/**
 * The figures under the cargo, and the one the declaration is built on in
 * words: it is the base of duty, so nobody can turn a 4 into a 9 on the copy
 * they stamp. Almost never in francs, so the equivalent stands under it.
 */
function totals(d, cfg, ccy) {
  const packages = has(d.packages_total) ? [L("Colis", "Packages"), k.figure(d.packages_total, "XAF", cfg)] : null;
  const weight = has(d.gross_weight) ? [L("Poids brut", "Gross Weight"), d.gross_weight] : null;
  const amount = d.declared_value;
  if (!has(amount)) return null;
  const entry = cfg.currencies && cfg.currencies[ccy];
  return s.summary([packages, weight], {
    label: s.inCurrency(L("Valeur déclarée", "Declared Value"), unitOf(ccy, cfg)),
    value: k.figure(amount, ccy, cfg),
    words: cfg.show && cfg.show.words === false ? null : s.amountInWords(amount, ccy, cfg, entry ? entry.decimals : null),
    note: has(d.declared_value_xaf) ? `${pick(L("Contre-valeur", "Equivalent"), cfg)}${s.colon(cfg.language)} ${s.fig(k.figure(d.declared_value_xaf, "XAF", cfg))} ${unitOf("XAF", cfg)}` : null,
  });
}

/**
 * The regime asked for and no other (owner, 29/12/2026): "IMP (IM4) Home Use".
 * One the list does not carry is as somebody wrote it. An order with none keeps
 * the line, for the clerk to write on.
 */
function regime(d, cfg) {
  // An order signed before 16410 holds the whole list, with the one ticked.
  const old = (d.regimes || []).find((r) => r.on);
  const code = d.regime_code || (old && old.code);
  const w = d.regime_words || (old && old.label) || {};
  const asked = code ? customsRegime.label(code, w.camcis, pick({ fr: w.fr || w.en, en: w.en || w.fr }, cfg)) : d.customs_regime_other;
  return s.facts([[L("Régime douanier sollicité", "Requested Customs Regime"), asked, has(asked) ? {} : { write: 7 }]], { cols: 1 });
}

/** What came with the order. "Other" by the name the clerk gave it: alone, it tells the declarant nothing (TRO-06). */
const attached = (d) => s.ticks(L("Pièces jointes", "Attached Documents"), (d.documents || []).map((x) => ({
  on: x.on, name: x.name, label: x.code === "OTHER" && has(x.name) ? L("Autre", "Other") : x.label || x.code,
})), { cols: 4 });

/** Who insures the goods, and who calls the surveyor: two elections, side by side. */
function liability(d, co) {
  const insuredByUs = String(d.insurance_type || "CLIENT").toUpperCase() === "COMPANY";
  const surveyByUs = String(d.surveyor_party || "CLIENT").toUpperCase() === "COMPANY";
  return s.pair([
    s.ticks(L("Assurance", "Insurance Cover"), [
      { on: !insuredByUs, label: L(`NON couverte par ${co}, à la charge du client`, `NOT covered by ${co}, carried by the client`) },
      { on: insuredByUs, label: L(`Couverte par ${co}`, `Covered by ${co}`) },
    ], { cols: 1 }),
    s.ticks(L("Constat d'expert en cas d'avaries", "Surveyor in Case of Damage"), [
      { on: !surveyByUs, label: L("Demandé par nous, le client", "Applied for by us, the client") },
      { on: surveyByUs, label: L(`Demandé par ${co}`, `Applied for by ${co}`) },
    ], { cols: 1 }),
  ]);
}

/**
 * Two boxes, ours and the client's, as on the quotation, the same height signed
 * or not. A seal stands in the box of the party that gave it; an order signed
 * on paper names who signed and when.
 */
function signatures(d, cfg, entity) {
  const seals = Array.isArray(d.seals) ? d.seals.filter(Boolean) : [];
  const ours = seals.filter((sig) => sig.party === "INTERNAL" || !has(sig.party));
  const theirs = seals.filter((sig) => !ours.includes(sig));
  const own = cfg.signature || {};
  const client = (d.party && d.party.name) || d.client;
  const signedOn = has(d.signed_date)
    ? [d.signed_by_name, k.dateFmt(d.signed_date)].filter(has).join(", ")
    : null;
  return s.sign([
    {
      title: L(`Pour ${entity.legal_name || "nous"}`, `For ${entity.legal_name || "Us"}`),
      seals: ours,
      hint: ours.length ? null : L("Nom, signature, date et cachet", "Name, signature, date and stamp"),
      name: ours.length ? null : [own.name, own.title].filter(has).join(", "),
    },
    {
      title: has(client) ? L(`Pour ${client}`, `For ${client}`) : L("Pour le client", "For the Client"),
      seals: theirs,
      hint: theirs.length ? null : L("Bon pour accord : nom, signature, date et cachet", "Agreed: name, signature, date and stamp"),
      name: theirs.length ? null : signedOn,
    },
  ]);
}

/**
 * Build the sheet. `data` is transit_order.document.js: the signed fields
 * (canonical.js) plus what only prints.
 */
function build(data, cfg, entity, verify) {
  const d = data || {};
  const ccy = String(d.currency || cfg.base_currency || "XAF").toUpperCase();
  const co = entity.legal_name || pick(L("nous", "us"), cfg);
  const status = String(d.status || "").toUpperCase();
  const cancelled = status === "CANCELLED";
  // Opened again to be corrected, an order keeps the number the client was told
  // and is approved no longer: unsaid, it would read as the one they hold.
  const number = [has(d.number) ? d.number : null, status === "DRAFT" || !has(d.number) ? pick(DRAFT, cfg) : null].filter(has).join(" · ");
  // A seal carries the QR (one per page, §3.12a), so the foot then prints none.
  const signed = Array.isArray(d.seals) && d.seals.length > 0;
  // A cancelled order must never be taken for one: across the page, and in
  // words when the page already carries another mark (TEST).
  const sheet = cancelled && !cfg.watermark ? { ...cfg, watermark: pick(CANCELLED, cfg) } : cfg;
  return s.print({
    title: TITLE,
    number,
    docTitle: `${pick(TITLE, cfg)} ${has(d.number) ? d.number : ""}`.trim(),
    blocks: [
      cancelled ? s.facts([[L("Statut", "Status"), pick(L("Annulé", "Cancelled"), cfg), { sub: d.cancel_reason }]]) : null,
      shipment(d, cfg),
      cargo(d, cfg, ccy),
      totals(d, cfg, ccy),
      regime(d, cfg),
      liability(d, co),
      attached(d),
      s.text(L("Instructions particulières", "Special Instructions"), [{ typed: d.instructions }]),
      has(d.declaration_ref) ? s.facts([
        [L("Déclaration en douane", "Customs Declaration"), d.declaration_ref, { mono: true }],
        [L("Déposée le", "Lodged On"), k.dateFmt(d.lodged_date)],
      ], { cols: 2 }) : null,
      signatures(d, sheet, entity),
    ],
    foot: {
      // What the document IS, said once, at the end.
      provenance: L("Autorisation de transit", "Transit authorisation"),
      verify, signed,
    },
  }, sheet, entity);
}

const sampleData = {
  number: "TRO-2026-0019", date: "2026-07-27", direction: "IMPORT", status: "ISSUED",
  client: CLIENT.name,
  party: { name: CLIENT.name, lines: [] },
  client_lines: ["Bonabéri, Douala", CLIENT.lines[0]],
  dossier_ref: "SFI-2026-0044",
  conveyance: "Exemple Star / 128W", conveyance_label: L("Navire / Voyage", "Vessel / Voyage"),
  transport_ref: BL, transport_ref_label: L("Connaissement (BL)", "Bill of Lading"),
  origin: "Antwerp (BEANR)", destination: "Douala (CMDLA)",
  arrival_date: "2026-07-24", departure_date: "2026-07-28",
  place_of_delivery: "Entrepôt client, Bonabéri, Douala",
  lines: [
    { label: "Cement bags, 50 kg", marks: "02*40'HC", packages: "960", weight: "48 000 KG", value_amount: 28500, hs_code: "2523.29" },
    { label: "Generator set, 250 kVA", marks: "N/M", packages: "1", weight: "2 400 KG", value_amount: 18750, hs_code: "8502.13" },
  ],
  packages_total: 961, gross_weight: "50 400 KG",
  declared_value: 47250, currency: "EUR", declared_value_xaf: 30993968,
  regime_code: "IM4", regime_words: { camcis: "IMP", fr: "Mise à la consommation", en: "Home Use" },
  customs_regime_other: null,
  insurance_type: "CLIENT", surveyor_party: "COMPANY",
  /*
   * ALL EIGHT, in the order `transit_order.rules.SUBMITTED_DOC_TYPES` declares
   * them: the sample shows the same checklist the real order prints, or the
   * preview quietly under-reports the form an operator hands a client.
   */
  documents: [
    { code: "INVOICE", label: L("Facture", "Invoice"), on: true },
    { code: "PACKING_LIST", label: L("Liste de colisage", "Packing list"), on: true },
    { code: "BL_AWB", label: L("Original BL/LTA", "Original BL/AWB"), on: true },
    { code: "EXONERATION", label: L("Lettre d'exonération", "Exoneration letter"), on: false },
    { code: "CERTIFICATE_OF_ORIGIN", label: L("Certificat d'origine", "Certificate of origin"), on: true },
    { code: "PHYTOSANITARY", label: L("Certificat phytosanitaire", "Phytosanitary certificate"), on: false },
    { code: "INSURANCE_CERTIFICATE", label: L("Attestation d'assurance", "Insurance certificate"), on: true },
    { code: "OTHER", label: L("Autres", "Other"), on: false },
  ],
  instructions: "Direct delivery under customs escort.\nTell the client 24 hours before.",
  declaration_ref: null, lodged_date: null,
  issued_date: "2026-07-27", signed_date: null, signed_by_name: null,
  seals: [],
};

module.exports = { build, sampleData, TITLE };
